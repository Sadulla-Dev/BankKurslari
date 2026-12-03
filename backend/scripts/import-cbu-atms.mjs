// Central Bank of Uzbekistan public ATM register (cbu.uz). List pages give bank and detail ID,
// detail pages give address, card systems, services and coordinates.
// Output: data/cbu-atms.json. Run: npm run import:cbu-atms [-- --pages=A-B] [-- --limit=N] [-- --fresh]
import * as cheerio from "cheerio";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const BASE = "https://cbu.uz";
const LIST_URL = `${BASE}/uz/credit-organizations/banks/atm/1384748`;
const DETAIL_URL = `${BASE}/uz/credit-organizations/banks/atm/`;
const LICENSE = "Central Bank of Uzbekistan public ATM register. Attribute cbu.uz.";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CACHE_DIR = process.env.CBU_CACHE_DIR || join(tmpdir(), "cbu-atms-cache");
const FRESH = process.argv.includes("--fresh");
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CONCURRENCY = Math.max(1, Number(process.env.CBU_CONCURRENCY) || 3);
const DELAY_MS = Math.max(0, Number(process.env.CBU_DELAY_MS) || 1500);
const RETRIES = 6;
const flagValue = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const LIMIT = Math.max(0, Number(flagValue("limit")) || 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() || null;

const isListBody = (t) => /class="[^"]*\bdepartment\b/.test(t);
const isDetailBody = (t) => /Yangilangan|Manzil/.test(t);

