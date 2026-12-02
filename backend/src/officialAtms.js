// ATMs from the banks' OWN websites (the JSON or HTML their ATM maps read). Sources and their quirks are in
// backend/ATM_DATA_SOURCES.md. One importer per bank; each returns records normalised to
//   { bank, name, address, landmark, hours, h24, cards, cashIn, usd, fx, lat, lng, source }
// cards: payment systems the ATM takes (UZCARD, HUMO, VISA, MASTERCARD, UNIONPAY, MIR), [] when the bank does not say.
// cashIn / usd / fx: true when the bank says the ATM takes cash in / gives dollars / exchanges currency, else null
// (unknown, not "no"). A failing importer is skipped, never fatal.

import * as cheerio from "cheerio";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
// Some banks refuse GitHub's servers (Kapitalbank answers 403): those pages are read again through the API Worker's
// /_fetch route (backend/worker/worker.js), as src/bankSites.js does for rates. Needs FETCH_KEY.
const RELAY = (process.env.FETCH_RELAY || "https://api.qulaykurs.uz/_fetch").replace(/\/$/, "");

async function getOnce(url, { method = "GET", headers = {}, body, timeout = 30000 } = {}) {
  const res = await fetch(url, {
    method, body, signal: AbortSignal.timeout(timeout),
    headers: { "User-Agent": UA, Accept: "application/json, text/html;q=0.9, */*;q=0.8", "Accept-Language": "uz,ru;q=0.9", ...headers }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

// Two retries on network errors / timeouts (not on HTTP errors such as 403).
async function get(url, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getOnce(url, opts);
    } catch (error) {
      if (attempt >= 2 || String(error?.message).startsWith("HTTP ")) throw error;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}
const getJson = async (url, opts) => JSON.parse(await get(url, opts));

async function getDirectOrRelay(url) {
  try {
    return await get(url);
  } catch (error) {
    if (!process.env.FETCH_KEY) throw error;
    const res = await fetch(`${RELAY}?url=${encodeURIComponent(url)}`, {
      headers: { "x-fetch-key": process.env.FETCH_KEY, accept: "text/html,*/*" }, signal: AbortSignal.timeout(60000)
    });
    if (res.status !== 200) throw new Error(`${error.message}; via Cloudflare HTTP ${res.status}`);
    return res.text();
  }
}

// Last resort for bank pages behind a Cloudflare challenge (Kapitalbank). The relay needs FETCH_KEY; a local
// Playwright Chromium can render the page without it. Off with ATM_BROWSER_FALLBACK=0.
const BROWSER_FALLBACK = process.env.ATM_BROWSER_FALLBACK !== "0";

function localChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const home = homedir();
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.platform === "win32" ? join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "ms-playwright") : null,
    process.platform === "darwin" ? join(home, "Library", "Caches", "ms-playwright") : null,
    join(home, ".cache", "ms-playwright")
  ].filter(Boolean);
  const rels = process.platform === "win32"
    ? ["chrome-win64/chrome.exe", "chrome-win/chrome.exe"]
    : process.platform === "darwin" ? ["chrome-mac/Chromium.app/Contents/MacOS/Chromium"] : ["chrome-linux/chrome"];
  for (const root of roots) {
    let dirs;
    try {
      dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    } catch { continue; }
    for (const dir of dirs) for (const rel of rels) {
      const exe = join(root, dir, rel);
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

async function getWithBrowser(url) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    headless: true, executablePath: localChromium() || undefined,
    args: ["--disable-blink-features=AutomationControlled"]
  });
  try {
    const context = await browser.newContext({ userAgent: UA, locale: "uz-UZ", viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForSelector("script#__NUXT_DATA__", { state: "attached", timeout: 60000 });
    return await page.content();
  } finally {
    await browser.close();
  }
}

const num = (v) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const clean = (s) => (s == null ? null : String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/_x000D_/g, " ").replace(/\s+/g, " ").trim() || null);
const unescape = (h) => String(h || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
// Uzbek Cyrillic -> Latin (SQB writes its ATM list in Cyrillic; the app's default language is Latin Uzbek).
// "е" is "ye" at the start of a word and after a vowel; an upper-case letter followed by another one stays all caps
// ("БХМ" -> "BXM", "Шаҳар" -> "Shahar").
const CYR = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "ʼ",
  ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "oʻ", қ: "q", ғ: "gʻ", ҳ: "h"
};
export function cyrToLatin(text) {
  if (!text || !/[а-яёўқғҳ]/i.test(text)) return text;
  const chars = [...text];
  return chars.map((ch, i) => {
    const low = ch.toLowerCase();
    let out = CYR[low];
    if (out == null) return ch;
    const prev = (chars[i - 1] || "").toLowerCase();
    if (low === "е" && (!/[а-яёўқғҳa-z]/.test(prev) || /[аеёиоуэюяў]/.test(prev))) out = "ye";
    if (ch === low) return out;
    const next = chars[i + 1] || "";
    return next && next !== next.toLowerCase() ? out.toUpperCase() : out.charAt(0).toUpperCase() + out.slice(1);
  }).join("");
}

// Uzbekistan bounding box: drops 0/0 and swapped coordinates.
const inUz = (lat, lng) => lat != null && lng != null && lat > 37 && lat < 46 && lng > 55 && lng < 74;

const H24 = /24\s*\/\s*7|24\s*soat|24\s*час|kecha-?kunduz|круглосуточно|00:00\s*-\s*(23:59|24:00|00:00)/i;

/** Card systems named anywhere in the text ("Uzcard, Humo, МИР, Visa, UnionPay", "UZCARD / HUMO", "WAY4" = Visa). */
function cardsIn(...texts) {
  const t = texts.filter(Boolean).join(" ");
  const out = [];
  if (/uz\s*card/i.test(t)) out.push("UZCARD");
  if (/humo|хумо/i.test(t)) out.push("HUMO");
  if (/visa|way4/i.test(t)) out.push("VISA");
  if (/master\s*card|\bmc\b/i.test(t)) out.push("MASTERCARD");
  if (/union\s*pay|\bcup\b/i.test(t)) out.push("UNIONPAY");
  if (/\bmir\b|мир/i.test(t)) out.push("MIR");
  return out;
}

function atm(bank, f, source) {
  const lat = num(f.lat);
  const lng = num(f.lng);
  if (!inUz(lat, lng)) return null;
  const hoursText = clean(f.hours);
  const h24 = f.h24 === true || (f.h24 == null && !!hoursText && H24.test(hoursText));
  const name = clean(f.name);
  const address = clean(f.address);
  return {
    bank,
    name: name && name !== address ? name : null,
    address,
    landmark: clean(f.landmark),
    hours: h24 ? null : hoursText,
    h24,
    cards: f.cards || [],
    cashIn: f.cashIn === true ? true : null,
    usd: f.usd === true ? true : null,
    fx: f.fx === true ? true : null,
    lat,
    lng,
    source
  };
}

// Bitrix "ajax_map_search.php" module (MKBank, Aloqabank, Turon, Poytaxt): section_id 3184 = ATMs; the details sit in
// popupHtml as "<b>Manzil:</b> ...", "<b>To‘lov tizimi:</b> ...", "<b>Ish tartibi:</b> ...".
async function bitrixAtms(bank, host) {
  const list = await getJson(`https://${host}/uz/branches/ajax_map_search.php?q=a`, { headers: { "X-Requested-With": "XMLHttpRequest" } });
  const field = (html, label) => (html.match(new RegExp(`${label}[^<]*<\\/b>\\s*([^<]+)`, "i")) || [])[1];
  return (Array.isArray(list) ? list : []).filter((x) => String(x.section_id) === "3184").map((x) => {
    const html = unescape(x.popupHtml);
    return atm(bank, {
      name: x.name, address: field(html, "Manzil"), hours: field(html, "Ish tartibi"),
      cards: cardsIn(field(html, "To.lov tizimi")), lat: x.lat, lng: x.lng
    }, host);
  });
}

/** Nuxt 3 payload (`__NUXT_DATA__`): a flat array where objects hold indexes into the array. */
function nuxtObjects(html, test) {
  const m = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("__NUXT_DATA__ not found");
  const arr = JSON.parse(m[1]);
  const deref = (v, depth = 0) => {
    if (depth > 6) return null;
    if (typeof v === "number") v = arr[v];
    if (Array.isArray(v)) return v.map((x) => deref(x, depth + 1));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deref(x, depth + 1)]));
    return v;
  };
  return arr.filter((o) => o && typeof o === "object" && !Array.isArray(o) && test(o)).map((o) => deref(o));
}

