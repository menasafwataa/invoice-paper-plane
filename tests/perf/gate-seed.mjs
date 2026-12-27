/**
 * تحميل النسخة الحقيقية في البرنامج من شاشة الاستعادة نفسها (زي ما مينا بيعمل)،
 * وبعدين طبع نتيجة الاسترجاع بالأرقام.
 *
 * node tests/perf/gate-seed.mjs --data /tmp/backup.json.gz [--fresh]
 */
import { arg, openBrowser, sleep, startStack } from "./gate-lib.mjs";
import { rmSync } from "node:fs";

const DATA = arg("data", "/tmp/backup.json.gz");
const FRESH = process.argv.includes("--fresh");
const PROFILE = "/tmp/gate-profile";
if (FRESH) rmSync(PROFILE, { recursive: true, force: true });

const stack = await startStack({ profile: "gate", profileDir: PROFILE });
const page = await openBrowser({ debugPort: stack.debugPort, port: stack.port });
try {
  await page.navigate("/backup");
  const ready = await page.waitFor(`document.body && document.body.innerText.includes("استرجاع من ملف")`, { timeout: 30000 });
  console.log(`SCREEN_READY ${ready.ok} ${ready.ms}ms`);
  if (!ready.ok) {
    console.log("BODY:", (await page.bodyText()).slice(0, 800));
    throw new Error("backup screen did not open");
  }
  const files = await page.setFileInput('input[type="file"]', DATA);
  console.log("FILES_ON_INPUT", files);
  const picked = await page.waitFor(`document.body.innerText.includes("الملف اللي في إيدك")`, { timeout: 90000 });
  console.log(`FILE_PARSED ${picked.ok} ${picked.ms}ms`);
  const info = await page.evalJs(`(() => {
    const t = document.body.innerText;
    const i = t.indexOf("الملف اللي في إيدك");
    return t.slice(i, i + 700);
  })()`);
  console.log("FILE_PANEL:\n" + info);
  const clicked = await page.clickText("رجّع النسخة على الموبايل");
  console.log("CLICKED_RESTORE", clicked);
  await sleep(1200);
  const confirm = await page.clickText("استرجاع", { exact: true });
  console.log("CLICKED_CONFIRM", confirm);
  const tStart = Date.now();
  let lastProg = "";
  while (Date.now() - tStart < 92000) {
    const raw = await page.evalJs(`localStorage.getItem("restore-progress-v1:local-gate")`).catch(() => "eval-fail");
    let line = String(raw);
    try {
      const p = JSON.parse(raw);
      line = `done ${p.done.length}/${p.total} remaining: ${p.remaining.slice(0, 5).join(",")}`;
    } catch {}
    if (line !== lastProg) {
      console.log(`  [${Math.round((Date.now() - tStart) / 1000)}s] ${line}`);
      lastProg = line;
    }
    const toast = await page.evalJs(`(document.body.innerText.match(/رجعت[^\n]*/) ?? [""])[0].slice(0, 120)`).catch(() => "");
    if (toast) {
      console.log("TOAST:", toast);
      break;
    }
    await sleep(1500);
  }
  const done = await page.waitFor(
    `document.body.innerText.includes("سجل على الموبايل") || document.body.innerText.includes("تعذر الاسترجاع")`,
    { timeout: 240000, poll: 250 },
  );
  console.log(`RESTORE_DONE ${done.ok} ${Math.round(done.ms / 1000)}s`);
  const result = await page.evalJs(`(() => {
    const t = document.body.innerText;
    const i = t.indexOf("رجعت");
    return t.slice(Math.max(0, i - 100), i + 1500);
  })()`);
  console.log("RESTORE_RESULT:\n" + result);
  console.log("CONSOLE_ERRORS", page.errors.length);
  for (const e of page.errors.slice(0, 10)) console.log("  ", e);
  await page.shot("/tmp/gate-seed.png");
} finally {
  page.close();
  stack.stop();
}
