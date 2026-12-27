import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { notePaymentDeleted, resetDbWriteSinkForTests, setDbWriteSink } from "./db-write-through";

/**
 * **حارس الكتابة على قاعدة الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * دليل من جهاز مينا: «الفاتورة مش موجودة على الجهاز» + زر «جرب تقراها تاني» — فاتورة حفظها بنفسه.
 * السبب: البناء بياخد ثانية، وأي كتابة قبل ما يخلص كانت بتروح على الفاضي في السكوت (`applyDbWrite`
 * كانت بتبلع كل فشل)، و`prunePayments` كان بيمسح سندات حقيقية لما القايمة المكتوبة تكون جزئية.
 */

const session = readFileSync(join(__dirname, "local-db-session.ts"), "utf8");
const localDb = readFileSync(join(__dirname, "local-db.ts"), "utf8");

describe("مفيش قص للقايمة", () => {
  it("prunePayments اتشال من المنفّذ", () => {
    expect(localDb.includes('case "prunePayments"')).toBe(false);
  });
  it("ومفيش حد بيبعته", () => {
    expect(session.includes('kind: "prunePayments"')).toBe(false);
  });
});

describe("الكتابة قبل ما القاعدة تخلص بناء", () => {
  it("بتتحفظ في قايمة الانتظار", () => {
    expect(session).toContain("started.pending.push(");
  });
  it("وبتتطبّق أول ما البناء يخلص", () => {
    expect(session).toContain("started.pending.splice(0)");
  });
});

describe("بعد أي كتابة الصف بيتقرا تاني", () => {
  it("الفواتير", () => {
    expect(session).toContain('guardWritten(client, userId, "invoices"');
  });
  it("السندات", () => {
    expect(session).toContain('guardWritten(client, userId, "payments"');
  });
  it("الفشل بيتسجّل مش بيتبلع", () => {
    expect(session).toContain("db-write-guard:");
    expect(session).toContain("noteMissingDeviceCopy(userId, id)");
  });
});

describe("حذف السند بالمعرّف", () => {
  it("المنفّذ بيفهم إشارة payment:<id>", () => {
    expect(session).toContain('name.startsWith("payment:")');
    expect(session).toContain('kind: "deletePayment"');
  });

  beforeEach(() => {
    localStorage.clear();
    resetDbWriteSinkForTests();
  });

  it("notePaymentDeleted بيسجّل المعرّف ويبعت إشارة حذف", () => {
    const seen: Array<{ userId: string; kind: string; name: string }> = [];
    setDbWriteSink((e) => seen.push({ userId: e.userId, kind: e.kind, name: e.name }));
    notePaymentDeleted("u1", "p-1");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ userId: "u1", kind: "delete", name: "payment:p-1" });
    expect(JSON.parse(localStorage.getItem("db-payments-deleted:v1:u1") ?? "[]")).toEqual(["p-1"]);
  });

  it("نفس المعرّف مرتين ما بيتكررش", () => {
    notePaymentDeleted("u1", "p-1");
    notePaymentDeleted("u1", "p-1");
    expect(JSON.parse(localStorage.getItem("db-payments-deleted:v1:u1") ?? "[]")).toEqual(["p-1"]);
  });
});
