// Refreshes the banks' own ATM lists and keeps every bank that did not run or failed.
// Run: npm run refresh:official-atms [-- --only=Kapitalbank,BRB]
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchOfficialAtms } from "../src/officialAtms.js";

const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const FILE = join(DATA_DIR, "official-atms.json");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length).split(",").map((s) => s.trim()).filter(Boolean) : undefined;

let previous = { atms: [], report: {} };
try { previous = JSON.parse(await readFile(FILE, "utf8")); } catch { /* first run */ }

const { atms, report } = await fetchOfficialAtms({ only });
const ok = new Set(Object.entries(report).filter(([, r]) => r.count > 0).map(([bank]) => bank));
const kept = (previous.atms || []).filter((a) => !ok.has(a.bank));
const next = {
  fetchedAt: ok.size ? Date.now() : previous.fetchedAt || 0,
  report: { ...(previous.report || {}), ...report },
  atms: [...kept, ...atms]
};
await writeFile(FILE, JSON.stringify(next));

console.log(JSON.stringify({
  refreshed: Object.fromEntries(Object.entries(report).map(([bank, r]) => [bank, r.count ?? `ERR ${r.error}`])),
  total: next.atms.length,
  keptFromPrevious: kept.length
}, null, 2));
