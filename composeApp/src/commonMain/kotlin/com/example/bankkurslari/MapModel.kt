package com.example.bankkurslari

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import com.example.bankkurslari.ui.theme.LocalVsFonts
import com.example.bankkurslari.ui.theme.VsBg
import com.example.bankkurslari.ui.theme.VsCard
import com.example.bankkurslari.ui.theme.VsFonts
import com.example.bankkurslari.ui.theme.VsHair
import com.example.bankkurslari.ui.theme.VsTile
import androidx.compose.ui.text.font.FontFamily
import com.example.bankkurslari.ui.theme.VsEmerald
import com.example.bankkurslari.ui.theme.VsInk
import com.example.bankkurslari.ui.theme.VsInkSoft
import com.example.bankkurslari.ui.theme.VsLine
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/* ---------- Map model (shared by the Android and iOS map views) ---------- */

const val MAP_BEST_TOLERANCE = 5.0        // spec 6.2: accent when within 5 so'm of best

/** 5 so'm is a rounding step for USD/EUR/RUB; for currencies priced in tens of so'm (JPY 72, KZT 26) it would be 7-20%. */
fun mapBestTolerance(best: Double): Double = if (best >= 100) MAP_BEST_TOLERANCE else best * 0.0004
const val MAP_FAR_KM = 100.0              // spec 6.2 / acceptance 7

enum class MapPinKind { PRICED, DOT, ATM }

/** What a priced pin shows. Persisted per device. */
enum class MapLabel { RATE, BANK, BOTH }

enum class MapPinStyle { GOOD, NEUTRAL, CLOSED }

class MapPin(
    val id: String,
    val kind: MapPinKind,
    val lat: Double,
    val lng: Double,
    val title: String,
    val address: String?,
    val hours: String?,
    val phone: String?,
    val bankKey: String,
    val rawKm: Double?,        // true distance from the user (only used for camera decisions, never displayed)
    val rb: RankedBank?,
    val good: Boolean,
    val closed: Boolean,
    /**
     * ATMs: every ATM at this spot ([atmSpots]: one building, a few metres apart), for the info sheet or, with
     * several, the list to pick one from.
     */
    val atms: List<Atm> = emptyList()
) {
    val atm: Atm? get() = atms.firstOrNull()
    /** How many ATMs stand here: a list entry may itself count several of one bank ([Atm.count]). */
    val atmTotal: Int get() = atms.sumOf { it.count }
}

/**
 * ATMs grouped into spots: those within [radiusM] of a spot's first ATM join it, so a mall or a bank office with
 * several ATMs (often of different banks) is one pin with a count instead of a stack of pins on one point that no
 * zoom can separate. Hash grid, O(n). The order of [atms] decides which one anchors a spot.
 */
fun atmSpots(atms: List<Atm>, radiusM: Double = 25.0): List<List<Atm>> {
    val cellLat = radiusM / 111_000.0
    class Spot(val lat: Double, val lng: Double, val atms: MutableList<Atm>)
    val grid = HashMap<Long, MutableList<Spot>>()
    val spots = ArrayList<Spot>()
    fun key(x: Long, y: Long) = (x shl 32) or (y and 0xffffffffL)
    atms.forEach { a ->
        val cellLng = cellLat / cos(toRadians(a.lat)).coerceAtLeast(0.2)
        val cx = floor(a.lng / cellLng).toLong()
        val cy = floor(a.lat / cellLat).toLong()
        var hit: Spot? = null
        loop@ for (dx in -1L..1L) for (dy in -1L..1L) {
            grid[key(cx + dx, cy + dy)]?.forEach { sp ->
                if (distanceMeters(sp.lat, sp.lng, a.lat, a.lng) <= radiusM) { hit = sp; break@loop }
            }
        }
        val spot = hit
        if (spot != null) spot.atms += a
        else Spot(a.lat, a.lng, mutableListOf(a)).also { spots += it; grid.getOrPut(key(cx, cy)) { ArrayList(1) } += it }
    }
    return spots.map { it.atms }
}

