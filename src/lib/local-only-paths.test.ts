import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalOnly, localOnlyForTeam } from "./local-only";

/**
 * **الوضع المحلي لازم يغطي كل مسارات الحفظ** (٢٠ ديسمبر ٢٠٢٦): الفواتير مش بتعدّي على
 * `writeOrQueue`، فكانت لسه بتتبعت وتتعاد وتتحسب «مستنية الإرسال». والسندات كانت بتختفي من شاشاتها
 * لأن الفلتر في `usePendingWrites` كان بيشيلها من كل حاجة مش من العدّاد بس.
 */
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { success: () => {}, error: () => {}, warning: () => {} }) }));

import { flushQueue, readQueue } from "./offline-queue";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

beforeEach(() => localStorage.clear());

describe("الفواتير في الوضع المحلي", () => {
  it("دورة الإرسال ما بتبعتش أي فاتورة", async () => {
    setLocalOnly(true);
    const send = vi.fn(async () => undefined);
    const r = await flushQueue("u1", send, () => true);
    expect(send).not.toHaveBeenCalled();
    expect(r.sent).toBe(0);
    setLocalOnly(false);
  });
});

describe("قرار «محلي بالكامل» على إجابة حقيقية بس", () => {
  it("فريق ما وصلش (me=null) مش «مستخدم واحد»", () => {
    expect(localOnlyForTeam({ me: null, members: [] })).toBe(false);
    expect(localOnlyForTeam(null)).toBe(false);
  });
  it("مستخدم واحد ⇒ محلي، وأكتر من واحد ⇒ لأ", () => {
    expect(localOnlyForTeam({ me: { id: "m1" }, members: [{ id: "m1" }] })).toBe(true);
    expect(localOnlyForTeam({ me: { id: "m1" }, members: [{ id: "m1" }, { id: "m2" }] })).toBe(false);
  });
});

describe("الصفوف المحلية ما بتختفيش من شاشاتها", () => {
  it("usePendingWrites بترجّع كل الصفوف، والعدّاد هو اللي بيتخطى المحلي", () => {
    const pending = read("src/lib/pending.ts");
    expect(pending).not.toContain("return writes.filter((w) => !w.local);");
    const banner = read("src/components/app/RefusedWritesBanner.tsx");
    expect(banner).toContain("filter((w) => !w.local)");
  });

  it("السند في الوضع المحلي بيتكتب في مخزن الجهاز", () => {
    const src = read("src/lib/write-queue.ts");
    const localBlock = src.slice(src.indexOf("if (isLocalOnly())"), src.indexOf("if (isLocalOnly())") + 1600);
    expect(localBlock).toContain("rememberLocalPayment");
  });
});
