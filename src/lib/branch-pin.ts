/**
 * A write made in one branch must reach the server in that branch.
 *
 * The server stamps a new row with the branch the account is working in on the server at the moment
 * the row arrives. A write waiting on the phone can arrive long after the owner moved to another
 * branch (he switched while offline, or simply kept working), so each queued write carries the branch
 * it was made in and, just before it is sent, the server is told that branch. One write at a time,
 * so two flushes can never pin two different branches under each other.
 *
 * Nothing is changed on the database for this: it is the same set_active_scope call the switcher uses.
 */
import { activeBranchId, activeCompanyId, setServerBranch, setServerCompany } from "./scope";

export interface PinDeps {
  company: () => string | null;
  active: () => string | null;
  set: (company: string, branch: string) => Promise<void>;
  /** تثبيت الشركة من غير فرع — للحركات اللي اتعملت والجهاز مالوش فرع نشط. */
  setCompany?: (company: string) => Promise<void>;
}

const REAL: PinDeps = {
  company: activeCompanyId,
  active: activeBranchId,
  set: setServerBranch,
  setCompany: setServerCompany,
};

let chain: Promise<unknown> = Promise.resolve();
/** What this session last told the server. null = not known, so the next write tells it again. */
let told: string | null = null;

/** Test hook and sign-out: forget what the server was told. */
export function resetPin() {
  chain = Promise.resolve();
  told = null;
}

/**
 * Runs `fn` with the server's branch set to `branchId`. An entry with no branch (saved before this
 * existed) runs as it always did. A failure to tell the server (no connection) throws before `fn`
 * runs, so the write stays queued and is retried; it is never sent into the wrong branch.
 */
export function withServerBranch<T>(
  branchId: string | null | undefined,
  fn: () => Promise<T>,
  deps: PinDeps = REAL,
  /**
   * الشركة اللي الحركة اتسجلت فيها. كانت بتتقرا من **الشركة النشطة وقت الإرسال**، فشغل متراكم
   * أوفلاين في شركة «أ» واتبع بعد التبديل لـ«ب» كان بيتكتب على «ب» (١٨ ديسمبر ٢٠٢٦).
   */
  companyId?: string | null,
): Promise<T> {
  const run = async (): Promise<T> => {
    const current = deps.company();
    const company = companyId ?? current;
    const pin = branchId && company ? branchId : null;
    /**
     * **شركة بس، من غير فرع** (١٩ ديسمبر ٢٠٢٦): الحركة اللي اتعملت والجهاز مالوش فرع نشط كانت
     * بتخرج من غير أي تثبيت، فالسيرفر بياخد الشركة النشطة وقت الإرسال. لو شركة الحركة غير الشركة
     * النشطة، بنثبّت الشركة قبل ما تتبعت.
     */
    if (!pin && companyId && company && company !== current && deps.setCompany) {
      try {
        await deps.setCompany(company);
      } catch (e) {
        told = null;
        throw e;
      }
      told = null;
    }
    if (pin && company && told !== pin) {
      try {
        await deps.set(company, pin);
      } catch (e) {
        told = null;
        throw e;
      }
      told = pin;
    }
    try {
      return await fn();
    } finally {
      // Put the server back on the branch the screen is in, so a live save made right after the
      // flush is in the branch he is looking at.
      const now = deps.active();
      if (pin && company && now && now !== pin) {
        try {
          await deps.set(company, now);
          told = now;
        } catch {
          told = null;
        }
      }
    }
  };
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}