/** "UZCARD" -> "Uzcard": the names as the card systems write them. */
fun atmCardName(code: String): String = when (code) {
    "UZCARD" -> "Uzcard"
    "HUMO" -> "Humo"
    "VISA" -> "Visa"
    "MASTERCARD" -> "Mastercard"
    "UNIONPAY" -> "UnionPay"
    "MIR" -> "Mir"
    else -> code
}

class MapCity(val uz: String, val ru: String, val lat: Double, val lng: Double)

val mapCities = listOf(
    MapCity("Toshkent", "Ташкент", 41.311, 69.279),
    MapCity("Samarqand", "Самарканд", 39.654, 66.959),
    MapCity("Buxoro", "Бухара", 39.768, 64.421),
    MapCity("Andijon", "Андижан", 40.783, 72.344),
    MapCity("Namangan", "Наманган", 40.998, 71.672),
    MapCity("Fargʻona", "Фергана", 40.384, 71.784),
    MapCity("Qarshi", "Карши", 38.861, 65.789),
    MapCity("Nukus", "Нукус", 42.460, 59.603),
    MapCity("Urganch", "Ургенч", 41.550, 60.631),
    MapCity("Navoiy", "Навои", 40.084, 65.379),
    MapCity("Jizzax", "Джизак", 40.115, 67.842),
    MapCity("Termiz", "Термез", 37.224, 67.278),
    MapCity("Guliston", "Гулистан", 40.489, 68.784)
)

private val bankSuffix = Regex("""(?i)[\s"«»]*(aksiyadorlik\s+)?(tijorat\s+)?(banki|bank)["«»\s]*$""")

// Map labels: the short names people actually use for the long state-bank names.
private val shortNames = listOf(
    Regex("(?i)milliy") to "NBU",
    Regex("(?i)sanoatqurilish|промстрой") to "SQB",
    Regex("(?i)mikrokredit|mkbank") to "MKBank",
    Regex("(?i)orient\\s*finans") to "OFB",
    Regex("(?i)asia\\s*alliance") to "AAB",
    Regex("(?i)ipak\\s*yo") to "Ipak Yo‘li"
)

/** Short map label: "Oʻzbekiston Milliy banki" -> "NBU", "Asia Alliance Bank" -> "AAB", "Hamkorbank" -> "Hamkorbank". */
fun shortBankName(name: String): String {
    shortNames.firstOrNull { it.first.containsMatchIn(name) }?.let { return it.second }
    val t = name.trim().replace(bankSuffix, "").trim().ifEmpty { name.trim() }
    return if (t.length > 14) t.take(13).trimEnd() + "…" else t
}

fun mapRateText(v: Double): String = uzsRate(v)

fun mapIsClosed(o: OpenState) = o.known && !o.open

/** Which side of the market the user cares about: sell -> highest rate is best, buy -> lowest. */
fun mapBestRate(ranked: List<RankedBank>, direction: ConvertMode): Double? =
    if (direction == ConvertMode.SELL_USD) ranked.maxOfOrNull { it.perUnit } else ranked.minOfOrNull { it.perUnit }

/**
 * Specialises the per-bank rankBanks() result to individual OSM branches (coordinates, hours, distance of THAT branch).
 * Ordering of the list / pins is still defined by rankBanks (the `ranked` list itself); this only adds geometry.
 */
