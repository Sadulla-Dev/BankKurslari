// Builds the complete ATM list for Uzbekistan (and the Tashkent cut) from the banks' own lists, the national
// bank-services portal and the bank.uz filler. Run: npm run export:atm-master
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeAtms } from "../src/atmMerge.js";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const BOX = { south: 41.10, north: 41.50, west: 69.00, east: 69.60 };
const inTashkent = (a) => a.lat >= BOX.south && a.lat <= BOX.north && a.lng >= BOX.west && a.lng <= BOX.east;
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const yes = (v) => (v ? "yes" : "");

const officialFile = JSON.parse(await readFile(join(DATA_DIR, "official-atms.json"), "utf8"));
const official = Array.isArray(officialFile) ? officialFile : officialFile.atms || [];
let bankUz = [];
try { bankUz = JSON.parse(await readFile(join(DATA_DIR, "atms.json"), "utf8")); } catch { /* optional filler */ }
let bankx = [];
try { bankx = JSON.parse(await readFile(join(DATA_DIR, "bankx-atms.json"), "utf8")); } catch { /* optional portal */ }
const portal = Array.isArray(bankx) ? bankx : bankx.atms || [];
let cbuFile = [];
try { cbuFile = JSON.parse(await readFile(join(DATA_DIR, "cbu-atms.json"), "utf8")); } catch { /* optional register */ }
const cbu = Array.isArray(cbuFile) ? cbuFile : cbuFile.atms || [];

const { atms, report, official: officialMarked, extras } = mergeAtms(official, Array.isArray(bankUz) ? bankUz : [], portal, cbu);
const sorted = [...atms].sort((a, b) => a.bank.localeCompare(b.bank, "uz") || a.lat - b.lat || a.lng - b.lng);
const tashkent = sorted.filter(inTashkent);

// Every machine, not one pin per building: the banks' own records plus the bank.uz points the merge kept.
// Exact duplicate source rows (same bank, name, address and point) are one record with their services merged.
function uniqueRecords(list) {
  const byKey = new Map();
  for (const a of list) {
    const key = [a.bank, a.name || "", a.address || "", a.lat, a.lng].join("|");
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...a, cards: [...(a.cards || [])] }); continue; }
    prev.cards = [...new Set([...prev.cards, ...(a.cards || [])])];
    for (const k of ["cashIn", "usd", "fx", "h24"]) prev[k] = prev[k] || a[k];
  }
  return [...byKey.values()];
}
const raw = uniqueRecords([...officialMarked, ...extras])
  .sort((a, b) => a.bank.localeCompare(b.bank, "uz") || a.lat - b.lat || a.lng - b.lng);
const rawTashkent = raw.filter(inTashkent);

const header = ["Bank", "Name", "Address", "Landmark", "Latitude", "Longitude", "Source", "Approx",
  "Cards", "CashIn", "USD", "FX", "Open24h", "ATMsAtSpot", "InTashkent"];
const line = (a) => [a.bank, a.name, a.address, a.landmark, a.lat, a.lng, a.source, yes(a.approx),
  (a.cards || []).join("; "), yes(a.cashIn), yes(a.usd), yes(a.fx), yes(a.h24), a.n > 1 ? a.n : 1,
  yes(inTashkent(a))].map(csvCell).join(",");
const toCsv = (list) => [header.join(","), ...list.map(line)].join("\r\n") + "\r\n";

const feature = (a) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [a.lng, a.lat] },
  properties: {
    bank: a.bank, name: a.name || null, address: a.address || null, landmark: a.landmark || null,
    source: a.source, approx: !!a.approx, cards: a.cards || [], cashIn: !!a.cashIn, usd: !!a.usd,
    fx: !!a.fx, h24: !!a.h24, n: a.n || 1, tashkent: inTashkent(a)
  }
});
const toGeoJson = (list) => JSON.stringify({
  type: "FeatureCollection",
  metadata: { generatedAt: new Date().toISOString(), count: list.length, bbox: BOX, tashkentOnly: list === tashkent || list === rawTashkent },
  features: list.map(feature)
});

await writeFile(join(DATA_DIR, "atm-master.csv"), toCsv(sorted));
await writeFile(join(DATA_DIR, "atm-master.geojson"), toGeoJson(sorted));
await writeFile(join(DATA_DIR, "atm-master-tashkent.csv"), toCsv(tashkent));
await writeFile(join(DATA_DIR, "atm-master-tashkent.geojson"), toGeoJson(tashkent));
await writeFile(join(DATA_DIR, "atm-master-raw.csv"), toCsv(raw));
await writeFile(join(DATA_DIR, "atm-master-raw-tashkent.csv"), toCsv(rawTashkent));

const byBank = {};
for (const a of sorted) byBank[a.bank] = (byBank[a.bank] || 0) + 1;
console.log(JSON.stringify({
  merge: report,
  totalPins: sorted.length,
  tashkentPins: tashkent.length,
  rawAtms: raw.length,
  rawTashkent: rawTashkent.length,
  approxPins: sorted.filter((a) => a.approx).length,
  withAddress: sorted.filter((a) => a.address).length,
  byBank,
  output: ["data/atm-master.csv", "data/atm-master.geojson", "data/atm-master-tashkent.csv",
    "data/atm-master-tashkent.geojson", "data/atm-master-raw.csv", "data/atm-master-raw-tashkent.csv"]
}, null, 2));
