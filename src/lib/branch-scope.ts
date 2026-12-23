/**
 * What an owner or manager sees when the device is in one branch.
 *
 * The database lets owners and managers read every branch; the branch on screen is a choice the
 * device keeps. So the lists, reports and stock figures narrow themselves here, on `branch_id`.
 * A rep never narrows here: the database already shows him only his own branch.
 *
 * The rule for what the device cannot know (offline, a copy from before branches): it says so. It
 * never quietly shows every branch under one branch's name, and never quietly shows zero.
 *  - the branch on screen is unknown -> every branch is shown, with a note saying exactly that;
 *  - the branch is known but its name was never saved on the device -> the figures are still that
 *    branch's, the note says the name is unknown;
 *  - a row with no branch at all (saved before branches existed) stays visible, like on the server.
 */
import type { ProductStock } from "./types";
import { isLocalSession, storedUserId } from "./auth-session";

export interface BranchInfo {
  id: string;
  name: string;
  is_default?: boolean;
}

export type BranchNote = "branch-unknown" | "name-unknown" | null;

export interface BranchView {
  /** True when the device itself narrows the rows to `branchId` (an owner or manager looking at one branch). */
  filtering: boolean;
  /**
   * True when the rows on screen are already one branch's because the server answered for a rep.
   * The device filters nothing for him: a row he made before he was moved to another branch still
   * comes back to him, and filtering it here would hide his own invoice from his own list.
   */
  scoped: boolean;
  branchId: string | null;
  branches: BranchInfo[];
  /** Why the screen must say something about the scope. */
  note: BranchNote;
  /** The company has more than one branch (or the device cannot tell): a branch label is worth showing. */
  multi: boolean;
}

/**
 * True when the numbers on screen belong to one branch, whether the device narrowed the rows or the
 * server did. The label and the shelves follow this; `filterByBranch` follows `filtering` alone.
 */
export function narrowed(view: BranchView): boolean {
  return view.filtering || view.scoped;
}

/**
 * `repBranchId` is the branch a rep is assigned to (null = the company's main branch). The server
 * already answers a rep for his branch only, so the device filters nothing for him; but the
 * quantity on a product row is the whole company's, so his shelves are worked out here.
 */
export function computeBranchView(role: string | null | undefined, branchId: string | null, branches: BranchInfo[], repBranchId?: string | null): BranchView {
  const base = { branchId, branches, scoped: false };
  if (role === "rep") {
    // One branch in the company: his branch is the company, so nothing is narrowed and nothing is said.
    if (branches.length <= 1) return { ...base, filtering: false, note: null, multi: false };
    const mine = repBranchId ?? branches.find((b) => b.is_default)?.id ?? branches[0]?.id ?? null;
    // The device never learned the branch names: say so rather than name a branch it cannot name.
    if (!mine) return { ...base, filtering: false, note: "branch-unknown", multi: true };
    return { ...base, scoped: true, branchId: mine, filtering: false, note: null, multi: true };
  }
  // The role itself is not on the device: do not guess a scope.
  if (!role) return { ...base, filtering: false, note: "branch-unknown", multi: true };
  if (!branchId) return { ...base, filtering: false, note: "branch-unknown", multi: true };
  if (branches.length === 0) return { ...base, filtering: true, note: "name-unknown", multi: true };
  if (!branches.some((b) => b.id === branchId)) return { ...base, filtering: false, note: "branch-unknown", multi: true };
  if (branches.length === 1) return { ...base, filtering: false, note: null, multi: false };
  return { ...base, filtering: true, note: null, multi: true };
}

/** The wording of the note, in his words. null when there is nothing to say. */
export function branchNoteText(note: BranchNote): string | null {
  /**
   * **صاحب الجهاز فرعه معروف** (٢٣ ديسمبر ٢٠٢٦): المستخدم المحلي بياخد شركة وفرع على الجهاز وقت
   * إنشاء الحساب، فما ينفعش الشاشة تقول له إن الفرع «مش معروف» — ده كلام بيقول له إن برنامجه ناقص.
   */
  if (note === "branch-unknown" && !isLocalSession(storedUserId())) return "الفرع اللي شغال فيه مش معروف على الجهاز دلوقتي، فالأرقام والقوائم لكل الفروع.";
  if (note === "name-unknown") return "اسم الفرع مش محفوظ على الجهاز لسه، بس الأرقام دي للفرع اللي اختارته.";
  return null;
}