fun mapBuildPins(
    ranked: List<RankedBank>,
    branches: List<OsmBranch>,
    user: Pair<Double, Double>?,
    best: Double?
): List<MapPin> {
    // The ONE teal bank: best-ranked bank that is not known to be closed (ties go to the first in ranking order).
    val bestKey = (ranked.firstOrNull { !mapIsClosed(it.open) } ?: ranked.firstOrNull())?.let { bankKey(it.rate.bank) }
    val byKey = HashMap<String, RankedBank>()
    ranked.forEach { if (bankKey(it.rate.bank) !in byKey) byKey[bankKey(it.rate.bank)] = it }
    val withBranch = HashSet<String>()
    val out = ArrayList<MapPin>(branches.size + 16)
    fun km(lat: Double, lng: Double) = user?.let { distanceMeters(it.first, it.second, lat, lng) / 1000.0 }
    branches.forEachIndexed { i, br ->
        val key = bankKey(br.bank)
        val base = byKey[key]
        val raw = km(br.lat, br.lng)
        if (base != null) {
            withBranch.add(key)
            val hours = br.hours ?: base.hours
            val st = openState(hours)
            val rb = base.copy(
                distanceKm = raw?.takeIf { it <= MAP_FAR_KM },
                address = br.address ?: base.address,
                hours = hours,
                open = st,
                lat = br.lat,
                lng = br.lng,
                phone = br.phone ?: base.phone
            )
            out.add(
                MapPin("p$i", MapPinKind.PRICED, br.lat, br.lng, base.rate.bank, rb.address, hours, rb.phone, key, raw, rb,
                    key == bestKey && best != null && abs(base.perUnit - best) <= mapBestTolerance(best), mapIsClosed(st))
            )
        } else {
            val st = openState(br.hours)
            out.add(
                MapPin("d$i", MapPinKind.DOT, br.lat, br.lng, br.bank.ifBlank { br.name }, br.address, br.hours, br.phone, key, raw,
                    null, false, mapIsClosed(st))
            )
        }
    }
    // Banks that have a rate but no OSM branch: fall back to the coordinate the rate source gave us.
    ranked.forEach { r ->
        val key = bankKey(r.rate.bank)
        val la = r.lat
        val ln = r.lng
        if (key !in withBranch && la != null && ln != null) {
            val raw = km(la, ln)
            val rb = r.copy(distanceKm = raw?.takeIf { it <= MAP_FAR_KM })
            out.add(
                MapPin("r$key", MapPinKind.PRICED, la, ln, r.rate.bank, r.address, r.hours, r.phone, key, raw, rb,
                    key == bestKey && best != null && abs(r.perUnit - best) <= mapBestTolerance(best), mapIsClosed(r.open))
            )
        }
    }
    return out
}

/** Haversine distance in metres. */
fun distanceMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val r = 6_371_000.0
    val dLat = toRadians(lat2 - lat1)
    val dLon = toRadians(lon2 - lon1)
    val a = sin(dLat / 2).let { it * it } +
        cos(toRadians(lat1)) * cos(toRadians(lat2)) * sin(dLon / 2).let { it * it }
    return r * 2 * atan2(sqrt(a), sqrt(1 - a))
}

/* ---------- markers: what to draw where (clustering is shared, projection is the platform's) ---------- */

enum class MarkerKind { PILL, DOT, ATM }

/**
 * One thing to put on the map. [pin] set -> tapping selects it; [cluster] set -> tapping zooms to its bounds.
 * [anchorBottom] = the image's bottom-centre is the coordinate (pills with a tip); otherwise its centre.
 */
class MarkerSpec(
    val kind: MarkerKind,
    val lat: Double,
    val lng: Double,
    val text: String = "",
    val sub: String? = null,
    val style: MapPinStyle = MapPinStyle.NEUTRAL,
    val selected: Boolean = false,
    val tip: Boolean = false,
    val closed: Boolean = false,
    val pin: MapPin? = null,
    val cluster: List<MapPin>? = null,
    /** ATMs: how many stand behind this marker (spot or cluster); shown inside the ring when above one. */
    val count: Int = 0
) {
    val anchorBottom: Boolean get() = tip
    /** Pins hidden behind this one (cluster badge), 0 for a single pin. */
    val more: Int get() = (cluster?.size ?: 1) - 1
    val imageKey: String get() = "$kind|$text|$sub|$style|$selected|$tip|$closed|$more|$count"
}

private fun styleOf(p: MapPin) = if (p.closed) MapPinStyle.CLOSED else if (p.good) MapPinStyle.GOOD else MapPinStyle.NEUTRAL

