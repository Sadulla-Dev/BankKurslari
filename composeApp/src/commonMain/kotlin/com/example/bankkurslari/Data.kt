package com.example.bankkurslari

import io.ktor.client.HttpClient
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.client.statement.bodyAsText
import io.ktor.http.isSuccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/* ---------- JSON helpers (org.json-like, null-safe) ---------- */

val JsonLenient = Json { ignoreUnknownKeys = true; isLenient = true }

fun parseJsonObject(body: String): JsonObject = JsonLenient.parseToJsonElement(body).jsonObject

private fun JsonObject.prim(k: String): JsonPrimitive? = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }

fun JsonObject.isNullOrMissing(k: String) = prim(k) == null && this[k] !is JsonObject && this[k] !is JsonArray
fun JsonObject.str(k: String): String? = prim(k)?.contentOrNull
fun JsonObject.dbl(k: String): Double? = prim(k)?.doubleOrNull
fun JsonObject.int(k: String): Int? = prim(k)?.intOrNull ?: prim(k)?.doubleOrNull?.toInt()
fun JsonObject.long(k: String): Long? = prim(k)?.longOrNull
fun JsonObject.bool(k: String): Boolean? = prim(k)?.booleanOrNull
fun JsonObject.obj(k: String): JsonObject? = this[k] as? JsonObject
fun JsonObject.arr(k: String): JsonArray? = this[k] as? JsonArray

fun JsonArray.objects(): List<JsonObject> = mapNotNull { it as? JsonObject }

/* ---------- network ---------- */

private val http by lazy { HttpClient { install(HttpTimeout) { connectTimeoutMillis = 5_000 } } }

/** GET [url] and return the body; throws on non-2xx or timeout. */
suspend fun httpGet(url: String, readTimeoutMs: Long): String {
    val res = http.get(url) {
        timeout {
            requestTimeoutMillis = readTimeoutMs
            socketTimeoutMillis = readTimeoutMs
        }
    }
    if (!res.status.isSuccess()) throw IllegalStateException("HTTP ${res.status.value}")
    return res.bodyAsText()
}

/** POST a small JSON [body] to [url]; throws on non-2xx or timeout. */
suspend fun httpPostJson(url: String, body: String, timeoutMs: Long) {
    val res = http.post(url) {
        contentType(ContentType.Application.Json)
        setBody(body)
        timeout { requestTimeoutMillis = timeoutMs }
    }
    if (!res.status.isSuccess()) throw IllegalStateException("HTTP ${res.status.value}")
}

/* ---------- rates ---------- */

/* Parsing and cache I/O run on Dispatchers.Default: the branch/ATM payloads are ~0.5 MB each, and on iOS doing that
   on the main thread blocks taps for seconds. */

suspend fun cachedRates(cur: Currency): RatesPayload? = withContext(Dispatchers.Default) {
    RateService.loadCache("rates_${cur.code}")?.let { runCatching { parseRatesPayload(it) }.getOrNull() }
}

fun parseRatesPayload(body: String): RatesPayload {
    val root = parseJsonObject(body)
    val cbuJson = root.obj("cbu") ?: error("no cbu")
    val banks = (root.arr("banks") ?: JsonArray(emptyList())).objects().mapNotNull { item ->
        val buy = item.dbl("buy")
        val sell = item.dbl("sell")
        if (buy == null && sell == null) return@mapNotNull null
        val branch = item.obj("branch")?.let {
            Branch(address = it.str("address").orEmpty(), lat = it.dbl("lat") ?: Double.NaN, lng = it.dbl("lng") ?: Double.NaN)
        }
        BankRate(bank = item.str("bank") ?: return@mapNotNull null, buy = buy, sell = sell, branch = branch)
    }
    return RatesPayload(
        cbu = CbuRate(
            rate = cbuJson.dbl("rate") ?: error("no rate"),
            diff = cbuJson.dbl("diff") ?: 0.0,
            date = cbuJson.str("date").orEmpty()
        ),
        banks = banks,
        updatedAt = root.str("updatedAt")?.ifEmpty { null }
    )
}

suspend fun fetchRates(cur: Currency): RatesPayload = withContext(Dispatchers.Default) {
    val body = httpGet(ratesUrl(cur), 15_000)
    RateService.saveCache("rates_${cur.code}", body) // keep last good copy for offline
    parseRatesPayload(body)
}

/* ---------- ATMs / branches ---------- */

suspend fun fetchAtms(): List<Atm> = withContext(Dispatchers.Default) {
    try {
        val body = httpGet(backendAtmsUrl, 20_000)
        RateService.saveCache("atms", body)
        parseAtms(body)
    } catch (e: Exception) {
        RateService.loadCache("atms")?.let { runCatching { parseAtms(it) }.getOrNull() } ?: emptyList()
    }
}

