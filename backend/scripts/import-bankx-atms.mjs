// Complete ATM directory of the Uzbek banking-services portal (bankxizmatlari.uz, run by the banks' portal).
// The map page carries every pin (id, lat, lng); the list pages carry bank, address, card systems and services.
// Output: data/bankx-atms.json. Run: npm run import:bankx-atms
import * as cheerio from "cheerio";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const BASE = "https://bankxizmatlari.uz";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CACHE_DIR = process.env.BANKX_CACHE_DIR || join(tmpdir(), "bankx-atms-cache");
const FRESH = process.argv.includes("--fresh");
const CACHE_MAX_AGE_MS = Math.max(0, Number(process.env.BANKX_CACHE_MAX_AGE_MS) || 24 * 60 * 60 * 1000);
const CONCURRENCY = Math.max(1, Number(process.env.BANKX_CONCURRENCY) || 6);
const PAGE_SIZE = 15;

// The list page names the bank only through its logo file. One spelling per bank, matching src/officialAtms.js.
const BANK_BY_LOGO = {
  agrobank: "Agrobank",
  aloqabank: "Aloqabank",
  asakabank: "Asakabank",
  asiaalliancebank: "Asia Alliance Bank",
  asiaaliancebank: "Asia Alliance Bank",
  ava: "AVO bank",
  avobank: "AVO bank",
  apexbank: "APEX BANK",
  biznesnirivojlantirishbank: "BRB",
  brb: "BRB",
  davrbank: "Davr bank",
  garantbank: "Garant bank",
  hamkorbank: "Hamkorbank",
  infinbank: "Infinbank",
  ipakyulibank: "Ipak Yuli Bank",
  ipotekabank: "Ipoteka bank",
  kapitalbank: "Kapitalbank",
  kdbbank: "KDB Bank Uzbekiston",
  mikrokreditbank: "Mikrokreditbank",
  mkbank: "MKBank",
  mybank: "Mybank",
  nbu: "O‘zbekiston Milliy banki",
  octobank: "Octobank",
  orientfinansbank: "Orient Finans Bank",
  orientfinancebank: "Orient Finans Bank",
  ozmilliybank: "O‘zbekiston Milliy banki",
  poytaxtbank: "Poytaxt bank",
  saderatbank: "Eron Soderot bank",
  sanoatqurilishbank: "O‘zsanoatqurilishbank",
  soderotbank: "Eron Soderot bank",
  tengebank: "Tenge Bank",
  trastbank: "Trastbank",
  turonbank: "Turon bank",
  universalbank: "Universal bank",
  uzum: "UZUM BANK",
  uzumbank: "UZUM BANK",
  xalqbank: "Xalq banki",
  ziraatbank: "Ziraat Bank"
};

// The portal sometimes drops the decimal point or swaps LAT/LON. Normalise both before rejecting a point.
const inUzbekistan = (lat, lng) => lat > 37 && lat < 46 && lng > 55 && lng < 74;
const coordNumber = (value) => {
  let n = num(value);
  if (n == null) return null;
  if (Math.abs(n) >= 1000) {
    // 69296709 -> 69.296709, 6739008 -> 67.39008, 651393980 -> 65.139398
    const digits = String(Math.abs(n)).replace(/\D/g, "");
    if (digits.length >= 5 && digits.length <= 9) {
      const candidate = Number(`${digits.slice(0, 2)}.${digits.slice(2)}`);
      if ((candidate > 37 && candidate < 46) || (candidate > 55 && candidate < 74)) n = Math.sign(n) * candidate;
    }
  }
  return n;
};
function normalisePoint(latRaw, lngRaw) {
  let lat = coordNumber(latRaw);
  let lng = coordNumber(lngRaw);
  if (inUzbekistan(lat, lng)) return { lat, lng };
  if (inUzbekistan(lng, lat)) return { lat: lng, lng: lat };
  return null;
}