// Label text -> record field. Apostrophes vary (‘ ' ʻ), so the rules use `.` for them.
const FIELD_RULES = [
  [/yangilangan/, "updated"],
  [/^manzil/, "address"],
  [/protsessing/, "processing"],
  [/to.?lov tizim/, "payment"],
  [/funk?t?sional/, "functions"],
  [/^viloyat/, "region"],
  [/^bank$/, "bank"],
  [/^filial kodi/, "branchCode"],
  [/^filial$/, "branch"],
  [/terminal kodi/, "terminalId"],
  [/savdo nuqtasi/, "merchantId"],
  [/joylashuv/, "placement"],
  [/telefon/, "phone"],
  [/геолокац|geolokats|geolocation/, "geo"]
];
const LABEL_RE = /^([^:]{2,40}):\s*(.*)$/;
const fieldFor = (label) => {
  const key = label.toLowerCase().replace(/[‘’ʻʼ`´]/g, "'");
  return FIELD_RULES.find(([re]) => re.test(key))?.[1] ?? null;
};

const MONTHS = { yan: 1, fev: 2, mar: 3, apr: 4, may: 5, iyun: 6, iyul: 7, avg: 8, sen: 9, okt: 10, noy: 11, dek: 12 };
function parseUpdated(raw) {
  const m = String(raw || "").match(/(\d{1,2})\s+([^\s\d,]+)\s+(\d{4})(?:,?\s*(\d{1,2}):(\d{2}))?/);
  const month = m && MONTHS[m[2].toLowerCase().replace(/[‘’ʻʼ`']/g, "")];
  if (!m || !month) return raw || null;
  const date = `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return m[4] ? `${date}T${m[4].padStart(2, "0")}:${m[5]}:00+05:00` : date;
}

function geoOf(raw) {
  const m = String(raw || "").match(/(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return { lat: null, lng: null };
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return lat >= 37 && lat <= 46 && lng >= 55 && lng <= 74 ? { lat, lng } : { lat: null, lng: null };
}

const cardsOf = (s) => String(s || "").split("/").map((x) => clean(x)).filter(Boolean)
  .map((x) => x.toUpperCase().replace(/^MASTER ?CARD$/, "MASTERCARD"));

async function fetchHtml(url, key, accept) {
  const file = join(CACHE_DIR, key);
  let stale = null;
  if (existsSync(file)) {
    stale = await readFile(file, "utf8");
    if (!FRESH && Date.now() - (await stat(file)).mtimeMs < CACHE_MAX_AGE_MS) return stale;
  }
  let last;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    // The register answers 503 when asked too fast: back off hard (30 s, 60 s, ...) before trying again.
    if (attempt) await sleep(last?.status >= 500 || last?.status === 429 ? 30000 * attempt : 1000 * attempt);
    await sleep(DELAY_MS);
    let res;
    let text;
    try {
      res = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "uz,ru;q=0.9", Accept: "text/html,*/*" },
        signal: AbortSignal.timeout(45000)
      });
      text = await res.text();
    } catch (error) {
      last = error;
      continue;
    }
    // The register sometimes answers 404 with a full page body. Accept the body when it has the expected content.
    if (accept(text)) {
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(file, text);
      return text;
    }
    last = Object.assign(new Error(`HTTP ${res.status} ${url}: unexpected body`), { status: res.status });
    if (res.status < 500 && res.status !== 429) break;
  }
  // A failed refresh must not throw away a complete snapshot from the previous run.
  if (stale != null) {
    console.warn(`cbu cache: keeping stale ${key} (${last?.message || last})`);
    return stale;
  }
  throw last;
}

// Bounded parallel map, so the register is not hit by more than CONCURRENCY sockets.
async function mapLimit(items, limit, fn) {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function parseList(html) {
  const $ = cheerio.load(html);
  const out = [];
  $("a.department").each((_, el) => {
    const path = ($(el).attr("href") || "").split("?")[0];
    const m = path.match(/\/atm\/(\d+)\/?$/);
    if (!m) return;
    out.push({ id: m[1], bank: clean($(el).find(".department__name").first().text()) });
  });
  return out;
}

function parseDetail(html, cbuId, listBank) {
  const $ = cheerio.load(html);
  $("script, style").remove();
  $("br").replaceWith("\n");
  $("p, li, tr, div, dt, dd, td, th, h1, h2, h3, h4, h5, h6, section, table").after("\n");
  const lines = $("body").text().replace(/\\n/g, "\n").replace(/\\/g, "\n").split(/\n/)
    .map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);

  // A label opens a section. Following lines continue it while its value is empty, or always for functions.
  const sec = {};
  let cur = null;
  for (const line of lines) {
    const m = line.match(LABEL_RE);
    const field = m ? fieldFor(m[1]) : null;
    if (field) {
      if (sec[field] === undefined) {
        sec[field] = m[2];
        cur = field;
      } else {
        cur = null;
      }
    } else if (cur && (!sec[cur] || cur === "functions")) {
      sec[cur] = [sec[cur], line].filter(Boolean).join(" ");
    }
  }

  const geo = geoOf(sec.geo);
  const functions = sec.functions || "";
  const rec = {
    cbuId,
    bank: clean(sec.bank) || listBank || null,
    address: clean(sec.address),
    region: clean(sec.region),
    branch: clean(sec.branch),
    branchCode: clean(sec.branchCode),
    terminalId: clean(sec.terminalId),
    merchantId: clean(sec.merchantId),
    processing: clean(sec.processing),
    cards: cardsOf(sec.payment),
    cashIn: /qabul/i.test(functions),
    fx: /valyuta/i.test(functions),
    placement: clean(sec.placement),
    phone: clean(sec.phone),
    updated: parseUpdated(clean(sec.updated)),
    lat: geo.lat,
    lng: geo.lng,
    source: "cbu.uz"
  };
  return Object.fromEntries(Object.entries(rec)
    .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0)));
}

async function main() {
  const page1 = await fetchHtml(`${LIST_URL}?PAGEN_1=1`, "list-1.html", isListBody);
  const lastPage = Math.max(1, ...[...page1.matchAll(/PAGEN_1=(\d+)/g)].map((m) => Number(m[1])));

  let from = 1;
  let to = lastPage;
  const pagesFlag = flagValue("pages");
  if (pagesFlag != null) {
    const m = pagesFlag.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`bad --pages=${pagesFlag}, use --pages=A-B`);
    from = Number(m[1]);
    to = Math.min(lastPage, Number(m[2] ?? m[1]));
  }
  const pageNums = [];
  for (let n = from; n <= to; n++) pageNums.push(n);

  const listEntries = new Map();
  let listPages = 0;
  await mapLimit(pageNums, CONCURRENCY, async (n) => {
    try {
      const html = n === 1 ? page1 : await fetchHtml(`${LIST_URL}?PAGEN_1=${n}`, `list-${n}.html`, isListBody);
      for (const { id, bank } of parseList(html)) listEntries.set(id, listEntries.get(id) || bank);
      listPages++;
    } catch (error) {
      console.warn(`list page ${n}: ${error.message}`);
    }
  });

  const ids = [...listEntries.keys()].sort((a, b) => Number(a) - Number(b));
  const targets = LIMIT > 0 ? ids.slice(0, LIMIT) : ids;

  const details = new Map();
  let done = 0;
  let failed = 0;
  await mapLimit(targets, CONCURRENCY, async (id) => {
    try {
      const html = await fetchHtml(`${DETAIL_URL}${id}/`, `detail-${id}.html`, isDetailBody);
      details.set(id, parseDetail(html, id, listEntries.get(id)));
    } catch (error) {
      failed++;
      console.warn(`detail ${id}: ${error.message}`);
    }
    done++;
    if (done % 100 === 0 || done === targets.length) console.log(`details ${done}/${targets.length}`);
  });

  const atms = [...details.values()].sort((a, b) => Number(a.cbuId) - Number(b.cbuId));
  const withCoords = atms.filter((a) => a.lat != null && a.lng != null).length;
  const counts = {};
  for (const a of atms) {
    const key = a.bank || "(unknown)";
    counts[key] = (counts[key] || 0) + 1;
  }
  const byBank = Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
  const dated = atms
    .filter((a) => a.updated && !Number.isNaN(Date.parse(a.updated)))
    .sort((a, b) => Date.parse(a.updated) - Date.parse(b.updated));

  const out = {
    fetchedAt: new Date().toISOString(),
    source: LIST_URL,
    license: LICENSE,
    listPages,
    listRecords: listEntries.size,
    records: atms.length,
    withCoords,
    missingCoords: atms.length - withCoords,
    byBank,
    oldestUpdated: dated[0]?.updated ?? null,
    newestUpdated: dated.at(-1)?.updated ?? null,
    atms
  };

  // A run that lost many pages must not replace a complete file; the cache keeps what it got, so just run it again.
  if (listPages < pageNums.length || failed > targets.length * 0.02) {
    console.error(`cbu-atms: ${pageNums.length - listPages} list pages and ${failed} of ${targets.length} details failed; data/cbu-atms.json left as it was. Run again to resume.`);
    process.exitCode = 1;
    return;
  }
  await mkdir(DATA_DIR, { recursive: true });
  const outFile = join(DATA_DIR, "cbu-atms.json");
  await writeFile(outFile, JSON.stringify(out, null, 2) + "\n");
  console.log(`cbu-atms: ${listPages} list pages, ${listEntries.size} listed, ${atms.length} records, ${withCoords} with coords, ${failed} failed -> ${outFile}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
