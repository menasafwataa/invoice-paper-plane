import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * **حذف الفاتورة بيطلب رقم الحماية لما `pin_for_delete` يكون مقفول** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `ConfirmDialog` بيسأل الرقم لما `destructive` تتبعت معاه (`ConfirmDialog.tsx:41`). شاشة
 * الفاتورة كانت بتنادي الحوار **من غير** `destructive`، فالرقم ما كانش بيتطلب خالص على الحذف —
 * وهو بالظبط الحاجة اللي الإعداد ده معمول عشانها.
 */
const src = readFileSync(
  join(__dirname, "../routes/_authenticated/invoice.$id.tsx"),
  "utf8",
);

describe("delete PIN", () => {
  it("حوار حذف الفاتورة بيتبعتله destructive", () => {
    const at = src.indexOf('title={t("حذف الفاتورة")}');
    expect(at).toBeGreaterThan(-1);
    const block = src.slice(at, at + 400);
    expect(block).toContain("destructive");
    expect(block).toContain("onConfirm={doDelete}");
  });
});
