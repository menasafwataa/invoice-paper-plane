import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { newLocalDb, pageInvoices, countInvoices, salesTotal, paidTotal, partyBalancesSql, __setWasmPathOverride } from "./local-db";
import { cairoDay, cairoMonth } from "./cairo-time";
import { salesEffect } from "./accounting";

/**
 * **اختبار المليون فاتورة** (٢٠ ديسمبر ٢٠٢٦، مينا: «لا أنا عاوزك تختبر على مليون»).
 *
 * الهدف مش سرعة رقم واحد: إن الأرقام **ما تزيدش خطيًا** مع عدد الفواتير — يعني مفيش تحميل للصفوف
 * في الذاكرة، وكل حساب بيحصل جوه القاعدة ويرجّع رقم.
 *
 * النطاق هنا: مليون فاتورة (رؤوس) + سندات + عميل واحد عنده ٢٠ ألف فاتورة + صفحة وبحث. البنود
 * بتتقاس لوحدها لأن إدخال ٦ ملايين سطر في نفس الاختبار بيعدّي وقت النداء الواحد.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

// **مش بيتشغّل في السويت العادية**: مليون صف بياخد ~٤٠٠ ميجا في القاعدة و١٥ ثانية، وده مش حارس
// بيتشغّل مع كل تعديل. بيتشغّل بالأمر: BENCH_N=1000000 npx vitest run src/lib/million-scale.bench.test.ts
const N = Number(process.env["BENCH_N"] ?? 0);
const PAY = Math.round(N / 10);

const MB = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
const now = () => performance.now();
const t = (label: string, from: number) => `${label} ${Math.round(now() - from)} مللي`;

describe.skipIf(!N)(`قياس ${N.toLocaleString("en-US")} فاتورة`, () => {
  it("بناء واستعلامات، والأرقام مش خطية", async () => {
    const started = now();
    const db = await newLocalDb();
    const insert = db.prepare(
      `INSERT OR REPLACE INTO invoices (id, number, type, party_id, party_name, number_tail, total, paid, created_at, updated_at, payload, cairo_day, cairo_month, sales_effect)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    db.run("BEGIN");
    const base = Date.UTC(2024, 0, 1);
    for (let i = 0; i < N; i += 1) {
      const at = new Date(base + i * 60_000).toISOString();
      const party = i % 2000 === 0 ? "big" : `c${i % 500}`;
      insert.run([
        `inv-${i}`, String(1000 + i), i % 7 === 0 ? "purchase" : "credit_sale", party, `عميل ${party}`,
        Number(String(1000 + i).slice(-6)), 700, 0, at, at, "{}", cairoDay(at), cairoMonth(at), i % 7 === 0 ? 0 : 700,
      ]);
    }
    insert.free();
    db.run("COMMIT");
    const buildMs = Math.round(now() - started);

    const insertPay = db.prepare("INSERT OR REPLACE INTO payments (id, party_id, party_type, amount, method, paid_at, invoice_id, payload) VALUES (?,?,?,?,?,?,?,?)");
    db.run("BEGIN");
    for (let i = 0; i < PAY; i += 1) {
      const at = new Date(base + i * 120_000).toISOString();
      insertPay.run([`pay-${i}`, i % 2000 === 0 ? "big" : `c${i % 500}`, "customer", 500, "نقدي", at, null, "{}"]);
    }
    insertPay.free();
    db.run("COMMIT");

    let mark = now();
    const count = countInvoices(db);
    const countMs = Math.round(now() - mark);
    mark = now();
    const sales = salesTotal(db);
    const salesMs = Math.round(now() - mark);
    mark = now();
    const paid = paidTotal(db);
    const paidMs = Math.round(now() - mark);
    mark = now();
    const page = pageInvoices(db, N - 50, 50);
    const pageMs = Math.round(now() - mark);
    mark = now();
    const bigParty = db.exec(`SELECT COUNT(*) FROM invoices WHERE party_id = 'big'`)[0]!.values[0]![0];
    const partyCountMs = Math.round(now() - mark);
    mark = now();
    const balances = partyBalancesSql(db, 50);
    const balMs = Math.round(now() - mark);
    mark = now();
    const found = db.exec(`SELECT COUNT(*) FROM invoices WHERE number = '${1000 + N - 1}'`)[0]!.values[0]![0];
    const searchMs = Math.round(now() - mark);

    const bytes = db.export().byteLength;
    console.log(
      `[مليون] ${N.toLocaleString("en-US")} فاتورة + ${PAY.toLocaleString("en-US")} سند · البناء ${buildMs} مللي · حجم القاعدة ${MB(bytes)} ميجا\n` +
        `[مليون] count ${countMs} مللي (${count}) · sales ${salesMs} (${sales}) · paid ${paidMs} (${paid}) · ` +
        `page50 ${pageMs} (${page.length}) · عميل عنده ${bigParty} فاتورة ${partyCountMs} مللي · ` +
        `أرصدة 50 طرف ${balMs} (${balances.length}) · بحث برقم ${searchMs} مللي (${found})\n` +
        `[مليون] heap ${MB(process.memoryUsage().heapUsed)} ميجا`,
    );

    expect(count).toBe(N);
    expect(page.length).toBe(50);
    // الاستعلامات المفهرسة ما تزيدش خطيًا: صفحة وسطور تحت ٢٠٠ مللي على مليون صف.
    expect(pageMs).toBeLessThan(200);
    expect(partyCountMs).toBeLessThan(200);
  }, 600_000);
});
