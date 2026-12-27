// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * **سطر «قوايم ما نزلتش» ما يظهرش على جهاز هو المصدر** (٢٧ ديسمبر ٢٠٢٦، المراجع: «٠ لسه ما نزلش»
 * و«١٢ قايمة ما نزلتش» في نفس السطر، و١٤ في شاشة و١٢ في شاشة تانية، وكل حاجة على الجهاز).
 * العدّاد كان بيعدّ خطوات تنزيل فشلت مرة، مش مستندات ناقصة.
 */
const warmState = {
  running: false,
  done: 0,
  total: 0,
  label: "",
  detail: "",
  failed: true,
  failedLabels: ["العملاء", "الموردين", "الفواتير"],
  failedSteps: [
    { n: 4, label: "العملاء" },
    { n: 6, label: "الموردين" },
    { n: 8, label: "الفواتير" },
  ],
  finishedLabels: [],
  finishedAt: Date.now(),
  lastError: "timeout",
};

let localMode = true;

vi.mock("@/lib/warmup", () => ({ startWarmUp: () => {}, useWarmState: () => warmState }));
vi.mock("@/lib/offline-status", () => ({ useOnlineNow: () => true }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => localMode }));
vi.mock("@tanstack/react-router", () => ({ useRouteContext: () => ({ user: { id: "u1" } }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: () => {}, invalidateQueries: () => {} }) }));
vi.mock("sonner", () => ({ toast: { success: () => {}, error: () => {} } }));

describe("زر التنزيل", () => {
  it("في الوضع المحلي ما بيقولش «قايمة ما نزلتش»", async () => {
    localMode = true;
    const { DownloadNowButton } = await import("@/components/app/DownloadNowButton");
    const { container } = render(<DownloadNowButton />);
    expect(container.textContent ?? "").not.toContain("ما نزلتش");
  });

  it("بره الوضع المحلي بيفضل بيقولها", async () => {
    localMode = false;
    const { DownloadNowButton } = await import("@/components/app/DownloadNowButton");
    const { container } = render(<DownloadNowButton />);
    expect(container.textContent ?? "").toContain("ما نزلتش");
  });
});
