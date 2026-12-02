// The map merge has to keep both directories without showing the same ATM twice (src/atmMerge.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { atmBankKey, canonicalBankName, mergeAtms } from "../src/atmMerge.js";

const point = (overrides = {}) => ({
  bank: "Xalq banki",
  name: "Bankomat",
  address: "Toshkent, Chilonzor",
  lat: 41.30012,
  lng: 69.30015,
  source: "xb.uz",
  ...overrides
});

test("bank names from both directories collapse to one spelling", () => {
  assert.equal(atmBankKey("Xalq Banki"), atmBankKey("Xalq banki"));
  assert.equal(canonicalBankName("Mikrokreditbank"), "MKBank");
  assert.equal(canonicalBankName("NBU"), "O‘zbekiston Milliy banki");
  assert.equal(canonicalBankName("O‘zsanoatqurilishbank"), "O‘zsanoatqurilishbank");
  assert.equal(canonicalBankName("Turonbank"), "Turon bank");
});

test("the same ATM in the official list and the portal is one pin with both sets of facts", () => {
  const official = [point({ cards: ["UZCARD"], source: "xb.uz" })];
  const portal = [point({ lat: 41.3001, lng: 69.3001, cards: ["HUMO"], cashIn: true, h24: true, source: "bankxizmatlari.uz" })];

  const { atms, report } = mergeAtms(official, [], portal);
  assert.equal(report.primary, 2);
  assert.equal(report.pins, 1);
  assert.equal(atms.length, 1);
  assert.equal(atms[0].n, 2);
  assert.equal(atms[0].source, "xb.uz");
  assert.deepEqual(atms[0].cards, ["UZCARD", "HUMO"]);
  assert.equal(atms[0].cashIn, true);
  assert.equal(atms[0].h24, true);
});

test("points outside Uzbekistan never reach the map", () => {
  const { atms, report } = mergeAtms([point({ lat: 0, lng: 0 })], [], [point({ lat: 51.5, lng: -0.1 })]);
  assert.equal(report.primary, 0);
  assert.equal(atms.length, 0);
});

test("bank.uz only fills a gap, and its pin is marked approximate", () => {
  const official = [point()];
  const near = point({ lat: 41.301, lng: 69.301, source: "bank.uz" }); // ~140 m: same site
  const far = point({ lat: 41.32, lng: 69.32, source: "bank.uz" }); // ~2.7 km: another ATM

  const { atms, report } = mergeAtms(official, [near, far]);
  assert.equal(report.bankUzCovered, 1);
  assert.equal(report.bankUzAdded, 1);
  assert.equal(atms.length, 2);
  const extra = atms.find((a) => a.source === "bank.uz");
  assert.equal(extra.approx, true);
  assert.equal(extra.address, far.address);
});

test("a coordinate shared by more than three addresses is flagged approximate", () => {
  const addresses = ["A", "B", "C", "D"].map((address) => point({ address, source: "bankxizmatlari.uz" }));
  const { atms } = mergeAtms([], [], addresses);
  assert.equal(atms.length, 1);
  assert.equal(atms[0].n, 4);
  assert.equal(atms[0].approx, true);
});

test("a coordinate under ~1 km precise is left off; one a little coarse is kept but flagged approximate", () => {
  const coarse = point({ lat: 40, lng: 64, address: "Buxoro viloyati", source: "bankxizmatlari.uz" });
  const rough = point({ lat: 41.311, lng: 69.241, address: "Toshkent", source: "bankxizmatlari.uz" });
  const exact = point({ lat: 41.311081, lng: 69.240562, address: "Toshkent", bank: "Kapitalbank", source: "bankxizmatlari.uz" });
  const { atms, report } = mergeAtms([], [], [coarse, rough, exact]);
  assert.equal(report.placeholdersDropped, 1);
  assert.equal(atms.length, 2);
  assert.equal(atms.find((a) => a.lat === 41.311).approx, true);
  assert.equal(atms.find((a) => a.lat === 41.311081).approx, undefined);
});

test("the portal's fallback spot, many banks with addresses all over the country, is left off the map", () => {
  const banks = ["Asia Alliance Bank", "Garant bank", "APEX BANK", "Ipak Yuli Bank"];
  const dump = Array.from({ length: 12 }, (_, i) =>
    point({ bank: banks[i % 4], address: `Qarshi tumani ${i}-uy`, lat: 41.311154, lng: 69.279747, source: "bankxizmatlari.uz" }));
  const real = point({ bank: "Kapitalbank", address: "Toshkent sh., Musaxanov 45", lat: 41.3125, lng: 69.2768, source: "kapitalbank.uz" });
  const { atms, report } = mergeAtms([real], [], dump);
  assert.equal(report.placeholdersDropped, 12);
  assert.deepEqual(atms.map((a) => a.bank), ["Kapitalbank"]);
});

test("a bank's office spot filing other towns' ATMs keeps only the town most of them name", () => {
  const at = { lat: 38.8595, lng: 65.798, bank: "Infinbank", source: "infinbank.com" };
  const qarshi = [1, 2, 3].map(() => point({ ...at, address: "Qashqadaryo viloyati, Qarshi sh., Islom Karimov ko‘ch. 272" }));
  const otherRegion = point({ ...at, address: "Farg'ona viloyati, Beshariq tum., Beshariq bozori" });
  const otherTown = point({ ...at, address: "Qashqadaryo viloyati, Kasbi tumani, Mustaqillik ko‘chasi" });
  const { atms, report } = mergeAtms([...qarshi, otherRegion, otherTown]);
  assert.equal(report.placeholdersDropped, 2);
  assert.equal(atms.length, 1);
  assert.equal(atms[0].n, 3);
});

test("a spot whose addresses name several towns with no clear winner is left off entirely", () => {
  const at = { lat: 39.7756, lng: 67.288, bank: "Xalq banki", source: "xb.uz" };
  const recs = ["Bulungʼur tumani F.Yoʼldosh 5-uy", "Narpay tumani Mirbozori", "Jomboy tuman Mustaqillik 2-uy", "Ғиждувон тумани Ҳамадоний 71"]
    .map((address) => point({ ...at, address }));
  const { atms } = mergeAtms(recs);
  assert.equal(atms.length, 0);
});
