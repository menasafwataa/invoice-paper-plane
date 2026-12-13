import { describe, expect, it, vi } from "vitest";
import { userMessage } from "./user-error";

describe("userMessage", () => {
  it("keeps an Arabic message the app wrote itself", () => {
    expect(userMessage(new Error("الملف مش نسخة احتياطية"), "تعذر")).toBe("الملف مش نسخة احتياطية");
  });

  it("replaces an English server error with the screen's sentence", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(userMessage(new Error('new row violates row-level security policy for table "products"'), "تعذر الحفظ")).toBe("تعذر الحفظ");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("falls back for a non-error and an empty message", () => {
    expect(userMessage(null, "تعذر")).toBe("تعذر");
    expect(userMessage(new Error("   "), "تعذر")).toBe("تعذر");
  });
});