private fun pinSpec(p: MapPin, selected: Boolean, labelMode: MapLabel): MarkerSpec = when (p.kind) {
    MapPinKind.PRICED -> {
        val rate = mapRateText(p.rb!!.perUnit)
        when (labelMode) {
            MapLabel.RATE -> MarkerSpec(MarkerKind.PILL, p.lat, p.lng, rate, null, styleOf(p), selected, true, pin = p)
            MapLabel.BANK -> MarkerSpec(MarkerKind.PILL, p.lat, p.lng, shortBankName(p.title), null, styleOf(p), selected, true, pin = p)
            MapLabel.BOTH -> MarkerSpec(MarkerKind.PILL, p.lat, p.lng, shortBankName(p.title), rate, styleOf(p), selected, true, pin = p)
        }
    }
    MapPinKind.DOT -> MarkerSpec(MarkerKind.DOT, p.lat, p.lng, closed = p.closed, pin = p)
    MapPinKind.ATM -> MarkerSpec(MarkerKind.ATM, p.lat, p.lng, selected = selected, pin = p, count = p.atmTotal)
}

/**
 * Markers for the pins near the viewport, back-to-front.
 *
 * Stability is the point: what a pin shows must not depend on where the camera happens to be.
 *  - Pins are placed in a FIXED global priority order (selected, best-priced and open first, then rate, then
 *    distance, then id). A pin claims its spot before every lower-priority pin, so panning can only change the
 *    result at the edge of the candidate set, never in the middle of the screen.
 *  - A pin that collides with an already placed label is not dropped silently: it is counted in that label's "xN".
 *  - No viewport-edge culling: a label near the edge is simply clipped by the screen, it does not blink out.
 *  - The label box grows in coarse steps of zoom (not continuously), so zooming changes the picture a few times, not constantly.
 * [inView] should be the pins inside the viewport grown by about one label box on every side.
 * [project] maps a coordinate to screen pixels; [density] converts the label box from dp.
 */
fun buildMarkerSpecs(
    inView: List<MapPin>,
    selectedId: String?,
    labelMode: MapLabel,
    sell: Boolean,
    best: Double?,
    zoom: Double,
    density: Float,
    viewW: Float = 0f,
    viewH: Float = 0f,
    project: (Double, Double) -> Pair<Float, Float>
): List<MarkerSpec> {
    val out = ArrayList<MarkerSpec>()
    // Rate-less branches only when zoomed in close.
    if (zoom >= 15.0) inView.asSequence().filter { it.kind == MapPinKind.DOT && it.id != selectedId }.take(150)
        .forEach { out += pinSpec(it, false, labelMode) }
    // ATMs (opt-in chip) from city zoom, clustered: thousands of them used to become hundreds of map overlays.
    if (zoom >= 12.0) out += atmMarkers(inView.filter { it.kind == MapPinKind.ATM }, selectedId, zoom)

    // Label footprint incl. tip and cluster badge, plus air between labels. Steps with whole zoom levels only.
    val scale = when { zoom < 12.0 -> 1.5f; zoom < 13.0 -> 1.25f; else -> 1f }
    val boxW = (if (labelMode == MapLabel.BOTH) 150 else 96) * density * scale
    val boxH = 46 * density * scale

    // Grouping below is O(n^2) (each pin scans every group found so far), so the priority-sorted
    // candidate list is capped well above MAX_LABELS before that scan: zoomed out over a dense
    // dataset, inView can hold thousands of pins and that scan would otherwise freeze the UI thread.
    val ordered = inView.filter { it.kind == MapPinKind.PRICED }.sortedWith(
        compareByDescending<MapPin> { it.id == selectedId }
            .thenByDescending { it.good && !it.closed }
            .thenBy { it.closed }
            .thenBy { if (sell) -it.rb!!.perUnit else it.rb!!.perUnit }
            .thenBy { it.rawKm ?: Double.MAX_VALUE }
            .thenBy { it.id }
    ).take(MAX_GROUPING_CANDIDATES)
    class Group(val x: Float, val y: Float, val pins: MutableList<MapPin>)
    val groups = ArrayList<Group>()
    ordered.forEach { p ->
        val (px, py) = project(p.lat, p.lng)
        if (px < -1e5f) return@forEach // projection unavailable
        val g = groups.firstOrNull { abs(it.x - px) < boxW && abs(it.y - py) < boxH }
        if (g != null) g.pins.add(p) else groups.add(Group(px, py, mutableListOf(p)))
    }
    // Lowest priority first so the best labels end up on top.
    groups.take(MAX_LABELS).asReversed().forEach { g ->
        val group = g.pins
        val lead = group[0] // highest priority of the group, so it is also the best-priced one
        when {
            lead.id == selectedId -> out += pinSpec(lead, true, labelMode)
            group.size == 1 -> out += pinSpec(lead, false, labelMode)
            else -> {
                val rates = group.map { it.rb!!.perUnit }
                val groupBest = if (sell) rates.max() else rates.min()
                val style = when {
                    group.all { it.closed } -> MapPinStyle.CLOSED
                    lead.good && !lead.closed -> MapPinStyle.GOOD
                    else -> MapPinStyle.NEUTRAL
                }
                // The number of hidden pins is drawn as a badge (MarkerSpec.more).
                out += when (labelMode) {
                    MapLabel.RATE -> MarkerSpec(MarkerKind.PILL, lead.lat, lead.lng, mapRateText(groupBest), null, style, tip = true, cluster = group)
                    MapLabel.BANK -> MarkerSpec(MarkerKind.PILL, lead.lat, lead.lng, shortBankName(lead.title), null, style, tip = true, cluster = group)
                    MapLabel.BOTH -> MarkerSpec(MarkerKind.PILL, lead.lat, lead.lng, shortBankName(lead.title), mapRateText(groupBest), style, tip = true, cluster = group)
                }
            }
        }
    }
    return out
}

