/**
 * قياس المسار الكامل: فتح القايمة → فتح فاتورة جديدة → إضافة أصناف → الرجوع للقايمة.
 *
 * الفرق عن `invoice-add-item.mjs`: ده بيقيس **الانتقال نفسه** (رسم الشاشة من الصفر) مش أحداث
 * الطابور بس، وبيفصل بروفايل CPU لكل مرحلة عشان نعرف أطول long task جوه أنهي دالة.
 *
 * الاستخدام:
 *   node tests/perf/invoice-path.mjs --label before
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const LABEL = arg("label", "run");
const MOCK_PORT = Number(arg("mock-port", 8899));
const SERVE_PORT = Number(arg("port", 8791));
const DEBUG_PORT = Number(arg("debug-port", 9334));
const SHOT = arg("shot", "");

const children = [];
const start = (cmd, argv, env = {}) => {
  const p = spawn(cmd, argv, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env } });
  children.push(p);
  p.stderr.on("data", (d) => {
    const s = String(d);
    if (/READY/.test(s)) process.stderr.write(`[${cmd.split("/").pop()}] ${s}`);
  });
  return p;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitHttp = async (url, tries = 120) => {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return true;
    } catch {
      /* لسه */
    }
    await sleep(250);
  }
  return false;
};

async function connect(debugPort) {
  let wsUrl = null;
  for (let i = 0; i < 120 && !wsUrl; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      wsUrl = (await r.json()).webSocketDebuggerUrl;
    } catch {
      await sleep(250);
    }
  }
  if (!wsUrl) throw new Error("chrome did not expose CDP");
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const myId = ++id;
      pending.set(myId, { res, rej });
      ws.send(JSON.stringify({ id: myId, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { ws, send };
}

/** أعلى الدوال بالوقت الذاتي من بروفايل V8. */
function topOf(profile, n = 8) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const self = new Map();
  const deltas = profile.timeDeltas ?? [];
  profile.samples?.forEach((id, i) => {
    const node = byId.get(id);
    if (!node) return;
    const f = node.callFrame;
    const key = `${f.functionName || "(anon)"} @ ${(f.url || "").split("/").pop()}:${f.lineNumber + 1}:${f.columnNumber}`;
    self.set(key, (self.get(key) ?? 0) + (deltas[i] ?? 0));
  });
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([fn, us]) => ({ fn, ms: Math.round(us / 1000) }));
}

const main = async () => {
  start(process.execPath, ["tests/perf/mock-supabase.mjs"], { MOCK_PORT: String(MOCK_PORT) });
  start(process.execPath, ["tests/perf/serve-static.mjs"], { SERVE_PORT: String(SERVE_PORT) });
  start("/usr/bin/google-chrome", [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    "--user-data-dir=/tmp/chrome-path",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--window-size=430,932",
    "about:blank",
  ]);

  try {
    if (!(await waitHttp(`http://127.0.0.1:${MOCK_PORT}/rest/v1/products?select=id&limit=1`))) throw new Error("mock down");
    if (!(await waitHttp(`http://127.0.0.1:${SERVE_PORT}/`))) throw new Error("serve down");

    const { ws, send } = await connect(DEBUG_PORT);
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const S = (m, p) => send(m, p, sessionId);
    await S("Page.enable");
    await S("Runtime.enable");
    const evaluate = async (expression) => {
      const r = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 120000 });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
      return r.result?.value;
    };

    await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}/` });
    await sleep(2000);
    await evaluate(`(() => {
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: "u-perf" } }));
      localStorage.setItem("scope-v1:u-perf", JSON.stringify({ company_id: "c-perf", branch_id: null }));
      return true;
    })()`);

    // أداة تسجيل long tasks + انتظار هدوء، بتتزرع قبل كل تحميل.
    const instrument = `
      window.__long = [];
      try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }); }).observe({ entryTypes: ["longtask"] }); } catch {}
    `;
    await S("Page.addScriptToEvaluateOnNewDocument", { source: instrument });
    await S("Profiler.enable");
    await S("Profiler.setSamplingInterval", { interval: 500 });

    const phases = [];
    const runPhase = async (name, path, marker, { typeItems = 0 } = {}) => {
      await S("Profiler.start");
      const t0 = Date.now();
      await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}${path}` });
      // نستنى العلامة (نص في الشاشة) أو مهلة
      await evaluate(`(async () => {
        const until = Date.now() + 60000;
        while (Date.now() < until) {
          if (document.body && document.body.innerText.includes(${JSON.stringify(marker)})) return true;
          await new Promise((r) => setTimeout(r, 150));
        }
        return false;
      })()`);
      // هدوء: مفيش long task لمدة ١٫٢ ثانية
      await evaluate(`(async () => {
        let last = performance.now();
        const obs = new PerformanceObserver(() => { last = performance.now(); });
        try { obs.observe({ entryTypes: ["longtask"] }); } catch {}
        const t = performance.now();
        while (performance.now() - t < 25000) {
          await new Promise((r) => setTimeout(r, 200));
          if (performance.now() - last > 1200) break;
        }
        obs.disconnect();
        return true;
      })()`);

      let typed = null;
      if (typeItems > 0) {
        const focusField = `(() => {
          const labels = [...document.querySelectorAll("p.lbl")].filter((p) => p.textContent.trim() === "الصنف");
          const input = labels[0]?.parentElement?.querySelector("input");
          if (!input) return false;
          input.focus();
          return true;
        })()`;
        for (let i = 0; i < typeItems; i++) {
          await evaluate(focusField);
          for (const ch of `صنف ${100 + i}`) await S("Input.insertText", { text: ch });
          await S("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
          await S("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
          await evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
        }
        typed = typeItems;
      }

      const { profile } = await S("Profiler.stop");
      const long = await evaluate(`window.__long ?? []`);
      phases.push({
        name,
        path,
        wallMs: Date.now() - t0,
        typed,
        longTasks: long.length,
        maxFreezeMs: long.reduce((m, e) => Math.max(m, e.dur), 0),
        freezesOver100: long.filter((e) => e.dur >= 100).length,
        totalLongMs: long.reduce((s, e) => s + e.dur, 0),
        longest: [...long].sort((a, b) => b.dur - a.dur).slice(0, 3),
        top: topOf(profile),
      });
    };

    await runPhase("invoices-list", "/invoices", "الفواتير");
    await runPhase("new-invoice", "/new-invoice", "الصنف", { typeItems: 7 });
    await runPhase("back-to-list", "/invoices", "الفواتير");
    await runPhase("parties", "/parties", "العملاء");

    if (SHOT) {
      const shot = await S("Page.captureScreenshot", { format: "png" });
      writeFileSync(SHOT, Buffer.from(shot.data, "base64"));
    }

    const out = { label: LABEL, commit: (await import("node:child_process")).execSync("git rev-parse --short HEAD").toString().trim(), phases };
    console.log(JSON.stringify(out, null, 2));
    ws.close();
  } finally {
    for (const c of children) {
      try {
        c.kill("SIGKILL");
      } catch {
        /* مات خلاص */
      }
    }
  }
};

main().catch((e) => {
  console.error("FAILED", e?.message ?? e);
  for (const c of children) {
    try {
      c.kill("SIGKILL");
    } catch {
      /* مات خلاص */
    }
  }
  process.exit(1);
});
