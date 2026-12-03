import * as cheerio from "cheerio";
import express from "express";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fetchOfficialBranches, weekdaysOnly, WEEKEND_FROM_WEEKLY_LIST_ONLY } from "./officialBranches.js";
import { fetchOfficialAtms } from "./officialAtms.js";
import { mergeAtms } from "./atmMerge.js";
import { once } from "./once.js";

// DATA_DIR may point elsewhere (the static-site builder keeps state in a temp dir); static datasets stay in the repo.
const REPO_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const DATA_DIR = process.env.DATA_DIR || REPO_DATA_DIR;

// Loads a pre-scraped static JSON dataset (bank.uz branches/ATMs), or null if absent.
async function loadStatic(file) {
  try {
    return JSON.parse(await readFile(join(REPO_DATA_DIR, file), "utf8"));
  } catch {
    return null;
  }
}

const PORT = Number(process.env.PORT || 8080);
// A single bank.uz currency page contains tabs for every currency (#best_USD, #best_EUR, #best_RUB ...).
const BANK_UZ_PAGE = "https://bank.uz/uz/currency/dollar-ssha-uz-aqsh-dollari";
const CBU_ALL_URL = "https://cbu.uz/uz/arkhiv-kursov-valyut/json/";
const cbuByDateUrl = (cur, date) => `https://cbu.uz/uz/arkhiv-kursov-valyut/json/${cur}/${date}/`;
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 15 * 60 * 1000);
const ATM_CACHE_TTL_MS = Number(process.env.ATM_CACHE_TTL_MS || 24 * 60 * 60 * 1000);
const HISTORY_TTL_MS = Number(process.env.HISTORY_TTL_MS || 12 * 60 * 60 * 1000);
// How far back history goes and how finely it is sampled per age band.
const HISTORY_START = process.env.HISTORY_START || "2009-01-01";
const RECENT_DAILY_DAYS = Number(process.env.RECENT_DAILY_DAYS || 60); // last 60 days: daily
const WEEKLY_UNTIL_DAYS = Number(process.env.WEEKLY_UNTIL_DAYS || 730); // up to 2y: weekly
const BIWEEKLY_UNTIL_DAYS = Number(process.env.BIWEEKLY_UNTIL_DAYS || 1830); // up to 5y: every 2 weeks; older: monthly
// Past CBU rates never change: keep them on disk so a restart only fetches what is missing.
const HISTORY_DISK_FRESH_DAYS = 7; // re-fetch the last week (late corrections), trust older stored values
const OVERPASS_URL = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
// Yandex Places (organization search) API — set YANDEX_PLACES_KEY to get full branch coverage.
const YANDEX_PLACES_KEY = process.env.YANDEX_PLACES_KEY || "";
const YANDEX_PLACES_URL = "https://search-maps.yandex.ru/v1/";
// Tashkent center (lon,lat) and span (dlon,dlat) for the Yandex search window.
const TASHKENT_LL = "69.2797,41.3111";
const TASHKENT_SPN = "0.60,0.48";
// Tashkent bounding box (south, west, north, east).
const TASHKENT_BBOX = "41.15,69.10,41.40,69.40";

const SUPPORTED = ["USD", "EUR", "RUB"];
// Bank rates only (no CBU history or analytics): bank.uz publishes these for fewer banks, the site lists them per currency.
const EXTRA_RATES = ["GBP", "KZT", "CHF", "JPY", "CNY"];
// bank.uz has no comparison tab for these; each bank's own page lists them, so they are collected bank by bank.
// (Checked 21.11.2026 across all 29 banks: no bank quotes any other currency, e.g. TRY, AED or KRW.)
const PER_BANK_RATES = ["CHF", "JPY", "CNY"];

const app = express();
// Per-currency caches, keyed by currency code.
const ratesCache = new Map();
const historyCache = new Map();
let cbuAllCache = null; // { cachedAt, map: { USD: {...}, ... } }
let bankPageCache = null; // { cachedAt, html }
let perBankCache = null; // { cachedAt, rows: [{ bank, sourceUrl, code, buy, sell }] }
let cachedAtms = null;
let cachedBranches = null;

// Approximate Tashkent head-office / main currency branch coordinates per bank.
// Keyed by normalizeBankName(bank). Used by the app to open Google Maps navigation.
const BANK_BRANCHES = {
  "kapitalbank": { address: "Toshkent, Nukus ko'chasi 88A", lat: 41.2869, lng: 69.2406 },
  "asia alliance bank": { address: "Toshkent, Mahtumquli ko'chasi 2A", lat: 41.3111, lng: 69.2797 },
  "hamkorbank": { address: "Toshkent, Shahrisabz ko'chasi 1", lat: 41.3056, lng: 69.2869 },
  "ipoteka bank": { address: "Toshkent, Shahrisabz ko'chasi 30", lat: 41.3122, lng: 69.2850 },
  "ozbekiston milliy banki": { address: "Toshkent, Amir Temur shoh ko'chasi 101", lat: 41.3306, lng: 69.2847 },
  "agrobank": { address: "Toshkent, Mukimiy ko'chasi 43", lat: 41.2808, lng: 69.2211 },
  "anorbank": { address: "Toshkent, Afrosiyob ko'chasi 4B", lat: 41.3049, lng: 69.2699 },
  "mkbank": { address: "Toshkent, Nukus ko'chasi 3", lat: 41.2946, lng: 69.2417 },
  "hayot bank": { address: "Toshkent, Shota Rustaveli ko'chasi 1", lat: 41.2883, lng: 69.2436 },
  "ozsanoatqurilishbank": { address: "Toshkent, Shahrisabz tor ko'chasi 3", lat: 41.3127, lng: 69.2887 },
  "turon bank": { address: "Toshkent, Osiyo ko'chasi 36", lat: 41.3284, lng: 69.2881 },
  "xalq banki": { address: "Toshkent, Kichik halqa yo'li 3", lat: 41.2733, lng: 69.2056 },
  "aloqabank": { address: "Toshkent, Amir Temur shoh ko'chasi 4", lat: 41.3167, lng: 69.2794 },
  "openbank": { address: "Toshkent, Islom Karimov ko'chasi 1", lat: 41.3039, lng: 69.2688 },
  "trastbank": { address: "Toshkent, Istiqbol ko'chasi 17", lat: 41.3102, lng: 69.2778 },
  "ipak yuli bank": { address: "Toshkent, Abdulla Qodiriy ko'chasi 1", lat: 41.3333, lng: 69.2878 },
  "orient finans bank": { address: "Toshkent, Shahrisabz ko'chasi 25", lat: 41.3119, lng: 69.2842 },
  "octobank": { address: "Toshkent, Muqimiy ko'chasi 178", lat: 41.2783, lng: 69.2039 },
  "universal bank": { address: "Toshkent, Bobur ko'chasi 1", lat: 41.2978, lng: 69.2631 },
  "garant bank": { address: "Toshkent, Afrosiyob ko'chasi 12", lat: 41.3056, lng: 69.2711 },
  "tenge bank": { address: "Toshkent, Sharof Rashidov ko'chasi 24", lat: 41.3194, lng: 69.2611 },
  "infinbank": { address: "Toshkent, Bobur ko'chasi 51", lat: 41.2961, lng: 69.2658 },
  "poytaxt bank": { address: "Toshkent, Olmazor ko'chasi 171", lat: 41.3419, lng: 69.2439 },
  "ziraat bank": { address: "Toshkent, Afrosiyob ko'chasi 1B", lat: 41.3044, lng: 69.2694 },
  "kdb bank uzbekiston": { address: "Toshkent, Amir Temur shoh ko'chasi 107B", lat: 41.3353, lng: 69.2858 },
  "brb": { address: "Toshkent, Chilonzor ko'chasi 2", lat: 41.2856, lng: 69.2039 },
  "asakabank": { address: "Toshkent, Nukus ko'chasi 67", lat: 41.2889, lng: 69.2422 }
};

