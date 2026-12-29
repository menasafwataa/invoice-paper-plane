import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import WebSocket from "ws";
const BASE = "https://menasafwataa.github.io/Almandoub-app";
const PORT = 9233;
const chrome = spawn("google-chrome", ["--headless=new","--disable-gpu","--no-sandbox","--hide-scrollbars",
  `--remote-debugging-port=${PORT}`,"--user-data-dir=/tmp/chrome-shot9","about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function target(){for(let i=0;i<60;i++){try{const l=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();const p=l.find(t=>t.type==="page");if(p)return p;}catch{}await sleep(200);}throw new Error("no port");}
const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl,{perMessageDeflate:false,maxPayload:64*1024*1024});
await new Promise((res,rej)=>{ws.once("open",res);ws.once("error",rej);});
let id=0;const waiting=new Map();
ws.on("message",(raw)=>{const m=JSON.parse(raw.toString());if(m.id&&waiting.has(m.id)){waiting.get(m.id)(m);waiting.delete(m.id);}});
const send=(m,p={})=>new Promise((res)=>{const mid=++id;waiting.set(mid,res);ws.send(JSON.stringify({id:mid,method:m,params:p}));});
const js=async(e)=>{const r=await send("Runtime.evaluate",{expression:e,returnByValue:true,awaitPromise:true});return r.result?.result?.value ?? r.result?.exceptionDetails?.text;}
const clickText=(re)=>js(`(()=>{const els=[...document.querySelectorAll("button,a,[role=button]")];const b=els.find(e=>new RegExp(${JSON.stringify(re)}).test(e.textContent||""));if(!b)return "none";b.click();return (b.textContent||"").trim();})()`);
const shot=async(name)=>{const s=await send("Page.captureScreenshot",{format:"png"});writeFileSync(`/tmp/shot-${name}.png`,Buffer.from(s.result.data,"base64"));return name;};
await send("Page.enable");await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:412,height:915,deviceScaleFactor:2,mobile:true});
await send("Page.navigate",{url:`${BASE}/auth`});await sleep(7000);
console.log("intro:", await clickText("افتح على الويب"));
await sleep(4000);
console.log("device:", await clickText("الجهاز"));
await sleep(10000);
console.log("path now:", await js("location.pathname"));
for (let i=0;i<8;i++){ let c = await clickText("التالي"); if(c==="none") c = await clickText("ابدأ الآن"); if(c==="none") c = await clickText("بعدين"); if(c==="none") break; await sleep(1500);} await sleep(6000);
console.log("home:", await js("location.pathname"));
await send("Page.navigate",{url:`${BASE}/new-invoice`});await sleep(9000);
console.log("invoice path:", await js("location.pathname"));
// focus the item input and type
console.log("inputs:", await js(`[...document.querySelectorAll("input")].map((e,i)=>i+":"+(e.getAttribute("aria-label")||"")+"="+e.value).join(" | ")`));
const typed = await js(`(()=>{const el=[...document.querySelectorAll("input")].find(e=>e.getAttribute("aria-label")==="الصنف");if(!el)return "no input";el.focus();const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;set.call(el,"جلال");el.dispatchEvent(new Event("input",{bubbles:true}));return "typed";})()`);
console.log("typed:", typed);
await sleep(2500);
await shot("437-items");
console.log("SHEET:", await js(`(()=>{const d=[...document.querySelectorAll("div")].filter(e=>(e.className||"").includes("z-[60]"));if(!d.length)return "NO SHEET";return JSON.stringify(d.map(e=>{const r=e.getBoundingClientRect();return {text:(e.innerText||"").slice(0,300),rect:{top:Math.round(r.top),bottom:Math.round(r.bottom),h:Math.round(r.height)}}}));})()`));
console.log("STATUS LINE:", await js(`(()=>{const e=document.querySelector('[data-item-status]');if(!e)return "NO STATUS LINE";const r=e.getBoundingClientRect();return JSON.stringify({text:(e.innerText||"").replace(/\n/g," ").slice(0,160),top:Math.round(r.top),h:Math.round(r.height)});})()`));
console.log("body has message:", await js(`document.body.innerText.includes("الأصناف لسه ما نزلتش") + "/" + document.body.innerText.includes("مفيش صنف بالاسم ده")`));
console.log("version:", await js(`(document.body.innerText.match(/1\\.9\\.\\d+/g)||[]).join(",")`));
ws.close(); chrome.kill("SIGKILL"); console.log("done");
