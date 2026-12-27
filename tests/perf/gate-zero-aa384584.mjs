/** رقم صفر/قصير من غير تحذير = FAIL. بيعيد حالة «القاعدة لسه بتتبني». */
import { openBrowser, sleep, startStack } from "./gate-lib.mjs";

const RATE = Number(process.env.RATE ?? "8");
const stack = await startStack({ profile: "gate", profileDir: "/tmp/gate-profile" });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
const WARN = ["ناقصة", "مش كاملة", "محتاجة نت", "من نسخة", "لسه", "بيتحمّل", "بيتبني", "جزء من"];
try {
  await page.navigate("/");
  await sleep(1200);
  await page.evalJs(`localStorage.setItem("scope-v1:local-gate", JSON.stringify({ company_id: "bda1ee02-8e02-4c0e-8be1-ca7f261f094c", branch_id: "dd876212-a00d-4461-9b7c-d26ce51777db" }))`);
  await page.S("Emulation.setCPUThrottlingRate", { rate: RATE });
  // نعيد بناء القاعدة: نمسح علامة الجهوزية
  const removed = await page.evalJs(`new Promise((res) => {
    const req = indexedDB.open("mandoob-offline");
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("entries", "readwrite");
      tx.objectStore("entries").delete("local-db:ready:v1");
      tx.oncomplete = () => res("deleted");
      tx.onerror = () => res("err");
    };
  })`);
  console.log("READY_FLAG", removed);
  const t0 = Date.now();
  await page.navigate("/");
  let firstZero = null;
  let samples = 0;
  while (Date.now() - t0 < 25000) {
    await sleep(250);
    const snap = await page.evalJs(`(() => {
      const t = document.body ? document.body.innerText : "";
      const m = t.match(/مستحقات العملاء\\s*([\\d,\\.]+|—)/);
      return JSON.stringify({ recv: m ? m[1] : null, warn: ${JSON.stringify(WARN)}.filter((k) => t.includes(k)), ready: t.includes("أرقام الشركة كلها") });
    })()`).catch(() => null);
    if (!snap) continue;
    const s = JSON.parse(snap);
    if (!s.ready) continue;
    samples += 1;
    if (s.recv === "0" && !firstZero) {
      firstZero = { at: Date.now() - t0, warn: s.warn };
      console.log(`ZERO_RECEIVABLES at ${firstZero.at}ms warnings=[${s.warn.join("·") || "NONE"}]`);
      await page.shot("/tmp/gate-zero.png");
    }
  }
  const final = await page.evalJs(`(document.body.innerText.match(/مستحقات العملاء\\s*([\\d,\\.]+|—)/) ?? [])[1] ?? "?"`);
  console.log(`SAMPLES ${samples} · firstZero=${firstZero ? firstZero.at + "ms" : "none"} · final=${final}`);
  console.log(`VERDICT ${firstZero && firstZero.warn.length === 0 ? "FAIL (رقم صفر من غير تحذير)" : "PASS"}`);
} finally {
  page.close();
  stack.stop();
}
