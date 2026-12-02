// The map merge has to keep both directories without showing the same ATM twice (src/atmMerge.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { atmBankKey, canonicalBankName, mergeAtms } from "../src/atmMerge.js";

const point = (overrides = {}) => ({
  bank: "Xalq banki",
  name: "Bankomat",
  address: "Toshkent, Chilonzor",
  lat: 41.3,
  lng: 69.3,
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

test("a coarse in-country coordinate is kept but flagged approximate", () => {
  const coarse = point({ lat: 40, lng: 64, address: "Buxoro viloyati", source: "bankxizmatlari.uz" });
  const exact = point({ lat: 41.311081, lng: 69.240562, address: "Toshkent", source: "bankxizmatlari.uz" });
  const { atms } = mergeAtms([], [], [coarse, exact]);
  assert.equal(atms.length, 2);
  assert.equal(atms.find((a) => a.lat === 40).approx, true);
  assert.equal(atms.find((a) => a.lat > 41).approx, undefined);
});
