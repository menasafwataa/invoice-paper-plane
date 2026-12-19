import { beforeEach, describe, expect, it } from "vitest";
import { FIGURE_WAIT_MS, resetLinkDownForTests, withOfflineFallback } from "./offline-cache";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The server figures get their own deadline.
 *
 * The shared 4-second one was measured on a phone with a 6 KB/s link: a 214-row balance answer is
 * ~17 KB, so the read missed the deadline every time, the device copy answered every time, and the
 * screen kept the pre-import figures with a banner it could never clear. These tests pin the
 * per-call override, not the number.
 */
describe("a figure read that needs longer than the shared deadline", () => {
  // «الرابط ساقط» حالة على مستوى الموديول: الحالة اللي قبلها بمهلة ١٠ مللي بتحطها، فلولا التصفير
  // الحالة دي كانت هتاخد رابط ميت موروث.
  beforeEach(() => resetLinkDownForTests());

  it("falls back when the read outlives the deadline it was given", async () => {
    const rows = await withOfflineFallback(
      "party_balances",
      async () => {
        await sleep(60);
        return { rows: [{ party_type: "customer", party_id: "c1", balance: 1 }], withOpening: true };
      },
      { rows: [], withOpening: false },
      10,
    );
    expect(rows.rows).toHaveLength(0);
  });

  it("answers live when the read fits the deadline it was given", async () => {
    const rows = await withOfflineFallback(
      "party_balances",
      async () => {
        await sleep(30);
        return { rows: [{ party_type: "customer", party_id: "c1", balance: 1 }], withOpening: true };
      },
      { rows: [], withOpening: false },
      5000,
    );
    expect(rows.rows).toHaveLength(1);
  });

  it("gives the figure reads more room than the shared network wait", () => {
    expect(FIGURE_WAIT_MS).toBeGreaterThan(4000);
  });
});
