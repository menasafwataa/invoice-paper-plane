import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { landedWrites } from "./pending";
import type { QueuedWrite } from "./write-queue";

/**
 * الصف اللي بيخلص من الطابور لازم يفضل في القايمة (٢١ ديسمبر ٢٠٢٦).
 *
 * العيب: على جهاز جديد، أول عميل بيتحفظ على الجهاز، الصف بيبان «بانتظار الإرسال» وهو في الطابور،
 * وأول ما الطابور يبعته ويفضى الصف بيختفي من الشاشة — وقراءة القايمة لسه قديمة (staleTime ٣٠
 * ثانية) فبترجع فاضية ⇒ «معروض ٠ من ٠ — لا توجد بيانات» والعميل موجود على السيرفر.
 *
 * القياس في متصفح حقيقي (٢١ ديسمبر، حساب جديد): الطابور بقى `[]`، وقراءة REST رجّعت الصفين،
 * والشاشة فضلت ٠ من ٠ — حتى بعد reload.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const write = (clientId: string, op: "party" | "product" | "expense"): QueuedWrite =>
  ({
    op,
    args:
      op === "party"
        ? { kind: "customers", id: null, payload: { name: clientId } }
        : op === "product"
          ? { id: null, payload: { name: clientId } }
          : {},
    qid: `W-${clientId}`,
    clientId,
    createdAt: 1,
    attempts: 0,
  }) as unknown as QueuedWrite;

const isParty = (w: QueuedWrite) => w.op === "party" || w.op === "party_delete";

describe("الحركة اللي خرجت من الطابور", () => {
  it("بتتقري على إنها وصلت: الصف اللي كان في الطابور ومبقاش فيه", () => {
    const before = [write("c1", "party", "party"), write("c2", "party", "party")];
    const after = [write("c1", "party", "party")];
    expect(landedWrites(before, after, isParty)).toEqual(["c2"]);
  });

  it("حركة لسه في الطابور مش «واصلة»", () => {
    const before = [write("c1", "party", "party")];
    expect(landedWrites(before, before, isParty)).toEqual([]);
  });

  it("حركة بتخص قايمة تانية ما تحرّكش القايمة دي", () => {
    const before = [write("p1", "product", "product")];
    expect(landedWrites(before, [], isParty)).toEqual([]);
  });

  it("الطابور اتفضى كله: كل صفوف القايمة دي بتتحسب واصلة", () => {
    const before = [write("c1", "party", "party"), write("c2", "party", "party")];
    expect(landedWrites(before, [], isParty).sort()).toEqual(["c1", "c2"]);
  });
});

describe("الشاشات بتسلّح القراءة الجديدة", () => {
  it("قايمة العملاء والموردين بتحرس على خروج الصف من الطابور", () => {
    const src = read("src/lib/pending.ts");
    expect(src).toMatch(/useRefreshWhenLanded\(isPartyWrite, kind\)/);
    expect(src).toMatch(/qc\.invalidateQueries\(\{ queryKey: \[key\] \}\)/);
  });

  it("قايمة الأصناف بتحرس على نفس الحاجة", () => {
    expect(read("src/lib/pending.ts")).toMatch(/useRefreshWhenLanded\(isProductWrite, "products"\)/);
  });

  it("حفظ العميل بيرجع بعد ما يسلّم القراءة الجديدة، مش قبلها", () => {
    const src = read("src/routes/_authenticated/parties.tsx");
    const queued = src.indexOf('if (outcome === "queued")');
    expect(queued).toBeGreaterThan(-1);
    const invalidate = src.indexOf("qc.invalidateQueries({ queryKey: [kind] })", queued);
    const back = src.indexOf("return;", queued);
    expect(invalidate).toBeGreaterThan(queued);
    expect(invalidate).toBeLessThan(back);
  });
});