private const val MAX_LABELS = 80
private const val MAX_ATM_MARKERS = 120

private fun round6(v: Double): Double = kotlin.math.round(v * 1e6) / 1e6

/**
 * ATMs bucketed on a fixed grid in Web Mercator world space (cells of about 56 dp at the current whole zoom level).
 * The grid is tied to the world, not the screen, so panning never reshuffles clusters; it is O(n), so thousands of
 * ATMs cost nothing per frame. A cell with one ATM is a plain ring; more become one ring with a count, at their mean.
 * The selected ATM always stands on its own.
 */
private fun atmMarkers(atms: List<MapPin>, selectedId: String?, zoom: Double): List<MarkerSpec> {
    if (atms.isEmpty()) return emptyList()
    val world = 512.0 * 2.0.pow(floor(zoom))
    val cell = 56.0
    val cells = LinkedHashMap<Long, MutableList<MapPin>>()
    var selected: MapPin? = null
    atms.forEach { p ->
        if (p.id == selectedId) { selected = p; return@forEach }
        val x = (p.lng + 180.0) / 360.0 * world
        val s = sin(toRadians(p.lat.coerceIn(-85.0, 85.0)))
        val y = (0.5 - ln((1 + s) / (1 - s)) / (4 * PI)) * world
        val key = (floor(x / cell).toLong() shl 32) or (floor(y / cell).toLong() and 0xffffffffL)
        cells.getOrPut(key) { ArrayList(2) }.add(p)
    }
    val out = ArrayList<MarkerSpec>(minOf(cells.size, MAX_ATM_MARKERS) + 1)
    // Biggest clusters first when capping, so the dense areas stay represented.
    // Ties broken by cell, so which ones stay never depends on the input order.
    val groups = if (cells.size <= MAX_ATM_MARKERS) cells.values
    else cells.entries.sortedWith(compareByDescending<Map.Entry<Long, MutableList<MapPin>>> { it.value.size }.thenBy { it.key })
        .take(MAX_ATM_MARKERS).map { it.value }
    groups.forEach { g ->
        out += if (g.size == 1) pinSpec(g[0], false, MapLabel.BOTH)
        // Mean rounded to ~0.1 m: the same marker (and overlay key) whatever order the pins came in.
        else MarkerSpec(MarkerKind.ATM, round6(g.sumOf { it.lat } / g.size), round6(g.sumOf { it.lng } / g.size), cluster = g, count = g.sumOf { it.atmTotal })
    }
    selected?.let { out += pinSpec(it, true, MapLabel.BOTH) }
    return out
}
private const val MAX_GROUPING_CANDIDATES = 500

