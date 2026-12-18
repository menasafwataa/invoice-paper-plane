import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { readFileSync } from "node:fs";
import { unpackToSqlite, parseBackup } from "./parse";

// The real backup only exists in the dev sandbox; skip those checks elsewhere.
const real = (() => {
  try {
    return readFileSync("/downloads/file-9830d900-225e679f.bin");
  } catch {
    return null;
  }
})();
const realBuf = real ? (real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength) as ArrayBuffer) : new ArrayBuffer(0);

describe.skipIf(!real)("unpackToSqlite (real backup)", () => {
  it("passes a plain SQLite file through", () => {
    const out = unpackToSqlite(realBuf);
    expect(out).not.toBeNull();
    expect(out!.length).toBe(real!.length);
  });

  it("unzips a zip container holding the database", () => {
    const zipped = zipSync({ "backup_2026-12-02": new Uint8Array(realBuf) });
    const out = unpackToSqlite(zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer);
    expect(out).not.toBeNull();
    expect(out!.length).toBe(real!.length);
    expect(String.fromCharCode(...out!.slice(0, 6))).toBe("SQLite");
  });

  it("slices off an export prefix before the header", () => {
    const prefix = strToU8("EXPORT\n");
    const joined = new Uint8Array(prefix.length + real!.length);
    joined.set(prefix);
    joined.set(new Uint8Array(realBuf), prefix.length);
    const out = unpackToSqlite(joined.buffer as ArrayBuffer);
    expect(out).not.toBeNull();
    expect(out!.length).toBe(real!.length);
  });

  it("still parses the real backup", async () => {
    const data = await parseBackup(realBuf, "backup_2026-12-02");
    expect(data.invoices.length).toBe(10594);
    expect(data.parties.length).toBe(214);
  }, 60000);
});

describe("parseBackup errors (synthetic)", () => {
  it("says the file is empty", async () => {
    await expect(parseBackup(new ArrayBuffer(0), "x")).rejects.toThrow("فاضي");
  });

  it("reports a fingerprint for unknown content", async () => {
    const txt = strToU8("hello world this is not a database");
    await expect(parseBackup(txt.buffer as ArrayBuffer, "test.txt")).rejects.toThrow(/test\.txt/);
  });

  it("rejects non-database content in unpackToSqlite", () => {
    expect(unpackToSqlite(strToU8('{"hello":"world"}').buffer as ArrayBuffer)).toBeNull();
    expect(unpackToSqlite(new ArrayBuffer(0))).toBeNull();
  });
});
