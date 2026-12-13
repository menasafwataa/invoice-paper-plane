import { describe, expect, it } from "vitest";
import { LANGUAGES, getLang, isLang, setLang, t } from "./i18n";

/**
 * Mena's decision on 13 December 2026: the app offers Arabic and English. The other twelve locale
 * files are machine translations nobody reviewed, and offering them put unread text in front of a
 * user. The files stay in ./locales so a language can return once it is properly translated; the
 * list is what a user can pick, and this test keeps it at two.
 */
describe("the language list is Arabic and English", () => {
  it("offers exactly ar and en", () => {
    expect(LANGUAGES.map((l) => l.code)).toEqual(["ar", "en"]);
  });

  it("does not accept a language that is no longer offered", () => {
    expect(isLang("fr")).toBe(false);
    expect(isLang("zh")).toBe(false);
    expect(isLang("ar")).toBe(true);
    expect(isLang("en")).toBe(true);
  });

  it("puts a device still holding an old choice back on Arabic, quietly", async () => {
    await setLang("fr" as never);
    expect(getLang()).toBe("ar");
    // Arabic is the key itself, so the screen shows the Arabic words.
    expect(t("حفظ")).toBe("حفظ");
  });
});