/**
 * Topmost marker under [x],[y] (screen px). [project] maps a coordinate to screen px; [sizeOf] gives a marker's image
 * size in px. Hit boxes are grown to at least [minTouch] px so small pins stay easy to tap.
 */
fun hitTestMarkers(
    specs: List<MarkerSpec>,
    x: Float,
    y: Float,
    minTouch: Float,
    project: (Double, Double) -> Pair<Float, Float>?,
    sizeOf: (MarkerSpec) -> Pair<Float, Float>
): MarkerSpec? {
    // specs are back-to-front; test front-most first.
    for (spec in specs.asReversed()) {
        val (px, py) = project(spec.lat, spec.lng) ?: continue
        val (w, h) = sizeOf(spec)
        val cy = if (spec.anchorBottom) py - h / 2f else py
        val hw = max(w, minTouch) / 2f
        val hh = max(h, minTouch) / 2f
        if (abs(x - px) <= hw && abs(y - cy) <= hh) return spec
    }
    return null
}

/**
 * Whether tapping a cluster can still split it by zooming in. Branches in one building never split (same coordinates),
 * and past street level a further zoom only looks broken: then the tap lists the cluster's pins to choose from
 * (onGroupTap), instead of opening one of them and hiding the others (a building with three banks showed one).
 */
fun clusterCanSplit(group: List<MapPin>, zoom: Double): Boolean {
    val sameSpot = group.maxOf { it.lat } - group.minOf { it.lat } < 1e-4 && group.maxOf { it.lng } - group.minOf { it.lng } < 1e-4
    return !sameSpot && zoom < 16.5
}

/* ---------- marker images (one renderer for both platforms) ---------- */

/** Colours for marker images; taken from the theme at composition time. */
class PinColors(val accent: Color, val onAccent: Color, val ink: Color, val inkSoft: Color, val line: Color, val bg: Color, val tile: Color = line)

/**
 * Draws marker images with Compose: a one-line capsule ("Anor  12 025") with a small tip, a count badge for clusters,
 * dots for ATMs / rate-less branches. Cached by [MarkerSpec.imageKey].
 *
 * [touchPadding]: pad images with transparent pixels to a 48 dp hit area (MapKit hit-tests the image itself).
 * Android hit-tests in code ([hitTestMarkers]) and keeps images tight.
 */
