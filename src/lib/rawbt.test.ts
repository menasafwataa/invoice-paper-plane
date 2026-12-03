import { afterEach, describe, expect, it } from "vitest";
import { MAX_LINK_CHARS, RAWBT_PACKAGE, bytesToBase64, rawbtImageLink, rawbtLink, rawbtSupported } from "./rawbt";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("bytesToBase64", () => {
  it("matches the standard alphabet", () => {
    expect(bytesToBase64(bytes(0x1b, 0x40))).toBe("G0A=");
    expect(bytesToBase64(bytes(0x41, 0x42, 0x43))).toBe("QUJD");
    expect(bytesToBase64(bytes())).toBe("");
  });

  it("pads a partial last group", () => {
    expect(bytesToBase64(bytes(0x41))).toBe("QQ==");
    expect(bytesToBase64(bytes(0x41, 0x42))).toBe("QUI=");
  });

  it("survives a receipt-sized buffer", () => {
    const big = new Uint8Array(200_000).map((_, i) => i & 0xff);
    expect(bytesToBase64(big).length).toBe(Math.ceil(big.length / 3) * 4);
  });
});

describe("rawbtLink", () => {
  it("opens RawBT with the bytes ready to print", () => {
    const link = rawbtLink(bytes(0x1b, 0x40, 0x0a));
    expect(link.ok).toBe(true);
    if (!link.ok) return;
    expect(link.url.startsWith("intent:base64,")).toBe(true);
    expect(link.url).toContain(`package=${RAWBT_PACKAGE}`);
    expect(link.url.endsWith(";end;")).toBe(true);
  });

  it("refuses a receipt too tall to fit in a link", () => {
    const link = rawbtLink(new Uint8Array(MAX_LINK_CHARS));
    expect(link).toEqual({ ok: false, reason: "too-big", size: expect.any(Number) });
  });
});

describe("rawbtImageLink", () => {
  it("carries a JPEG data URL as the job", () => {
    const link = rawbtImageLink("data:image/jpeg;base64,AAAA");
    expect(link.ok).toBe(true);
    if (!link.ok) return;
    expect(link.url.startsWith("intent:data:image/jpeg;base64,AAAA")).toBe(true);
    expect(link.url).toContain(`package=${RAWBT_PACKAGE}`);
  });

  it("rejects an empty or oversized image", () => {
    expect(rawbtImageLink("data:image/jpeg;base64,").ok).toBe(false);
    expect(rawbtImageLink(`data:image/jpeg;base64,${"A".repeat(MAX_LINK_CHARS + 4)}`).ok).toBe(false);
  });
});

describe("rawbtSupported", () => {
  const original = navigator.userAgent;
  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: original });
  });

  it("is offered on Android only", () => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/120" });
    expect(rawbtSupported()).toBe(true);
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" });
    expect(rawbtSupported()).toBe(false);
  });
});
