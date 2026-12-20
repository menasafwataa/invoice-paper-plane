// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { __setWasmPathOverride, loadSql } from "./local-db";

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("الـwasm جوه البرنامج، مش بيتحمّل من الشبكة", () => {
  it("مفيش ملف بيعتمد على تحميل sql-wasm.wasm", () => {
    const files = sources(resolve(process.cwd(), "src"));
    const loaders = files.filter((f) => readFileSync(f, "utf8").includes("sql-wasm.wasm"));
    expect(loaders).toEqual([]);
  });

  it("القاعدة المحلية والاستيراد القديم بيستخدموا النسخة المدمجة", () => {
    const localDb = readFileSync(resolve(process.cwd(), "src/lib/local-db.ts"), "utf8");
    const legacy = readFileSync(resolve(process.cwd(), "src/lib/legacy/parse.ts"), "utf8");
    expect(localDb).toContain('from "sql.js/dist/sql-wasm-inline.js"');
    expect(legacy).toContain('from "sql.js/dist/sql-wasm-inline.js"');
    expect(localDb).not.toContain("locateFile");
  });

  it("بتحمّل وتشتغل من غير أي ملف خارجي", async () => {
    __setWasmPathOverride(null);
    const SQL = await loadSql();
    const db = new SQL.Database();
    db.run("CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (7);");
    const value = db.exec("SELECT a FROM t")[0]!.values[0]![0];
    expect(value).toBe(7);
    db.close();
  });
});
