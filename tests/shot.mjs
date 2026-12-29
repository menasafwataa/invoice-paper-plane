// لقطات من تطبيق الويب الحقيقي عبر CDP (مفيش puppeteer): ws الموجود في node_modules.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import WebSocket from "ws";

const BASE = process.argv[2] || "https://menasafwataa.github.io/Almandoub-app";
const OUT = process.argv[3] || "/tmp";
const PORT = 9223;

const chrome = spawn("google-chrome", [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
  `--remote-debugging-port=${PORT}`, "--user-data-dir=/tmp/chrome-shot-profile",
  "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error("chrome did not open a debugging port");
}

const page = await targets();
const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
let id = 0;
const waiting = new Map();
ws.on("message", (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((res) => {
  const mid = ++id;
  waiting.set(mid, res);
  ws.send(JSON.stringify({ id: mid, method, params }));
});

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1080, height: 2340, deviceScaleFactor: 1, mobile: true });

await send("Page.navigate", { url: `${BASE}/` });
await sleep(4000);
await send("Runtime.evaluate", { expression: `localStorage.setItem("web-intro-seen","1")` });
await send("Page.navigate", { url: `${BASE}/` });
await sleep(6000);

for (const [path, name] of [["/", "home"], ["/invoices", "invoices"]]) {
  await send("Page.navigate", { url: `${BASE}${path}` });
  await sleep(7000);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(`${OUT}/shot-${name}-432.png`, Buffer.from(shot.result.data, "base64"));
  const title = await send("Runtime.evaluate", { expression: "location.href + ' | ' + document.title", returnByValue: true });
  console.log(name, "->", title.result?.result?.value);
}
ws.close();
chrome.kill("SIGKILL");
console.log("done");
