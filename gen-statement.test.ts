import { it, expect } from "vitest";
import fs from "node:fs";
import { statementPdfFile } from "./src/lib/statement-pdf";

it("generates a text statement pdf", async () => {
  const font = fs.readFileSync("public/fonts/plex-arabic.ttf").toString("base64");
  const rows = Array.from({ length: 40 }, (_, i) => ({
    date: "2026-12-22",
    label: i % 5 === 0 ? "فاتورة مبيعات رقم " + (1200 + i) : "سند قبض من العميل",
    debit: i % 3 === 0 ? 1250.5 : null,
    credit: i % 3 === 0 ? null : 800,
    balance: 5346,
  }));
  const file = await statementPdfFile(rows, { title: "كشف حساب — شنودة ادور", subtitle: "من 2026-12-01 إلى 2026-12-22", balance: 5346, balanceSide: "(لنا)", currency: "ج.م", storeName: "المندوب" }, "test.pdf", font);
  const buf = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync("/tmp/stmt.pdf", buf);
  console.log("BYTES", buf.length);
  expect(buf.length).toBeGreaterThan(1000);
}, 60000);
