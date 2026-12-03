// One ATM list for the map from three sources (backend/ATM_DATA_SOURCES.md):
//   - the banks' own lists (src/officialAtms.js): exact address, often hours, cards and services;
//   - the national bank-services portal (data/bankx-atms.json): every bank, with coordinates and card/service flags;
//   - the Central Bank register (data/cbu-atms.json): exact coordinates, but last updated in 2023, so it only adds
//     ATMs no fresher directory has, and only for banks it lists;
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
  if (/^ipakyo?u?li/.test(k)) return "ipakyuli"; // the Central Bank register writes "Ipak Yo‘li"
  if (/^kdb/.test(k)) return "kdbbank";
  // "Ziraat Bank Uzbekistan", "KDB Bank O‘zbekiston": the country after the name is not part of it.
  return k.replace(/(o?u?zbekiston|uzbekistan)$/, "").replace(/bank(i)?$/, "");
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

/* ---------- placeholder spots: where a list files ATMs whose place it does not know ---------- */

// Cyrillic -> Latin, close enough to compare place names ("Ғиждувон" and "G‘ijduvon" are one town).
const CYR = { а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "q",
  л: "l", м: "m", н: "n", о: "o", ў: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ҳ: "h", ц: "s", ч: "ch",
  ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya" };
const placeKey = (word) => [...word.toLowerCase()].map((c) => CYR[c] ?? c).join("")
  .replace(/[^a-z]/g, "").replace(/x/g, "h").replace(/kh/g, "h").replace(/q/g, "k").replace(/(.)\1+/g, "$1");

/**
 * The towns and districts an address names: the word before "tumani", "shahri", "sh.", "туман" and the like
 * ("Zomin tumani" -> zomin, "Jizzax shahri" -> jizzah). Regions ("viloyati") are left out: a region centre is not a place.
 */
export function addressPlaces(address) {
  const out = new Set();
  const re = /([\p{L}'‘’ʼ`-]{3,})\s*(?:tumani|tuman|tum\.|t\.|shahri|shahar|shaxri|shaxar|shahrida|sh\.|туман\p{L}*|т\.|шаҳри|шахри|шаҳар|шахар|ш\.)(?![\p{L}])/giu;
  for (const m of String(address || "").matchAll(re)) {
    const k = placeKey(m[1]);
    if (k.length >= 3 && !/^(viloyat|toshkentviloyat)$/.test(k)) out.add(k);
  }
  return out;
}

// Portal and list fallbacks: one point given to many banks' ATMs whose place is unknown (the portal files them at
// Amir Temur square in Tashkent), or a coordinate with fewer than two decimals (40, 64 is a field in Navoiy region).
const DUMP_MIN_BANKS = 3;
const DUMP_MIN_ADDRESSES = 10;

/**
 * Which records of the coordinate-rich lists stand where they do not belong; they are left off the map.
 *  - a dump: one exact spot holding many banks and many different addresses, or a coordinate coarser than ~1 km;
 *  - a bank's spot whose addresses name different towns: a branch or region office the bank files its ATMs at.
 *    The records naming the town most of them name stay (the office is in it); the rest go. With no clear majority
 *    the whole spot goes.
 */
export function placeholderRecords(list) {
  const drop = new Set();
  const spot = (a) => `${a.lat.toFixed(4)}|${a.lng.toFixed(4)}`;
  const bySpot = new Map();
  for (const a of list) {
    if (Math.min(decimals(a.lat), decimals(a.lng)) < 2) { drop.add(a); continue; }
    const k = spot(a);
    if (!bySpot.has(k)) bySpot.set(k, []);
    bySpot.get(k).push(a);
  }
  for (const recs of bySpot.values()) {
    const banks = new Set(recs.map((a) => atmBankKey(a.bank)));
    const addresses = new Set(recs.map((a) => String(a.address || "").trim().toLowerCase()));
    if (banks.size >= DUMP_MIN_BANKS && addresses.size >= DUMP_MIN_ADDRESSES) { recs.forEach((a) => drop.add(a)); continue; }
    for (const bank of banks) {
      const mine = recs.filter((a) => atmBankKey(a.bank) === bank);
      const places = mine.map((a) => addressPlaces(a.address));
      if (new Set(places.flatMap((ps) => [...ps])).size < 2) continue;
      // This spot files ATMs of several towns. One whose address names another region is wrong wherever it
      // stands, so it goes first and has no vote: a Qarshi office filing Farg‘ona ATMs keeps its Qarshi ones.
      const voters = [];
      mine.forEach((a, i) => (farFromNamedRegion(a) ? drop.add(a) : voters.push(i)));
      const named = new Map();
      voters.forEach((i) => places[i].forEach((p) => named.set(p, (named.get(p) || 0) + 1)));
      if (named.size < 2) continue;
      const [top, topCount] = [...named].sort((x, y) => y[1] - x[1])[0];
      const naming = voters.filter((i) => places[i].size).length;
      const clear = topCount * 2 > naming;
      voters.forEach((i) => { if (!clear || (places[i].size && !places[i].has(top))) drop.add(mine[i]); });
    }
  }
  return drop;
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
 * cbu: data/cbu-atms.json — the Central Bank register; fills gaps after the two directories, before bank.uz.
 * Returns the map's list and a small report.
 */
export function mergeAtms(official, bankUz = [], bankx = [], cbu = []) {
  const valid = (a) => Number.isFinite(a.lat) && Number.isFinite(a.lng) && a.lat > 37 && a.lat < 46 && a.lng > 55 && a.lng < 74;

  // Two coordinate-rich directories. The banks' own list comes first, so its address and source win when both describe
  // the same ATM; the portal then fills in cards/services and every bank the individual importers do not cover.
  const allPrimary = [...official, ...bankx].filter(valid).map((a) => ({ ...a, bank: canonicalBankName(a.bank) }));
  // Records filed at a placeholder spot are left out: a wrong pin is worse than none (placeholderRecords).
  const placeholders = placeholderRecords(allPrimary);
  const primaryRaw = allPrimary.filter((a) => !placeholders.has(a));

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

  // Central Bank register: an ATM of the same bank already within COVERED_M is the same machine (or replaced it).
  const nearMine = (byBank, a, m) => (byBank.get(atmBankKey(a.bank)) || []).some((o) => meters(a, o) < m);
  const primaryByBank = new Map();
  for (const a of off) {
    const k = atmBankKey(a.bank);
    if (!primaryByBank.has(k)) primaryByBank.set(k, []);
    primaryByBank.get(k).push(a);
  }
  // Only banks the fresher directories know: the register (2023) still lists banks since renamed or closed
  // (Qishloq qurilish bank, Savdogar, Turkiston, Ravnaq, Madad Invest), and a pin under an old name misleads.
  const cbuValid = cbu.filter((a) => valid(a) && primaryByBank.has(atmBankKey(a.bank)))
    .map((a) => ({ ...a, bank: canonicalBankName(a.bank) }));
  const cbuPlaceholders = placeholderRecords(cbuValid);
  let cbuCovered = 0;
  const cbuExtra = [];
  for (const a of cbuValid) {
    if (cbuPlaceholders.has(a)) continue;
    if (nearMine(primaryByBank, a, COVERED_M)) { cbuCovered++; continue; }
    cbuExtra.push({
      bank: a.bank, name: null, address: a.address, cards: a.cards || [], cashIn: a.cashIn, fx: a.fx,
      lat: a.lat, lng: a.lng, approx: !!(coarseCoordinate(a) || farFromNamedRegion(a)), source: "cbu.uz"
    });
  }

  // bank.uz: addresses used five or more times by one bank are a branch / head office placeholder, not the ATM's.
  const addrUse = new Map();
  for (const a of bankUz) {
    const k = `${atmBankKey(a.bank)}|${a.address}`;
    addrUse.set(k, (addrUse.get(k) || 0) + 1);
  }
  const officialByBank = new Map();
  for (const a of [...off, ...cbuExtra]) {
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

  const atms = groupSameSpot([...off, ...cbuExtra, ...extra], CROSS_SOURCE_M).map(compact);
  const bankxCount = off.filter((a) => a.source === "bankxizmatlari.uz").length;
  const report = {
    official: official.length,
    bankx: bankxCount,
    primary: off.length,
    placeholdersDropped: placeholders.size,
    primaryApprox: off.filter((a) => a.approx).length,
    bankxApprox: off.filter((a) => a.source === "bankxizmatlari.uz" && a.approx).length,
    cbu: cbu.length,
    cbuPlaceholdersDropped: cbuPlaceholders.size,
    cbuCovered,
    cbuAdded: cbuExtra.length,
    bankUzCovered: covered,
    bankUzAdded: extra.length,
    pins: atms.length
  };
  return { atms, report, official: off, extras: [...cbuExtra, ...extra] };
}
