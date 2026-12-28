/**
 * الشركة والفرع اللي الجهاز شغال فيهم.
 *
 * حساب واحد ممكن يكون فيه أكتر من شركة، والشركة فيها أكتر من فرع. الجهاز بيفتكر اختياره في
 * localStorage، والسيرفر بيحتفظ بيه في user_scope — والاتنين لازم يتفقوا، لأن كل الأرقام اللي
 * بتظهر على الشاشة بتيجي من الشركة اللي السيرفر شايفها.
 *
 * قاعدة الأمان: مفيش شاشة بتقرأ شركة من عندها. اللي بيحدد الشركة هو my_company_id() على السيرفر،
 * والجهاز بيقول له بس «أنا شغال في الشركة دي». فلو الجهاز ضاع أو الكاش باظ، أسوأ حاجة تحصل إن
 * الشاشة تفتح على الشركة القديمة — مش إن بيانات شركة تظهر جوه شركة.
 */

import { supabase } from "@/integrations/supabase/client";

export interface CompanyBranch {
  id: string;
  name: string;
  is_default: boolean;
}

export interface CompanyOption {
  company_id: string;
  name: string;
  role: "owner" | "manager" | "rep";
  active: boolean;
  branches: CompanyBranch[];
}

const KEY = (userId: string) => `scope-v1:${userId}`;
const BRANCHES_KEY = (userId: string) => `scope-branches-v1:${userId}`;

interface StoredScope {
  company_id: string;
  branch_id: string | null;
}

let memo: StoredScope | null = null;
let memoUser: string | null = null;
/** The account whose scope is on screen, so a screen can ask without carrying the user id around. */
let sessionUser: string | null = null;

function readStored(userId: string | null): StoredScope | null {
  if (memo && memoUser === userId) return memo;
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredScope;
    if (!v || typeof v.company_id !== "string") return null;
    memo = v;
    memoUser = userId;
    return v;
  } catch {
    return null;
  }
}

function writeStored(userId: string, scope: StoredScope) {
  memo = scope;
  memoUser = userId;
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(scope));
  } catch {
    // A full device only costs the choice on the next open; the server still holds it.
  }
}

/** The company this device last chose, or null when it never chose (first open, or a fresh device). */
export function storedCompanyId(userId: string | null): string | null {
  return readStored(userId)?.company_id ?? null;
}

/**
 * The company id used to key everything kept on the device: the offline copy and the queue.
 * "none" means "not resolved yet": the app then shows nothing from a copy it cannot place, instead
 * of showing the previous company's numbers under the new company's name.
 */
export function cacheScope(userId: string | null): string {
  return readStored(userId)?.company_id ?? "none";
}

/**
 * **الفرع الافتراضي بيتولّد على الجهاز** (٢٣ ديسمبر ٢٠٢٦، المراجع: «الفرع مش معروف على الجهاز»).
 *
 * المستخدم اللي عمل حسابه على الجهاز ده مالوش صفوف على السيرفر، فالنطاق فضل فاضي ⇒ كل شاشة تقول
 * «الفرع اللي شغال فيه مش معروف على الجهاز، فالأرقام لكل الفروع». ده كلام بيقول لصاحب المحل إن
 * برنامجه ناقص، وهو مش ناقص: شركة واحدة وفرع واحد، والاتنين على الجهاز.
 *
 * الدالة دي بتكتب الشركة والفرع المحليين مرة واحدة وقت إنشاء الحساب المحلي. صفر نداء سيرفر.
 */
export function seedLocalScope(userId: string): { companyId: string; branchId: string } {
  const companyId = `local-company-${userId.replace(/^local-/, "")}`;
  const branchId = `local-branch-main`;
  try {
    localStorage.setItem(KEY(userId), JSON.stringify({ company_id: companyId, branch_id: branchId } satisfies StoredScope));
    localStorage.setItem(
      BRANCHES_KEY(userId),
      JSON.stringify({ [companyId]: [{ id: branchId, name: "الفرع الرئيسي", is_default: true }] }),
    );
  } catch {
    /* جهاز رافض التخزين: الشاشات هتقول «مش معروف» — أحسن من إنها تكدب */
  }
  memo = null;
  memoUser = null;
  return { companyId, branchId };
}

/** The company on screen right now, or null before the shell resolved it. */
export function activeCompanyId(): string | null {
  return sessionUser ? (readStored(sessionUser)?.company_id ?? null) : null;
}

/**
 * **معرّف الشركة اللي بيتبني عليه مفتاح أرقام السندات — من مكان واحد** (٢٥ ديسمبر ٢٠٢٦).
 *
 * كان `backup.ts` بيكتب `activeCompanyId() ?? ""` (مفتاح بلاحقة فاضية) والشاشة `activeCompanyId() ?? "device"`
 * — مخزنين للأرقام، فالرقم بيتولّد مرتين: RC-00002 في الملف وRC-00004 على الشاشة. القاعدة: اللي
 * بيولّد رقم سند واللي بيصدّره بياخدوا المعرّف من هنا، ومفيش مفتاح بيتكتب بلاحقة فاضية تاني.
 */
