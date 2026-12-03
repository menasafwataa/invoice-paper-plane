import { describe, expect, it } from "vitest";

import {
  backupFileName,
  backupMetadata,
  buildBackupUploadBody,
  gunzipText,
  gzipText,
  isMissingFunction,
  looksGzipped,
} from "./backup-format";

describe("backup file format", () => {
  it("names the file with a sortable timestamp and the .json.gz suffix", () => {
    const name = backupFileName(new Date("2026-12-03T11:22:33.456Z"));
    expect(name).toBe("sales-backup-2026-12-03T11-22-33-456Z.json.gz");
  });

  it("marks the file as owned by the user so only they can restore it", () => {
    const meta = JSON.parse(backupMetadata("sales-backup-x.json.gz", "user-1"));
    expect(meta).toEqual({
      name: "sales-backup-x.json.gz",
      parents: ["appDataFolder"],
      mimeType: "application/gzip",
      appProperties: { owner: "user-1" },
    });
  });

  it("gzip shrinks the document and the magic bytes identify it", async () => {
    const json = JSON.stringify({ invoices: Array.from({ length: 5000 }, (_, i) => ({ id: i, name: "صنف رقم " + i })) });
    const gz = await gzipText(json);
    expect(looksGzipped(gz)).toBe(true);
    expect(gz.length).toBeLessThan(json.length / 5);
    expect(await gunzipText(gz)).toBe(json);
  });

  it("reads an old plain backup as not gzipped", () => {
    expect(looksGzipped(new TextEncoder().encode('{"products":[]}'))).toBe(false);
  });

  it("frames the multipart body as metadata part then gzip part", async () => {
    const gz = new Uint8Array([0x1f, 0x8b, 8, 0]);
    const bytes = buildBackupUploadBody(gz, "BOUND", '{"name":"a.json.gz"}');
    const head = new TextDecoder().decode(bytes);
    expect(head.startsWith('--BOUND\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"a.json.gz"}\r\n--BOUND\r\nContent-Type: application/gzip\r\n\r\n')).toBe(true);
    expect(head.endsWith("\r\n--BOUND--")).toBe(true);
    // the compressed bytes sit between the two parts, unescaped
    const start = head.indexOf("Content-Type: application/gzip\r\n\r\n") + "Content-Type: application/gzip\r\n\r\n".length;
    expect(Array.from(bytes.slice(start, start + 4))).toEqual([0x1f, 0x8b, 8, 0]);
    expect(bytes.length).toBe(start + gz.length + "\r\n--BOUND--".length);
  });
});

describe("missing backup_json()", () => {
  it("recognises the errors PostgREST and Postgres return when the function is absent", () => {
    expect(isMissingFunction({ code: "PGRST202", message: "Could not find the function public.backup_json" })).toBe(true);
    expect(isMissingFunction({ code: "42883", message: 'function public.backup_json() does not exist' })).toBe(true);
    expect(isMissingFunction({ message: "Could not find the function public.backup_json in the schema cache" })).toBe(true);
  });

  it("does not treat a real failure as a missing function", () => {
    expect(isMissingFunction(null)).toBe(false);
    expect(isMissingFunction({ code: "42501", message: "permission denied for function backup_json" })).toBe(false);
    expect(isMissingFunction({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
  });
});
