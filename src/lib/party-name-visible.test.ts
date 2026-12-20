import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cn } from "./utils";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const NAMES: Array<[string, string]> = [
  ["src/routes/_authenticated/parties.tsx", '<p className="whitespace-normal break-words text-[15px] leading-snug font-extrabold tracking-tight">'],
  ["src/routes/_authenticated/products.tsx", '<p className="whitespace-normal break-words leading-tight font-bold">{p.name}</p>'],
  ["src/routes/_authenticated/collections.tsx", '<p className="whitespace-normal break-words leading-tight font-bold">{p.name}</p>'],
  ["src/routes/_authenticated/cheques.tsx", '<p className="whitespace-normal break-words text-sm font-bold">'],
];

describe("اسم الطرف والصنف بيبان كامل", () => {
  for (const [file, wanted] of NAMES) {
    it(`${file}: الاسم مش مقصوص بنقط`, () => {
      const src = read(file);
      expect(src).toContain(wanted);
      const nameLines = src.split("\n").filter((l) => l.includes("{p.name}") || l.includes("customer_name"));
      for (const line of nameLines) {
        if (!line.includes("<p className=")) continue;
        expect(line).not.toContain("truncate");
        expect(line).not.toContain("line-clamp");
      }
    });
  }

  it("أزرار الأطراف بقت أصغر، والحجم الغالب بيتشال", () => {
    const src = read("src/routes/_authenticated/parties.tsx");
    expect(src.match(/className="size-8 shrink-0"/g)?.length).toBe(5);
    expect(cn("h-9 w-9", "size-8 shrink-0")).toBe("size-8 shrink-0");
  });

  it("صفوف جدول: رأس بأعمدة، خط فاصل رفيع، أرقام متراصة", () => {
    const src = read("src/routes/_authenticated/parties.tsx");
    expect(src).toContain('{t("الاسم")}');
    expect(src).toContain('{t("المستحق")}');
    expect(src).toContain('{t("إجراءات")}');
    expect(src).toContain("sticky top-0");
    expect(src).toContain("border-b border-border/60 px-3 py-2.5 last:border-b-0");
    expect(src).toContain("tabular-nums");
    expect(src).toContain("sm:grid-cols-[minmax(0,1fr)_9rem_auto]");
    expect(src).toContain("col-span-2 flex items-center justify-end gap-0.5 sm:col-span-1");
  });
});