const clean = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() || null;
const num = (v) => {
  const n = Number(String(v ?? "").trim());
  return Number.isFinite(n) ? n : null;
};
const cards = (s) => String(s || "").split(/[\/,;]+/).map((x) => clean(x)).filter(Boolean)
  .map((x) => x.toUpperCase().replace("MASTERCARD", "MASTERCARD").replace("MASTER CARD", "MASTERCARD"))
  .filter((x) => /^(UZCARD|HUMO|VISA|MASTERCARD|MAESTRO|UNIONPAY|MIR|UPI)$/.test(x));

function bankFromLogo(src) {
  const slug = basename(String(src || "").split("?")[0])
    .toLowerCase()
    .replace(/\.(?:jpe?g|png|webp|gif|svg)$/i, "")
    .replace(/(?:_\d+x\d+)(?:_\d+)?$/i, "")
    .replace(/_\d+$/i, "")
    .replace(/_(?:mini|logo|icon)$/i, "")
    .replace(/[^a-z0-9]/g, "");
  return { slug, bank: BANK_BY_LOGO[slug] || null };
}

async function cachedGet(url, key, { attempts = 3 } = {}) {
  const file = join(CACHE_DIR, key);
  let stale = null;
  if (existsSync(file)) {
    stale = await readFile(file, "utf8");
    if (!FRESH) {
      const age = Date.now() - (await stat(file)).mtimeMs;
      if (age < CACHE_MAX_AGE_MS) return stale;
    }
  }
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "uz,ru;q=0.9", Accept: "text/html,*/*" },
        signal: AbortSignal.timeout(45000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const text = await res.text();
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
      return text;
    } catch (error) {
      last = error;
      if (attempt + 1 < attempts) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  // A failed refresh must not throw away a complete snapshot from the previous run.
  if (stale != null) {
    console.warn(`bankx cache: keeping stale ${key} (${last?.message || last})`);
    return stale;
  }
  throw last;
}