function normalizeCurrency(raw) {
  const cur = String(raw || "").toUpperCase();
  return SUPPORTED.includes(cur) || EXTRA_RATES.includes(cur) ? cur : null;
}

app.get("/health", (_request, response) => {
  response.json({ ok: true, currencies: SUPPORTED });
});

// Backwards-compatible alias for the original USD-only endpoint.
app.get("/api/rates/usd", (request, response) => handleRates("USD", response));
app.get("/api/rates/:cur", (request, response) => {
  const cur = normalizeCurrency(request.params.cur);
  if (!cur) return response.status(404).json({ error: "unsupported_currency", supported: SUPPORTED });
  return handleRates(cur, response);
});

async function handleRates(cur, response) {
  try {
    const payload = await getRatesPayload(cur);
    response.json(payload);
  } catch (error) {
    const cached = ratesCache.get(cur);
    if (cached) {
      response.json(cached.payload);
      return;
    }
    response.status(502).json({
      error: "rates_unavailable",
      message: error instanceof Error ? error.message : "Unknown upstream error"
    });
  }
}

app.get("/api/history/:cur", async (request, response) => {
  const cur = normalizeCurrency(request.params.cur);
  if (!cur) return response.status(404).json({ error: "unsupported_currency", supported: SUPPORTED });
  try {
    const points = await getHistory(cur);
    response.json({ currency: cur, updatedAt: new Date().toISOString(), points });
  } catch (error) {
    const cached = historyCache.get(cur);
    if (cached) return response.json({ currency: cur, updatedAt: new Date(cached.cachedAt).toISOString(), points: cached.points });
    response.status(502).json({ error: "history_unavailable", message: error instanceof Error ? error.message : "Unknown error" });
  }
});

app.get("/api/analytics/:cur", async (request, response) => {
  const cur = normalizeCurrency(request.params.cur);
  if (!cur) return response.status(404).json({ error: "unsupported_currency", supported: SUPPORTED });
  try {
    const points = await getHistory(cur);
    response.json(computeAnalytics(cur, points));
  } catch (error) {
    response.status(502).json({ error: "analytics_unavailable", message: error instanceof Error ? error.message : "Unknown error" });
  }
});

app.get("/api/branches", async (_request, response) => {
  try {
    const branches = await getBranches();
    response.json({ updatedAt: new Date().toISOString(), count: branches.length, branches });
  } catch (error) {
    if (cachedBranches) {
      response.json({ updatedAt: new Date(cachedBranches.cachedAt).toISOString(), count: cachedBranches.branches.length, branches: cachedBranches.branches });
      return;
    }
    response.status(502).json({ error: "branches_unavailable", message: error instanceof Error ? error.message : "Unknown error" });
  }
});

app.get("/api/branches/yandex", async (_request, response) => {
  try {
    response.json(await getYandexBranchDataset());
  } catch (error) {
    response.status(503).json({ error: "yandex_branches_unavailable", message: error instanceof Error ? error.message : "Unknown error" });
  }
});

export async function getYandexBranchDataset() {
  const dataset = JSON.parse(await readFile(join(DATA_DIR, "yandex-branches.json"), "utf8"));
  if (!dataset.expiresAt || Date.parse(dataset.expiresAt) <= Date.now()) throw new Error("Yandex branch cache is expired");
  return dataset;
}

/** All ~75 CBU currencies (official rate per Nominal units), with names in uz / uz-Cyrillic / ru / en. */
let cbuFullCache = null;
async function getCbuFull() {
  if (!cbuFullCache || Date.now() - cbuFullCache.cachedAt > CACHE_TTL_MS) {
    const data = await fetchJson(CBU_ALL_URL);
    const num = (v) => parseFloat(String(v ?? "0").replace(",", "."));
    const list = (Array.isArray(data) ? data : []).map((r) => ({
      code: r.Ccy,
      nominal: Number(r.Nominal) || 1,
      rate: num(r.Rate),
      diff: num(r.Diff),
      date: r.Date ?? null,
      names: { uz: r.CcyNm_UZ, uzc: r.CcyNm_UZC, ru: r.CcyNm_RU, en: r.CcyNm_EN }
    })).filter((r) => r.code && Number.isFinite(r.rate) && r.rate > 0);
    cbuFullCache = { cachedAt: Date.now(), body: { updatedAt: new Date().toISOString(), currencies: list } };
  }
  return cbuFullCache.body;
}
app.get("/api/cbu/all", async (_request, response) => {
  try {
    response.json(await getCbuFull());
  } catch (error) {
    if (cbuFullCache) return response.json(cbuFullCache.body);
    response.status(502).json({ error: "cbu_unavailable", message: error instanceof Error ? error.message : "Unknown upstream error" });
  }
});

/** Per-bank daily history collected by this server: ?days=30 (default 30, max 365). */
app.get("/api/bank-history/:cur", async (request, response) => {
  const cur = String(request.params.cur || "").toUpperCase();
  if (!SUPPORTED.includes(cur)) {
    response.status(400).json({ error: "unsupported_currency" });
    return;
  }
  const days = Math.min(365, Math.max(1, Number(request.query.days) || 30));
  const data = await loadBankHistory(cur);
  const from = localDate(Date.now() - days * 24 * 60 * 60 * 1000);
  const out = Object.fromEntries(Object.entries(data).filter(([d]) => d >= from).sort(([a], [b]) => (a < b ? -1 : 1)));
  response.json({ currency: cur, days: out });
});

/** CBU gold bar prices: archived snapshots since late 2020, then one point per day collected by this server. */
app.get("/api/gold/history", async (_request, response) => {
  try {
    const hist = await readGoldHistory();
    const points = Object.entries(hist).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, bars]) => ({ date, bars }));
    response.json({ points });
  } catch {
    response.json({ points: [] });
  }
});

app.get("/api/gold", async (_request, response) => {
  try {
    response.json(await getGold());
  } catch (error) {
    if (goldCache) {
      response.json(goldCache.data);
      return;
    }
    response.status(502).json({ error: "gold_unavailable", message: error instanceof Error ? error.message : "Unknown upstream error" });
  }
});

/** Card top-up fees at each bank's own ATMs, by bank (data/atm-cashin-fees.json): { own, other, level, date } in percent. */
async function atmFees() {
  const banks = (await loadStatic("atm-cashin-fees.json"))?.banks || {};
  return Object.fromEntries(Object.entries(banks).map(([bank, f]) => [bank, { own: f.own, other: f.other, level: f.level, date: f.date }]));
}