export function voucherCompanyId(): string {
  return activeCompanyId() ?? "device";
}

/** الفرع المحفوظ على الجهاز لصاحب ده — من غير ما يحتاج نطاق الجلسة. */
export function storedBranchId(userId: string | null): string | null {
  return readStored(userId)?.branch_id ?? null;
}

/**
 * **الفرع بيتسترجع من مستندات الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * لما السيرفر يرجّع الشركة بقايمة فروع فاضية والجهاز فرعه ضاع، الشاشات تقول «الفرع مش معروف»
 * والأرقام تتحسب على كل الفروع. المستندات اللي الجهاز كتبها بنفسه شايلة الفرع، فهي الدليل —
 * والدالة دي بتكتبه في نطاق الجهاز. ما بتمسحش فرعًا موجود، وما بتكتبش على السيرفر.
 */
export function rememberBranch(userId: string, branchId: string): boolean {
  const stored = readStored(userId);
  if (!stored || stored.branch_id || !branchId) return false;
  writeStored(userId, { company_id: stored.company_id, branch_id: branchId });
  return true;
}

/** The branch on screen right now. */
export function activeBranchId(): string | null {
  return sessionUser ? (readStored(sessionUser)?.branch_id ?? null) : null;
}

/** Branch names kept on the device per company, so a label never needs the network. */
function writeBranches(userId: string, companies: CompanyOption[]) {
  try {
    const out: Record<string, CompanyBranch[]> = {};
    for (const c of companies) out[c.company_id] = c.branches;
    localStorage.setItem(BRANCHES_KEY(userId), JSON.stringify(out));
  } catch {
    // Without the copy a label reads as unknown, which the screens say out loud.
  }
}

/**
 * The branches of the company on screen, from the copy the device kept the last time it was online.
 * An empty list means "never learned": the screens then say the branch is unknown, never "all".
 */
export function knownBranches(): CompanyBranch[] {
  const uid = sessionUser;
  const company = activeCompanyId();
  if (!uid || !company || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(BRANCHES_KEY(uid));
    const all = raw ? (JSON.parse(raw) as Record<string, CompanyBranch[]>) : {};
    const list = all[company];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** The account the screens are working for (set once the shell resolved the scope). */
export function scopeUser(): string | null {
  return sessionUser;
}

export function forgetScope() {
  memo = null;
  memoUser = null;
}

async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** Companies this account belongs to, with their branches. RLS answers for the caller only. */
export async function listCompanies(): Promise<CompanyOption[]> {
  const { data, error } = await (
    supabase as unknown as { rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> }
  ).rpc("my_companies");
  if (error) throw error;
  const rows = (data ?? []) as CompanyOption[];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Resolves the company this device is in and makes the server agree.
 *
 * Called once when the authenticated shell opens. When the device has never chosen, or the company
 * it chose is gone, it takes the active company the server reports and stores it — so a new phone
 * opens on the company the account already works in.
 */
export async function ensureScope(userId: string): Promise<StoredScope | null> {
  sessionUser = userId;
  const stored = readStored(userId);
  let companies: CompanyOption[] = [];
  try {
    companies = await listCompanies();
  } catch {
    // No connection: the stored choice is the best answer, and the server's RLS still decides.
    return stored;
  }
  if (companies.length === 0) return stored;
  writeBranches(userId, companies);

  const found = stored ? companies.find((c) => c.company_id === stored.company_id) : undefined;
  if (found) {
    // Keep the branch only if it still exists in this company.
    const branchOk = stored?.branch_id && found.branches.some((b) => b.id === stored?.branch_id);
    /**
     * **الفرع المحفوظ ما يتمسحش لما السيرفر ما يقولش حاجة** (٢٨ ديسمبر ٢٠٢٦). `my_companies` بيرجّع
     * الشركة وبعض الشركات بترجع `branches` فاضية (لسه ما اتعملش لها فرع، أو القايمة مقفولة على
     * المستخدم). الكود كان بيحط `null` في الحالة دي ⇒ `computeBranchView` تقول «الفرع مش معروف»
     * والأرقام تتحسب لكل الفروع، والجهاز يفقد فرعه من غير ما حد يغيّره. القاعدة: الفرع بيتغيّر
     * بس لما السيرفر يقول فرع تاني **موجود فعلًا**.
     */
    const nextBranch = branchOk
      ? (stored?.branch_id ?? null)
      : found.branches.length === 0
        ? (stored?.branch_id ?? null)
        : (found.branches.find((b) => b.is_default)?.id ?? found.branches[0]?.id ?? null);
    const scope = { company_id: found.company_id, branch_id: nextBranch };
    writeStored(userId, scope);
    return scope;
  }

  const server = companies.find((c) => c.active) ?? companies[0];
  if (!server) return stored;
  const scope = {
    company_id: server.company_id,
    branch_id: server.branches.find((b) => b.is_default)?.id ?? server.branches[0]?.id ?? null,
  };
  writeStored(userId, scope);
  try {
    await switchOnServer(scope.company_id, scope.branch_id);
  } catch {
    // The server keeps its own answer; the next open tries again.
  }
  return scope;
}

async function switchOnServer(companyId: string, branchId: string | null) {
  const { error } = await (
    supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }> }
  ).rpc("set_active_scope", { p_company: companyId, p_branch: branchId });
  if (error) throw error;
}

/**
 * Moves the device to another company/branch. Everything on the phone is keyed by the company, so
 * the app reloads rather than trying to unstitch a screen's worth of cached numbers: the next paint
 * is built from the new company only.
 */
export async function switchScope(
  companyId: string,
  branchId: string | null,
  /** لما التبديل يبقى فرع جوه نفس الشركة: امسح الكاش وارجع للرئيسية بدل إعادة تحميل الصفحة. */
  afterBranchSwitch?: () => void,
): Promise<void> {
  const userId = await currentUserId();
  if (!userId) throw new Error("not signed in");
  const sameCompany = readStored(userId)?.company_id === companyId;
  if (sameCompany) {
    // A branch inside the company he is already working in is a choice about what he looks at, so it
    // works with no connection. The device keeps it at once; the server hears about it when it can,
    // and every write waiting on the device carries the branch it was made in, so a late switch on the
    // server can never move it.
    writeStored(userId, { company_id: companyId, branch_id: branchId });
    try {
      await switchOnServer(companyId, branchId);
    } catch {
      /* offline: the pinned queue and the next open bring the server along */
    }
  } else {
    await switchOnServer(companyId, branchId);
    writeStored(userId, { company_id: companyId, branch_id: branchId });
  }
  if (sameCompany) {
    // فرع تاني جوه نفس الشركة: مفيش داعي لإعادة تحميل الصفحة. البرنامج كان بيعمل `reload()` في
    // الحالتين، فكل تبديل فرع (وبيحصل كل يوم) كان cold start كامل وفقدان لحالة الشاشة (مراجعة ٤٥).
    // اللي بيمسح الكاش ويودّي الشاشة للرئيسية هو المستدعي — هو اللي ماسك الـqueryClient والراوتر.
    afterBranchSwitch?.();
    return;
  }
  if (typeof window !== "undefined") window.location.reload();
}

export async function createCompany(name: string): Promise<void> {
  const userId = await currentUserId();
  if (!userId) throw new Error("not signed in");
  const { data, error } = await (
    supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> }
  ).rpc("create_company", { p_name: name });
  if (error) throw error;
  const out = data as { company_id?: string; branch_id?: string } | null;
  if (out?.company_id) writeStored(userId, { company_id: out.company_id, branch_id: out.branch_id ?? null });
  if (typeof window !== "undefined") window.location.reload();
}

