/**
 * هارنس بوابة النسخ: يفتح التطبيق المبني (APK build) في كروم، بجلسة محلية زي تليفون مينا،
 * ويقيس الشاشات بالأرقام. مفيش أي تعديل على الكود — قياس بس.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};

export async function startStack({ port = 8791, mockPort = 8899, debugPort = 9341, profile = "gate", profileDir = null } = {}) {
  const kids = [];
  const run = (cmd, args, env = {}) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env }, detached: true });
    kids.push(p);
    p.stderr.on("data", (d) => {
      const s = String(d);
      if (/READY/.test(s)) process.stderr.write(s);
    });
    return p;
  };
  const waitHttp = async (url, tries = 160) => {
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
  run(process.execPath, ["tests/perf/mock-supabase.mjs"], { MOCK_PORT: String(mockPort) });
  run(process.execPath, ["tests/perf/serve-static.mjs"], { SERVE_PORT: String(port) });
  run("/usr/bin/google-chrome", [
    "--headless=new",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir ?? `/tmp/chrome-${profile}-${process.pid}`}`,
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--window-size=430,932",
    "about:blank",
  ]);
  if (!(await waitHttp(`http://127.0.0.1:${mockPort}/rest/v1/products?select=id&limit=1`))) throw new Error("mock down");
  if (!(await waitHttp(`http://127.0.0.1:${port}/`))) throw new Error("serve down");
  const stop = () => {
    for (const k of kids) {
      try {
        process.kill(-k.pid, "SIGKILL");
      } catch {
        /* مات خلاص */
      }
    }
  };
  return { stop, port, mockPort, debugPort };
}

export async function openBrowser({ debugPort, port, userId = "local-gate" }) {
  let wsUrl = null;
  for (let i = 0; i < 160 && !wsUrl; i++) {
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
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      errors.push(`EXC ${d?.exception?.description ?? d?.text ?? ""}`.slice(0, 500));
    }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(`CONSOLE ${(msg.params.args ?? []).map((a) => a.value ?? a.description ?? a.type).join(" ")}`.slice(0, 500));
    }
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      errors.push(`LOG ${msg.params.entry.text}`.slice(0, 500));
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const myId = ++id;
      pending.set(myId, { res, rej });
      ws.send(JSON.stringify({ id: myId, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Page.enable");
  await S("DOM.enable");
  await S("Runtime.enable");
  await S("Log.enable");
  await S("Network.enable");
  // الجلسة المحلية قبل أي تحميل: زي أول فتح على تليفون من غير حساب.
  await S("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      try {
        window.__gateFetch = window.fetch ? window.fetch.bind(window) : null;
        const gateDelay = Number(localStorage.getItem("gate-idb-delay") || 0);
        if (gateDelay > 0) {
          const wrap = (proto, prop) => {
            const d = Object.getOwnPropertyDescriptor(proto, prop);
            if (!d || !d.set) return;
            Object.defineProperty(proto, prop, {
              configurable: true,
              get() { return d.get.call(this); },
              set(fn) {
                if (typeof fn !== "function") return d.set.call(this, fn);
                const self = this;
                return d.set.call(self, function (ev) { setTimeout(() => fn.call(self, ev), gateDelay); });
              },
            });
          };
          try { wrap(IDBTransaction.prototype, "oncomplete"); wrap(IDBRequest.prototype, "onsuccess"); } catch {}
        }
        if (!localStorage.getItem("sb-local-auth-token")) {
          localStorage.setItem("sb-local-auth-token", JSON.stringify({ user: { id: "${userId}", role: "owner" }, local: true }));
          localStorage.setItem("scope-v1:${userId}", JSON.stringify({ company_id: null, branch_id: null }));
        }
      } catch {}
    })();`,
  });

  const evalJs = async (expression) => {
    const r = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 180000 });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "eval failed");
    return r.result?.value;
  };
  const navigate = async (path, { waitMs = 0 } = {}) => {
    await S("Page.navigate", { url: `http://127.0.0.1:${port}${path}` });
    if (waitMs) await sleep(waitMs);
  };
  /** يستنى شرط جافاسكريبت ويقول كم أخد. */
  const waitFor = async (expression, { timeout = 15000, poll = 50, label = "" } = {}) => {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeout) {
      try {
        last = await evalJs(expression);
        if (last) return { ok: true, ms: Date.now() - t0, value: last };
      } catch (e) {
        last = `err: ${e.message}`;
      }
      await sleep(poll);
    }
    return { ok: false, ms: Date.now() - t0, value: last, label };
  };
  const bodyText = () => evalJs(`(document.body?.innerText ?? "")`);
  const clickText = async (text, { exact = false } = {}) => {
    const r = await evalJs(`(() => {
      const t = ${JSON.stringify(text)};
      const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
      const els = [...document.querySelectorAll('button, a, [role="button"], [role="tab"], [role="link"]')].reverse();
      const hit = els.find((e) => {
        const s = norm(e.innerText);
        return (${exact ? "s === t" : "s.includes(t)"}) && e.offsetParent !== null;
      });
      if (!hit) return "no-match";
      hit.scrollIntoView({ block: "center" });
      hit.click();
      return "clicked:" + norm(hit.innerText).slice(0, 40);
    })()`);
    return r;
  };
  const setFileInput = async (selector, filePath) => {
    const r = await S("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})`, returnByValue: false });
    const objectId = r.result?.objectId;
    if (!objectId) throw new Error(`no element for ${selector}`);
    await S("DOM.setFileInputFiles", { files: [filePath], objectId });
    const n = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const c = el?.files?.length ?? -1;
      el?.dispatchEvent(new Event("change", { bubbles: true }));
      return c;
    })()`);
    return n;
  };
  const shot = async (path) => {
    const s = await S("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(s.data, "base64"));
    return path;
  };
  return { ws, S, evalJs, navigate, waitFor, bodyText, clickText, setFileInput, shot, errors, close: () => ws.close() };
}