app.get("/api/atms", async (_request, response) => {
  const fees = await atmFees();
  try {
    const atms = await getAtms();
    response.json({ updatedAt: new Date().toISOString(), count: atms.length, atms, fees });
  } catch (error) {
    if (cachedAtms) {
      response.json({ updatedAt: new Date(cachedAtms.cachedAt).toISOString(), count: cachedAtms.atms.length, atms: cachedAtms.atms, fees });
      return;
    }
    response.status(502).json({
      error: "atms_unavailable",
      message: error instanceof Error ? error.message : "Unknown upstream error"
    });
  }
});

// Started directly (node src/server.js): serve over HTTP. Imported (src/build.js): only the functions are used.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) app.listen(PORT, () => {
  console.log(`ValyutaStat backend listening on http://localhost:${PORT}`);
  // Warm caches at boot so client requests always hit ready payloads.
  refreshAllRates();
  setInterval(refreshAllRates, CACHE_TTL_MS).unref();
  // Gold: refresh every 3 h so the daily gold history has no gaps even when nobody opens the app.
  getGold({ force: true }).catch((e) => console.error("Gold warm failed:", e.message));
  setInterval(() => getGold({ force: true }).catch(() => {}), 3 * 60 * 60 * 1000).unref();
  // Warm every currency one after another (cold start fetches years of CBU data; disk cache makes later starts fast).
  (async () => {
    for (const cur of SUPPORTED) {
      await getHistory(cur)
        .then((p) => console.log(`${cur} history warmed: ${p.length} points`))
        .catch((e) => console.error(`${cur} history warm failed:`, e.message));
    }
  })();
  getAtms().then((a) => console.log(`ATM cache warmed: ${a.length}`)).catch((e) => console.error("ATM warm failed:", e.message));
  getBranches().then((b) => console.log(`Branch cache warmed: ${b.length}`)).catch((e) => console.error("Branch warm failed:", e.message));
  setInterval(() => getAtms({ force: true }).catch(() => {}), ATM_CACHE_TTL_MS).unref();
  setInterval(() => getBranches({ force: true }).catch(() => {}), ATM_CACHE_TTL_MS).unref();
});

async function refreshAllRates() {
  for (const cur of SUPPORTED) {
    try {
      await getRatesPayload(cur, { force: true });
    } catch (error) {
      console.error(`${cur} refresh failed:`, error instanceof Error ? error.message : error);
    }
  }
  console.log(`Rates refreshed at ${new Date().toISOString()}`);
}

/* ---------- rates ---------- */

async function getRatesPayload(cur, { force = false } = {}) {
  const cached = ratesCache.get(cur);
  if (!force && cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.payload;
  }

  const [cbuMap, commercialResult] = await Promise.all([
    getCbuCurrent(),
    fetchCommercialRates(cur).catch((error) => {
      console.error(`Commercial ${cur} rates failed:`, error.message);
      return [];
    })
  ]);

  const payload = buildRatesPayload(cur, cbuMap, commercialResult, BANK_UZ_PAGE);
  ratesCache.set(cur, { cachedAt: Date.now(), payload });
  await recordBankHistory(cur, payload.banks).catch((e) => console.error(`Bank history (${cur}):`, e.message));
  return payload;
}

/**
 * The rates file for one currency from bank rows ({ bank, buy, sell, sourceUrl }), whatever their source: bank.uz, or
 * the banks' own websites when bank.uz is down (src/bankSites.js, source = "bank-sites").
 */
function buildRatesPayload(cur, cbuMap, rows, commercialSource, source = "bank.uz") {
  // Drop scraping artifacts: bank.uz occasionally returns a rate with a missing
  // digit (e.g. 1155 instead of 11550). Reject values far from the official rate.
  const cbuRate = cbuMap[cur]?.rate;
  const commercialRates = sanitizeRates(
    rows.map((r) => ({ ...r, spread: r.buy != null && r.sell != null ? r.sell - r.buy : null, branch: r.branch ?? BANK_BRANCHES[normalizeBankName(r.bank)] ?? null })),
    cbuRate
  ).sort((left, right) => (right.buy ?? -Infinity) - (left.buy ?? -Infinity) || (left.sell ?? Infinity) - (right.sell ?? Infinity));

  const bestBuy = commercialRates
    .filter((rate) => Number.isFinite(rate.buy))
    .sort((left, right) => right.buy - left.buy)[0] ?? null;
  const bestSell = commercialRates
    .filter((rate) => Number.isFinite(rate.sell))
    .sort((left, right) => left.sell - right.sell)[0] ?? null;

  return {
    currency: cur,
    updatedAt: new Date().toISOString(),
    source,
    sources: { cbu: CBU_ALL_URL, commercialBanks: commercialSource },
    cbu: cbuMap[cur] ?? null,
    bestBuy,
    bestSell,
    banks: commercialRates
  };
}

/* ---------- bank rate history (collected by this server; starts empty) ---------- */

// Tashkent local date (UTC+5) so a "day" matches what users see.
const localDate = (ms = Date.now()) => new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const bankHistoryFile = (cur) => join(DATA_DIR, `bank-history-${cur}.json`);
const bankHistoryMem = new Map();

async function loadBankHistory(cur) {
  if (bankHistoryMem.has(cur)) return bankHistoryMem.get(cur);
  let data = {};
  try {
    data = JSON.parse(await readFile(bankHistoryFile(cur), "utf8"));
  } catch {
    data = {};
  }
  bankHistoryMem.set(cur, data);
  return data;
}

/**
 * Per day and bank: first/latest quote plus timestamped refresh samples for later analysis.
 * { "2026-10-17": { "Infinbank": { first: [buy, sell], last: [buy, sell], at: "12:31", samples: [{ at, buy, sell }] } } }
 * [source] marks samples that did not come from bank.uz: "sites" = the banks' own websites (build.js fallback), which
 * can differ from bank.uz by a few so'm, so an analysis can tell them apart.
 */
async function recordBankHistory(cur, banks, { source } = {}) {
  if (!banks.length) return;
  const data = await loadBankHistory(cur);
  const day = localDate();
  const time = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(11, 16);
  const today = (data[day] ||= {});
  for (const b of banks) {
    const pair = [Number.isFinite(b.buy) ? b.buy : null, Number.isFinite(b.sell) ? b.sell : null];
    const entry = (today[b.bank] ||= { first: pair, last: pair, at: time, samples: [] });
    entry.samples ||= [];
    const sample = { at: time, buy: pair[0], sell: pair[1], ...(source ? { src: source } : {}) };
    const previous = entry.samples[entry.samples.length - 1];
    if (!previous || previous.at !== time) entry.samples.push(sample);
    entry.last = pair;
    entry.at = time;
  }
  await writeFile(bankHistoryFile(cur), JSON.stringify(data));
}

/* ---------- gold history (collected daily by this server) ---------- */

const goldHistoryFile = join(DATA_DIR, "gold-history.json");
// Older CBU bar prices recovered once from Internet Archive snapshots (scripts/backfill-gold-wayback.mjs). Read-only,
// shipped with the repo: days we collected ourselves always win over it.
const goldArchiveFile = join(REPO_DATA_DIR, "gold-history-archive.json");

