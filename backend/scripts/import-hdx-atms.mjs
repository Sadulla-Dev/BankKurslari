// Free baseline: HOT/HDX "Financial Services of Uzbekistan" (ODbL, from OpenStreetMap).
// Downloads the GeoJSON zip, keeps amenity=atm in Tashkent city, and compares it with
// the banks' own lists and the national bank-services directory so only real gaps stand out.
// Run: npm run import:hdx-atms
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const HDX_URL = "https://production-raw-data-api.s3.amazonaws.com/ISO3/UZB/financial_services/hotosm_uzb_financial_services_osm_geojson.zip";
const GEOJSON_NAME = "financial_services.geojson";
const BBOX = { south: 41.10, north: 41.50, west: 69.00, east: 69.60 };
const GAP_M = 200;
const CELL = 0.01;

// Minimal ZIP reader for one named entry (no native unzip dependency).
function zipEntry(buffer, name) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Not a ZIP file");
  const count = buffer.readUInt16LE(eocd + 10);
  let pos = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error("Bad ZIP central directory");
    const method = buffer.readUInt16LE(pos + 10);
    const size = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const offset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.toString("utf8", pos + 46, pos + 46 + nameLen);
    if (fileName === name) {
      const localNameLen = buffer.readUInt16LE(offset + 26);
      const localExtraLen = buffer.readUInt16LE(offset + 28);
      const start = offset + 30 + localNameLen + localExtraLen;
      const data = buffer.subarray(start, start + size);
      return method === 8 ? inflateRawSync(data) : method === 0 ? data : (() => { throw new Error(`ZIP method ${method} not supported`); })();
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${name} not found in ZIP`);
}

function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((lng2 - lng1) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function nearestIndex(atms) {
  const grid = new Map();
  const key = (lat, lng) => `${Math.round(lat / CELL)},${Math.round(lng / CELL)}`;
  for (const a of atms) {
    const k = key(a.lat, a.lng);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(a);
  }
  return (lat, lng) => {
    const ci = Math.round(lat / CELL);
    const cj = Math.round(lng / CELL);
    let best = Infinity;
    for (let i = ci - 2; i <= ci + 2; i++) {
      for (let j = cj - 2; j <= cj + 2; j++) {
        for (const a of grid.get(`${i},${j}`) || []) best = Math.min(best, distanceM(lat, lng, a.lat, a.lng));
      }
    }
    return best;
  };
}

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

const response = await fetch(HDX_URL, {
  headers: { "user-agent": "qulaykurs-atm-collector/1.0" },
  signal: AbortSignal.timeout(120000)
});
if (!response.ok) throw new Error(`HDX download HTTP ${response.status}`);
const geo = JSON.parse(zipEntry(Buffer.from(await response.arrayBuffer()), GEOJSON_NAME).toString("utf8"));

let official = [];
try {
  official = JSON.parse(await readFile(join(DATA_DIR, "official-atms.json"), "utf8")).atms || [];
} catch { /* baseline comparison is optional */ }
let bankx = [];
try {
  bankx = JSON.parse(await readFile(join(DATA_DIR, "bankx-atms.json"), "utf8")).atms || [];
} catch { /* the portal is optional too */ }
const baseline = [...official, ...bankx].filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng));
const nearestOfficial = nearestIndex(baseline.filter((a) => a.lat >= BBOX.south && a.lat <= BBOX.north
  && a.lng >= BBOX.west && a.lng <= BBOX.east));

const inBox = geo.features.filter((f) => {
  const [lng, lat] = f.geometry?.coordinates || [];
  return f.properties?.amenity === "atm" && f.geometry?.type === "Point"
    && lat >= BBOX.south && lat <= BBOX.north && lng >= BBOX.west && lng <= BBOX.east;
});
const rows = inBox.filter((f) => f.properties.adm1_name === "Tashkent city").map((f) => {
  const p = f.properties;
  const [lng, lat] = f.geometry.coordinates;
  const d = nearestOfficial(lat, lng);
  return {
    bank: p.operator || p.name || p.name_en || p.name_uz || p.network || "Bankomat",
    address: p.addr_full || null,
    lat, lng,
    source: "OSM/HDX",
    osmId: p.id,
    district: p.adm2_name || null,
    nearestOfficialM: Number.isFinite(d) ? Math.round(d) : null,
    gapCandidate: Number.isFinite(d) && d > GAP_M
  };
});

const fetchedAt = new Date().toISOString();
const geojson = {
  type: "FeatureCollection",
  metadata: { source: HDX_URL, license: "ODbL", fetchedAt, city: "Tashkent", gapThresholdM: GAP_M },
  features: rows.map((r) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [r.lng, r.lat] },
    properties: r
  }))
};
const header = ["Bank Name", "Address", "Latitude", "Longitude", "Source", "Osm Id", "District", "Nearest Official M", "Gap Candidate"];
const line = (r) => [r.bank, r.address, r.lat, r.lng, r.source, r.osmId, r.district,
  r.nearestOfficialM, r.gapCandidate].map(csvCell).join(",");
const csv = [header.join(","), ...rows.map(line)].join("\r\n");
const gaps = rows.filter((r) => r.gapCandidate).sort((a, b) => b.nearestOfficialM - a.nearestOfficialM);
const gapCsv = [header.join(","), ...gaps.map(line)].join("\r\n");

await writeFile(join(DATA_DIR, "osm-atms-tashkent.geojson"), JSON.stringify(geojson));
await writeFile(join(DATA_DIR, "osm-atms-tashkent.csv"), csv + "\r\n");
await writeFile(join(DATA_DIR, "osm-atms-gaps.csv"), gapCsv + "\r\n");
console.log(JSON.stringify({
  fetchedAt,
  hdxFeatures: geo.features.length,
  baselineRecords: baseline.length,
  atmsInTashkentBbox: inBox.length,
  tashkentCity: rows.length,
  withBankName: rows.filter((r) => r.bank !== "Bankomat").length,
  withAddress: rows.filter((r) => r.address).length,
  gapCandidatesOverMG: rows.filter((r) => r.gapCandidate).length,
  output: ["data/osm-atms-tashkent.geojson", "data/osm-atms-tashkent.csv", "data/osm-atms-gaps.csv"]
}, null, 2));
