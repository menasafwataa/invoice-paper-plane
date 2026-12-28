/**
 * قياس ذاكرة التطبيق — ملف واحد يقدر أي حد يستخدمه ويطلع نفس الرقم.
 *
 * بيقيس ٣ حاجات وبيقول إيه اللي اتقاس بالظبط:
 *   1) jsMB    = JS heap بعد GC إجباري (Performance.getMetrics → JSHeapUsedSize)
 *   2) wasmMB  = مجموع WebAssembly.Memory.buffer.byteLength لكل النسخ اللي اتتبعت
 *                (بنجرح WebAssembly.Memory في الصفحة **وجوه كل worker** قبل ما يشتغل)
 *   3) uaMB    = performance.measureUserAgentSpecificMemory() لو متاح (محتاج crossOriginIsolated)
 *
 * الحكم: الإجمالي = jsMB + wasmMB. لو uaMB متاح، هو المرجع (بيشمل الصفحة والـworkers مع بعض).
 * لو wasmMB = 0 وuaMB = null، القياس **ناقص** ولازم يتقال كده — مش يتقال إن الرام عدّت.
 *
 * الاستخدام:
 *   import { probeMemory, wasmTrackerSource } from "./memory-probe.mjs";
 *   const m = await probeMemory(page, workerSessions);
 */

/** السنيبت اللي بيتحقن في الصفحة وفي كل worker قبل تشغيلهم. */
export const wasmTrackerSource = `(() => {
  const g = typeof self !== "undefined" ? self : globalThis;
  try {
    if (g.__wasmMems) return "already";
    g.__wasmMems = [];
    const OrigMem = WebAssembly.Memory;
    const Tracked = function (...args) { const m = new OrigMem(...args); g.__wasmMems.push(m); return m; };
    Tracked.prototype = OrigMem.prototype;
    Object.setPrototypeOf(Tracked, OrigMem);
    WebAssembly.Memory = Tracked;
    return "tracked";
  } catch (e) { return "err:" + e.message; }
})()`;

const MB = (b) => Math.round((b / 1048576) * 10) / 10;

/**
 * @param page  كائن فيه: S(method, params, sessionId?) و evalJs و rawSend
 * @param workerSessions  مصفوفة sessionId للـworkers اللي اتربطت (اختياري)
 */
export async function probeMemory(page, workerSessions = []) {
  try { await page.S("HeapProfiler.collectGarbage"); } catch {}
  const metrics = await page.S("Performance.getMetrics");
  const get = (n) => (metrics.metrics.find((x) => x.name === n) ?? {}).value ?? 0;
  const jsBytes = get("JSHeapUsedSize");

  // WASM في الصفحة
  let wasmBytes = 0;
  const pageWasm = await page.evalJs(`(self.__wasmMems || []).reduce((n, m) => { try { return n + m.buffer.byteLength; } catch { return n; } }, 0)`).catch(() => 0);
  wasmBytes += Number(pageWasm) || 0;
  // WASM في كل worker
  for (const sessionId of workerSessions) {
    try {
      const r = await page.rawSend("Runtime.evaluate", {
        expression: `(self.__wasmMems || []).reduce((n, m) => { try { return n + m.buffer.byteLength; } catch { return n; } }, 0)`,
        returnByValue: true,
      }, sessionId);
      wasmBytes += Number(r.result?.value) || 0;
    } catch {
      /* worker اتقفل أو مش مربوط */
    }
  }

  // measureUserAgentSpecificMemory (محتاج crossOriginIsolated)
  const ua = await page.evalJs(`(async () => {
    try {
      if (!self.crossOriginIsolated) return { error: "not-isolated" };
      if (!performance.measureUserAgentSpecificMemory) return { error: "no-api" };
      const r = await performance.measureUserAgentSpecificMemory();
      return { bytes: r.bytes };
    } catch (e) { return { error: String(e && e.message || e) }; }
  })()`).catch((e) => ({ error: String(e?.message ?? e) }));

  const uaBytes = ua && typeof ua.bytes === "number" ? ua.bytes : null;
  return {
    jsMB: MB(jsBytes),
    wasmMB: MB(wasmBytes),
    totalMB: MB(jsBytes + wasmBytes),
    uaMB: uaBytes === null ? null : MB(uaBytes),
    uaError: uaBytes === null ? (ua?.error ?? "unknown") : null,
    workersProbed: workerSessions.length,
    nodes: Math.round(get("Nodes")),
    documents: Math.round(get("Documents")),
    /** القياس ناقص لو مفيش WASM ومفيش UA — الحكم ساعتها على JS heap بس. */
    complete: wasmBytes > 0 || uaBytes !== null,
  };
}
