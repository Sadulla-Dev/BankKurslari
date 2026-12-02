// One ATM list for the map from three sources (backend/ATM_DATA_SOURCES.md):
//   - the banks' own lists (src/officialAtms.js): exact address, often hours, cards and services;
//   - the national bank-services portal (data/bankx-atms.json): every bank, with coordinates and card/service flags;
//   - the old bank.uz scrape (data/atms.json): broad, but 69% of its addresses are a branch or head office, not the ATM,
//     and its points pile up on one spot. It only fills gaps, and every point from it is marked approx.
// Output records drop empty fields to keep api/atms.json small:
//   { bank, name?, address?, landmark?, hours?, h24?, cards?, cashIn?, usd?, fx?, n?, approx?, lat, lng, source }
// n = how many ATMs of that bank stand at this spot (a building with a Humo and an Uzcard ATM is one pin).

const R = 6371000;
function meters(a, b) {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// "Xalq banki" / "Xalq Banki", "O‘zbekiston Milliy banki" / "NBU": one key per bank.
export const atmBankKey = (name) => {
  const k = String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (/milliy|^nbu/.test(k)) return "nbu";
  if (/sanoatqurilish|^sqb/.test(k)) return "sqb";
  if (/asiaalliance|^aab/.test(k)) return "aab";
  if (/mikrokredit|^mkb/.test(k)) return "mkbank";
  return k.replace(/bank(i)?$/, "");
};

// One spelling per bank in both the API and the CSV exports.
const BANK_NAMES = {
  aab: "Asia Alliance Bank",
  agro: "Agrobank",
  aloqa: "Aloqabank",
  anor: "Anorbank",
  apex: "APEX BANK",
  asaka: "Asakabank",
  avo: "AVO bank",
  brb: "BRB",
  davr: "Davr bank",
  eronsoderot: "Eron Soderot bank",
  garant: "Garant bank",
  hamkor: "Hamkorbank",
  infin: "Infinbank",
  ipakyuli: "Ipak Yuli Bank",
  ipoteka: "Ipoteka bank",
  kapital: "Kapitalbank",
  kdbbank: "KDB Bank Uzbekiston",
  kdbbankuzbekiston: "KDB Bank Uzbekiston",
  mkbank: "MKBank",
  my: "Mybank",
  nbu: "O‘zbekiston Milliy banki",
  octo: "Octobank",
  orientfinans: "Orient Finans Bank",
  poytaxt: "Poytaxt bank",
  saderat: "Eron Soderot bank",
  sqb: "O‘zsanoatqurilishbank",
  tenge: "Tenge Bank",
  trast: "Trastbank",
  turon: "Turon bank",
  universal: "Universal bank",
  uzum: "UZUM BANK",
  xalq: "Xalq banki",
  ziraat: "Ziraat Bank"
};
export const canonicalBankName = (name) => BANK_NAMES[atmBankKey(name)] || String(name || "Bankomat").trim();


/* ---------- a point far from the region its own address names ---------- */

// Region centres (lat, lng) and the words that name the region in an address. Toshkent city and Toshkent region
// share one centre: both are within reach of each other, and addresses mix them up.
// The last number is how far (km) from the centre a point of that region can be: Navoiy and Qoraqalpog‘iston are huge.
const REGIONS = [
  [41.31, 69.27, /toshkent|ташкент|тошкент|chirchiq|olmaliq|angren|bekobod|yangiyo/i, 150],
  [40.78, 72.34, /andijon|андижон|андижан/i, 120],
  [39.77, 64.42, /buxoro|бухоро|бухара/i, 250],
  [40.39, 71.78, /farg.ona|фарғона|фаргона|фергана|qo.qon|marg.ilon/i, 150],
  [40.12, 67.84, /jizzax|жиззах|джизак/i, 200],
  [41.55, 60.63, /xorazm|хоразм|хорезм|urganch|урганч|xiva/i, 120],
  [41.00, 71.67, /namangan|наманган/i, 120],
  [40.10, 65.38, /navoiy|навоий|навои|zarafshon|uchquduq/i, 350],
  [38.86, 65.79, /qashqadaryo|қашқадарё|кашкадарья|qarshi|қарши|shahrisabz/i, 200],
  [39.65, 66.96, /samarqand|самарқанд|самарканд/i, 150],
  [40.49, 68.78, /sirdaryo|сирдарё|сырдарья|guliston|гулистон/i, 120],
  [37.22, 67.28, /surxondaryo|сурхондарё|сурхандарья|termiz|термиз/i, 220],
  [42.46, 59.61, /qoraqalpog|қорақалпоғ|каракалпак|nukus|нукус/i, 400]
];

/** The address names one region and the point is farther from that region's centre than the region reaches. */
export function farFromNamedRegion(a) {
  if (!a.address) return false;
  // "Farg‘ona yo‘li", "Nukus ko‘chasi", "Samarqand Darvoza" are places in Tashkent, not the region: a region word
  // followed by a street / road / gate / market word does not count.
  // Also "Navoiy shox ko‘chasi", "A.Navoiy", "Toshkent MFY" (a neighbourhood in Namangan).
  const STREET = /^[\s'‘’ʼ"«»-]*\S*\s*(ko.?ch|kuch|yo.?l|кўч|куч|йўл|ул|улиц|darvoza|дарвоза|massiv|mavze|bozor|бозор|savdo|sho[xh]|шо[ҳх]|prosp|просп|mfy|мфй|mahall|маҳалл|qishlo|кишлок)/i;
  const PERSON = /(\b[a-zа-я]\.\s*|alisher\s+|алишер\s+)$/i;
  const names = (re) => {
    const g = new RegExp(re.source, "gi");
    for (const m of a.address.matchAll(g)) {
      const after = a.address.slice(m.index + m[0].length, m.index + m[0].length + 14);
      const before = a.address.slice(Math.max(0, m.index - 8), m.index);
      if (!STREET.test(after) && !PERSON.test(before)) return true;
    }
    return false;
  };
  const named = REGIONS.filter(([, , re]) => names(re));
  if (named.length !== 1) return false;
  const [lat, lng, , km] = named[0];
  return meters(a, { lat, lng }) > km * 1000;
}

/* ---------- merge ---------- */

const SAME_SPOT_M = 15;      // same source, same bank, closer than this: one pin
const CROSS_SOURCE_M = 30;   // the two directories place the same ATM a little differently
const COVERED_M = 300;       // a bank.uz point this close to the bank's own ATM is that ATM

// 40, 64 is inside Uzbekistan but thousands of times coarser than a real ATM pin; four decimals is about 11 m.
const decimals = (n) => {
  const s = String(n);
  const dot = s.indexOf(".");
  return dot < 0 ? 0 : s.length - dot - 1;
};
const coarseCoordinate = (a) => Math.min(decimals(a.lat), decimals(a.lng)) < 4;

function compact(a) {
  const out = { bank: a.bank };
  for (const k of ["name", "address", "landmark", "hours"]) if (a[k]) out[k] = a[k];
  if (a.h24) out.h24 = true;
  if (a.cards?.length) out.cards = a.cards;
  for (const k of ["cashIn", "usd", "fx", "approx"]) if (a[k]) out[k] = true;
  if (a.n > 1) out.n = a.n;
  out.lat = Math.round(a.lat * 1e6) / 1e6;
  out.lng = Math.round(a.lng * 1e6) / 1e6;
  out.source = a.source;
  return out;
}

/** Same bank, same spot: one record that counts them and keeps everything either one says. */
function groupSameSpot(list, tolerance = SAME_SPOT_M) {
  const out = [];
  const cells = new Map(); // ~100 m grid cells per bank, so the search stays local
  for (const a of list) {
    const key = `${atmBankKey(a.bank)}|${Math.round(a.lat * 1000)}|${Math.round(a.lng * 1000)}`;
    const near = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const k = `${atmBankKey(a.bank)}|${Math.round(a.lat * 1000) + dx}|${Math.round(a.lng * 1000) + dy}`;
      near.push(...(cells.get(k) || []));
    }
    const hit = near.find((b) => meters(a, b) < tolerance);
    if (hit) {
      hit.n += a.n || 1;
      hit.cards = [...new Set([...(hit.cards || []), ...(a.cards || [])])];
      for (const k of ["cashIn", "usd", "fx", "h24"]) hit[k] = hit[k] || a[k];
      for (const k of ["name", "address", "landmark", "hours"]) hit[k] = hit[k] || a[k];
      hit.approx = hit.approx && a.approx;
      continue;
    }
    const rec = { ...a, n: a.n || 1 };
    out.push(rec);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(rec);
  }
  return out;
}

/**
 * official: records from src/officialAtms.js. bankUz: data/atms.json ({ bank, name, address, lat, lng }).
 * bankx: data/bankx-atms.json — the national bank-services portal, coordinates included.
 * Returns the map's list and a small report.
 */
export function mergeAtms(official, bankUz = [], bankx = []) {
  const valid = (a) => Number.isFinite(a.lat) && Number.isFinite(a.lng) && a.lat > 37 && a.lat < 46 && a.lng > 55 && a.lng < 74;

  // Two coordinate-rich directories. The banks' own list comes first, so its address and source win when both describe
  // the same ATM; the portal then fills in cards/services and every bank the individual importers do not cover.
  const primaryRaw = [...official, ...bankx].filter(valid).map((a) => ({ ...a, bank: canonicalBankName(a.bank) }));

  // Points whose own data contradicts itself: the address names another region, or one bank puts more than three
  // different addresses on one spot (Xalq banki files district ATMs at the region centre).
  const spotAddresses = new Map();
  for (const a of primaryRaw) {
    const k = `${atmBankKey(a.bank)}|${a.lat.toFixed(4)}|${a.lng.toFixed(4)}`;
    if (!spotAddresses.has(k)) spotAddresses.set(k, new Set());
    spotAddresses.get(k).add(a.address);
  }
  const off = primaryRaw.map((a) => ({
    ...a,
    approx: !!(a.approx || coarseCoordinate(a) || farFromNamedRegion(a)
      || spotAddresses.get(`${atmBankKey(a.bank)}|${a.lat.toFixed(4)}|${a.lng.toFixed(4)}`).size > 3)
  }));

  // bank.uz: addresses used five or more times by one bank are a branch / head office placeholder, not the ATM's.
  const addrUse = new Map();
  for (const a of bankUz) {
    const k = `${atmBankKey(a.bank)}|${a.address}`;
    addrUse.set(k, (addrUse.get(k) || 0) + 1);
  }
  const officialByBank = new Map();
  for (const a of off) {
    const k = atmBankKey(a.bank);
    if (!officialByBank.has(k)) officialByBank.set(k, []);
    officialByBank.get(k).push(a);
  }
  let covered = 0;
  const extra = [];
  for (const a of bankUz.filter(valid)) {
    const mine = officialByBank.get(atmBankKey(a.bank)) || [];
    if (mine.some((o) => meters(a, o) < COVERED_M)) { covered++; continue; }
    const placeholder = addrUse.get(`${atmBankKey(a.bank)}|${a.address}`) >= 5;
    // One spelling per bank on the map: the bank's own ("Xalq banki", not bank.uz's "Xalq Banki").
    extra.push({ bank: mine[0]?.bank || canonicalBankName(a.bank), name: null, address: placeholder ? null : a.address, cards: [], lat: a.lat, lng: a.lng, approx: true, source: "bank.uz" });
  }

  const atms = groupSameSpot([...off, ...extra], CROSS_SOURCE_M).map(compact);
  const bankxCount = off.filter((a) => a.source === "bankxizmatlari.uz").length;
  const report = {
    official: official.length,
    bankx: bankxCount,
    primary: off.length,
    primaryApprox: off.filter((a) => a.approx).length,
    bankxApprox: off.filter((a) => a.source === "bankxizmatlari.uz" && a.approx).length,
    bankUzCovered: covered,
    bankUzAdded: extra.length,
    pins: atms.length
  };
  return { atms, report, official: off, extras: extra };
}
