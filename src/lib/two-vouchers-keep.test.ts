import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * سندين قبض ورا بعض لموردين مختلفين — لازم الاتنين يتسجلوا.
 *
 * بلاغ مينا (١٨ ديسمبر ١٢:٣٥ ص): «بعمل سند قبض مرتين الاتنين موردين مختلفين وارجع افتحه ثاني هلاقيه
 * زي ما هو وما تسجلش». الاختبار ده بيثبت إن مسار الحفظ (طابور → إرسال → نسخة الجهاز) بيحتفظ بالاتنين،
 * وبيرصد أي حاجة بتخلّي التاني يمسح الأول.
 */
const landed: Array<Record<string, unknown>> = [];
const copy: Record<string, unknown> = {};

vi.mock("./data", () => ({
  savePayment: async (row: Record<string, unknown>) => {
    landed.push(row);
    return { ...row, id: row["id"] };
  },
  NotAllowedError: class NotAllowedError extends Error {},
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return {
    ...actual,
    lastUserId: async () => "u1",
    readOfflineEntry: async (name: string) => copy[name] ?? [],
    writeOfflineEntry: async (_u: string, name: string, entry: { data: unknown }) => {
      copy[name] = entry.data;
    },
  };
});

import { flushWrites, readWrites, writeOrQueue } from "./write-queue";

const supplier = (id: string, name: string, amount: number) => ({
  op: "payment" as const,
  args: {
    party_type: "supplier" as const,
    party_id: id,
    party_name: name,
    amount,
    direction: "out" as const,
    notes: null,
    method: "نقدي",
    reference: null,
    group_id: null,
    invoice_id: null,
  },
});

beforeEach(() => {
  localStorage.clear();
  landed.length = 0;
  for (const k of Object.keys(copy)) delete copy[k];
});

describe("سندين قبض لموردين مختلفين", () => {
  it("الاتنين بيتسجلوا، وبنسختين مختلفتين على الجهاز", async () => {
    await writeOrQueue(supplier("s1", "مورد أول", 500) as never);
    await writeOrQueue(supplier("s2", "مورد تاني", 700) as never);
    // **الاتنين مسجلين**: السند بيتكتب على مرآة الجهاز جوه writeOrQueue قبل أي كلام مع السيرفر.
    expect((copy["payments"] as unknown[]).length).toBe(2);
    // كل واحد له clientId مختلف — نفس الـid معناه إن التاني هيتقري «متسجل قبل كده» ويتمسح.
    // (المحاولة السريعة في الخلفية ممكن تكون سجّلت واحد أو الاتنين، فبنجمع الاتنين مع الطابور.)
    const ids = new Set<string>([
      ...landed.map((r) => String(r["id"])),
      ...readWrites("u1").map((w) => w.clientId),
    ]);
    expect(ids.size).toBe(2);

    const r = await flushWrites("u1", () => true);
    expect(r.sent + landed.length).toBeGreaterThanOrEqual(2);
    expect(readWrites("u1")).toHaveLength(0);

    // بعد «إعادة الفتح»: النسخة على الجهاز فيها السندين، والطابور فاضي
    const rows = copy["payments"] as Array<{ party_id: string; amount: number }>;
    expect(rows).toHaveLength(2);
    expect(rows.map((x) => x.party_id).sort()).toEqual(["s1", "s2"]);
    expect(rows.map((x) => Number(x.amount)).sort()).toEqual([500, 700]);
  });

  it("لو التاني فشل، الأول ما بيضيعش والتاني بيفضل في الطابور", async () => {
    // الرفض بيتثبت **قبل** الكتابة: المحاولة السريعة بتبعت في الخلفية على طول.
    const real = (await import("./data")).savePayment as unknown as (row: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>;
    const spy = vi.spyOn(await import("./data"), "savePayment").mockImplementation(async (row) => {
      const plain = row as unknown as Record<string, unknown>;
      if (plain["party_id"] === "s2") throw Object.assign(new Error("new row violates row-level security"), { code: "42501" });
      return (await real(plain)) as never;
    });
    await writeOrQueue(supplier("s1", "مورد أول", 500) as never);
    await writeOrQueue(supplier("s2", "مورد تاني", 700) as never);
    await flushWrites("u1", () => true);
    // الأول اتحفظ، والتاني لسه في الطابور بسببه
    expect(landed.some((r) => r["party_id"] === "s1")).toBe(true);
    const left = readWrites("u1");
    expect(left).toHaveLength(1);
    expect((left[0]!.args as { party_id?: string }).party_id).toBe("s2");
    expect(String(left[0]!.lastError ?? "")).toContain("row-level security");
    spy.mockRestore();
  });
});
