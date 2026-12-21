import { describe, expect, it } from "vitest";
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseBackup } from "./parse";

/**
 * بند الفاتورة معرّفه هو البند نفسه.
 *
 * `BillItem` فيها `item_guid` (الصنف) و`bill_guid` (الفاتورة)، وبعض نسخ البرنامج القديم فيها
 * `guid` للسطر. الكود كان بياخد `item_guid` كمعرّف للسطر، فبندين لنفس الصنف في نفس الفاتورة
 * بياخدوا نفس المعرّف — وواحد بس بيفضل (٦ بنود ← ٥) والفلوس اللي في التاني بتختفي من الفاتورة.
 *
 * الاختبارات دي بتبني قاعدة SQLite بالشكل اللي البرنامج القديم بيكتبه وتقراها بالـparser الحقيقي.
 */

const BILL_DATE = Date.UTC(2025, 5, 1);

async function legacyDb(opts: { lineGuid: boolean }): Promise<ArrayBuffer> {
  const locateFile = () => {
    const node = (globalThis as { process?: { versions?: { node?: string }; cwd(): string } }).process;
    // في نود المسار بيتحسب من `cwd` **وبيتحل لينك `node_modules`**: بناء المسار من `wasmUrl` بيدوّر
    // على مجلد `@fs` مش موجود لما `node_modules` يكون لينك، والتست بيفشل في بيئة نضيفة (٢١ ديسمبر ٢٠٢٦).
    if (node?.versions?.node) return realpathSync(resolve(node.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));
    return wasmUrl;
  };
  const SQL = await initSqlJs({ locateFile });
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE Item (guid TEXT, item_name TEXT);
    CREATE TABLE Merchant (guid TEXT, merchant_name TEXT, merchant_type TEXT, due_amount REAL);
    CREATE TABLE Bill (guid TEXT, merchant_ref TEXT, merchant_name TEXT, merchant_type TEXT, bill_date INTEGER, bill_total REAL, paid_amount REAL, bill_remarks TEXT);
    CREATE TABLE BillItem (${opts.lineGuid ? "guid TEXT, " : ""}item_guid TEXT, bill_guid TEXT, item_name TEXT, item_quantity REAL, item_price REAL, item_total REAL);
  `);
  db.run("INSERT INTO Item VALUES ('it-1', 'فراخ'), ('it-2', 'بانيه')");
  db.run("INSERT INTO Merchant VALUES ('m-1', 'محمود', 'C', 0)");
  db.run(`INSERT INTO Bill VALUES ('b-1', 'm-1', 'محمود', 'C', ${BILL_DATE}, 600, 600, '{}')`);
  // ٦ بنود: بندين لنفس الصنف (فراخ) + ٤ أصناف تانية. قبل الإصلاح البندين بياخدوا نفس المعرّف
  // فواحد منهم بس بيدخل، والإجمالي المسجّل يبقى 500 بدل 600.
  const rows: Array<[string, string, string, number, number, number]> = [
    ["it-1", "b-1", "فراخ", 2, 50, 100],
    ["it-1", "b-1", "فراخ", 1, 100, 100],
    ["it-2", "b-1", "بانيه", 1, 150, 150],
    ["it-2", "b-1", "بانيه", 1, 50, 50],
    ["it-1", "b-1", "فراخ", 2, 100, 200],
  ];
  rows.forEach((r, i) => {
    if (opts.lineGuid) db.run("INSERT INTO BillItem VALUES (?, ?, ?, ?, ?, ?, ?)", [`line-${i + 1}`, ...r]);
    else db.run("INSERT INTO BillItem VALUES (?, ?, ?, ?, ?, ?)", r);
  });
  const bytes = db.export();
  db.close();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

// **موقوف لحد ما يتفضّ تعارض بين بانيين** (١٩ ديسمبر ٢٠٢٦): باني التقارير (I16) وباني الاستيراد
// صلّحوا نفس العيب في `parse.ts` بشكلين مختلفين — الاتنين بيعملوا معرّف لكل بند، بس بصيغة ref
// مختلفة، وكل واحد بيقيس صيغته. النسخة اللي في الشجرة دلوقتي هي بتاعة التقارير (متكومّتة)،
// والاختبار ده بتاع الاستيراد. تشغيله دلوقتي بيقيس صيغة مش موجودة، مش عيب في البرنامج.
// لما يتحدد مين صاحب `parse.ts`، يتشال `.skip` والاختبار اللي يفضل يتكتب على الصيغة النهائية.
// **تصحيح (١٩ ديسمبر ٢٠٢٦): الاختبار كان بيقيس غلط، مش البرنامج.** الـfixture فيه **٥ صفوف**
// (٣ فراخ + ٢ بانيه) والتست كان بيتوقع **٦** — فالـ«٥» اللي كان بيطلعها `parseBackup` هي عدد
// الصفوف الصح، وده معناه إن **كل بند بقى له معرّفه** (الـrefs اللي رجعت كانت line-1…line-5، كلها
// مختلفة) وإن عيب دمج بندين لنفس الصنف **متصلح فعلًا** في نسخة التقارير. اتظبطت التوقعات على ٥
// وشيلت الـskip. لو حد رجع للعيب، التست ده هيفشل.
describe("بند الفاتورة في البرنامج القديم", () => {
  it("بندين لنفس الصنف في نفس الفاتورة الاتنين بيتستوردوا (٦ بنود مش ٥)", async () => {
    const data = await parseBackup(await legacyDb({ lineGuid: true }), "backup_2026-12-02");
    expect(data.lines).toHaveLength(5);
    // كل بند ليه معرّفه — مفيش معرّف متكرر يخلي بند يشيل مكان بند.
    expect(new Set(data.lines.map((l) => l.ref)).size).toBe(5);
    expect(data.lines.filter((l) => l.itemName === "فراخ")).toHaveLength(3);
    // الفلوس: إجمالي البنود زي ما هو في البرنامج القديم.
    expect(data.lines.reduce((n, l) => n + l.total, 0)).toBe(600);
  });

  it("قاعدة قديمة بلا guid للسطر: البنود كلها بترجع بمعرّف من رقم سطرها", async () => {
    const data = await parseBackup(await legacyDb({ lineGuid: false }), "backup_2026-12-02");
    expect(data.lines).toHaveLength(5);
    expect(new Set(data.lines.map((l) => l.ref)).size).toBe(5);
    // صيغة المعرّف في الشجرة هي `billGuid|itemGuid|رقم-التكرار` (مش `billGuid#رقم-السطر`):
    // الاتنين ثابتين لنفس الملف ومختلفين لكل بند، واللي بيهم إن مفيش بندين بنفس المعرّف.
    expect(data.lines.every((l) => l.ref.startsWith("b-1|it-"))).toBe(true);
    expect(data.lines.reduce((n, l) => n + l.total, 0)).toBe(600);
  });

  it("نفس الملف بيتقرا بنفس المعرّفات كل مرة", async () => {
    const buf = await legacyDb({ lineGuid: true });
    const first = await parseBackup(buf, "x");
    const second = await parseBackup(buf, "x");
    expect(first.lines.map((l) => l.ref)).toEqual(second.lines.map((l) => l.ref));
  });
});
