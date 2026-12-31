import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **فاتورة بلا بنود على الجهاز** (٢٧ ديسمبر ٢٠٢٦): بعد ما الفاتورة تتبعت، الصف الراجع من السيرفر
 * بلا `invoice_items`، وكان بيغطي على النسخة اللي فيها البنود. الاختبار بيثبت إن الكتابة التانية
 * **ما بتضيّعش** البنود.
 */
const store = new Map<string, unknown>();
vi.mock("./offline-cache", async (orig) => {
  const actual = await (orig as () => Promise<Record<string, unknown>>)();
  return {
    ...actual,
    readOfflineEntry: async (key: string) => store.get(key),
    writeOfflineEntry: async (_uid: string, key: string, payload: { data: unknown }) => {
      store.set(key, payload.data);
    },
    /**
     * **الحفظ بيتأكد بالقراءة** (٢٨ ديسمبر ٢٠٢٦): `rememberLocalInvoice` بيكتب بـ
     * `writeOfflineEntryVerified` مش `writeOfflineEntry`، فالمحاكاة القديمة كانت بتسيب الكتابة
     * تروح للمخزن الحقيقي والماب يفضل فاضي. ده نقص في المحاكاة، مش بنود ضايعة.
     */
    writeOfflineEntryVerified: async (_uid: string, key: string, payload: { data: unknown }) => {
      store.set(key, payload.data);
      return true;
    },
  };
});

const UID = "u1";
const id = "inv-1";
const lines = [
  { invoice_id: id, product_id: "pr-1", qty: 2, price: 10, total: 20, unit_factor: 1, unit_cost: 6 },
  { invoice_id: id, product_id: "pr-2", qty: 1, price: 30, total: 30, unit_factor: 1, unit_cost: 20 },
];

describe("بنود الفاتورة ما بتضيعش بعد الإرسال", () => {
  beforeEach(() => store.clear());

  it("كتابة صف السيرفر بلا بنود بتحافظ على بنود الجهاز", async () => {
    const { rememberLocalInvoice } = await import("./invoice-cache");
    await rememberLocalInvoice(UID, { id, total: 50, invoice_items: lines } as never);
    expect(((store.get(`invoice:${id}`) as { invoice_items?: unknown[] })?.invoice_items ?? []).length).toBe(2);

    // نفس اللي بيحصل في route.tsx: صف السيرفر الراجع، بلا بنود.
    await rememberLocalInvoice(UID, { id, total: 50 } as never);
    const after = (store.get(`invoice:${id}`) as { invoice_items?: unknown[] })?.invoice_items ?? [];
    expect(after.length).toBe(2);
  });

  it("صف جديد ببنود بيحل محل القديم", async () => {
    const { rememberLocalInvoice } = await import("./invoice-cache");
    await rememberLocalInvoice(UID, { id, total: 50, invoice_items: lines } as never);
    await rememberLocalInvoice(UID, { id, total: 50, invoice_items: [lines[0]] } as never);
    expect(((store.get(`invoice:${id}`) as { invoice_items?: unknown[] })?.invoice_items ?? []).length).toBe(1);
  });
});
