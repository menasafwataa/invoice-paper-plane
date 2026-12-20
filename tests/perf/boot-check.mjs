/**
 * فحص سريع: هل التطبيق بيرد على الـCDP بعد البوت ولا الخيط الرئيسي قافل؟
 *
 * الاستخدام (بعد البناء): node tests/perf/boot-check.mjs [--path /] [--wait 15000]
 * بيطبع OK <أول ٨٠ حرف من الشاشة> أو HUNG <عدد المحاولات اللي فشلت>.
 */
import { spawn } from "node:child_process";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const PATH = arg("path", "/");
const WAIT = Number(arg("wait", 15000));
const PORT = Number(arg("port", 8799));
const MOCK = Number(arg("mock-port", 8899));
const DEBUG = Number(arg("debug-port", 9365));

const kids = [];
const run = (cmd, args, env = {}) => {
  const p = spawn(cmd, args, { stdio: "ignore", env: { ...process.env, ...env }, detached: true });
  kids.push(p);
  return p;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

run(process.execPath, ["tests/perf/serve-static.mjs"], { SERVE_PORT: String(PORT) });
run(process.execPath, ["tests/perf/mock-supabase.mjs"], { MOCK_PORT: String(MOCK) });
run("/usr/bin/google-chrome", [
  "--headless=new",
  `--remote-debugging-port=${DEBUG}`,
  `--user-data-dir=/tmp/chrome-boot-${process.pid}`,
  "--no-sandbox",
  "--disable-gpu",
  "about:blank",
]);

try {
  await sleep(2500);
  const v = await (await fetch(`http://127.0.0.1:${DEBUG}/json/version`)).json();
  const ws = new WebSocket(v.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pend = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)(m.result);
      pend.delete(m.id);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const i = ++id;
      pend.set(i, res);
      ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Page.enable");
  await S("Runtime.enable");
  await S("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: "u-perf" } })); localStorage.setItem("scope-v1:u-perf", JSON.stringify({ company_id: "c-perf", branch_id: null }));`,
  });
  await S("Page.navigate", { url: `http://127.0.0.1:${PORT}${PATH}` });

  const started = Date.now();
  let last = "";
  let hung = 0;
  while (Date.now() - started < WAIT) {
    const res = await Promise.race([
      S("Runtime.evaluate", { expression: `(document.body ? document.body.innerText.slice(0, 80) : "no-body")`, returnByValue: true }),
      sleep(1500).then(() => null),
    ]);
    if (res && res.result && typeof res.result.value === "string") {
      last = res.result.value.replace(/\s+/g, " ").trim();
      if (last && last !== "no-body") {
        console.log(`OK ${Math.round(Date.now() - started)}ms :: ${last}`);
        ws.close();
        process.exit(0);
      }
    } else {
      hung += 1;
      if (hung >= 3) {
        console.log(`HUNG after ${hung} timeouts, ${Math.round(Date.now() - started)}ms`);
        ws.close();
        process.exit(2);
      }
    }
    await sleep(700);
  }
  console.log(`TIMEOUT ${Math.round(Date.now() - started)}ms :: ${last}`);
  ws.close();
  process.exit(3);
} catch (e) {
  console.log("ERR", e?.message ?? e);
  process.exit(4);
} finally {
  for (const k of kids) {
    try {
      process.kill(-k.pid, "SIGKILL");
    } catch {
      /* مات خلاص */
    }
  }
}