class PinRenderer(
    private val measurer: TextMeasurer,
    private val density: Density,
    private val c: PinColors,
    private val touchPadding: Boolean = true,
    private val fonts: VsFonts = VsFonts(FontFamily.Default, FontFamily.Default)
) {
    private val cache = HashMap<String, ImageBitmap>()

    fun image(spec: MarkerSpec): ImageBitmap {
        cache[spec.imageKey]?.let { return it }
        if (cache.size > 600) cache.clear()
        val img = when (spec.kind) {
            MarkerKind.PILL -> pill(spec)
            MarkerKind.DOT -> dot(atm = false, closed = spec.closed)
            MarkerKind.ATM -> if (spec.count > 1) atmCluster(spec.count, spec.selected) else dot(atm = true, closed = false, selected = spec.selected)
        }
        cache[spec.imageKey] = img
        return img
    }

    private fun draw(w: Int, h: Int, block: DrawScope.() -> Unit): ImageBitmap {
        val img = ImageBitmap(w, h)
        CanvasDrawScope().draw(density, LayoutDirection.Ltr, Canvas(img), Size(w.toFloat(), h.toFloat()), block)
        return img
    }

    private fun pad(size: Float): Float = if (touchPadding) max(size, 48 * density.density) else size

    private fun pill(s: MarkerSpec): ImageBitmap {
        val d = density.density
        // Redesign: white pill + hairline; the best pin is the ONE teal element; selected = ink fill; closed = muted tile.
        val fill = when {
            s.selected -> c.ink
            s.style == MapPinStyle.GOOD -> c.accent
            s.style == MapPinStyle.CLOSED -> c.tile
            else -> c.bg
        }
        val strong = when {
            s.selected -> c.bg
            s.style == MapPinStyle.GOOD -> c.onAccent
            s.style == MapPinStyle.CLOSED -> c.inkSoft
            else -> c.ink
        }
        val softColor = when {
            s.selected -> c.bg.copy(alpha = 0.78f)
            s.style == MapPinStyle.GOOD -> c.onAccent.copy(alpha = 0.82f)
            else -> c.inkSoft
        }
        val outline = if (s.style == MapPinStyle.GOOD || s.selected) fill else c.line

        val big = s.selected
        // Two parts on one line: label (bank, regular) + value (rate, display face semibold). Single-part pins use the strong style.
        val labelText = if (s.sub != null) s.text else null
        val valueText = s.sub ?: s.text
        val valueStyle = TextStyle(
            fontFamily = fonts.display, fontSize = (if (big) 16 else 15).sp, fontWeight = FontWeight.SemiBold,
            fontFeatureSettings = "tnum", color = strong
        )
        val labelStyle = TextStyle(fontFamily = fonts.body, fontSize = (if (big) 13 else 12).sp, fontWeight = FontWeight.Normal, color = softColor)
        val label = labelText?.let { measurer.measure(it, labelStyle) }
        val value = measurer.measure(valueText, valueStyle)
        // Branches hidden behind this pill: small grey "×N" after the value (teal is reserved for the best pin).
        val count = if (s.more > 0) measurer.measure("×${s.more + 1}", TextStyle(fontFamily = fonts.body, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = softColor)) else null

        val padL = (if (big) 12 else 10) * d
        val padR = (if (big) 14 else 12) * d
        val gap = 6 * d
        val pillH = (if (big) 38 else 34) * d
        val pillW = padL + padR + value.size.width + (label?.let { it.size.width + gap } ?: 0f) + (count?.let { it.size.width + 5 * d } ?: 0f)
        val tipH = if (s.tip) 6 * d else 0f
        val shadow = 8 * d
        val contentW = pillW + 2 * shadow
        val contentH = pillH + tipH + 2 * shadow
        val bw = pad(contentW).toInt() + 1
        val bh = pad(contentH).toInt() + 1

        return draw(bw, bh) {
            val left = (bw - pillW) / 2f
            // Bottom of the tip sits on the image's bottom edge (minus shadow room) so the anchor is exact.
            val bottom = (if (s.tip) bh - shadow - tipH else (bh + pillH) / 2f)
            val top = bottom - pillH
            val r = CornerRadius(pillH / 2f)
            // Soft long shadow: widening translucent layers, dropped downwards.
            for (i in 4 downTo 1) {
                val g = i * 2.5f * d
                drawRoundRect(
                    Color.Black.copy(alpha = 0.028f), Offset(left - g / 2, top - g / 2 + 2.5f * d + g / 2),
                    Size(pillW + g, pillH + g), CornerRadius(pillH / 2f + g / 2)
                )
            }
            if (s.tip) {
                val x0 = bw / 2f
                val tri = Path().apply {
                    moveTo(x0 - 6 * d, bottom - 1 * d)
                    lineTo(x0, bottom + tipH)
                    lineTo(x0 + 6 * d, bottom - 1 * d)
                    close()
                }
                drawPath(tri, fill)
                if (outline != fill) {
                    val edge = Path().apply {
                        moveTo(x0 - 6 * d, bottom - 1 * d)
                        lineTo(x0, bottom + tipH)
                        lineTo(x0 + 6 * d, bottom - 1 * d)
                    }
                    drawPath(edge, outline, style = Stroke(1 * d))
                }
            }
            drawRoundRect(fill, Offset(left, top), Size(pillW, pillH), r)
            if (outline != fill) drawRoundRect(outline, Offset(left, top), Size(pillW, pillH), r, style = Stroke(1 * d))
            var x = left + padL
            if (label != null) {
                drawText(label, topLeft = Offset(x, (top + bottom) / 2f - label.size.height / 2f))
                x += label.size.width + gap
            }
            drawText(value, topLeft = Offset(x, (top + bottom) / 2f - value.size.height / 2f))
            if (count != null) drawText(count, topLeft = Offset(x + value.size.width + 5 * d, (top + bottom) / 2f - count.size.height / 2f + 1 * d))
        }
    }

    /** Small neutral marker: filled dot = branch without a rate, ring = ATM (ink ring when selected). */
    private fun dot(atm: Boolean, closed: Boolean, selected: Boolean = false): ImageBitmap {
        val d = density.density
        val size = pad((if (selected) 22 else 16) * d).toInt()
        return draw(size, size) {
            val cx = Offset(size / 2f, size / 2f)
            if (atm) {
                val r = (if (selected) 8 else 6) * d
                drawCircle(c.bg, r, cx)
                drawCircle(if (selected) c.ink else c.inkSoft, r, cx, style = Stroke((if (selected) 3 else 2) * d))
            } else {
                drawCircle(c.bg, 6.5f * d, cx)
                drawCircle(if (closed) c.line else c.inkSoft, 5 * d, cx)
            }
        }
    }

    /** Several ATMs in one grid cell: a ring like a single ATM, grown to hold their count. */
    private fun atmCluster(n: Int, selected: Boolean = false): ImageBitmap {
        val d = density.density
        val text = measurer.measure(
            if (n > 999) "999+" else n.toString(),
            TextStyle(fontFamily = fonts.body, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = c.ink)
        )
        val diameter = max(26 * d, text.size.width + 12 * d)
        val size = pad(diameter + 2 * d).toInt()
        return draw(size, size) {
            val cx = Offset(size / 2f, size / 2f)
            drawCircle(c.bg, diameter / 2f, cx)
            drawCircle(if (selected) c.ink else c.inkSoft, diameter / 2f - 1 * d, cx, style = Stroke((if (selected) 3 else 2) * d))
            drawText(text, topLeft = Offset(cx.x - text.size.width / 2f, cx.y - text.size.height / 2f))
        }
    }

    /** The user's position: teal dot, white border, soft halo. */
    fun locationDot(): ImageBitmap {
        val d = density.density
        val size = (36 * d).toInt()
        return draw(size, size) {
            val cx = Offset(size / 2f, size / 2f)
            drawCircle(c.accent.copy(alpha = 0.14f), 18 * d, cx)
            drawCircle(Color.White, 8 * d, cx)
            drawCircle(c.accent, 5 * d, cx)
        }
    }
}

