import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import WebSocket from "ws";
const BASE = "https://menasafwataa.github.io/Almandoub-app";
const PORT = 9225;
const chrome = spawn("google-chrome", ["--headless=new","--disable-gpu","--no-sandbox","--hide-scrollbars",
  `--remote-debugging-port=${PORT}`,"--user-data-dir=/tmp/chrome-shot3","about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function target(){for(let i=0;i<60;i++){try{const l=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();const p=l.find(t=>t.type==="page");if(p)return p;}catch{}await sleep(200);}throw new Error("no port");}
const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl,{perMessageDeflate:false,maxPayload:64*1024*1024});
await new Promise((res,rej)=>{ws.once("open",res);ws.once("error",rej);});
let id=0;const waiting=new Map();
ws.on("message",(raw)=>{const m=JSON.parse(raw.toString());if(m.id&&waiting.has(m.id)){waiting.get(m.id)(m);waiting.delete(m.id);}});
const send=(m,p={})=>new Promise((res)=>{const mid=++id;waiting.set(mid,res);ws.send(JSON.stringify({id:mid,method:m,params:p}));});
const evalJs=async(expr)=>{const r=await send("Runtime.evaluate",{expression:expr,returnByValue:true,awaitPromise:true});return r.result?.result?.value;};
await send("Page.enable");await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:1080,height:2340,deviceScaleFactor:1,mobile:true});
await send("Page.navigate",{url:`${BASE}/auth`});await sleep(6000);
console.log("PATH:", await evalJs("location.pathname"));
console.log("BUTTONS:", JSON.stringify(await evalJs(`[...document.querySelectorAll("button,a,[role=button]")].map(e=>(e.textContent||"").trim()).filter(Boolean).slice(0,15)`)));
console.log("BODY:", (await evalJs("document.body.innerText")).slice(0,200).replace(/\n/g," | "));
const clicked = await evalJs(`(()=>{const els=[...document.querySelectorAll("button,a,[role=button]")];const b=els.find(e=>/الجهاز/.test(e.textContent||""))||els[0];if(!b)return "none";b.click();return (b.textContent||"").trim();})()`);
console.log("CLICKED:", clicked);
await sleep(9000);
console.log("AFTER:", await evalJs("location.pathname"));
const s1 = await send("Page.captureScreenshot",{format:"png"});
writeFileSync("/tmp/shot-after-click.png", Buffer.from(s1.result.data,"base64"));
ws.close(); chrome.kill("SIGKILL");
