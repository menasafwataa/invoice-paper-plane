import { describe, expect, it, vi } from "vitest";

/**
 * العدد + الكلمة في الإنجليزي (٣٠ ديسمبر ٢٠٢٦).
 *
 * `arabicCount` كانت بتحط كلمة عربية جوه أي جملة، فالشاشة الإنجليزية كانت تطلع «3 أصناف».
 * دلوقتي الكلمة بتتاخد من القاموس: 1 ⇒ مفرد، وأي عدد تاني ⇒ جمع.
 */
vi.mock("./i18n", () => {
  const dict: Record<string, string> = {
    صنف: "Item",
    أصناف: "items",
    يوم: "days",
    أيام: "days",
    "عميل عليه مستحقات": "Customer with an outstanding balance",
    "عملاء عليهم مستحقات": "customers owe money",
  };
  return { getLang: () => "en", getLocale: () => "en-US", t: (key: string) => dict[key] ?? key };
});

describe("العدد والكلمة بالإنجليزي", () => {
  it("جمع عادي: 3 items و0 items", async () => {
    const { arabicCount } = await import("./format");
    expect(arabicCount(3, "صنف", "صنفين", "أصناف")).toBe("3 items");
    expect(arabicCount(0, "صنف", "صنفين", "أصناف")).toBe("0 items");
  });

  it("الواحد بالمفرد: 1 item و1 day", async () => {
    const { arabicCount } = await import("./format");
    expect(arabicCount(1, "صنف", "صنفين", "أصناف")).toBe("1 item");
    expect(arabicCount(1, "يوم", "يومين", "أيام")).toBe("1 day");
  });

  it("العبارة المركّبة بتفضل زي ما هي: 3 customers owe money", async () => {
    const { arabicCount } = await import("./format");
    expect(arabicCount(3, "عميل عليه مستحقات", "عميلين عليهم مستحقات", "عملاء عليهم مستحقات")).toBe(
      "3 customers owe money",
    );
  });
});
