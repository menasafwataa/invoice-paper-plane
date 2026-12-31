import { beforeEach, describe, expect, it } from "vitest";
import { BLOCK_SIZE, REFILL_BELOW, RESERVE_STEP, addBlock, formatInvoiceNumber, numberQueuedInvoices, numbersLeft, readBlocks, refillNumbers, takeInvoiceNumber } from "./invoice-numbers";
import { enqueueInvoice, enqueueInvoiceUpdate, readQueue } from "./offline-queue";
import type { NewInvoice } from "./data";

const uid = "user-1";

/**
 * **سطر واحد يطابق الإجمالي** (٣١ ديسمبر ٢٠٢٦): `enqueueInvoice` بترفض فاتورة إجماليها > ٠ وبلا بنود
 * (`assertInvoiceHasItems`) قبل ما تدخل الطابور — والتستات دي عن الترقيم مش عن البنود.
 */
const invoice = (number?: string): NewInvoice => ({
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "",
  subtotal: 100,
  discount: 0,
  total: 100,
  paid_amount: 100,
  notes: null,
  ...(number ? { number } : {}),
});
const line = [{ product_id: "p1", qty: 1, price: 100, total: 100 } as never];

beforeEach(() => localStorage.clear());

describe("invoice numbers taken on the device", () => {
  it("writes the number the way the server writes it", () => {
    expect(formatInvoiceNumber("cash_sale", 42)).toBe("CS-00042");
    expect(formatInvoiceNumber("credit_sale", 42, "a1b2")).toBe("a1b2-CR-00042");
    // A number that outgrows five digits is not cut.
    expect(formatInvoiceNumber("purchase", 123456)).toBe("PU-123456");
  });

  it("hands out the block in order, then a local number — never nothing", () => {
    addBlock(uid, 500, 502);
    expect(numbersLeft(uid)).toBe(3);
    expect(takeInvoiceNumber(uid, "cash_sale")).toBe("CS-00500");
    expect(takeInvoiceNumber(uid, "credit_sale")).toBe("CR-00501");
    expect(takeInvoiceNumber(uid, "purchase")).toBe("PU-00502");
    /**
     * البلوك خلص: الرقم بييجي من سلسلة الجهاز ببادئة `L`، مش `null`. ورقة من غير رقم مش ورقة
     * (٢٣ ديسمبر ٢٠٢٦، ٢٥٧) — والبادئة تمنع أي التباس مع أرقام السيرفر.
     */
    // بعد البلوك: بادئة `L` وسلسلة محلية بتكمّل من آخر رقم (٥٠٢) — ما بترجعش لـ١.
    expect(takeInvoiceNumber(uid, "cash_sale")).toBe("L-CS-00503");
    expect(numbersLeft(uid)).toBe(0);
    expect(readBlocks(uid)).toEqual([]);
  });

  it("uses every block it was given, oldest first", () => {
    addBlock(uid, 10, 10);
    addBlock(uid, 90, 91);
    expect(takeInvoiceNumber(uid, "cash_sale")).toBe("CS-00010");
    expect(takeInvoiceNumber(uid, "cash_sale")).toBe("CS-00090");
    expect(takeInvoiceNumber(uid, "cash_sale")).toBe("CS-00091");
  });

  it("ignores a block that makes no sense", () => {
    addBlock(uid, 50, 40);
    addBlock(uid, Number.NaN, 40);
    expect(readBlocks(uid)).toEqual([]);
  });

  it("numbers what is already waiting on the device, and only the new invoices", () => {
    addBlock(uid, 700, 701);
    enqueueInvoice(uid, invoice(), line, 1, "L-a");
    enqueueInvoice(uid, invoice(), line, 2, "L-b");
    enqueueInvoice(uid, invoice("CS-00001"), line, 3, "L-c");
    enqueueInvoiceUpdate(uid, "server-id", invoice(), [], 4);
    // The owner has no rep code: null means «known to be none», not «unknown».
    expect(numberQueuedInvoices(uid, null)).toBe(2);
    const q = readQueue(uid);
    const byId = new Map(q.map((x) => [x.localId, x]));
    expect(byId.get("L-a")!.invoice.number).toBe("CS-00700");
    expect(byId.get("L-b")!.invoice.number).toBe("CS-00701");
    // One that already has a number keeps it, and an edit is not a new invoice.
    expect(byId.get("L-c")!.invoice.number).toBe("CS-00001");
    const edit = q.find((x) => x.kind === "update")!;
    expect(edit.invoice.number).toBeUndefined();
    // Nothing left: a third queued invoice stays without one until the next block.
    enqueueInvoice(uid, invoice(), line, 5, "L-d");
    expect(numberQueuedInvoices(uid, null)).toBe(0);
    expect(readQueue(uid).find((x) => x.localId === "L-d")!.invoice.number).toBeUndefined();
  });

  it("writes nothing while the rep code is unknown", () => {
    addBlock(uid, 800, 801);
    enqueueInvoice(uid, invoice(), line, 1, "L-x");
    // undefined = the team row has not loaded: a number built without his rep code would be refused
    // by the server, so it is left for the server to give.
    expect(numberQueuedInvoices(uid, undefined)).toBe(0);
    expect(readQueue(uid)[0]!.invoice.number).toBeUndefined();
    expect(numbersLeft(uid)).toBe(2);
    expect(numberQueuedInvoices(uid, null)).toBe(1);
    expect(readQueue(uid)[0]!.invoice.number).toBe("CS-00800");
  });
});