fun parseAtms(body: String): List<Atm> {
    val root = parseJsonObject(body)
    // "fees": { bank: { own, other } } — one entry per bank, shared by all of that bank's ATMs.
    val fees = root.obj("fees")?.mapNotNull { (bank, v) ->
        val f = v as? JsonObject ?: return@mapNotNull null
        AtmFee(f.dbl("own"), f.dbl("other")).takeIf { it.own != null || it.other != null }?.let { bank to it }
    }?.toMap().orEmpty()
    return (root.arr("atms") ?: JsonArray(emptyList())).objects().mapNotNull { item ->
        val lat = item.dbl("lat") ?: return@mapNotNull null
        val lng = item.dbl("lng") ?: return@mapNotNull null
        Atm(
            bank = item.str("bank")?.ifEmpty { null } ?: "Bankomat",
            name = item.str("name")?.ifEmpty { null } ?: "",
            lat = lat, lng = lng,
            address = item.str("address")?.ifBlank { null },
            landmark = item.str("landmark")?.ifBlank { null },
            hours = item.str("hours")?.ifBlank { null },
            h24 = item.bool("h24") == true,
            cards = item.arr("cards")?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(),
            cashIn = item.bool("cashIn") == true,
            usd = item.bool("usd") == true,
            fx = item.bool("fx") == true,
            count = item.int("n") ?: 1,
            approx = item.bool("approx") == true
        ).let { it.copy(fee = fees[it.bank]) }
    }
}

suspend fun fetchBranches(): List<OsmBranch> = withContext(Dispatchers.Default) {
    val body = try {
        httpGet(backendBranchesUrl, 20_000).also { RateService.saveCache("branches", it) }
    } catch (e: Exception) {
        RateService.loadCache("branches") ?: return@withContext emptyList()
    }
    (parseJsonObject(body).arr("branches") ?: JsonArray(emptyList())).objects().mapNotNull { item ->
        val lat = item.dbl("lat") ?: return@mapNotNull null
        val lng = item.dbl("lng") ?: return@mapNotNull null
        OsmBranch(
            bank = item.str("bank")?.ifEmpty { null } ?: "Bank",
            name = item.str("name")?.ifEmpty { null } ?: "Bank",
            address = item.str("address")?.ifEmpty { null },
            hours = item.str("hours")?.ifEmpty { null },
            lat = lat, lng = lng,
            phone = item.str("phone")?.ifBlank { null }
        )
    }
}

/* ---------- history ---------- */

/** History for the Tarix chart (the server's forecast/advice fields are no longer used). */
suspend fun fetchAnalytics(cur: Currency): Analytics = Analytics(points = fetchHistory(cur))

fun parseHistoryPoints(body: String): List<HistoryPoint> =
    (parseJsonObject(body).arr("points") ?: JsonArray(emptyList())).objects().mapNotNull { p ->
        val rate = p.dbl("rate") ?: return@mapNotNull null
        HistoryPoint(p.str("date").orEmpty(), rate)
    }.sortedBy { it.date }

/** Cache first: a cold backend request can take ~30 s. */
suspend fun cachedHistory(cur: Currency): List<HistoryPoint> = withContext(Dispatchers.Default) {
    RateService.loadCache("history_${cur.code}")?.let { runCatching { parseHistoryPoints(it) }.getOrNull() }.orEmpty()
}

suspend fun fetchHistory(cur: Currency): List<HistoryPoint> = withContext(Dispatchers.Default) {
    val body = httpGet(historyUrl(cur), 45_000)
    RateService.saveCache("history_${cur.code}", body)
    parseHistoryPoints(body)
}


/* ---------- gold bars (CBU) ---------- */

fun parseGold(body: String): GoldPrices {
    val o = parseJsonObject(body)
    val bars = (o.arr("bars") ?: JsonArray(emptyList())).objects().mapNotNull { b ->
        GoldBar(
            grams = b.dbl("grams") ?: return@mapNotNull null,
            sell = b.long("sell") ?: return@mapNotNull null,
            buyback = b.long("buyback"),
            buybackDamaged = b.long("buybackDamaged")
        )
    }
    return GoldPrices(o.str("date"), o.str("time"), bars)
}

suspend fun cachedGold(): GoldPrices? = withContext(Dispatchers.Default) {
    RateService.loadCache("gold")?.let { runCatching { parseGold(it) }.getOrNull() }
}

suspend fun fetchGold(): GoldPrices = withContext(Dispatchers.Default) {
    val body = httpGet(backendGoldUrl, 20_000)
    val parsed = parseGold(body)
    RateService.saveCache("gold", body)
    parsed
}

/* ---------- all CBU currencies ---------- */

