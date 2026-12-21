import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const SRC = stripComments(readFileSync("src/routes/_authenticated/inventory.tsx", "utf8"));

describe("الجرد بيقارن بنفس الرقم اللي على الشاشة", () => {
  it("المقارنة والكتابة بيستخدموا `products` (كمية الشركة)، مش رقم الفرع", () => {
    expect(SRC).toContain("const changes = products.filter((p) => counts[p.id] !== undefined && counts[p.id] !== Number(p.qty));");
  });

  it("والشاشة بتتحوّل لكل الفروع أول ما الجرد يبقى شغال — حتى لو رجع من مسودة", () => {
    expect(SRC).toContain("if (!stocktake) return;");
    expect(SRC).toContain('if (narrowed(shownView)) setBranchChoice("all");');
  });

  it("صفوف الشاشة في وضع الفرع بتاخد رقم الفرع — وده سبب اختلاف الرقمين", () => {
    expect(SRC).toContain("qty: branchFigures.get(p.id)?.qty ?? 0");
  });
});
