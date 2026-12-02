// Fails if the generated ATM files are incomplete or internally inconsistent.
// Run: npm run validate:atm-data
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const BOX = { south: 41.10, north: 41.50, west: 69.00, east: 69.60 };
const inTashkent = (lat, lng) => lat >= BOX.south && lat <= BOX.north && lng >= BOX.west && lng <= BOX.east;
const inUzbekistan = (lat, lng) => lat > 37 && lat < 46 && lng > 55 && lng < 74;
const errors = [];

function check(condition, message) {
  if (!condition) errors.push(message);
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.some((v) => v !== "")).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

async function json(file) {
  return JSON.parse(await readFile(join(DATA_DIR, file), "utf8"));
}

async function csv(file) {
  return parseCsv(await readFile(join(DATA_DIR, file), "utf8"));
}

const bankxFile = await json("bankx-atms.json");
const bankx = Array.isArray(bankxFile) ? bankxFile : bankxFile.atms || [];
const officialFile = await json("official-atms.json");
const official = Array.isArray(officialFile) ? officialFile : officialFile.atms || [];

check(!Array.isArray(bankxFile) ? bankxFile.records === bankx.length : true, "bankx: records does not match atms length");
check(!Array.isArray(bankxFile) ? bankxFile.listTotal === bankx.length : true, "bankx: list total does not match imported records");
check(!Array.isArray(bankxFile) ? bankxFile.withCoords === bankx.length : true, "bankx: not every record has coordinates");
check(!Array.isArray(bankxFile) ? Object.keys(bankxFile.unknownLogos || {}).length === 0 : true, "bankx: unknown bank logos");
check(bankx.every((a) => inUzbekistan(a.lat, a.lng)), "bankx: coordinate outside Uzbekistan");
check(bankx.every((a) => a.bank && a.name && a.address), "bankx: empty bank, name or address");
check(new Set(bankx.map((a) => a.portalId)).size === bankx.length, "bankx: duplicate portal id");
check(official.every((a) => inUzbekistan(a.lat, a.lng)), "official: coordinate outside Uzbekistan");
check(official.every((a) => a.bank), "official: empty bank");

const master = await csv("atm-master.csv");
const tashkent = await csv("atm-master-tashkent.csv");
const raw = await csv("atm-master-raw.csv");
const rawTashkent = await csv("atm-master-raw-tashkent.csv");
const coordinate = (r) => [Number(r.Latitude), Number(r.Longitude)];

for (const [name, rows] of [["master", master], ["tashkent", tashkent], ["raw", raw], ["raw-tashkent", rawTashkent]]) {
  check(rows.length > 0, `${name}: empty file`);
  check(rows.every((r) => inUzbekistan(...coordinate(r))), `${name}: coordinate outside Uzbekistan`);
  check(rows.every((r) => r.Bank && r.Source), `${name}: empty Bank or Source`);
  const key = (r) => [r.Bank, r.Name, r.Address, r.Latitude, r.Longitude].join("|");
  check(new Set(rows.map(key)).size === rows.length, `${name}: exact duplicate rows`);
}

check(master.every((r) => Number(r.ATMsAtSpot) >= 1), "master: invalid ATMsAtSpot");
check(tashkent.length === master.filter((r) => r.InTashkent === "yes").length, "tashkent: does not match master filter");
check(tashkent.every((r) => inTashkent(...coordinate(r)) && r.InTashkent === "yes"), "tashkent: row outside the Tashkent bbox");
check(rawTashkent.length === raw.filter((r) => r.InTashkent === "yes").length, "raw-tashkent: does not match raw filter");
check(rawTashkent.every((r) => inTashkent(...coordinate(r)) && r.InTashkent === "yes"), "raw-tashkent: row outside the Tashkent bbox");

const summary = {
  bankx: bankx.length,
  bankxBanks: new Set(bankx.map((a) => a.bank)).size,
  official: official.length,
  officialBanks: new Set(official.map((a) => a.bank)).size,
  masterPins: master.length,
  tashkentPins: tashkent.length,
  rawRecords: raw.length,
  rawTashkent: rawTashkent.length,
  banks: new Set(master.map((r) => r.Bank)).size,
  withAddress: master.filter((r) => r.Address).length,
  approx: master.filter((r) => r.Approx === "yes").length,
  atmsAtSpots: master.reduce((sum, r) => sum + Number(r.ATMsAtSpot), 0),
  sources: master.reduce((out, r) => ((out[r.Source] = (out[r.Source] || 0) + 1), out), {})
};

if (errors.length) {
  console.error(`ATM data check failed (${errors.length}):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log("ATM data check: OK");
}
console.log(JSON.stringify(summary, null, 2));
