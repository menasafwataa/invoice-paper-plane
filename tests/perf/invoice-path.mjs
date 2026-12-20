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
  // detached: عشان نقدر نقتل **مجموعة** العمليات. كروم بيفتح عشرات العمليات، وقتل الأب لوحده
  // كان بيسيب مئات الـzombie ورا كل تشغيل (٧٧٩ اتلقوا في الساندبوكس، ٢٠ ديسمبر ٢٠٢٦).
  const p = spawn(cmd, argv, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env }, detached: true });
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
    `--user-data-dir=/tmp/chrome-path-${LABEL}`,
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
    await S("Network.enable");
    /**
     * `--offline`: السيرفر مقطوع، والتطبيق زي ما هو على الجهاز (زي الـAPK).
     * القطع على عنوان الـmock بس، عشان التطبيق نفسه يفضل بيتحمّل من السيرفر المحلي.
     */
    if (process.argv.includes("--offline")) {
      await S("Network.setBlockedURLs", { urls: [`http://127.0.0.1:${MOCK_PORT}/*`] });
    }
    const evaluate = async (expression) => {
      const r = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 120000 });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
      return r.result?.value;
    };

    // الجلسة بتتزرع **قبل** ما التطبيق يشتغل: أول تحميل بقى بيروح على /auth لو مفيش جلسة،
    // فحقنها بعد أول تحميل كان بيخلي الهارنس يلف حوالين شاشة الدخول (٢٠ ديسمبر ٢٠٢٦).
    await S("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        try {
          localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: "u-perf" }, expires_at: 4102444800 }));
          localStorage.setItem("scope-v1:u-perf", JSON.stringify({ company_id: "c-perf", branch_id: null }));
        } catch {}
      })();`,
    });

    // أداة تسجيل long tasks + انتظار هدوء، بتتزرع قبل كل تحميل.
    const instrument = `
      window.__long = [];
      try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }); }).observe({ entryTypes: ["longtask"] }); } catch {}
    `;
    await S("Page.addScriptToEvaluateOnNewDocument", { source: instrument });
    // تخانة معالجة ٤× — بتكبّر الفرق بين بناءين فوق ضوضاء الجهاز (اللي بتدّي ٨٦–٣٧١ مللي لنفس البناء).
    const CPU = Number(arg("cpu", 1));
    if (CPU > 1) await S("Emulation.setCPUThrottlingRate", { rate: CPU });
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

    /**
     * فتح «فاتورة بيع» بضغطة حقيقية من الرئيسية (انتقال SPA، مش تحميل صفحة جديد).
     *
     * الفريق التاني قاس نفس الحالة: أول فتح ٣٦٠ مللي long task، التاني ١١٦، والسخن ٩٨.
     * هنا بنقيس نفس التلاتة وبنفصل تحميل الشانك عن الشغل المتزامن.
     */
    const runClickOpen = async (name, label) => {
      await S("Profiler.start");
      const started = await evaluate(`(() => {
        if (!document.body) return { ok: false };
        const el = [...document.querySelectorAll("a,button")].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)}));
        if (!el) return { ok: false };
        window.__t0 = performance.now();
        window.__long = [];
        el.click();
        return { ok: true };
      })()`);
      const ready = await evaluate(`(async () => {
        const until = Date.now() + 30000;
        while (Date.now() < until) {
          const labels = [...document.querySelectorAll("p.lbl")].filter((p) => p.textContent.trim() === "الصنف");
          if (labels.length) return Math.round(performance.now() - window.__t0);
          await new Promise((r) => setTimeout(r, 20));
        }
        return -1;
      })()`);
      await evaluate(`(async () => {
        let last = performance.now();
        const obs = new PerformanceObserver(() => { last = performance.now(); });
        try { obs.observe({ entryTypes: ["longtask"] }); } catch {}
        const t = performance.now();
        while (performance.now() - t < 15000) {
          await new Promise((r) => setTimeout(r, 150));
          if (performance.now() - last > 1000) break;
        }
        obs.disconnect();
        return true;
      })()`);
      const { profile } = await S("Profiler.stop");
      const long = await evaluate(`window.__long ?? []`);
      const chunks = await evaluate(`performance.getEntriesByType("resource").filter((r) => r.name.indexOf("/assets/") !== -1 && r.name.slice(-3) === ".js").map((r) => ({ f: r.name.split("/").pop(), dur: Math.round(r.duration), size: r.transferSize })).sort((a, b) => b.dur - a.dur).slice(0, 6)`);
      phases.push({
        name,
        clicked: started.ok,
        clickToReadyMs: ready,
        longTasks: long.length,
        maxFreezeMs: long.reduce((m, e) => Math.max(m, e.dur), 0),
        freezesOver100: long.filter((e) => e.dur >= 100).length,
        totalLongMs: long.reduce((s, e) => s + e.dur, 0),
        longest: [...long].sort((a, b) => b.dur - a.dur).slice(0, 3),
        top: topOf(profile),
        chunks,
      });
    };

    const home = async () => {
      await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}/` });
      await evaluate(`(async () => {
        const until = Date.now() + 30000;
        while (Date.now() < until) {
          if (document.body && document.body.innerText.includes("فاتورة بيع")) return true;
          await new Promise((r) => setTimeout(r, 150));
        }
        return false;
      })()`);
      await evaluate(`(async () => {
        let last = performance.now();
        const obs = new PerformanceObserver(() => { last = performance.now(); });
        try { obs.observe({ entryTypes: ["longtask"] }); } catch {}
        const t = performance.now();
        while (performance.now() - t < 15000) {
          await new Promise((r) => setTimeout(r, 150));
          if (performance.now() - last > 1200) break;
        }
        obs.disconnect();
        return true;
      })()`);
    };

    /**
     * وضع `--time`: زمن كل مسار من `navigationStart` لحد أول محتوى فعلي فيه أرقام.
     * نفس التعريف اللي مراجعة ٢ بتقيس بيه، عشان ما يبقاش فيه رقمين من أداتين.
     */
    if (process.argv.includes("--time")) {
      const routes = [
        ["app-open", "/", "فاتورة بيع"],
        ["invoices", "/invoices", "الفواتير"],
        ["products", "/products", "الأصناف"],
        ["new-invoice", "/new-invoice", "الصنف"],
        ["parties", "/parties", "العملاء"],
      ];
      for (const [name, path, marker] of routes) {
        await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}${path}` });
        const ready = await evaluate(`(async () => {
          const until = Date.now() + 60000;
          while (Date.now() < until) {
            if (document.body && document.body.innerText.includes(${JSON.stringify(marker)})) return Math.round(performance.now());
            await new Promise((r) => setTimeout(r, 25));
          }
          return -1;
        })()`);
        const long = await evaluate(`(window.__long ?? []).map((e) => e.dur)`);
        // وزن الجافاسكريبت اللي بيتحمّل في الفتحة دي: عدد الملفات وحجمها، وأطول وقت تحميل.
        const js = await evaluate(`(() => {
          const rows = performance.getEntriesByType("resource").filter((r) => r.name.slice(-3) === ".js");
          return {
            files: rows.length,
            kb: Math.round(rows.reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0) / 1024),
            slowest: Math.round(rows.reduce((m, r) => Math.max(m, r.duration), 0)),
            top: rows
              .map((r) => ({ f: r.name.split("/").pop(), kb: Math.round((r.transferSize || r.encodedBodySize || 0) / 1024), ms: Math.round(r.duration) }))
              .sort((a, b) => b.kb - a.kb)
              .slice(0, 8),
          };
        })()`);
        phases.push({
          name,
          path,
          sinceNavMs: ready,
          longTasks: long.length,
          maxFreezeMs: long.reduce((m, d) => Math.max(m, d), 0),
          js,
        });
      }
      const out = { label: LABEL, commit: (await import("node:child_process")).execSync("git rev-parse --short HEAD").toString().trim(), phases };
      console.log(JSON.stringify(out, null, 2));
      ws.close();
      return;
    }

    await home();
    await runClickOpen("open-1-first", "فاتورة بيع");
    await home();
    await runClickOpen("open-2-second", "فاتورة بيع");
    await home();
    await runClickOpen("open-3-warm", "فاتورة بيع");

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
        process.kill(-c.pid, "SIGKILL");
      } catch {
        try {
          c.kill("SIGKILL");
        } catch {
          /* مات خلاص */
        }
      }
    }
  }
};

main().catch((e) => {
  console.error("FAILED", e?.message ?? e);
  for (const c of children) {
    try {
      process.kill(-c.pid, "SIGKILL");
    } catch {
      try {
        c.kill("SIGKILL");
      } catch {
        /* مات خلاص */
      }
    }
  }
  process.exit(1);
});