fun parseCbuAll(body: String): List<CbuCurrency> =
    (parseJsonObject(body).arr("currencies") ?: JsonArray(emptyList())).objects().mapNotNull { c ->
        val names = c.obj("names")
        CbuCurrency(
            code = c.str("code") ?: return@mapNotNull null,
            nominal = c.int("nominal") ?: 1,
            rate = c.dbl("rate") ?: return@mapNotNull null,
            diff = c.dbl("diff") ?: 0.0,
            date = c.str("date"),
            nameUz = names?.str("uz").orEmpty(),
            nameUzc = names?.str("uzc").orEmpty(),
            nameRu = names?.str("ru").orEmpty(),
            nameEn = names?.str("en").orEmpty()
        )
    }

suspend fun cachedCbuAll(): List<CbuCurrency> = withContext(Dispatchers.Default) {
    RateService.loadCache("cbu_all")?.let { runCatching { parseCbuAll(it) }.getOrNull() }.orEmpty()
}

suspend fun fetchCbuAll(): List<CbuCurrency> = withContext(Dispatchers.Default) {
    val body = httpGet(backendCbuAllUrl, 15_000)
    val list = parseCbuAll(body)
    RateService.saveCache("cbu_all", body)
    list
}

/* ---------- bank cash rates for extra currencies (GBP, KZT) ---------- */

/** A bank's cash rate for a currency outside the main tabs; KZT trades in tiyin, so rates keep their decimals. */
data class ExtraBankRate(val bank: String, val buy: Double?, val sell: Double?)

/** Currencies the API serves bank rates for besides USD/EUR/RUB (backend EXTRA_RATES). */
val BANK_RATE_EXTRAS: Set<String> = Currency.EXTRA.map { it.code }.toSet()

private fun parseExtraRates(body: String): List<ExtraBankRate> =
    (parseJsonObject(body).arr("banks") ?: JsonArray(emptyList())).objects().mapNotNull { item ->
        val buy = item.dbl("buy")
        val sell = item.dbl("sell")
        if (buy == null && sell == null) null else ExtraBankRate(item.str("bank") ?: return@mapNotNull null, buy, sell)
    }

suspend fun cachedExtraRates(code: String): List<ExtraBankRate> = withContext(Dispatchers.Default) {
    RateService.loadCache("rates_x_$code")?.let { runCatching { parseExtraRates(it) }.getOrNull() }.orEmpty()
}

suspend fun fetchExtraRates(code: String): List<ExtraBankRate> = withContext(Dispatchers.Default) {
    val body = httpGet("$backendBase/api/rates/${code.lowercase()}", 15_000)
    val list = parseExtraRates(body)
    RateService.saveCache("rates_x_$code", body)
    list
}

/* ---------- per-bank daily history (collected by our server) ---------- */

/** A bank's rates on one day: first and last (buy, sell) seen. */
data class BankDay(val firstBuy: Int?, val firstSell: Int?, val lastBuy: Int?, val lastSell: Int?)

/** day (yyyy-MM-dd) -> bank -> rates; oldest day first. */
suspend fun fetchBankHistory(cur: Currency, days: Int = 7): List<Pair<String, Map<String, BankDay>>> =
    withContext(Dispatchers.Default) {
        val body = httpGet("$backendBase/api/bank-history/${cur.code.lowercase()}?days=$days", 15_000)
        val daysObj = parseJsonObject(body).obj("days") ?: return@withContext emptyList()
        fun pair(a: JsonArray?): Pair<Int?, Int?> =
            (a?.getOrNull(0) as? JsonPrimitive)?.doubleOrNull?.toInt() to (a?.getOrNull(1) as? JsonPrimitive)?.doubleOrNull?.toInt()
        daysObj.entries.sortedBy { it.key }.map { (day, banksEl) ->
            day to ((banksEl as? JsonObject)?.entries?.associate { (bank, v) ->
                val o = v as? JsonObject
                val f = pair(o?.arr("first"))
                val l = pair(o?.arr("last"))
                bank to BankDay(f.first, f.second, l.first, l.second)
            } ?: emptyMap())
        }
    }

/**
 * CBU price per gram (yyyy-MM-dd, so'm): archived snapshots since late 2020, then daily. Taken from the 10 g bar, which
 * every snapshot has (the largest bar changed from 50 g to 100 g in 2025, which would put a jump in the line).
 */
suspend fun fetchGoldHistory(): List<Pair<String, Double>> = withContext(Dispatchers.Default) {
    val body = httpGet("$backendBase/api/gold/history", 15_000)
    (parseJsonObject(body).arr("points") ?: JsonArray(emptyList())).objects().mapNotNull { p ->
        val date = p.str("date") ?: return@mapNotNull null
        val bars = p.obj("bars") ?: return@mapNotNull null
        val best = bars.entries.mapNotNull { (g, v) ->
            val grams = g.toDoubleOrNull() ?: return@mapNotNull null
            val sell = (v as? JsonObject)?.dbl("sell") ?: return@mapNotNull null
            grams to sell
        }.let { all -> all.firstOrNull { it.first == 10.0 } ?: all.maxByOrNull { it.first } } ?: return@mapNotNull null
        date to best.second / best.first
    }
}
