import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { setLocalOnly } from "@/lib/local-only";

/**
 * **التستات بتفترض المزامنة** (٢٠ ديسمبر ٢٠٢٦): الوضع الافتراضي في البرنامج بقى `unknown` (ممنوع
 * إرسال لحد ما الفريق يوصل)، والتست اللي بيقيس الإرسال لازم يقول افتراضه بنفسه. السطر ده بيخلي
 * كل تست يبدأ في وضع `sync`؛ اللي عايز يختبر المحلي أو «الفريق لسه ما وصلش» بينادي
 * `setLocalOnly(true)` أو `setTeamUnknown()` في التست نفسه.
 */
beforeEach(() => {
  setLocalOnly(false);
});

if (typeof window !== "undefined") {
Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
}