/** Tells the server which branch this device is working in (used before a queued write is sent). */
export async function setServerBranch(companyId: string, branchId: string): Promise<void> {
  await switchOnServer(companyId, branchId);
}

/**
 * **الشركة بس، من غير فرع** (١٩ ديسمبر ٢٠٢٦).
 *
 * حركة في الطابور اتعملت والجهاز مالوش فرع نشط (مستخدم جديد، أو شركة واحدة من غير فروع، أو جهاز
 * لسه ما ظبطش فرع) كانت بتتبعت من غير أي تثبيت، فالسيرفر بياخد الشركة من `user_scope` **وقت
 * الإرسال** — يعني الشركة النشطة ساعتها. شغل شركة «أ» كان يروح لـ«ب».
 *
 * `set_active_scope` بياخد `p_branch` nullable أصلًا، فده مش توقيع جديد للسيرفر — بس باب من الكود
 * للتثبيت من غير فرع.
 */
export async function setServerCompany(companyId: string): Promise<void> {
  await switchOnServer(companyId, null);
}

/**
 * فرع جديد في الشركة اللي الكارت بتاعها — مش الشركة النشطة.
 *
 * `companyId` كان بيتوه: الشاشة بتنادي `addBranch(companyId)` والنداء بيتبعت للـRPC من غير
 * المعرّف، والدالة بتاخد الشركة النشطة — فـ«فرع جديد» على كارت شركة تانية كان يتعمل في الشغالة
 * (١٨ ديسمبر ٢٠٢٦).
 */
export async function createBranch(
  name: string,
  phone?: string | null,
  address?: string | null,
  companyId?: string | null,
): Promise<void> {
  const { error } = await (
    supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }> }
  ).rpc("create_branch", {
    p_name: name,
    p_phone: phone ?? null,
    p_address: address ?? null,
    p_company_id: companyId ?? null,
  });
  if (error) throw error;
}

export async function renameBranch(branchId: string, name: string): Promise<void> {
  const { error } = await (
    supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }> }
  ).rpc("rename_branch", { p_branch: branchId, p_name: name });
  if (error) throw error;
}

export async function deleteBranch(branchId: string): Promise<void> {
  const { error } = await (
    supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }> }
  ).rpc("delete_branch", { p_branch: branchId });
  if (error) throw error;
}