export function kapitalbankAtms(html) {
  return nuxtObjects(html, (o) => "latitude" in o && "type" in o && "services" in o)
    .filter((x) => x.type === "ATM")
    .map((x) => {
      const services = (x.services || []).filter((s) => typeof s === "string");
      const s = services.join(" ");
      return atm("Kapitalbank", {
        name: x.name, address: x.address, lat: x.latitude, lng: x.longitude,
        h24: x.schedule?.aroundClock === true ? true : null,
        // Two kinds (2026-12): 1063 Uzcard ATMs (CASH_WITHDRAWAL_UZS + PIN_CHANGE_UZCARD) and 486 that pay out Humo and
        // Visa (CASH_WITHDRAWAL_HUMO_VISA_UZS) and also take cash (SELF_DEPOSIT, TOPUP_*) and exchange currency.
        // TOPUP_UZCARD_UZS is on all of them, so it says nothing about cash in. No service pays out dollars.
        cards: [
          ...(/CASH_WITHDRAWAL_UZS|PIN_CHANGE_UZCARD/.test(s) ? ["UZCARD"] : []),
          ...cardsIn((s.match(/CASH_WITHDRAWAL_[A-Z_]+/g) || []).join(" ").replace(/_/g, " "))
        ].filter((c, i, all) => all.indexOf(c) === i),
        cashIn: /SELF_DEPOSIT|TOPUP_(HUMO|VISA)/.test(s), usd: /CASH_WITHDRAWAL[A-Z_]*USD/.test(s), fx: /CURRENCY_EXCHANGE/.test(s)
      }, "kapitalbank.uz");
    });
}

