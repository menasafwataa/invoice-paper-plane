import { afterEach, describe, expect, it } from "vitest";
import { safeToReload } from "./UpdatePrompt";

describe("when the page may reload itself", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("takes a list screen where nothing is half-typed", () => {
    expect(safeToReload("/")).toBe(true);
    expect(safeToReload("/invoices")).toBe(true);
    expect(safeToReload("/parties/123")).toBe(true);
  });

  it("waits on every screen he types into", () => {
    expect(safeToReload("/new-invoice")).toBe(false);
    expect(safeToReload("/new-order")).toBe(false);
    expect(safeToReload("/invoice/88")).toBe(false);
    expect(safeToReload("/settings")).toBe(false);
    expect(safeToReload("/backup")).toBe(false);
  });

  it("waits while anything is open on top of the screen", () => {
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
    expect(safeToReload("/invoices")).toBe(false);
  });
});
