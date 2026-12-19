/**
 * قياس تجميد شاشة الفاتورة وإحنا بنضيف أصناف — على البناء الاستاتيكي و«النت شغال».
 *
 * بيشتغل إزاي:
 *   ١. بيشغّل سيرفر Supabase وهمي (tests/perf/mock-supabase.mjs) — يعني الشبكة بترد فعلًا.
 *   ٢. بيشغّل البناء الاستاتيكي (.output/public من APK_BUILD=1) على سيرفر محلي.
 *   ٣. بيفتح Chrome، بيزرع جلسة محلية، وبيفتح /new-invoice.
 *   ٤. بيكتب ٧ أصناف حرف بحرف وبيدوس Enter (نفس مسار مينا: اكتب → اختار → أضف).
 *   ٥. بيسجّل: long tasks، مدة كل حدث إدخال (event timing)، أحداث oqueue-change، وبروفايل CPU
 *      بالدوال اللي خدت الوقت — عشان نعرف إيه اللي بيحصل في لحظة التجميد.
 *
 * الاستخدام:
 *   APK_BUILD=1 VITE_SUPABASE_URL=http://127.0.0.1:8899 node node_modules/vite/bin/vite.js build
 *   node tests/perf/invoice-add-item.mjs --items 7 --label before
 */
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const ITEMS = Number(arg("items", 7));
const LABEL = arg("label", "run");
const MOCK_PORT = Number(arg("mock-port", 8899));
const SERVE_PORT = Number(arg("port", 8791));
const DEBUG_PORT = Number(arg("debug-port", 9333));
const SHOT = arg("shot", "");

const children = [];
const start = (cmd, argv, env = {}) => {
  const p = spawn(cmd, argv, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env } });
  children.push(p);
  p.stderr.on("data", (d) => {
    const s = String(d);
    if (/READY|Error|error/.test(s)) process.stderr.write(`[${cmd.split("/").pop()}] ${s}`);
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

/** عميل CDP صغير — مش محتاجين puppeteer. */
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
  const requests = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === "Network.requestWillBeSent") {
      const u = new URL(msg.params.request.url);
      const key = `${msg.params.request.method} ${u.pathname}`;
      requests.set(key, (requests.get(key) ?? 0) + 1);
    }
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
  return { ws, send, requests };
}

