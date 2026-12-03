// Guards against the map redrawing by itself: opens the map, touches nothing for 3 s and counts MapLibre's
// "render" events. A healthy idle map draws nothing; the resize loop of Dec 2026 drew ~60 frames a second.
//
//   node tools/map-idle-check.mjs [url]       default https://qulaykurs.uz/#/xarita; for a local build serve ./public
//                                             (or ./dist) and pass http://localhost:PORT/#/xarita
//   CHROME=/path/to/chrome node ...           when Chrome is not in a usual place
//
// Exit 0: idle map drew at most 2 frames (late tiles). Exit 1: it did not stay still, or the map never showed pins.
// Needs Node 22 (global WebSocket) and Chrome or Edge; no packages. Uses the network (API, tiles).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] || "https://qulaykurs.uz/#/xarita";
const MAX_IDLE_FRAMES = 2;
const candidates = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].filter(Boolean);
const exe = candidates.find((p) => existsSync(p));
if (!exe) { console.error("No Chrome or Edge found: set CHROME=/path/to/chrome"); process.exit(2); }

const port = 9222 + Math.floor(Math.random() * 700);
const profile = mkdtempSync(join(tmpdir(), "map-idle-"));
const chrome = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--headless=new", "--no-first-run", "--no-sandbox", "--window-size=1366,768", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, n = 0;
const waiting = new Map();
const done = (code) => { try { ws?.close(); } catch {} chrome.kill(); try { rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(code); };

try {
  for (let i = 0; i < 60 && !ws; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
      if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); }
    } catch { ws = null; await sleep(250); }
  }
  if (!ws) throw new Error("could not reach the browser");
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); };
  const send = (method, params = {}) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  let pins = 0;
  for (let i = 0; i < 80 && !pins; i++) { await sleep(500); pins = await run("document.querySelectorAll('.pin-wrap').length") || 0; }
  if (!pins) { console.error("FAIL: the map showed no pins within 40 s"); done(1); }
  await sleep(4000); // let the first tiles and the data settle
  await run("window.__idle = 0; S.map.on('render', () => window.__idle++); 0");
  await sleep(3000);
  const frames = await run("window.__idle");
  console.log(`pins ${pins}, frames drawn in 3 s without any input: ${frames} (allowed ${MAX_IDLE_FRAMES})`);
  if (frames > MAX_IDLE_FRAMES) { console.error("FAIL: the idle map keeps redrawing (see syncMapSize in public/app.js)"); done(1); }
  console.log("OK");
  done(0);
} catch (error) {
  console.error("ERROR:", error.message);
  done(2);
}