async function readGoldHistory() {
  let hist = {}, archive = {};
  try { hist = JSON.parse(await readFile(goldHistoryFile, "utf8")); } catch { hist = {}; }
  try { archive = JSON.parse(await readFile(goldArchiveFile, "utf8")); } catch { archive = {}; }
  return { ...archive, ...hist };
}

async function recordGoldHistory(data) {
  // Writing the merged map also seeds the deployed state (_state/gold-history.json) with the archive on the next build.
  const hist = await readGoldHistory();
  // Key by the CBU's own price date when given (dd.mm.yyyy -> yyyy-mm-dd), else today.
  const m = (data.date || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  const day = m ? `${m[3]}-${m[2]}-${m[1]}` : localDate();
  hist[day] = Object.fromEntries(data.bars.map((b) => [String(b.grams), { sell: b.sell, buyback: b.buyback }]));
  await writeFile(goldHistoryFile, JSON.stringify(hist));
  return hist;
}

function sanitizeRates(rates, cbuRate) {
  if (!Number.isFinite(cbuRate)) return rates;
  const lo = cbuRate * 0.5;
  const hi = cbuRate * 1.5;
  const inBand = (v) => Number.isFinite(v) && v >= lo && v <= hi;

  return rates
    .map((r) => {
      const buy = inBand(r.buy) ? r.buy : null;
      const sell = inBand(r.sell) ? r.sell : null;
      return {
        ...r,
        buy,
        sell,
        spread: buy != null && sell != null ? sell - buy : null
      };
    })
    .filter((r) => r.buy != null || r.sell != null);
}

async function getCbuCurrent() {
  if (cbuAllCache && Date.now() - cbuAllCache.cachedAt < CACHE_TTL_MS) {
    return cbuAllCache.map;
  }
  const data = await fetchJson(CBU_ALL_URL);
  const map = {};
  for (const row of Array.isArray(data) ? data : []) {
    if (!SUPPORTED.includes(row.Ccy) && !EXTRA_RATES.includes(row.Ccy)) continue;
    map[row.Ccy] = {
      code: row.Ccy,
      rate: parseFloat(String(row.Rate).replace(",", ".")),
      diff: parseFloat(String(row.Diff ?? "0").replace(",", ".")),
      date: row.Date ?? null
    };
  }
  cbuAllCache = { cachedAt: Date.now(), map };
  return map;
}

async function getBankPage() {
  if (bankPageCache && Date.now() - bankPageCache.cachedAt < CACHE_TTL_MS) {
    return bankPageCache.html;
  }
  const html = await fetchText(BANK_UZ_PAGE);
  bankPageCache = { cachedAt: Date.now(), html };
  return html;
}

async function fetchCommercialRates(cur) {
  if (PER_BANK_RATES.includes(cur)) return fetchPerBankRates(cur);
  const html = await getBankPage();
  const $ = cheerio.load(html);
  const tab = $(`#best_${cur}`);

  if (!tab.length) {
    throw new Error(`Bank.uz ${cur} rates tab was not found`);
  }

  const byBank = new Map();
  parseRateColumn($, tab.find(".bc-inner-block-left").first(), "buy", byBank);
  parseRateColumn($, tab.find(".bc-inner-blocks-right").first(), "sell", byBank);

  const rates = [...byBank.values()]
    .filter((rate) => Number.isFinite(rate.buy) || Number.isFinite(rate.sell))
    .map((rate) => ({
      bank: rate.bank,
      buy: Number.isFinite(rate.buy) ? rate.buy : null,
      sell: Number.isFinite(rate.sell) ? rate.sell : null,
      spread: Number.isFinite(rate.buy) && Number.isFinite(rate.sell) ? rate.sell - rate.buy : null,
      sourceUrl: rate.sourceUrl,
      branch: BANK_BRANCHES[normalizeBankName(rate.bank)] ?? null
    }))
    .sort((left, right) => {
      const leftBuy = left.buy ?? Number.NEGATIVE_INFINITY;
      const rightBuy = right.buy ?? Number.NEGATIVE_INFINITY;
      return rightBuy - leftBuy || (left.sell ?? 999999) - (right.sell ?? 999999);
    });

  if (!rates.length) {
    throw new Error(`Bank.uz ${cur} rates could not be parsed`);
  }

  return rates;
}

// Every bank's page on bank.uz ("/uz/currency/bank/<slug>") has a table of all currencies it trades:
// rows of Kod / Birlik / Valyuta / Sotib olish / Sotish / Yangilanish vaqti. 0 or "-" means the bank does not trade it.
async function getPerBankRows() {
  if (perBankCache && Date.now() - perBankCache.cachedAt < CACHE_TTL_MS) return perBankCache.rows;
  const $main = cheerio.load(await getBankPage());
  const banks = new Map(); // slug -> display name (as on the comparison page, so names match the other currencies)
  $main('a[href*="/currency/bank/"]').each((_i, a) => {
    const href = $main(a).attr("href") ?? "";
    const slug = href.split("/currency/bank/")[1]?.split(/[?#/]/)[0];
    const name = cleanText($main(a).find(".medium-text").first().text() || $main(a).text());
    if (slug && name && !banks.has(slug)) banks.set(slug, name);
  });
  if (!banks.size) throw new Error("Bank.uz bank list was not found");

  const rows = [];
  const slugs = [...banks.keys()];
  // A few at a time: ~30 pages per build, gentle on bank.uz.
  for (let i = 0; i < slugs.length; i += 4) {
    await Promise.all(slugs.slice(i, i + 4).map(async (slug) => {
      const url = new URL(`/uz/currency/bank/${slug}`, BANK_UZ_PAGE).toString();
      try {
        const $ = cheerio.load(await fetchText(url));
        $(".row").each((_j, row) => {
          const cols = $(row).children();
          const code = cleanText(cols.first().find("a .medium-text").first().text());
          if (!/^[A-Z]{3}$/.test(code)) return;
          const valueOf = (label) => {
            const col = cols.filter((_k, c) => cleanText($(c).find(".medium-text").first().text()) === label).first();
            const v = parseAmount(col.find(".medium-text").last().text());
            return Number.isFinite(v) && v > 0 ? v : null;
          };
          const buy = valueOf("Sotib olish");
          const sell = valueOf("Sotish");
          if (buy != null || sell != null) rows.push({ bank: banks.get(slug), sourceUrl: url, code, buy, sell });
        });
      } catch (error) {
        console.error(`Bank page ${slug} failed:`, error.message);
      }
    }));
  }
  if (!rows.length) throw new Error("Bank.uz bank pages could not be parsed");
  perBankCache = { cachedAt: Date.now(), rows };
  return rows;
}

async function fetchPerBankRates(cur) {
  const rows = (await getPerBankRows()).filter((r) => r.code === cur);
  return rows
    .map((r) => ({
      bank: r.bank,
      buy: r.buy,
      sell: r.sell,
      spread: r.buy != null && r.sell != null ? r.sell - r.buy : null,
      sourceUrl: r.sourceUrl,
      branch: BANK_BRANCHES[normalizeBankName(r.bank)] ?? null
    }))
    .sort((left, right) => (right.buy ?? -Infinity) - (left.buy ?? -Infinity) || (left.sell ?? Infinity) - (right.sell ?? Infinity));
}

function parseRateColumn($, column, field, byBank) {
  column.find(".bc-inner-block-left-texts").each((_index, row) => {
    const name = cleanText($(row).find("a .medium-text").first().text());
    const amount = parseAmount($(row).find(".green-date").first().text());
    const href = $(row).find("a").first().attr("href");

    if (!name || !Number.isFinite(amount)) {
      return;
    }

    const key = normalizeBankName(name);
    const current = byBank.get(key) ?? {
      bank: name,
      buy: null,
      sell: null,
      sourceUrl: href ? new URL(href, BANK_UZ_PAGE).toString() : BANK_UZ_PAGE
    };

    current[field] = amount;
    byBank.set(key, current);
  });
}

/* ---------- history ---------- */

async function getHistory(cur, { force = false } = {}) {
  const cached = historyCache.get(cur);
  if (!force && cached && Date.now() - cached.cachedAt < HISTORY_TTL_MS) {
    return cached.points;
  }

  const dates = historySampleDates();
  const stored = await loadHistoryDisk(cur);
  const freshFrom = new Date(Date.now() - HISTORY_DISK_FRESH_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const missing = dates.filter((d) => d >= freshFrom || !Number.isFinite(stored[d]));
  // Fetch in small concurrent batches to stay polite to cbu.uz.
  const BATCH = 8;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const results = await Promise.all(slice.map((date) => fetchCbuRateOn(cur, date).catch(() => null)));
    results.forEach((rate, idx) => {
      if (Number.isFinite(rate)) stored[slice[idx]] = rate;
    });
  }
  await saveHistoryDisk(cur, stored).catch((e) => console.error(`History save failed (${cur}):`, e.message));

  const points = dates.filter((d) => Number.isFinite(stored[d])).map((date) => ({ date, rate: stored[date] }));
  points.sort((a, b) => (a.date < b.date ? -1 : 1));
  historyCache.set(cur, { cachedAt: Date.now(), points });
  return points;
}

const historyFile = (cur) => join(DATA_DIR, `history-${cur}.json`);

async function loadHistoryDisk(cur) {
  try {
    return JSON.parse(await readFile(historyFile(cur), "utf8"));
  } catch {
    return {};
  }
}

async function saveHistoryDisk(cur, map) {
  await writeFile(historyFile(cur), JSON.stringify(map));
}

async function fetchCbuRateOn(cur, date) {
  const data = await fetchJson(cbuByDateUrl(cur, date));
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.Rate) return Number.NaN;
  return parseFloat(String(row.Rate).replace(",", "."));
}

// Builds a de-duplicated, oldest-first list of sample dates covering HISTORY_DAYS with
// adaptive density: daily for the recent band, then weekly, then monthly for old data.
function historySampleDates() {
  const DAY = 24 * 60 * 60 * 1000;
  const today = new Date();
  const set = new Set();
  const historyDays = Math.floor((today.getTime() - Date.parse(HISTORY_START)) / DAY);
  const add = (daysAgo) => {
    if (daysAgo < 0 || daysAgo > historyDays) return;
    set.add(new Date(today.getTime() - daysAgo * DAY).toISOString().slice(0, 10));
  };

  for (let d = 0; d < RECENT_DAILY_DAYS; d++) add(d);
  for (let d = RECENT_DAILY_DAYS; d <= WEEKLY_UNTIL_DAYS; d += 7) add(d);
  for (let d = WEEKLY_UNTIL_DAYS; d <= BIWEEKLY_UNTIL_DAYS; d += 14) add(d);
  for (let d = BIWEEKLY_UNTIL_DAYS; d <= historyDays; d += 30) add(d);
  add(historyDays);

  return [...set].sort(); // ISO strings sort chronologically
}

/* ---------- gold bars (CBU) ---------- */

const CBU_GOLD_PAGE = "https://cbu.uz/uz/banknotes-coins/gold-bars/prices/";
const GOLD_TTL_MS = Number(process.env.GOLD_TTL_MS || 60 * 60 * 1000);
let goldCache = null;

const somNumber = (text) => Number(String(text).replace(/[^0-9]/g, "")) || null;

/**
 * CBU measured gold bars: per weight, the sale price and two buy-back prices
 * (packaging intact / damaged, after expertise). Prices can change during the day.
 */
async function getGold({ force = false } = {}) {
  if (!force && goldCache && Date.now() - goldCache.cachedAt < GOLD_TTL_MS) return goldCache.data;
  const $ = cheerio.load(await fetchText(CBU_GOLD_PAGE));
  const bars = [];
  $("table tr").each((_, tr) => {
    const cells = $(tr).find("td").map((__, td) => $(td).text().trim()).get();
    if (cells.length < 4) return;
    const grams = Number((cells[0].match(/[\d.]+/) || [])[0]);
    const sell = somNumber(cells[1]);
    if (!grams || !sell) return;
    bars.push({ grams, sell, buyback: somNumber(cells[2]), buybackDamaged: somNumber(cells[3]) });
  });
  if (!bars.length) throw new Error("gold table not found");
  // "Yangilangan sana: 16 Okt 2026, 09:53" -> keep the dd.mm.yyyy that follows it, plus the time.
  const page = $.root().text().replace(/\s+/g, " ");
  const date = (page.match(/(\d{2}\.\d{2}\.\d{4})/) || [])[1] || null;
  const time = (page.match(/Yangilangan sana:[^,]*,\s*(\d{1,2}:\d{2})/) || [])[1] || null;
  const data = { source: "cbu.uz", date, time, fetchedAt: new Date().toISOString(), bars };
  goldCache = { cachedAt: Date.now(), data };
  await recordGoldHistory(data).catch((e) => console.error("Gold history:", e.message));
  return data;
}

/* ---------- analytics ---------- */

function computeAnalytics(cur, points) {
  const updatedAt = new Date().toISOString();
  if (points.length < 2) {
    return { currency: cur, updatedAt, enoughData: false };
  }

  const n = points.length;
  const current = points[n - 1].rate;
  // Rate ~7 days ago (fallback to the earliest available).
  const weekAgoPoint = points[Math.max(0, n - 8)];
  const weekAgo = weekAgoPoint.rate;
  const weekChangePct = round2(((current - weekAgo) / weekAgo) * 100);

  // Linear regression slope (rate per day) over the last up-to-14 points.
  const window = points.slice(Math.max(0, n - 14));
  const slope = linearSlope(window.map((p, i) => [i, p.rate]));
  const forecastRate = round2(current + slope * 7);
  const forecastPct = round2(((forecastRate - current) / current) * 100);

  const THRESHOLD = 0.15; // percent over a week considered significant
  let trend = "flat";
  if (forecastPct > THRESHOLD) trend = "up";
  else if (forecastPct < -THRESHOLD) trend = "down";

  // Day-of-month seasonality: average daily change within each third of the month.
  const buckets = { start: [], mid: [], end: [] };
  for (let i = 1; i < n; i++) {
    const day = Number(points[i].date.slice(8, 10));
    const change = points[i].rate - points[i - 1].rate;
    const key = day <= 10 ? "start" : day <= 20 ? "mid" : "end";
    buckets[key].push(change);
  }
  const seasonality = {
    start: round2(avg(buckets.start)),
    mid: round2(avg(buckets.mid)),
    end: round2(avg(buckets.end))
  };
  // Period where the rate historically rises the most (best time to have sold).
  const bestRisePeriod = ["start", "mid", "end"].reduce((best, k) =>
    seasonality[k] > seasonality[best] ? k : best, "start");

  // Advice: if the rate is expected to rise, sellers should wait and buyers act now.
  let sell = "now";
  let buy = "now";
  if (trend === "up") { sell = "wait"; buy = "now"; }
  else if (trend === "down") { sell = "now"; buy = "wait"; }

  return {
    currency: cur,
    updatedAt,
    enoughData: true,
    points: points.length,
    current,
    weekAgo,
    weekChangePct,
    trend,              // 'up' | 'down' | 'flat'
    forecastRate,
    forecastPct,
    seasonality,        // avg daily change (UZS) per month-third
    bestRisePeriod,     // 'start' | 'mid' | 'end'
    recommendation: { sell, buy } // 'now' | 'wait'
  };
}

function linearSlope(pairs) {
  const n = pairs.length;
  if (n < 2) return 0;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (const [x, y] of pairs) { sx += x; sy += y; sxy += x * y; sxx += x * x; }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return 0;
  return (n * sxy - sx * sy) / denom;
}

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

/* ---------- ATMs ---------- */

/* ---------- official branch lists (bank websites), refreshed daily, kept on disk ---------- */

const OFFICIAL_FILE = join(DATA_DIR, "official-branches.json");
const OFFICIAL_TTL_MS = 24 * 60 * 60 * 1000;
let officialMem = null;
const bankKey = (name) => String(name || "").toLowerCase().replace(/[^0-9a-zа-яё]/g, "");
const sameBank = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 5 && l.includes(s);
};

async function getOfficialBranches({ force = false } = {}) {
  if (!officialMem) {
    try {
      officialMem = JSON.parse(await readFile(OFFICIAL_FILE, "utf8"));
    } catch {
      officialMem = null;
    }
  }
  if (!force && officialMem && Date.now() - officialMem.fetchedAt < OFFICIAL_TTL_MS) return officialMem.branches;
  const { branches, report } = await fetchOfficialBranches();
  console.log("Official branches:", Object.entries(report).map(([b, r]) => `${b}=${r.count ?? "ERR"}`).join(", "));
  // Keep the previous list for banks whose importer failed this time.
  const okBanks = new Set(Object.entries(report).filter(([, r]) => r.count > 0).map(([b]) => b));
  const kept = (officialMem?.branches || []).filter((b) => !okBanks.has(b.bank));
  const fetchedAt = Object.values(report).some((r) => r.count != null)
    ? Date.now()
    : (officialMem?.fetchedAt || 0);
  officialMem = { fetchedAt, report, branches: [...kept, ...branches] };
  await writeFile(OFFICIAL_FILE, JSON.stringify(officialMem)).catch((e) => console.error("Official save:", e.message));
  return officialMem.branches;
}

/* ---------- official ATM lists (bank websites), refreshed with every full build, kept on disk ---------- */

const OFFICIAL_ATMS_FILE = join(DATA_DIR, "official-atms.json");
const OFFICIAL_ATMS_TTL_MS = 20 * 60 * 60 * 1000;
let officialAtmsMem = null;

async function getOfficialAtms({ force = false } = {}) {
  if (!officialAtmsMem) {
    try {
      officialAtmsMem = JSON.parse(await readFile(OFFICIAL_ATMS_FILE, "utf8"));
    } catch {
      officialAtmsMem = null;
    }
  }
  if (!force && officialAtmsMem && Date.now() - officialAtmsMem.fetchedAt < OFFICIAL_ATMS_TTL_MS) return officialAtmsMem.atms;
  const { atms, report } = await fetchOfficialAtms();
  console.log("Official ATMs:", Object.entries(report).map(([b, r]) => `${b}=${r.count ?? "ERR " + r.error}`).join(", "));
  // A bank whose importer failed this time keeps its previous list.
  const okBanks = new Set(Object.entries(report).filter(([, r]) => r.count > 0).map(([b]) => b));
  const kept = (officialAtmsMem?.atms || []).filter((a) => !okBanks.has(a.bank));
  officialAtmsMem = { fetchedAt: okBanks.size ? Date.now() : officialAtmsMem?.fetchedAt || 0, report, atms: [...kept, ...atms] };
  await writeFile(OFFICIAL_ATMS_FILE, JSON.stringify(officialAtmsMem)).catch((e) => console.error("Official ATMs save:", e.message));
  return officialAtmsMem.atms;
}

/** Official entries take precedence at the same site; distinct nearby branches remain in the dataset. */
function mergeOfficial(base, official) {
  if (!official?.length) return base;
  const byBank = new Map();
  for (const o of official) {
    const k = bankKey(o.bank);
    if (!byBank.has(k)) byBank.set(k, []);
    byBank.get(k).push(o);
  }
  const near = (a, b) => {
    const dLat = (a.lat - b.lat) * 111320;
    const dLng = (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
    return dLat * dLat + dLng * dLng < 75 * 75;
  };
  const rest = base.filter((b) => {
    const k = bankKey(b.bank);
    for (const [ok, list] of byBank) if (sameBank(ok, k) && list.some((o) => near(o, b))) return false;
    return true;
  });
  return [...rest, ...official];
}

/**
 * One rebuild at a time, and never a client waiting for it when an older list exists: a list past its age is
 * answered at once while it rebuilds behind. Only the very first call after a start waits (a cold build took 23 s).
 */
function getBranches({ force = false } = {}) {
  if (!force && cachedBranches && Date.now() - cachedBranches.cachedAt >= ATM_CACHE_TTL_MS) {
    once("branches", () => buildBranches({ force: true })).catch((error) => console.error("Branch refresh failed:", error.message));
    return Promise.resolve(cachedBranches.branches);
  }
  return once("branches", () => buildBranches({ force }));
}
async function buildBranches({ force = false } = {}) {
  if (!force && cachedBranches && Date.now() - cachedBranches.cachedAt < ATM_CACHE_TTL_MS) {
    return cachedBranches.branches;
  }

  // Prefer the pre-scraped bank.uz dataset (full coverage, offline, free), with each bank that publishes its
  // own branch list replaced by that official list (exact coordinates + opening hours).
  const staticBranches = await loadStatic("branches.json");
  if (staticBranches && staticBranches.length) {
    // Manually confirmed branches (user reports) that no official list contains.
    const manual = (await loadStatic("manual-branches.json")) || [];
    const centres = (await loadStatic("call-centres.json"))?.banks || {};
    // Points users reported as "no branch here": dropped by bank and position (within 75 m), so a fresh bank.uz
    // scrape that brings them back does not undo the removal.
    const removed = (await loadStatic("removed-branches.json")) || [];
    const combined = withoutRemoved([...mergeOfficial(staticBranches, await getOfficialBranches()), ...manual], removed);
    const merged = withBankPhones(dedupeBranches(combined), staticBranches, centres);
    // Banks whose branch pages claim weekend hours their own weekly lists contradict (officialBranches.js): whatever
    // source a point came from (a cached official list, Yandex, OSM), no weekend hours for them.
    for (const b of merged) {
      if (b.hours && [...WEEKEND_FROM_WEEKLY_LIST_ONLY].some((bank) => branchBankKey(bank) === branchBankKey(b.bank))) b.hours = weekdaysOnly(b.hours);
    }
    cachedBranches = { cachedAt: Date.now(), branches: merged };
    return merged;
  }

  // Otherwise fall back to Yandex (if keyed) or OSM.
  let branches;
  if (YANDEX_PLACES_KEY) {
    branches = await fetchYandexBranches().catch((error) => {
      console.error("Yandex branches failed, falling back to OSM:", error.message);
      return null;
    });
  }
  if (!branches || !branches.length) {
    branches = await fetchOsmBranches();
  }

  cachedBranches = { cachedAt: Date.now(), branches };
  return branches;
}

const SAME_BRANCH_M = 60;

function withoutRemoved(list, removed) {
  if (!removed.length) return list;
  return list.filter((b) => !removed.some((r) => {
    if (branchBankKey(r.bank) !== branchBankKey(b.bank)) return false;
    const m = Math.hypot((r.lat - b.lat) * 111320, (r.lng - b.lng) * 111320 * Math.cos((b.lat * Math.PI) / 180));
    return m <= 75;
  }));
}
const branchBankKey = (name) => String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// Who knows a branch's position best: a user-confirmed point, then the bank's own list, then everything else.
const sourceRank = (b) => (/^manual/i.test(b.source || "") ? 0 : b.source && !/bank\.uz|osm|yandex/i.test(b.source) ? 1 : 2);
// Same rank: keep the record with opening hours, then the one whose address is plain Latin (some official lists
// spell it in a Turkish-style transliteration, "Maxtumquli köçasi").
const branchScore = (b) => [sourceRank(b), b.hours ? 0 : 1, /[şçöğı]/i.test(b.address || "") ? 1 : 0];
const better = (a, b) => {
  const x = branchScore(a), y = branchScore(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? a : b;
  return a;
};

/**
 * One point per real branch. The sources overlap (bank.uz, each bank's own list, manual reports), so one branch can
 * arrive two or three times a few dozen metres apart under differently spelled addresses. Same bank within
 * SAME_BRANCH_M metres is treated as one branch; the best-sourced record wins and borrows the other's hours if it has none.
 */
/**
 * Branches without a number (official bank lists, manual entries) get their bank's most common bank.uz number,
 * which for most banks is the short call-centre number (e.g. 1326), so every branch on the map can be called.
 */
/**
 * One phone field ("+998(71)140-69-00, 8 (371) 244-09-69, 1296") -> Uzbek numbers in one shape, comma separated:
 * "+998 71 140-69-00, +998 71 244-09-69, 1296". Old trunk prefixes (8 / 3xx area codes) are rewritten; a trailing
 * "(342)" extension is kept; 0 800 toll-free numbers are kept; anything else that is not an Uzbek number is dropped.
 */
export function cleanPhones(raw) {
  if (!raw) return null;
  const out = [];
  for (const part of String(raw).split(/[,;\n]/)) {
    let p = part.trim();
    if (!p) continue;
    let ext = "";
    const em = p.match(/^(.*\d.*?)\s*\((\d{2,4})\)\s*$/);
    if (em && /\d{6}/.test(em[1].replace(/\D/g, ""))) { p = em[1]; ext = ` (${em[2]})`; }
    let d = p.replace(/\D/g, "");
    // 0 800 …: Uzbek toll-free, grouped as the banks write it ("0 (800) 1 200 200"); bank.uz sometimes adds a "+".
    if (/^0800\d{7}$/.test(d)) { out.push(`0 (800) ${d[4]} ${d.slice(5, 8)} ${d.slice(8)}`); continue; }
    if (/^\+\s*\(?\s*[0-8]/.test(p)) continue; // a country code that is not 998
    if (/^\d{3,5}$/.test(d) && !d.startsWith("0")) { out.push(d); continue; } // short call-centre number
    if (d.length === 11 && d.startsWith("83")) d = d.slice(2); // 8 (371) …: old trunk + area code
    else if (d.length === 10 && d.startsWith("3")) d = d.slice(1); // (372) …: old area code
    else if (d.length === 12 && d.startsWith("998")) d = d.slice(3);
    else if (d.length === 11 && d.startsWith("998")) continue; // a digit short
    if (d.length !== 9 || !/^[1-9]/.test(d)) continue;
    out.push(`+998 ${d.slice(0, 2)} ${d.slice(2, 5)}-${d.slice(5, 7)}-${d.slice(7)}${ext}`);
  }
  const uniq = [...new Set(out)];
  return uniq.length ? uniq.join(", ") : null;
}

/** Branches without a number of their own get the bank's official call centre (data/call-centres.json),
 *  else the number bank.uz lists most often for that bank. */
function withBankPhones(list, source, centres = {}) {
  const official = new Map(Object.entries(centres).map(([bank, c]) => [branchBankKey(bank), cleanPhones([c.short, c.phone].filter(Boolean).join(", "))]));
  const counts = new Map();
  for (const b of source) {
    const phone = cleanPhones(b.phone);
    if (!phone) continue;
    const k = branchBankKey(b.bank);
    if (!counts.has(k)) counts.set(k, new Map());
    const m = counts.get(k);
    m.set(phone, (m.get(phone) || 0) + 1);
  }
  const top = new Map([...counts].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
  return list.map((b) => {
    const phone = cleanPhones(b.phone) || official.get(branchBankKey(b.bank)) || top.get(branchBankKey(b.bank)) || null;
    const { phone: _drop, ...rest } = b;
    return phone ? { ...rest, phone } : rest;
  });
}

function dedupeBranches(list) {
  const cell = 0.001; // ~110 m of latitude: neighbours within 60 m are always in this or an adjacent cell
  const grid = new Map();
  const kept = [];
  for (const b of list) {
    if (!Number.isFinite(b.lat) || !Number.isFinite(b.lng)) { kept.push(b); continue; }
    const key = branchBankKey(b.bank);
    const gx = Math.floor(b.lat / cell), gy = Math.floor(b.lng / cell);
    let hit = -1;
    for (let dx = -1; dx <= 1 && hit < 0; dx++) for (let dy = -1; dy <= 1 && hit < 0; dy++) {
      for (const i of grid.get(`${gx + dx},${gy + dy}`) || []) {
        const o = kept[i];
        if (branchBankKey(o.bank) !== key) continue;
        const m = Math.hypot((o.lat - b.lat) * 111320, (o.lng - b.lng) * 111320 * Math.cos((b.lat * Math.PI) / 180));
        if (m <= SAME_BRANCH_M) { hit = i; break; }
      }
    }
    if (hit < 0) {
      const k = `${gx},${gy}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(kept.length);
      kept.push(b);
      continue;
    }
    const o = kept[hit];
    const win = better(o, b), lose = win === o ? b : o;
    const merged = win.hours || !lose.hours ? win : { ...win, hours: lose.hours };
    kept[hit] = merged.phone || !lose.phone ? merged : { ...merged, phone: lose.phone };
  }
  return kept;
}

async function fetchYandexBranches() {
  const params = new URLSearchParams({
    apikey: YANDEX_PLACES_KEY,
    text: "банк",
    lang: "ru_RU",
    ll: TASHKENT_LL,
    spn: TASHKENT_SPN,
    type: "biz",
    results: "500"
  });
  const response = await fetch(`${YANDEX_PLACES_URL}?${params.toString()}`, {
    headers: { accept: "application/json" }
  });
  if (!response.ok) {
    throw new Error(`Yandex Places HTTP ${response.status}`);
  }
  const data = await response.json();
  return (data.features ?? [])
    .map((f) => {
      const meta = f.properties?.CompanyMetaData ?? {};
      const [lng, lat] = f.geometry?.coordinates ?? [];
      return {
        id: meta.id ?? null,
        bank: cleanText(meta.name || "Bank"),
        name: cleanText(meta.name || "Bank"),
        address: meta.address ? cleanText(meta.address) : null,
        hours: meta.Hours?.text ? cleanText(meta.Hours.text) : null,
        lat,
        lng
      };
    })
    .filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lng));
}

// Wider greater-Tashkent bbox for branch coverage.
const BRANCH_BBOX = "41.13,69.08,41.45,69.48";

async function fetchOsmBranches() {
  // Nodes + way centers, banks + financial offices — maximises free OSM coverage.
  const query = `[out:json][timeout:40];
(
  node["amenity"="bank"](${BRANCH_BBOX});
  way["amenity"="bank"](${BRANCH_BBOX});
  node["office"="financial"](${BRANCH_BBOX});
  way["office"="financial"](${BRANCH_BBOX});
);
out center;`;
  const data = await fetchOverpass(query);
  const seen = new Set();
  return (data.elements ?? [])
    .map((el) => {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      return { el, lat, lng };
    })
    .filter(({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng))
    .map(({ el, lat, lng }) => {
      const tags = el.tags ?? {};
      const addrParts = [tags["addr:street"], tags["addr:housenumber"]].filter(Boolean);
      return {
        id: el.id,
        bank: cleanText(tags.operator || tags.name || tags.brand || "Bank"),
        name: cleanText(tags.name || tags.operator || "Bank"),
        address: addrParts.length ? cleanText(addrParts.join(" ")) : null,
        hours: tags.opening_hours ? cleanText(tags.opening_hours) : null,
        lat,
        lng
      };
    })
    .filter((b) => {
      if (!b.name || b.name === "Bank") return false;
      // Drop near-duplicate points at the same spot.
      const key = `${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Same rule as getBranches: one rebuild at a time, an older list is answered at once while it rebuilds behind. */
function getAtms({ force = false } = {}) {
  if (!force && cachedAtms && Date.now() - cachedAtms.cachedAt >= ATM_CACHE_TTL_MS) {
    once("atms", () => buildAtms({ force: true })).catch((error) => console.error("ATM refresh failed:", error.message));
    return Promise.resolve(cachedAtms.atms);
  }
  return once("atms", () => buildAtms({ force }));
}
async function buildAtms({ force = false } = {}) {
  if (!force && cachedAtms && Date.now() - cachedAtms.cachedAt < ATM_CACHE_TTL_MS) {
    return cachedAtms.atms;
  }

  // The banks' own ATM lists and the national bank-services directory, with the old bank.uz scrape filling gaps
  // (src/atmMerge.js).
  const staticAtms = await loadStatic("atms.json");
  const bankx = await loadStatic("bankx-atms.json");
  const cbu = await loadStatic("cbu-atms.json");
  const official = await getOfficialAtms({ force }).catch((error) => {
    console.error("Official ATMs failed:", error.message);
    return [];
  });
  if (official.length || staticAtms?.length || bankx?.atms?.length) {
    const { atms, report } = mergeAtms(official, staticAtms || [], bankx?.atms || [], cbu?.atms || []);
    console.log("ATMs:", JSON.stringify(report));
    cachedAtms = { cachedAt: Date.now(), atms };
    return atms;
  }

  // Overpass: ATM nodes plus banks that host an ATM, inside the Tashkent bbox.
  const query = `[out:json][timeout:25];
(
  node["amenity"="atm"](${TASHKENT_BBOX});
  node["amenity"="bank"]["atm"="yes"](${TASHKENT_BBOX});
);
out body;`;

  const data = await fetchOverpass(query);
  const atms = (data.elements ?? [])
    .filter((el) => Number.isFinite(el.lat) && Number.isFinite(el.lon))
    .map((el) => {
      const tags = el.tags ?? {};
      const bank = cleanText(tags.operator || tags.name || tags.brand || "Bankomat");
      return {
        id: el.id,
        bank,
        name: cleanText(tags.name || tags.operator || "Bankomat"),
        lat: el.lat,
        lng: el.lon
      };
    });

  cachedAtms = { cachedAt: Date.now(), atms };
  return atms;
}

async function fetchOverpass(query, attempt = 1) {
  const MAX_ATTEMPTS = 4;
  const response = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      // Overpass rejects browser user-agents with HTTP 406; use a descriptive app UA.
      "user-agent": "ValyutaStat/1.0 (currency-tracker)",
      "accept": "application/json"
    },
    body: new URLSearchParams({ data: query }).toString()
  });

  // 429 (rate limit) and 504 (gateway timeout) are transient — back off and retry.
  if ((response.status === 429 || response.status === 504) && attempt < MAX_ATTEMPTS) {
    const waitMs = 2000 * attempt;
    console.warn(`Overpass HTTP ${response.status}, retry ${attempt}/${MAX_ATTEMPTS - 1} in ${waitMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return fetchOverpass(query, attempt + 1);
  }
  if (!response.ok) {
    throw new Error(`Overpass returned HTTP ${response.status}`);
  }
  return response.json();
}

/* ---------- http helpers ---------- */

async function fetchJson(url) {
  const response = await fetch(url, { headers: requestHeaders() });
  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, { headers: requestHeaders() });
  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`);
  }
  return response.text();
}

function requestHeaders() {
  // bank.uz returns HTTP 403 for non-browser user agents, so present as a real browser.
  return {
    "accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "accept-language": "uz,ru;q=0.9,en;q=0.8",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  };
}

function cleanText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function parseAmount(value) {
  const normalized = cleanText(value).replace(/[^\d.,]/g, "").replace(/\s/g, "");
  return normalized ? Number(normalized.replace(",", ".")) : Number.NaN;
}

function normalizeBankName(value) {
  return cleanText(value).toLowerCase().replace(/['‘’`]/g, "").replace(/\s+/g, " ");
}

export { getRatesPayload, buildRatesPayload, getCbuCurrent, getHistory, computeAnalytics, getBranches, getAtms, atmFees, getGold, getCbuFull, loadBankHistory, recordBankHistory, SUPPORTED, EXTRA_RATES };