const main = async () => {
  const mock = start(process.execPath, ["tests/perf/mock-supabase.mjs"], { MOCK_PORT: String(MOCK_PORT) });
  const serve = start(process.execPath, ["tests/perf/serve-static.mjs"], { SERVE_PORT: String(SERVE_PORT) });
  const chrome = start("/usr/bin/google-chrome", [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    "--user-data-dir=/tmp/chrome-perf",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--window-size=430,932",
    "about:blank",
  ]);

  try {
    if (!(await waitHttp(`http://127.0.0.1:${MOCK_PORT}/rest/v1/products?select=id&limit=1`))) throw new Error("mock supabase did not come up");
    if (!(await waitHttp(`http://127.0.0.1:${SERVE_PORT}/`))) throw new Error("static server did not come up");

    const { ws, send, requests } = await connect(DEBUG_PORT);
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const S = (m, p) => send(m, p, sessionId);
    await S("Page.enable");
    await S("Runtime.enable");
    await S("Network.enable");

    const evaluate = async (expression, awaitPromise = true) => {
      const r = await S("Runtime.evaluate", { expression, awaitPromise, returnByValue: true, timeout: 120000 });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
      return r.result?.value;
    };

    // ٠. عدّاد مستمعي `oqueue-change`: بيتزرع قبل ما التطبيق يشتغل عشان يشوف كل تسجيل.
    await S("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        const orig = EventTarget.prototype.addEventListener;
        window.__oq = { registered: 0, calls: 0 };
        EventTarget.prototype.addEventListener = function (type, fn, opts) {
          if (type === "oqueue-change" && typeof fn === "function") {
            window.__oq.registered += 1;
            const wrapped = function (...a) { window.__oq.calls += 1; return fn.apply(this, a); };
            return orig.call(this, type, wrapped, opts);
          }
          return orig.call(this, type, fn, opts);
        };
      })();`,
    });

    // ١. الصفحة الأولى + الجلسة المحلية (زي هارنس measure.mjs)
    await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}/` });
    await sleep(2500);
    await evaluate(`(() => {
      localStorage.setItem("sb-perf-auth-token", JSON.stringify({ refresh_token: "x", user: { id: "u-perf" } }));
      localStorage.setItem("scope-v1:u-perf", JSON.stringify({ company_id: "c-perf", branch_id: null }));
      return true;
    })()`);

    // ٢. شاشة الفاتورة الجديدة
    await S("Page.navigate", { url: `http://127.0.0.1:${SERVE_PORT}/new-invoice` });
    await sleep(1500);

    // ٣. نستنى الأصناف تنزل من «السيرفر» والخانة تبان
    const ready = await evaluate(`(async () => {
      const until = Date.now() + 90000;
      while (Date.now() < until) {
        const labels = [...document.querySelectorAll("p.lbl")].filter((p) => p.textContent.trim() === "الصنف");
        const input = labels[0]?.parentElement?.querySelector("input");
        if (input) return { ok: true, ms: 90000 - (until - Date.now()) };
        await new Promise((r) => setTimeout(r, 200));
      }
      return { ok: false };
    })()`);
    if (!ready?.ok) throw new Error("invoice screen did not render the item field");

    // ٣ب. نقفل أي طبقة أول تشغيل (ربط الحساب، جولة الشرح، تنبيه تحديث) — مش موضوع القياس
    const dismissed = await evaluate(`(async () => {
      const clicked = [];
      const clickByText = (t) => {
        const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === t);
        if (b) { b.click(); clicked.push(t); return true; }
        return false;
      };
      for (let i = 0; i < 8; i++) {
        const before = clicked.length;
        clickByText("بعدين");
        clickByText("تخطي");
        clickByText("إغلاق");
        for (const b of document.querySelectorAll("[role=dialog] button[aria-label], [role=dialog] button.absolute")) b.click();
        if (clicked.length === before) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      return clicked;
    })()`);

    // ٣ج. تشخيص: هل بيانات الجهاز اتحمّلت فعلًا من «السيرفر»؟
    const diag = await evaluate(`(async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open("mandoob-offline", 2); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const keys = await new Promise((res) => { const t = db.transaction("entries", "readonly"); const g = t.objectStore("entries").getAllKeys(); g.onsuccess = () => res(g.result); g.onerror = () => res([]); });
      const read = (k) => new Promise((res) => { const t = db.transaction("entries", "readonly"); const g = t.objectStore("entries").get(k); g.onsuccess = () => res(g.result); g.onerror = () => res(null); });
      const invKey = keys.find((k) => String(k).endsWith("|invoices"));
      const inv = invKey ? await read(invKey) : null;
      const rows = Array.isArray(inv?.data) ? inv.data.length : null;
      return { entries: keys.length, invoiceRows: rows, sampleKeys: keys.slice(0, 6) };
    })()`);

    // ٣د. طابور فيه مستندات معلّقة — ده حال مينا الحقيقي: الشغل بيتبعت في الخلفية وهو بيكتب.
    const seeded = await evaluate(`(async () => {
      const scope = "c-perf";
      const key = "oqueue-v2:u-perf:" + scope;
      const iso = new Date().toISOString();
      const rows = Array.from({ length: 20 }, (_, i) => ({
        localId: "q" + i, createdAt: Date.now(), companyId: scope, attempts: 0,
        invoice: { id: "tmp" + i, invoice_type: i % 2 ? "credit_sale" : "cash_sale", party_id: "c" + (i % 50), party_name: "عميل " + (i % 50), subtotal: 100 + i, discount: 0, extra_total: 0, total: 100 + i, paid_amount: 0, created_at: iso, stock_applied: true },
        items: [],
      }));
      localStorage.setItem(key, JSON.stringify(rows));
      window.dispatchEvent(new Event("oqueue-change"));
      await new Promise((r) => setTimeout(r, 800));
      return { queued: rows.length, key };
    })()`);

    // ٣هـ. نستنى الشاشة تهدى: مفيش طلبات ولا long task — عشان القياس يبقى على نفس الحالة كل مرة.
    const settled = await evaluate(`(async () => {
      let last = performance.now();
      const mark = () => { last = performance.now(); };
      const obs = new PerformanceObserver(() => mark());
      try { obs.observe({ entryTypes: ["longtask"] }); } catch {}
      const t0 = performance.now();
      while (performance.now() - t0 < 20000) {
        await new Promise((r) => setTimeout(r, 250));
        if (performance.now() - last > 1200) break;
      }
      obs.disconnect();
      return { waitedMs: Math.round(performance.now() - t0) };
    })()`);

    // ٤. تركيب أدوات القياس جوه الصفحة
    await evaluate(`(() => {
      window.__perf = { long: [], events: [], queue: 0, startedAt: performance.now() };
      try {
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) window.__perf.long.push({ start: Math.round(e.startTime), dur: Math.round(e.duration), name: e.name });
        }).observe({ entryTypes: ["longtask"] });
      } catch {}
      try {
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) window.__perf.events.push({ name: e.name, dur: Math.round(e.duration), start: Math.round(e.startTime), proc: Math.round(e.processingEnd - e.processingStart) });
        }).observe({ type: "event", durationThreshold: 16, buffered: false });
      } catch {}
      const orig = window.dispatchEvent.bind(window);
      window.dispatchEvent = (e) => { if (e && e.type === "oqueue-change") window.__perf.queue++; return orig(e); };
      return true;
    })()`);

    // ٥. بروفايل CPU
    await S("Profiler.enable");
    await S("Profiler.setSamplingInterval", { interval: 500 });
    await S("Profiler.start");

    const focusField = `(() => {
      const labels = [...document.querySelectorAll("p.lbl")].filter((p) => p.textContent.trim() === "الصنف");
      const input = labels[0]?.parentElement?.querySelector("input");
      if (!input) return false;
      input.focus();
      return true;
    })()`;

    const actions = [];
    for (let i = 0; i < ITEMS; i++) {
      const name = `صنف ${100 + i}`;
      await evaluate(focusField);
      await S("Input.insertText", { text: "" });
      const t0 = Date.now();
      for (const ch of name) {
        await S("Input.insertText", { text: ch });
      }
      const typed = Date.now();
      await S("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await S("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      const done = Date.now();
      // نستنى الرسم يخلص قبل الصنف اللي بعده
      await evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
      actions.push({ item: name, typingMs: typed - t0, enterMs: done - typed, totalMs: Date.now() - t0 });
    }

    // ٥ب. عاصفة الطابور: كل حدث `oqueue-change` بيعيد بناء الأرصدة في الشاشة المفتوحة.
    const storm = await evaluate(`(async () => {
      const before = window.__perf.long.length;
      const runs = [];
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        window.dispatchEvent(new Event("oqueue-change"));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => setTimeout(r, 0));
        runs.push(Math.round((performance.now() - t0) * 10) / 10);
        await new Promise((r) => setTimeout(r, 100));
      }
      const during = window.__perf.long.slice(before);
      const sorted = [...runs].sort((a, b) => a - b);
      return {
        runs: runs.length,
        maxMs: sorted[sorted.length - 1],
        medianMs: sorted[Math.floor(sorted.length / 2)],
        totalMs: Math.round(runs.reduce((s, r) => s + r, 0) * 10) / 10,
        longTasks: during.length,
        maxLongTaskMs: during.reduce((m, e) => Math.max(m, e.dur), 0),
      };
    })()`);

    await evaluate(`new Promise((r) => setTimeout(r, 500))`);
    const { profile } = await S("Profiler.stop");
    const perf = await evaluate(`(() => ({
      long: window.__perf.long,
      events: window.__perf.events,
      queue: window.__perf.queue,
      lines: document.querySelectorAll("[data-line], tbody tr").length,
      url: location.pathname,
    }))()`);

    if (SHOT) {
      const shot = await S("Page.captureScreenshot", { format: "png" });
      writeFileSync(SHOT, Buffer.from(shot.data, "base64"));
    }

    // ٦. تجميع البروفايل: أعلى الدوال بالوقت الذاتي
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const self = new Map();
    const deltas = profile.timeDeltas ?? [];
    profile.samples?.forEach((id, i) => {
      const n = byId.get(id);
      if (!n) return;
      const f = n.callFrame;
      const key = `${f.functionName || "(anon)"} @ ${(f.url || "").split("/").pop()}:${f.lineNumber + 1}:${f.columnNumber}`;
      self.set(key, (self.get(key) ?? 0) + (deltas[i] ?? 0));
    });
    const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([fn, us]) => ({ fn, ms: Math.round(us / 1000) }));

    const long = perf.long ?? [];
    const events = (perf.events ?? []).filter((e) => e.name === "input" || e.name === "keydown" || e.name === "keyup");
    const summary = {
      label: LABEL,
      commit: (await import("node:child_process")).execSync("git rev-parse --short HEAD").toString().trim(),
      items: ITEMS,
      screenReadyMs: ready.ms,
      longTasks: long.length,
      maxFreezeMs: long.reduce((m, e) => Math.max(m, e.dur), 0),
      freezesOver100ms: long.filter((e) => e.dur >= 100).length,
      longTaskTotalMs: long.reduce((s, e) => s + e.dur, 0),
      longest: [...long].sort((a, b) => b.dur - a.dur).slice(0, 5),
      inputEvents: events.length,
      maxInputMs: events.reduce((m, e) => Math.max(m, e.dur), 0),
      inputOver100ms: events.filter((e) => e.dur >= 100).length,
      queueEvents: perf.queue,
      dismissed,
      seeded,
      settled,
      diag,
      storm,
      listeners: await evaluate(`({ registered: window.__oq.registered, calls: window.__oq.calls })`),
      restCalls: Object.fromEntries([...requests.entries()].filter(([k]) => k.includes("/rest/v1/"))),
      actions,
      totalActionMs: actions.reduce((s, a) => s + a.totalMs, 0),
      top,
    };
    console.log(JSON.stringify(summary, null, 2));
    appendFileSync("tests/perf/results.jsonl", JSON.stringify({ at: new Date().toISOString(), kind: "invoice-add-item", ...summary }) + "\n");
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
