import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * **قسم «اللغة» نص ثابت** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «غيّرت اللغة من الإعدادات ورجعت للقسم —
 * النص ثابت مش بيتغيّر»). القيمة كانت بتتكتب باسم اللغة الخام من غير ترجمة، فتفضل عربي في واجهة
 * إنجليزية. التست ده بيثبّت إن النص بيمشي على الترجمة: نفس المكوّن، قاموس مختلف، نص مختلف.
 */
let dict: Record<string, string> = {};
vi.mock("@/lib/i18n", () => ({ t: (key: string) => dict[key] ?? key }));

const { LanguageValue } = await import("./LanguageValue");

const ARABIC = [{ code: "ar", name: "العربية", dir: "rtl" as const }];

describe("قيمة اللغة في الإعدادات", () => {
  it("بالعربي بتكتب العربية", () => {
    dict = {};
    render(<LanguageValue languages={ARABIC} />);
    expect(screen.getByTestId("settings-language-value").textContent).toBe("العربية");
  });

  it("لما لغة البرنامج تتغيّر، القيمة بتتغيّر معاها", () => {
    dict = { العربية: "Arabic" };
    render(<LanguageValue languages={ARABIC} />);
    expect(screen.getByTestId("settings-language-value").textContent).toBe("Arabic");
    expect(screen.queryByText("العربية")).toBeNull();
  });

  it("الاسم بيتكتب بلغته هو، فما يتقلبش لوحده في واجهة اتجاهها مختلف", () => {
    dict = { العربية: "Arabic" };
    render(<LanguageValue languages={ARABIC} />);
    const span = screen.getByText("Arabic");
    expect(span.getAttribute("lang")).toBe("ar");
    expect(span.getAttribute("dir")).toBe("rtl");
  });

  it("أكتر من لغة: الاتنين بيتكتبوا بنفس القاعدة", () => {
    dict = { العربية: "Arabic", English: "الإنجليزية" };
    render(
      <LanguageValue
        languages={[
          { code: "ar", name: "العربية", dir: "rtl" },
          { code: "en", name: "English", dir: "ltr" },
        ]}
      />,
    );
    expect(screen.getByTestId("settings-language-value").textContent).toBe("Arabic · الإنجليزية");
  });
});
