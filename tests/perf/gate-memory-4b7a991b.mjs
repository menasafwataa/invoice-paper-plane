/** تجربة: هل نقدر نقيس الذاكرة الكلية (JS + WASM + UA)؟ */
import { openBrowser, sleep, startStack } from "./gate-lib.mjs";
import { probeMemory, wasmTrackerSource } from "./memory-probe.mjs";

const RATE = Number(process.env.RATE ?? "8");
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const workers = [];
try {
  page.ws.addEventListener("message", async (ev) => {
    let msg;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.method !== "Target.attachedToTarget") return;
    const { sessionId, targetInfo, waitingForDebugger } = msg.params ?? {};
    try {
      await page.rawSend("Runtime.enable", {}, sessionId);
      await page.rawSend("Runtime.evaluate", { expression: wasmTrackerSource }, sessionId);
      if (targetInfo?.type !== "service_worker") workers.push(sessionId);
    } catch {}
    if (waitingForDebugger) {
      try { await page.rawSend("Runtime.runIfWaitingForDebugger", {}, sessionId); } catch {}
    }
  });
  await page.S("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await page.navigate("/");
  await sleep(800);
  await page.evalJs(`localStorage.setItem("scope-v1:local-gate", JSON.stringify({ company_id: "bda1ee02-8e02-4c0e-8be1-ca7f261f094c", branch_id: "dd876212-a00d-4461-9b7c-d26ce51777db" }))`);
  await page.S("Performance.enable");
  await page.S("Emulation.setCPUThrottlingRate", { rate: RATE });
  await page.navigate("/");
  await page.waitFor(`document.body && document.body.innerText.includes("أرقام الشركة كلها")`, { timeout: 30000 });
  console.log("ISOLATED:", await page.evalJs(`String(self.crossOriginIsolated)`));
  console.log("HOME:", JSON.stringify(await probeMemory(page, workers)));
  await page.clickText("الفواتير", { exact: true });
  await page.waitFor(`document.querySelectorAll('a[href*="/invoice/"]').length > 0`, { timeout: 25000 });
  console.log("LIST:", JSON.stringify(await probeMemory(page, workers)));
  await page.clickText("الإعدادات", { exact: true });
  await sleep(3000);
  console.log("SETTINGS:", JSON.stringify(await probeMemory(page, workers)));
  console.log("WORKER_TYPES:", workers.length);
} finally {
  page.close();
  stack.stop();
}
