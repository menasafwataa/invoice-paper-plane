import { describe, expect, it } from "vitest";
import { EMPTY_SETTINGS } from "./types";

/**
 * The invoice screen reads settings without waiting for them. What it prints when the real row has
 * not arrived has to be a usable shop, not a hole: a paper with an empty currency or no price mode
 * is worse than one with the defaults.
 */
describe("the settings a screen uses before the real row arrives", () => {
  it("carries a currency and a price mode", () => {
    expect(EMPTY_SETTINGS.currency.length).toBeGreaterThan(0);
    expect(["global", "party", "list"]).toContain(EMPTY_SETTINGS.pricing_mode);
  });

  it("leaves out everything that belongs to a real account", () => {
    expect(EMPTY_SETTINGS.user_id).toBe("");
    expect(EMPTY_SETTINGS.store_name).toBe("");
    expect(EMPTY_SETTINGS.app_pin_hash).toBeNull();
    expect(EMPTY_SETTINGS.logo_path).toBeNull();
  });
});