// Last good list per bank, committed in the repo as data/<bank>-atms.json (e.g. kapitalbank-atms.json). Cloudflare and
// GitHub's address block some bank sites on CI, so a failed read falls back to the snapshot and the bank stays on the map.
// Refresh one with: npm run refresh:official-atms -- --only=Kapitalbank (then copy the result into the snapshot file).
const SNAPSHOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
function bankSnapshot(bank) {
  const slug = String(bank).toLowerCase().replace(/[^a-z0-9]/g, "");
  try {
    const { atms } = JSON.parse(readFileSync(join(SNAPSHOT_DIR, `${slug}-atms.json`), "utf8"));
    return atms?.length ? atms : null;
  } catch {
    return null;
  }
}

const importers = {
  async Kapitalbank() {
    const url = "https://kapitalbank.uz/uz/branches";
    try {
      return kapitalbankAtms(await getDirectOrRelay(url));
    } catch (error) {
      if (!BROWSER_FALLBACK) throw error;
      try {
        return kapitalbankAtms(await getWithBrowser(url));
      } catch (browserError) {
        throw new Error(`${error.message}; browser: ${browserError.message}`);
      }
    }
  },

  async "Xalq banki"() {
    // filial_type=atm; the ?lang=uz query alone is ignored, the API switches language off these two headers.
    const j = await getJson("https://xb.uz/api/v1/filial/client/default?filial_type=atm&lang=uz", {
      headers: { "Accept-Language": "uz", "X-Localization": "uz" }
    });
    // work_day "Har kuni" or "Dush - Juma", work_hour "24/7": round the clock only when it is every day.
    return (j.data || []).map((x) => {
      const everyDay = /har\s*kuni/i.test(x.work_day || "");
      const allDay = H24.test(x.work_hour || "");
      return atm("Xalq banki", {
        name: x.title, address: x.address, h24: everyDay && allDay,
        hours: everyDay && allDay ? null : [x.work_day, allDay ? "24 soat" : x.work_hour].filter(Boolean).join(", "),
        lat: x.latitude, lng: x.longitude
      }, "xb.uz");
    });
  },

  async MKBank() { return bitrixAtms("MKBank", "mkbank.uz"); },
  async Aloqabank() { return bitrixAtms("Aloqabank", "aloqabank.uz"); },
  async "Turon bank"() { return bitrixAtms("Turon bank", "turonbank.uz"); },
  async "Poytaxt bank"() { return bitrixAtms("Poytaxt bank", "poytaxtbank.uz"); },

  async "Ipak Yuli Bank"() {
    // The feed's visa/uzcard/cash_in/cash_out_usd flags are not usable (visa on 537 of 573, the rest never set): ignored.
    const j = await getJson("https://api.ipakyulibank.uz/site/get-map-content");
    return Object.values(j.atm || {}).map((x) => atm("Ipak Yuli Bank", { name: x.name, address: x.address, lat: x.x, lng: x.y }, "ipakyulibank.uz"));
  },

  async Trastbank() {
    // section 2985 = Bankomatlar; names carry the card system and hours: "( HUMO ) \"Beshqayrag‘och\" minibank 24/7".
    const j = await getJson("https://trustbank.uz/uz/branches/ajax_map_search_v2.php?s[]=2985", { headers: { "X-Requested-With": "XMLHttpRequest" } });
    return (Array.isArray(j) ? j : []).filter((x) => String(x.section_id) === "2985").map((x) => atm("Trastbank", {
      name: String(x.name || "").replace(/^\(\s*[^)]*\)\s*/, ""), address: x.address, hours: [x.schedule, /24\s*\/\s*7/.test(x.name) ? "24/7" : ""].filter(Boolean).join(" "),
      cards: cardsIn((String(x.name).match(/^\(([^)]*)\)/) || [])[1]), lat: x.lat, lng: x.lng
    }, "trustbank.uz"));
  },

  async "O‘zsanoatqurilishbank"() {
    // The file sqb.uz/uz/bankomats/ itself reads (local/templates/sqb/js/bankomatsmap.js). Written in Cyrillic: transliterated.
    const j = await getJson("https://sqb.uz/local/templates/sqb/json/bankomats.json");
    return (j.data || []).map((x) => atm("O‘zsanoatqurilishbank", {
      name: cyrToLatin(x.branch), address: cyrToLatin(x.address), landmark: cyrToLatin(x.landmark), h24: x.is_24_7 === true, hours: x.is_24_7 ? null : "",
      cards: cardsIn(x.payment_system), cashIn: x.has_cash_in === true, lat: x.lat, lng: x.lng
    }, "sqb.uz"));
  },

  async BRB() {
    // cashOperation is free text: "Cash in", "Cash in / Cash out", "CashIn-CashOut", "Caash out", "-" ...
    const rows = await getJson("https://brb.uz/api/locations/atms_uz");
    return rows.map((x) => atm("BRB", {
      name: x.title, address: x.address, hours: x.hours, cards: cardsIn(x.atmType),
      cashIn: /cash\s*-?\s*in/i.test(x.cashOperation || ""), fx: x.currencyExchange === true, lat: x.coords?.[0], lng: x.coords?.[1]
    }, "brb.uz"));
  },

  async "O‘zbekiston Milliy banki"() {
    // nbu.uz/bank-haqida/bank-tarmogi: regions, then each region's points of the "Bankomatlar" category.
    const ATM_CATEGORY = "367c3312-ab8f-4e5f-a2b3-a999c0ed617a";
    const regions = await getJson("https://nbu.uz/locations/parents?lang=uz");
    const out = [];
    for (const r of regions) {
      const list = await getJson(`https://nbu.uz/locations/children?parent_id=${r.id}&category_id=${ATM_CATEGORY}`);
      for (const x of Array.isArray(list) ? list : list.data || []) {
        const [lat, lng] = String(x.coords || "").split(",");
        const excerpt = clean(x.excerpt);
        out.push(atm("O‘zbekiston Milliy banki", {
          name: x.title, address: x.address, landmark: x.landmark, hours: (excerpt?.match(/Ish vaqti:?\s*([^.]+)/i) || [])[1],
          cards: cardsIn((excerpt?.match(/Bankomat turi:?\s*([^.]+)/i) || [])[1]), lat, lng
        }, "nbu.uz"));
      }
    }
    return out;
  },

  async "Orient Finans Bank"() {
    const j = await getJson("https://ofb.uz/api/collections/locations/entries?filter%5Bsite%5D=uz&limit=3000");
    return (j.data || []).filter((x) => x.location_type?.title === "Bankomatlar").map((x) => {
      const [lat, lng] = String(x.coords || "").split(",");
      const hours = x.work_day_start && x.work_day_end ? `${x.work_day_first || ""}-${x.work_day_last || ""} ${x.work_day_start}-${x.work_day_end}` : null;
      return atm("Orient Finans Bank", { name: x.title, address: [x.city, x.street, x.house].filter(Boolean).join(", "), hours, lat, lng }, "ofb.uz");
    });
  },

  async Hamkorbank() {
    const j = await getJson("https://hamkorbank.uz/api-next/bankomats/");
    return (j.data || []).filter((x) => x.state !== "disable").map((x) => atm("Hamkorbank", {
      name: x.orienter?.uz, address: x.address?.uz || x.address?.ru, landmark: x.orienter?.uz,
      hours: [x.work_time?.uz, x.work_days?.uz].filter(Boolean).join(", "), cards: cardsIn(x.type),
      cashIn: /to.ldirish/i.test(x.atm_type?.uz || ""), lat: x.coords?.lat, lng: x.coords?.lng
    }, "hamkorbank.uz"));
  },

  async "Ipoteka bank"() {
    const html = await get("https://www.ipotekabank.uz/about/branches/");
    const at = html.indexOf("data-branches='");
    if (at < 0) throw new Error("data-branches not found");
    const list = JSON.parse(unescape(html.slice(at + 15, html.indexOf("]'", at) + 1)));
    return list.filter((x) => x.filial_type === "TERMINAL").map((x) => atm("Ipoteka bank", {
      name: x.name, address: x.address, hours: (x.worktime || []).join("; "), lat: x.latitude, lng: x.longtitude
    }, "ipotekabank.uz"));
  },

  async "Tenge Bank"() {
    const out = [];
    for (let page = 1; page <= 30; page++) {
      const j = await getJson(`https://tengebank.uz/uz/api/map_new/atm?city=&page=${page}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
      });
      for (const x of j.data || []) out.push(atm("Tenge Bank", { name: x.title, address: x.address, hours: x.works, lat: x.coords?.[0], lng: x.coords?.[1] }, "tengebank.uz"));
      if (page >= (j.pages || 1)) break;
    }
    return out;
  },

  async "Asia Alliance Bank"() {
    // The first .filials_list on the page holds the ATMs (the second, the branches).
    const $ = cheerio.load(await get("https://aab.uz/uz/contacts/branches2/"));
    const out = [];
    $("div.filials_list").first().find("div.filial").each((_, el) => {
      const e = $(el);
      out.push(atm("Asia Alliance Bank", {
        name: e.find(".title").text(), address: e.find(".address").text(),
        hours: [e.find(".workdays").text(), e.find(".worktime").text()].join(" ").replace(/Ish (kunlari|vaqti):/g, " "),
        h24: e.attr("data-hours24") === "1" ? true : null, fx: e.attr("data-exchange") === "1",
        lat: e.attr("data-latitude"), lng: e.attr("data-longtitude")
      }, "aab.uz"));
    });
    return out;
  },

  async Anorbank() {
    const j = await getJson("https://anorbank.uz/api/locations.php?lang=uz");
    return (j.data || []).filter((x) => x.type === "atm").map((x) => atm("Anorbank", {
      name: x.name, address: x.address, hours: (Array.isArray(x.work_time) ? x.work_time : [x.work_time]).filter(Boolean).join("; "), lat: x.latitude, lng: x.longitude
    }, "anorbank.uz"));
  },

  async Agrobank() {
    // Titles say what the ATM does: "Paxtaobod tumani (cash in, konversiya)".
    const j = await getJson("https://agrobank.uz/api/v1/?action=pos.getList&lang=uz&page=0&pageSize=5000");
    const items = j.data?.items || j.data?.list || j.data || [];
    return (Array.isArray(items) ? items : []).filter((x) => x.type === "atm").map((x) => atm("Agrobank", {
      name: x.title, address: x.address, hours: x.workingTime, cashIn: /cash\s*in/i.test(x.title || ""), fx: /konversiya/i.test(x.title || ""),
      lat: x.coords?.[0], lng: x.coords?.[1]
    }, "agrobank.uz"));
  },

  async "Davr bank"() {
    const j = await getJson("https://abbdavr-bank.uz/api/product/api/atm-branch?type=ATM");
    return (j.data || []).map((x) => atm("Davr bank", {
      name: x.city, address: x.address, h24: x.day_and_night === true ? true : null,
      hours: x.start_time && x.end_time ? `${x.start_time}-${x.end_time}` : null, lat: x.latitude, lng: x.longitude
    }, "abbdavr-bank.uz"));
  },

  async Infinbank() {
    // The list infinbank.com/uz/branches/ shows under "Bankomatlar" (locations/js/app.*.js reads this host directly).
    const j = await getJson("https://dbop.infinbank.com:9443/api/v2/atm/list/");
    return (j.data || []).filter((x) => x.enabled !== 0).map((x) => {
      const ops = (x.availableOperations || []).map((o) => o.availableOperation).join(" ");
      const cards = cardsIn((x.processingTypes || []).map((p) => p.processingTypes).join(" "));
      return atm("Infinbank", {
        name: x.city, address: [x.region, x.city, x.address].filter(Boolean).join(", "), hours: x.workingTime,
        cards, cashIn: /CARD_INCREASE/.test(ops), fx: /EXCHANGE/.test(ops), lat: x.latitude, lng: x.longitude
      }, "infinbank.com");
    });
  }
};

export const OFFICIAL_ATM_BANKS = Object.keys(importers);

/** Runs every importer (or only the named banks); returns { atms, report } with per-bank counts or errors. */
export async function fetchOfficialAtms({ only } = {}) {
  const report = {};
  const all = [];
  for (const [bank, run] of Object.entries(importers)) {
    if (only && !only.includes(bank)) continue;
    try {
      const got = (await run()).filter(Boolean);
      if (!got.length) throw new Error("no ATMs");
      all.push(...got);
      report[bank] = { count: got.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const snapshot = bankSnapshot(bank);
      if (snapshot) {
        all.push(...snapshot);
        report[bank] = { count: snapshot.length, snapshot: true, error: message };
      } else {
        report[bank] = { error: message };
      }
    }
  }
  return { atms: all, report };
}
