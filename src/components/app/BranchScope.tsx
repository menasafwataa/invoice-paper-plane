import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { formatStockQty, type Product } from "@/lib/types";
import { branchBadge, branchName, branchNoteText, type BranchChoice, type BranchInfo, type BranchStockFigure, type BranchView } from "@/lib/branch-scope";

/** Says out loud what the device cannot know about the branch, so a figure is never silently wider or narrower. */
export function BranchNote({ view }: { view: BranchView }) {
  const text = branchNoteText(view.note);
  if (!text) return null;
  return (
    <p role="status" className="mt-2 rounded-xl border border-amber-500/50 bg-amber-50 p-2.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      {t(text)}
    </p>
  );
}

/** One line that names the branch the figures below belong to. Nothing for a one-branch company. */
export function BranchLine({ view, extra }: { view: BranchView; extra?: string }) {
  if (!view.multi) return null;
  const name = branchName(view.branchId, view.branches);
  const label = view.filtering ? (name ?? "فرع غير معروف") : "كل الفروع";
  return (
    <>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {t("الفرع:")} <b className="text-primary">{t(label)}</b>
      </p>
      {view.filtering && (
        <p className="text-[11px] text-muted-foreground">{t("الصفوف القديمة اللي اتسجلت قبل الفروع (من غير فرع) بتظهر في كل فرع.")}</p>
      )}
      {extra && <p className="text-[11px] text-muted-foreground">{t(extra)}</p>}
      <BranchNote view={view} />
    </>
  );
}

/** A small label on an invoice or a row. Shown only when the company has more than one branch. */
export function BranchBadge({ id, branches, multi }: { id: string | null | undefined; branches: BranchInfo[]; multi: boolean }) {
  if (!multi) return null;
  const text = branchBadge(id, branches);
  if (!text) return null;
  return (
    <span className="inline-block rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{t(text)}</span>
  );
}

/** Chips to look at the active branch, another one, or all of them. */
export function BranchChoiceChips({ view, value, onChange }: { view: BranchView; value: BranchChoice; onChange: (v: BranchChoice) => void }) {
  if (view.branches.length < 2) return null;
  return (
    <div className="mt-2">
      <p className="mb-1 text-[11px] text-muted-foreground">{t("الفرع")}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="chip" variant={value === "active" ? "chipActive" : "chip"} onClick={() => onChange("active")}>
          {t("الفرع الحالي")}
        </Button>
        {view.branches.map((b) => (
          <Button key={b.id} size="chip" variant={value === b.id ? "chipActive" : "chip"} onClick={() => onChange(b.id)}>
            {b.name}
          </Button>
        ))}
        <Button size="chip" variant={value === "all" ? "chipActive" : "chip"} onClick={() => onChange("all")}>
          {t("كل الفروع")}
        </Button>
      </div>
    </div>
  );
}

/**
 * «المتوفر» for an item. In a branch view it is that branch's shelves, with the company total beside it;
 * with no branch narrowing it is the company total, and says so when the company has branches.
 */
export function stockText(p: Product, view: BranchView, figures: Map<string, BranchStockFigure> | null): string {
  if (!view.filtering || !figures) return `${t("المتوفر:")} ${formatStockQty(p)}`;
  const f = figures.get(p.id) ?? { qty: 0, unplaced: 0 };
  const unplaced = f.unplaced ? ` (+${formatStockQty({ ...p, qty: f.unplaced })} ${t("مش معروف فرعه")})` : "";
  return `${t("في الفرع:")} ${formatStockQty({ ...p, qty: f.qty })}${unplaced} • ${t("إجمالي الشركة:")} ${formatStockQty(p)}`;
}
