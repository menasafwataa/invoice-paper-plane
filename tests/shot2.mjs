import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import WebSocket from "ws";
const BASE = "https://menasafwataa.github.io/Almandoub-app";
const PORT = 9224;
const chrome = spawn("google-chrome", ["--headless=new","--disable-gpu","--no-sandbox","--hide-scrollbars",
  `--remote-debugging-port=${PORT}`,"--user-data-dir=/tmp/chrome-shot2","about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function target() { for (let i=0;i<40;i++){ try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const p=l.find(t=>t.type==="page"); if(p) return p; } catch{} await sleep(250);} throw new Error("no port"); }
const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate:false, maxPayload: 64*1024*1024 });
await new Promise((res,rej)=>{ws.once("open",res);ws.once("error",rej);});
let id=0; const waiting=new Map();
ws.on("message",(raw)=>{const m=JSON.parse(raw.toString()); if(m.id&&waiting.has(m.id)){waiting.get(m.id)(m);waiting.delete(m.id);}});
const send=(method,params={})=>new Promise((res)=>{const mid=++id;waiting.set(mid,res);ws.send(JSON.stringify({id:mid,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:1080,height:2340,deviceScaleFactor:1,mobile:true});
await send("Page.navigate",{url:`${BASE}/auth`}); await sleep(5000);
const clicked = await send("Runtime.evaluate",{expression:`(()=>{const b=[...document.querySelectorAll("button,a")].find(e=>/ابدأ على الجهاز|ابدأ الآن|تسجيل الدخول/.test(e.textContent||"")); if(b){b.click(); return b.textContent.trim();} return "none";})()`,returnByValue:true});
console.log("clicked:", clicked.result?.result?.value);
await sleep(8000);
for (const [path,name] of [["/","home"],["/invoices","invoices"]]) {
  await send("Page.navigate",{url:`${BASE}${path}`}); await sleep(8000);
  const s = await send("Page.captureScreenshot",{format:"png"});
  writeFileSync(`/tmp/shot-${name}-432.png`, Buffer.from(s.result.data,"base64"));
  const u = await send("Runtime.evaluate",{expression:"location.pathname",returnByValue:true});
  console.log(name,"at",u.result?.result?.value);
}
ws.close(); chrome.kill("SIGKILL"); console.log("done");