@Composable
fun rememberPinRenderer(touchPadding: Boolean = true): PinRenderer {
    val measurer = rememberTextMeasurer(cacheSize = 64)
    val density = LocalDensity.current
    val colors = PinColors(VsEmerald, Color.White, VsInk, VsInkSoft, VsHair, VsCard, VsTile)
    val fonts = LocalVsFonts.current
    return remember(measurer, density, colors.accent, colors.ink, colors.bg, touchPadding, fonts) {
        PinRenderer(measurer, density, colors, touchPadding, fonts)
    }
}

/* ---------- platform map view ---------- */

/** Camera commands the shared screen sends to the platform map. */
interface MapController {
    fun animateTo(lat: Double, lng: Double, zoom: Double? = null)
    fun fitBounds(north: Double, east: Double, south: Double, west: Double, paddingDp: Int, animate: Boolean)
    /** The map's own idea of the user's position (may be fresher than [lastKnownLocation]). */
    fun myLocation(): Pair<Double, Double>?
}

/**
 * The map itself: MapLibre on Android, MapKit on iOS. Gets the filtered pins; does viewport culling, projection and
 * drawing (via [buildMarkerSpecs] + [PinRenderer]). Cluster taps zoom in; pin taps go to [onPinTap].
 */
@Composable
expect fun BankMapView(
    modifier: Modifier,
    darkMode: Boolean,
    pins: List<MapPin>,
    selectedId: String?,
    labelMode: MapLabel,
    sell: Boolean,
    best: Double?,
    showMyLocation: Boolean,
    active: Boolean,
    onPinTap: (MapPin) -> Unit,
    /** A cluster that zooming cannot split: its pins, to choose one. */
    onGroupTap: (List<MapPin>) -> Unit,
    onController: (MapController) -> Unit,
    onTileFailure: (Boolean) -> Unit
)
