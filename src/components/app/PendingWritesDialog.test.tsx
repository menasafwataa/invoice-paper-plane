import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enqueueInvoice, flushQueue } from "@/lib/offline-queue";
import type { NewInvoice } from "@/lib/data";
import { PendingWritesDialog } from "./PendingWritesDialog";

/**
 * القايمة اللي بتفتح من الشريط الأحمر — بالرندر الحقيقي، مش بقراءة الكود.
 *
 * مينا: «١١ فاتورة مش بتتبعت ومحتاجة تدخل منك — السبب مكتوب عليها» وكان الشريط مش بيفتح حاجة،
 * والسطر الرمادي اللي فيه كلام السيرفر مش ظاهر على الكارت.
 */
const RAW = 'new row violates row-level security policy for table "invoices"';

const inv = (total: number): NewInvoice => ({
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "احمد فاروق",
  subtotal: total,
  discount: 0,
  total,
  paid_amount: 0,
  notes: null,
});

/** يعدّل على الطابور المحفوظ زي ما الجهاز بيعمله — عشان نجرّب الحالة اللي مينا وصلها. */
function patchQueue(mutate: (q: Record<string, unknown>) => void) {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith("oqueue-")) continue;
    const text = localStorage.getItem(key);
    if (!text) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed[0]?.localId) continue;
    parsed.forEach((q: Record<string, unknown>) => mutate(q));
    localStorage.setItem(key, JSON.stringify(parsed));
  }
}

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PendingWritesDialog userId="u-1" open onOpenChange={() => {}} onChanged={() => {}} />
    </QueryClientProvider>,
  );
}

describe("قايمة المستندات المعلّقة", () => {
  beforeEach(async () => {
    localStorage.clear();
    /**
     * ٣١ ديسمبر ٢٠٢٦: البنود هي الوسيط التالت، والحفظ بيرفض فاتورة بإجمالي وبلا بنود
     * (`assertInvoiceHasItems`، ٢٧ ديسمبر) — سطر واحد يطابق الإجمالي.
     */
    enqueueInvoice(
      "u-1",
      { ...inv(1971), number: "90001" },
      [{ product_id: "p-1", name: "صنف", qty: 1, price: 1971, discount: 0, total: 1971, unit_factor: 1 }] as never,
      1000,
    );
    await flushQueue("u-1", async () => {
      throw new Error(RAW);
    }, () => true);
  });
  afterEach(cleanup);

  it("بتعرض اسم العميل ورقمه ومبلغه وتاريخه", () => {
    renderDialog();
    expect(screen.getByText(/احمد فاروق/)).toBeTruthy();
    expect(screen.getByText(/90001/)).toBeTruthy();
    // 1,971 ج.م — الرقم نفسه، مش «مبلغ»
    expect(screen.getByText(/1,971/)).toBeTruthy();
  });

  /**
   * **نص السيرفر الخام ما يتعرضش في الصف** (٢٣ ديسمبر ٢٠٢٦، قرار الوالد): كان صندوق رمادي فيه
   * `upstream_unreachable` و`error code: 1016` تحت كل بند — نص موجّه لمطوّر على شاشة مستخدم.
   * العربي فوق بيقول الحالة، والنص الخام بيتنسخ بزرار «انسخ الخطأ». الاختبارين كانوا لسه بيطلبوا
   * النص على الشاشة، فبقوا بيحرسان القرار الجديد: مش على الشاشة، ومكانه زرار النسخ.
   */
  it("نص السيرفر الخام مش على الشاشة، ومكانه زرار النسخ", () => {
    renderDialog();
    expect(screen.queryByText(RAW)).toBeNull();
    expect(screen.getByRole("button", { name: /انسخ الخطأ/ })).toBeTruthy();
  });

  it("النص الخام بيتنسخ زي ما هو حتى لو الترجمة العربية اتشالت من السجل", async () => {
    // الحالة اللي كسرت الشاشة: lastError فاضي وlastErrorRaw موجود
    patchQueue((q) => {
      delete q["lastError"];
    });
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (v: string) => void copied.push(v) },
    });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /انسخ الخطأ/ }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toContain(RAW);
  });

  it("فيها «جرّب الكل» و«انسخ الأسباب»", () => {
    renderDialog();
    expect(screen.getByText("جرّب الكل")).toBeTruthy();
    expect(screen.getByText("انسخ الأسباب")).toBeTruthy();
    expect(screen.getByText("حاول تاني")).toBeTruthy();
  });

  it("لما مفيش نص محفوظ بتقول كده بدل ما تسيب مكانها فاضي", () => {
    patchQueue((q) => {
      delete q["lastError"];
      delete q["lastErrorRaw"];
    });
    renderDialog();
    expect(screen.getByText(/مفيش نص محفوظ من السيرفر/)).toBeTruthy();
  });
});
