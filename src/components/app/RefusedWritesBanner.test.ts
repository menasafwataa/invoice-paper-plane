import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { refusedWriteCount } from "./RefusedWritesBanner";
import type { QueuedWrite } from "@/lib/write-queue";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس بانر «حركة رفضها السيرفر» (٢٠ ديسمبر ٢٠٢٦).
 *
 * الحركة المرفوضة رفضًا دائمًا بقت تفضل في الطابور (ومش بتتعاد لوحدها) — لكن مينا مش بيفتح شاشة
 * المستندات المعلّقة من نفسه، فلو الحركة قعدت أيام وهو مش عارف يبقى نفس فقدان البيانات بصيغة أهدى.
 * فالشاشة اللي بيشتغل عليها (الفواتير) بتقولها: بانر ثابت، عدد وزرار «شوف»، مش توست ومش مودال.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const w = (extra: Partial<QueuedWrite>) => ({ qid: "q", clientId: "c", createdAt: 0, attempts: 0, ...extra }) as unknown as QueuedWrite;

describe("بانر الحركات المرفوضة", () => {
  it("بيعدّ المرفوضة بس — المستنية العادية مش مرفوضة", () => {
    expect(refusedWriteCount([])).toBe(0);
    expect(refusedWriteCount([w({}), w({ nextAttemptAt: Date.now() + 60_000 })])).toBe(0);
    expect(refusedWriteCount([w({ refused: "row-level security" }), w({})])).toBe(1);
    expect(refusedWriteCount([w({ refused: "a" }), w({ refused: "b" })])).toBe(2);
  });

  it("بانر ثابت في شاشة الفواتير، مش توست ومش مودال", () => {
    const banner = read("src/components/app/RefusedWritesBanner.tsx");
    expect(stripComments(banner)).not.toContain("toast");
    expect(stripComments(banner)).not.toContain("Dialog");
    // «مرة واحدة في كل فتحة»: الإخفاء بيتسجل للجلسة، مش في التخزين الدائم.
    expect(banner).toContain("hiddenForSession");
    expect(stripComments(banner)).not.toContain("localStorage");
    // بيتكلم بس — ما بيعملش أي إعادة محاولة من نفسه.
    expect(stripComments(banner)).not.toContain("flushWrites");
    expect(stripComments(banner)).not.toContain("retryWrite");
    // وزرار «شوف» بيفتح المستندات المعلّقة عن طريق الحدث الموجود.
    expect(banner).toContain("open-pending-writes");
  });

  it("**مش مركّب** في أي شاشة (٢٠ ديسمبر ٢٠٢٦: مينا عايز البانر الأحمر يتشال)", () => {
    // الكومبوننت فضل موجود للملف الشخصي، بس ما بيتعرضش في شاشة الفواتير ولا في الشل.
    expect(read("src/routes/_authenticated/invoices.tsx")).not.toContain("<RefusedWritesBanner />");
    const route = read("src/routes/_authenticated/route.tsx");
    expect(route).toContain('window.addEventListener("open-pending-writes", openPending)');
    expect(route).toContain("setShowPendingWrites(true)");
  });
});