// Bounded parallel map, so 700 list pages do not open 700 sockets.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function parseListPage(html) {
  const $ = cheerio.load(html);
  return $(".atm-item").map((_, el) => {
    const item = $(el);
    const href = item.find("a.atm-item__header").attr("href") || "";
    const id = (href.match(/\/atms\/(\d+)\//) || [])[1];
    if (!id) return null;
    const logo = bankFromLogo(item.find(".atm-item__logo img").attr("src"));
    const info = item.find(".atm-item__info").filter((__, node) => /To[‘'’]lov tizimi/i.test($(node).find(".atm-item__info--label").text())).first();
    const tags = item.find(".atm-item__tags .tag").map((__, tag) => clean($(tag).text())).get().filter(Boolean);
    return {
      id,
      bank: logo.bank,
      bankSlug: logo.slug,
      name: clean(item.find(".atm-item__header--text").text()),
      address: clean(item.find(".atm-item__address").text()),
      cards: cards(info.find(".atm-item__info--content").text()),
      services: tags
    };
  }).get().filter(Boolean);
}

function serviceFlags(services) {
  const s = services.join(" ").toLowerCase();
  return {
    cashIn: /to[‘'’]ldir|qabul qilish|replenish/.test(s) || null,
    fx: /konvertatsiya|conversion/.test(s) || null,
    usd: /valyutani yechib olish|withdrawal currency/.test(s) || null
  };
}

const mapHtml = await cachedGet(`${BASE}/uz/atms/?view=map`, "map.html");
const mapJson = mapHtml.match(/var arMapPins = (\[[\s\S]*?\]);/);
if (!mapJson) throw new Error("Map payload (arMapPins) not found");
const rawPins = JSON.parse(mapJson[1]);
const pins = new Map();
let badMapPins = 0;
for (const p of rawPins) {
  const point = normalisePoint(p.lat, p.lng);
  if (point) pins.set(String(p.id), { id: String(p.id), ...point, name: p.name });
  else badMapPins++;
}

const firstHtml = await cachedGet(`${BASE}/uz/atms/`, "page-1.html");
const total = Number((firstHtml.match(/data-cnt-all="(\d+)"/) || [])[1]);
if (!total) throw new Error("ATM total (data-cnt-all) not found");
const pageCount = Math.ceil(total / PAGE_SIZE);
const pageNumbers = Array.from({ length: pageCount - 1 }, (_, i) => i + 2);
const pages = await mapLimit(pageNumbers, CONCURRENCY, async (page) => {
  const html = await cachedGet(`${BASE}/uz/atms/?AJAX=Y&PAGE_NUMBER=${page}&SECTION_ID=`, `page-${page}.html`);
  return parseListPage(html);
});

const byId = new Map();
for (const row of [...parseListPage(firstHtml), ...pages.flat()]) byId.set(row.id, row);
if (byId.size !== total) console.warn(`bankx list: parsed ${byId.size} of ${total} records`);

// The map caps at 10,000 pins; the detail page has LON/LAT for the rest.
const needCoords = [...byId.values()].filter((row) => !pins.has(row.id));
let badDetails = 0;
const details = await mapLimit(needCoords, Math.min(CONCURRENCY, 4), async (row) => {
  const html = await cachedGet(`${BASE}/uz/atms/${row.id}/`, `detail-${row.id}.html`);
  const m = html.match(/'LON'\s*:\s*'([^']+)'\s*,\s*'LAT'\s*:\s*'([^']+)'/);
  const point = m ? normalisePoint(m[2], m[1]) : null;
  return point ? { id: row.id, ...point } : null;
});
for (const d of details) if (d) pins.set(d.id, d); else badDetails++;

const atms = [];
const missingCoords = [];
const unknownBanks = new Map();
for (const row of byId.values()) {
  if (!row.bank) unknownBanks.set(row.bankSlug, (unknownBanks.get(row.bankSlug) || 0) + 1);
  const pin = pins.get(row.id);
  const lat = num(pin?.lat);
  const lng = num(pin?.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && lat > 37 && lat < 46 && lng > 55 && lng < 74;
  const rec = {
    bank: row.bank || row.bankSlug || "Bank",
    name: row.name,
    address: row.address,
    ...serviceFlags(row.services),
    cards: row.cards,
    h24: /24\s*\/\s*7|24 soat|24\/7/i.test(`${row.name || ""} ${row.services.join(" ")}`) || null,
    lat: hasCoords ? lat : null,
    lng: hasCoords ? lng : null,
    portalId: row.id,
    source: "bankxizmatlari.uz"
  };
  if (!hasCoords) missingCoords.push(rec);
  atms.push(rec);
}

const output = {
  fetchedAt: new Date().toISOString(),
  source: `${BASE}/uz/atms/`,
  license: "Public bank directory; factual ATM locations and attributes. Attribute bankxizmatlari.uz.",
  listTotal: total,
  listRecords: byId.size,
  mapPins: pins.size,
  badMapPins,
  badDetails,
  records: atms.length,
  withCoords: atms.filter((a) => a.lat != null).length,
  missingCoords: missingCoords.length,
  byBank: Object.fromEntries(Object.entries(atms.reduce((m, a) => ((m[a.bank] = (m[a.bank] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1])),
  unknownLogos: Object.fromEntries(unknownBanks),
  atms
};
await writeFile(join(DATA_DIR, "bankx-atms.json"), JSON.stringify(output));
const missingFile = join(DATA_DIR, "bankx-atms-without-coords.json");
if (missingCoords.length) await writeFile(missingFile, JSON.stringify(missingCoords, null, 2));
else await rm(missingFile, { force: true });

console.log(JSON.stringify({
  fetchedAt: output.fetchedAt,
  listTotal: output.listTotal,
  records: output.records,
  withCoords: output.withCoords,
  missingCoords: output.missingCoords,
  banks: Object.keys(output.byBank).length,
  unknownLogos: output.unknownLogos,
  topBanks: Object.entries(output.byBank).slice(0, 10),
  output: "data/bankx-atms.json"
}, null, 2));
