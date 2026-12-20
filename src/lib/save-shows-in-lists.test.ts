import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { forgetInvoice, refreshAfterInvoiceChange, refreshBalancesNow, rememberInvoice } from "./invoice-cache";
import { applyQueuedInvoiceWrites, partyBalanceMapOf } from "./pending";
import { displayedBalance } from "./accounting";
import type { Invoice } from "./types";

/**
 * الحارس ده على العيب اللي مينا شافه في المراجعة (٢٠ ديسمبر ٢٠٢٦):
 *
 * «بعد أي حفظ، القوايم والأرقام بتفضل على القيمة القديمة دقيقة أو دقيقتين، من غير أي علامة إنها
 * قديمة، وبعدها بتصحّح نفسها لوحدها» — ونفس العميل ظهر بـ٥٤٠ في كشف الحساب و١٤٠ في قايمة العملاء
 * و«٦٠ لهم» في الرئيسية، وقايمة الفواتير ٣/٧٥٠ والصح ٤/٦٠٠.
 *
 * السبب: `rememberInvoice` كانت بتقرا المفاتيح `["invoices"]` و`["invoices_full"]` **بالمفتاح
 * الكامل**، والمفاتيح الحقيقية في البرنامج عليها لاحقة (`["invoices", scopeKey()]`). فالصف اللي
 * السيرفر رجّعه مكانش بيتكتب في تاريخ الفواتير — والأرصدة على الشاشات بتتجمع من التاريخ ده. الصف
 * كان بيبان طول ما هو في الطابور بس، ولما الطابور يفضى (يعني الحفظ وصل) كان يختفي من كل قايمة ومن
 * كل رصيد لحد أول قراءة تانية بعد ٣٠–٩٠ ثانية.
 *
 * الحارس بيشتغل على شكل المفاتيح الحقيقي، مش على `["invoices"]` — الشكل اللي كان بيخلّي التستات
 * القديمة تعدّي والعيب عايش.
 */

const KEY = ["invoices", "owner"] as const; // زي invoicesQuery(): ["invoices", scopeKey()]
const PAGE = ["invoices_page", 300, "owner"] as const;
const FULL = ["invoices_full"] as const;
const PARTY = ["party_invoices", "p1"] as const;

const inv = (id: string, total: number, paid: number, at: string): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "عميل تجربة ب",
    total,
    paid_amount: paid,
    created_at: at,
  }) as unknown as Invoice;

/** الفاتورة القديمة: ٢٤٠ مدفوع منها ١٠٠ ⇒ ١٤٠ على العميل. */
const old = inv("00002", 240, 100, "2026-12-20T01:06:00.000Z");
/** الفاتورة اللي ات savبت دلوقتي: ٥٠٠ مدفوع منها ١٠٠ ⇒ ٤٠٠ كمان. */
const saved = inv("00005", 500, 100, "2026-12-20T01:10:00.000Z");

const clientWith = (): QueryClient => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  qc.setQueryData([...KEY], [old]);
  qc.setQueryData([...FULL], [old]);
  qc.setQueryData([...PAGE], [old]);
  qc.setQueryData([...PARTY], [old]);
  qc.setQueryData(["doc_counts"], { invoices: 1, payments: 0 });
  qc.setQueryData(["customers"], []);
  return qc;
};

describe("الفاتورة اللي اتحفظت بتوصل لكل قايمة بمفتاحها الحقيقي", () => {
  it("بتتكتب في تاريخ الفواتير بمفتاحه اللي عليه النطاق، مش بمفتاح ناقص", () => {
    const qc = clientWith();
    rememberInvoice(qc, saved);

    expect((qc.getQueryData([...KEY]) as Invoice[]).map((r) => r.id)).toEqual(["00005", "00002"]);
    expect((qc.getQueryData([...FULL]) as Invoice[]).map((r) => r.id)).toEqual(["00005", "00002"]);
    expect((qc.getQueryData([...PAGE]) as Invoice[]).map((r) => r.id)).toEqual(["00005", "00002"]);
    expect((qc.getQueryData([...PARTY]) as Invoice[]).map((r) => r.id)).toEqual(["00005", "00002"]);
  });

  it("الرصيد بيتحرك في نفس الجولة، من غير reload", () => {
    const qc = clientWith();
    const balanceOf = () => {
      const view = partyBalanceMapOf({
        server: { rows: [], withOpening: true },
        serverInvoices: qc.getQueryData([...KEY]) as Invoice[],
        serverPayments: [],
        customers: [{ id: "p1", name: "عميل تجربة ب", opening_balance: 0 }] as never,
        suppliers: [],
        counts: { invoices: 2, payments: 0 },
        queue: [],
        writes: [],
      });
      return displayedBalance(view, "customer", "p1", 0, undefined);
    };

    // قبل الحفظ: الجهاز شايف فاتورة واحدة بس.
    expect(balanceOf()).toBe(140);

    rememberInvoice(qc, saved);

    // نفس اللحظة، ونفس الكائنات: الرقم بقى ٥٤٠ زي كشف الحساب.
    expect(balanceOf()).toBe(540);
  });

  it("الصف بيفضل في القايمة بعد ما يخرج من الطابور (يعني بعد ما الحفظ يوصل)", () => {
    const qc = clientWith();
    rememberInvoice(qc, saved);
    // الطابور فضى: مفيش صف معلّق يغطي الفاتورة. القايمة لازم تفضل شايلاها من الكاش.
    const rows = applyQueuedInvoiceWrites(qc.getQueryData([...KEY]) as Invoice[], [], []);
    expect(rows.map((r) => r.id)).toEqual(["00005", "00002"]);
  });

  it("والحذف بيشيلها من نفس المفاتيح", () => {
    const qc = clientWith();
    rememberInvoice(qc, saved);
    forgetInvoice(qc, "00005");
    expect((qc.getQueryData([...KEY]) as Invoice[]).map((r) => r.id)).toEqual(["00002"]);
    expect((qc.getQueryData([...PARTY]) as Invoice[]).map((r) => r.id)).toEqual(["00002"]);
  });
});

describe("الأرقام اللي السيرفر عارفها بتتقرا تاني بعد الحفظ، مش بس تتعلّم قديمة", () => {
  it("عدّاد المستندات بيتقرا تاني ومفيش شاشة بتعرضه — ده اللي بيقول «فيه كام لسه ما نزلش»", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
    let calls = 0;
    qc.setQueryDefaults(["doc_counts"], {
      queryFn: async () => {
        calls += 1;
        return { invoices: 4, payments: 0 };
      },
    });
    // العدّاد اللي على الجهاز من قبل الحفظ: ٣ مستندات.
    qc.setQueryData(["doc_counts"], { invoices: 3, payments: 0 });

    refreshBalancesNow(qc);
    await new Promise((r) => setTimeout(r, 20));

    expect(calls).toBe(1);
    expect(qc.getQueryData(["doc_counts"])).toEqual({ invoices: 4, payments: 0 });
  });

  it("تاريخ الفواتير بيتعلّم قديم بعد الحفظ، فأول شاشة تفتحه بتقراه تاني", () => {
    const qc = clientWith();
    refreshAfterInvoiceChange(qc);

    expect(qc.getQueryState([...KEY])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["doc_counts"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["customers"])?.isInvalidated).toBe(true);
  });
});
