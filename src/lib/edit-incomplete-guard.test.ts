import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * حارس «ممنوع الحفظ على فاتورة ناقصة» (٢٠ ديسمبر ٢٠٢٦، مينا على vc182): فاتورة ١٠٧٥٢ فتحت للتعديل
 * بالعنوان والتاريخ والمبلغ، والعميل والبنود فاضيين — والحفظ كان هيمسحهم.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("قفل الحفظ على الفاتورة الناقصة", () => {
  it("بيتحسب من العميل والبنود", () => {
    expect(src).toContain("const editMissingParty =");
    expect(src).toContain("const editMissingItems =");
    expect(src).toContain("const editIncomplete =");
  });

  it("القفل ما يفضلش مقفول على طرف موجود على الفاتورة", () => {
    // اسم الطرف على الفاتورة كفاية: الشاشة بتعرضه، والحفظ بيحتفظ بطرف الفاتورة.
    expect(src).toContain("const partyVisible = !!partyId || partyName.trim().length > 0 || !!editing?.party_name;");
    expect(src).toContain("const editMissingParty = !!edit && !!editing && !!editing.party_id && !partyVisible;");
  });

  it("والحفظ ما بيمسحش طرف الفاتورة لو الفورم فاضي", () => {
    expect(src).toContain("party_id: partyId ?? editing?.party_id ?? null,");
    expect(src).toContain("partyName.trim() || editing?.party_name || null,");
  });

  it("الزرار شغال والدوسة بتقول السبب (قرار ٢٠ ديسمبر ٢٠٢٦)", () => {
    // قبل كده: `disabled={saving || editIncomplete}` — الزرار ميت وساكت، ومينا داس «حفظ» عشرات
    // المرات على زرار شكله شغال ومش بيعمل حاجة. القاعدة الجديدة: الزرار شغال، والحارس اللي جوه
    // `save` بيوقف الحفظ **وبيقول السبب**. الحماية زي ما هي، والسكوت اللي اتشال.
    const buttons = src.split("\n").filter((l) => l.includes("onClick={save}"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const line of buttons) {
      expect(line).toContain("disabled={saving");
      expect(line).not.toContain("editIncomplete");
    }
  });

  it("والحارس الأخير جوه save نفسها", () => {
    // ٣١ ديسمبر ٢٠٢٦: جسم الحفظ بقى في `saveInner` (الحفظ متزامن، والغلاف `save` بيحرس الدخول).
    const at = src.indexOf("const saveInner = async () => {");
    const guard = src.indexOf("if (editIncomplete) {", at);
    expect(at).toBeGreaterThan(-1);
    // الحارس جوه مسار الحفظ نفسه (بعد بدايته)، مش في مكان تاني في الملف.
    expect(guard).toBeGreaterThan(at);
    expect(src.slice(guard, guard + 600)).toContain("الحفظ مقفول لحد ما تكتمل");
  });

  it("والسبب مكتوب على الشاشة", () => {
    expect(src).toContain("لسه بنقرا الفاتورة — {why}");
  });
});