describe("the block held on the device", () => {
  it("is big enough that a shop with no signal still prints all day", () => {
    // A block of 100 ran out in a morning. The phone keeps at least REFILL_BELOW numbers in hand.
    expect(BLOCK_SIZE).toBeGreaterThanOrEqual(500);
    expect(REFILL_BELOW).toBeGreaterThanOrEqual(250);
    expect(REFILL_BELOW).toBeLessThan(BLOCK_SIZE);
  });
});

describe("topping the block up from the server", () => {
  it("asks in steps of the server's own limit until the phone holds a full block", async () => {
    const asked: number[] = [];
    let next = 1;
    await refillNumbers(uid, async (count) => {
      asked.push(count);
      const first = next;
      next += count;
      return { first, last: next - 1 };
    });
    expect(numbersLeft(uid)).toBe(BLOCK_SIZE);
    // The database refuses more than 200 in one call, so no call may ask for more.
    expect(Math.max(...asked)).toBeLessThanOrEqual(200);
    expect(asked.length).toBeGreaterThan(1);
  });

  it("keeps what it already reserved when a later call fails", async () => {
    let calls = 0;
    await refillNumbers(uid, async (count) => {
      calls += 1;
      if (calls === 2) throw new Error("no connection");
      const first = 1 + (calls - 1) * count;
      return { first, last: first + count - 1 };
    });
    // The first step stays on the phone: 200 numbers still print invoices.
    expect(numbersLeft(uid)).toBe(RESERVE_STEP);
  });

  it("does nothing while it still holds more than the refill line", async () => {
    addBlock(uid, 1, REFILL_BELOW + 10);
    let asked = 0;
    await refillNumbers(uid, async () => {
      asked += 1;
      return null;
    });
    expect(asked).toBe(0);
  });
});

/**
 * **رقم واحد لكل مستند، مهما كان نوعه** (٢٤ ديسمبر ٢٠٢٦، ٣٣٦/٣٣٨): الشاشة بتعرض آخر الأرقام بس،
 * ففاتورة ومرتجع وسند وعرض سعر وطلبية كلهم طلعوا «00001». العدّاد المحلي بقى مشترك.
 */
describe("العدّاد المحلي مشترك", () => {
  it("مستندين من نوعين مختلفين بياخدوا رقمين مختلفين", () => {
    localStorage.clear();
    const sale = takeInvoiceNumber("u1", "cash_sale");
    const ret = takeInvoiceNumber("u1", "sale_return");
    const purchase = takeInvoiceNumber("u1", "purchase");
    const tails = [sale, ret, purchase].map((n) => String(n).split("-").pop());
    expect(new Set(tails).size).toBe(3);
  });

  it("العدّاد ما بيرجعش لورا على جهاز فيه أرقام قديمة", () => {
    localStorage.clear();
    localStorage.setItem("inumbers-local-v1:u1", JSON.stringify({ cash_sale: 7 }));
    const next = String(takeInvoiceNumber("u1", "sale_return")).split("-").pop();
    expect(Number(next)).toBe(8);
  });
});