export function rowInBranch(row: { branch_id?: string | null }, view: BranchView): boolean {
  if (!view.filtering) return true;
  return !row.branch_id || row.branch_id === view.branchId;
}

export function filterByBranch<T extends { branch_id?: string | null }>(rows: T[], view: BranchView): T[] {
  return view.filtering ? rows.filter((r) => rowInBranch(r, view)) : rows;
}

/** The branch's name, or null when the device never learned it. */
export function branchName(id: string | null | undefined, branches: BranchInfo[]): string | null {
  if (!id) return null;
  return branches.find((b) => b.id === id)?.name ?? null;
}

/**
 * The text of a branch badge: the name, or «فرع غير معروف» when the row has a branch the device
 * cannot name. Nothing for a row with no branch.
 */
export function branchBadge(id: string | null | undefined, branches: BranchInfo[]): string | null {
  if (!id) return null;
  return branchName(id, branches) ?? "فرع غير معروف";
}

export interface BranchStockFigure {
  qty: number;
  /** Quantity on shelves whose branch the device cannot place; shown next to the figure, not hidden. */
  unplaced: number;
}

/**
 * Per product, how much is on the shelves of one branch. A row's branch is its own `branch_id`, or its
 * warehouse's when the row (for instance one built from a queued transfer) does not carry one.
 */
export function stockByBranch(
  stock: ProductStock[],
  warehouses: Array<{ id: string; branch_id?: string | null }>,
  branchId: string,
): Map<string, BranchStockFigure> {
  const whBranch = new Map(warehouses.map((w) => [w.id, w.branch_id ?? null] as const));
  const out = new Map<string, BranchStockFigure>();
  for (const row of stock) {
    const b = row.branch_id ?? whBranch.get(row.warehouse_id) ?? null;
    const qty = Number(row.qty) || 0;
    const cur = out.get(row.product_id) ?? { qty: 0, unplaced: 0 };
    if (b === branchId) cur.qty += qty;
    else if (b === null) cur.unplaced += qty;
    else continue;
    out.set(row.product_id, cur);
  }
  return out;
}

/** The invoices list lets him look at another branch, or at all of them, without moving the device. */
export type BranchChoice = "active" | "all" | string;

export function viewForChoice(view: BranchView, choice: BranchChoice): BranchView {
  // A rep cannot look at another branch: the server never gave him its rows.
  if (view.scoped) return view;
  if (choice === "active") return view;
  if (choice === "all") return { ...view, filtering: false, note: view.note === "name-unknown" ? null : view.note };
  return { ...view, filtering: true, branchId: choice, note: null };
}

/** One line for a printed or shared report: which branch it is about. Empty for a one-branch company. */
export function branchScopeText(view: BranchView): string {
  if (!view.multi) return "";
  if (!narrowed(view)) return view.note === "branch-unknown" && !isLocalSession(storedUserId()) ? "الفرع: كل الفروع (الفرع الحالي مش معروف على الجهاز)" : "الفرع: كل الفروع";
  const name = branchName(view.branchId, view.branches);
  return name ? `الفرع: ${name}` : "الفرع: فرع غير معروف الاسم";
}
/**
 * **سطر «الأرقام دي للشركة كلها» بيتكلم بلغة الشاشة** (٢٠ ديسمبر ٢٠٢٦): كشف حساب المورد كان
 * مكتوب فيه «رصيد العميل واحد في كل الفروع» لأن النص الافتراضي في `BranchLine` ثابت للاتنين.
 */
export function companyBalanceNote(kind?: "customers" | "suppliers" | string | null): string {
  if (kind === "suppliers") return "الأرقام دي للشركة كلها. رصيد المورد واحد في كل الفروع.";
  if (kind === "customers") return "الأرقام دي للشركة كلها. رصيد العميل واحد في كل الفروع.";
  // شاشة مش عن طرف (سجل، حركة صنف، تحصيلات قبل ما النوع يتحدد): ما تقولش «رصيد العميل» على غير العملاء.
  return "الأرقام دي للشركة كلها.";
}

export function applyCountsToBranchFigures(
  figures: Map<string, BranchStockFigure>,
  counts: Map<string, number>,
): Map<string, BranchStockFigure> {
  if (counts.size === 0) return figures;
  const out = new Map(figures);
  for (const [productId, qty] of counts) {
    const cur = out.get(productId) ?? { qty: 0, unplaced: 0 };
    out.set(productId, { ...cur, qty });
  }
  return out;
}
