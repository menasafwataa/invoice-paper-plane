import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  expensesQuery,
  invoicesFirstPageQuery,
  invoicesQuery,
  partiesQuery,
  partyBalancesQuery,
  paymentsQuery,
  productsQuery,
  recentInvoicesQuery,
  promotionsQuery,
  quotationsQuery,
  stockQuery,
  targetsQuery,
  teamQuery,
  transfersQuery,
  advancesQuery,
  homeSummaryQuery,
  notificationsQuery,
  settingsQuery,
  visitsQuery,
  warehousesQuery,
  warmLinesMirror,
  priceListPricesQuery,
} from "./data";
import type { OfflineKey } from "./offline-cache";
import { isNotLoaded, servedCopiesSnapshot } from "./offline-cache";
import { t } from "./i18n";

/**
 * Filling the device on purpose, instead of hoping he opens every screen once while online.
 *
 * The app is built to work with no connection, but the store only holds what has already been
 * fetched. A rep who installs the app and drives off gets empty screens, and the screens used to
 * say «لا توجد فواتير» for it. This runs once after the first login, and again whenever he asks,
 * so every list is on the phone before he needs it without a signal.
 *
 * The full invoice history is last: the newest page, the parties, the items and the receipts are
 * what a day's work needs, and the heavy list only makes search over old invoices work offline.
 */
export interface WarmStep {
  key: OfflineKey;
  /** Arabic key, translated where it is shown. */
  label: string;
  ensure: (qc: QueryClient, userId: string) => Promise<unknown>;
  /**
   * A step that downloads a lot. On a weak connection it is left for later instead of running while
   * the app is in use: the phone cannot carry it and the screen he is on at the same time, and the
   * heavy run is what kept every list on the device copy.
   */
  heavy?: boolean;
  /**
   * The lists this step is responsible for, checked after it runs. Empty for a step that saves
   * something other than a list (the 90-day invoice lines), which reports for itself.
   */
  covers?: OfflineKey[];
}

export const WARM_STEPS: WarmStep[] = [
  { key: "settings", label: "الإعدادات", ensure: (qc) => qc.ensureQueryData(settingsQuery()) },
  { key: "products", label: "الأصناف", ensure: (qc) => qc.ensureQueryData(productsQuery()) },
  {
    key: "customers",
    label: "العملاء",
    ensure: (qc) => qc.ensureQueryData(partiesQuery("customers")),
  },
  {
    key: "suppliers",
    label: "الموردين",
    ensure: (qc) => qc.ensureQueryData(partiesQuery("suppliers")),
  },
  {
    key: "party_balances",
    label: "الأرصدة",
    ensure: (qc) => qc.ensureQueryData(partyBalancesQuery()),
  },
  {
    key: "invoices_page",
    label: "آخر الفواتير",
    ensure: (qc) => qc.ensureQueryData(invoicesFirstPageQuery()),
  },
  { key: "payments", label: "السندات", ensure: (qc) => qc.ensureQueryData(paymentsQuery()) },
  { key: "expenses", label: "المصروفات", ensure: (qc) => qc.ensureQueryData(expensesQuery()) },
  {
    key: "quotations",
    label: "عروض الأسعار",
    ensure: (qc) => qc.ensureQueryData(quotationsQuery()),
  },
  { key: "visits", label: "الزيارات", ensure: (qc) => qc.ensureQueryData(visitsQuery()) },
  {
    key: "promotions",
    label: "عروض الكميات",
    ensure: (qc) => qc.ensureQueryData(promotionsQuery()),
  },
  { key: "warehouses", label: "المخازن", ensure: (qc) => qc.ensureQueryData(warehousesQuery()) },
  { key: "product_stock", label: "أرصدة المخازن", ensure: (qc) => qc.ensureQueryData(stockQuery()) },
  { key: "stock_transfers", label: "تحويلات المخازن", ensure: (qc) => qc.ensureQueryData(transfersQuery()) },
  { key: "team", label: "الفريق", ensure: (qc) => qc.ensureQueryData(teamQuery()) },
  { key: "targets", label: "التارجت", ensure: (qc) => qc.ensureQueryData(targetsQuery()) },
  { key: "advances", label: "العهدة", ensure: (qc) => qc.ensureQueryData(advancesQuery()) },
  { key: "notifications", label: "التنبيهات", ensure: (qc) => qc.ensureQueryData(notificationsQuery()) },
  // A price list has to price a sale with no signal: the whole table is small and is kept once.
  { key: "price_list_prices", label: "أسعار القوايم", ensure: (qc) => qc.ensureQueryData(priceListPricesQuery()) },
  { key: "invoices_recent", label: "أحدث الفواتير", ensure: (qc) => qc.ensureQueryData(recentInvoicesQuery()) },
  { key: "home_summary", label: "ملخص الرئيسية", ensure: (qc) => qc.ensureQueryData(homeSummaryQuery()) },
  // A year of invoices with their items, so an invoice and every report inside the year open
  // offline without having been opened online first. Not forced: a copy that is fresh and already
  // reaches the whole year is not downloaded again, which matters at about 20 MB a time.
  { key: "invoices", label: "أصناف فواتير آخر سنة", heavy: true, ensure: async (_qc, userId) => {
    const saved = await warmLinesMirror(userId);
    if (!saved) throw new Error("lines mirror not saved");
  }, covers: [] },
  { key: "invoices", label: "كل الفواتير", heavy: true, ensure: (qc) => qc.ensureQueryData(invoicesQuery()) },
];

/**
 * v2: v1 recorded a run that had left the heavy downloads for a better connection as a filled
 * phone, so every device that ran it is holding a mark that is not true. A new key costs those
 * devices one walk of the light steps and gives them back the truth — and the card with the button
 * that downloads the rest.
 */
const WARMED_KEY = "mandoob-warm:v2";

/**
 * A connection the phone should not be asked to carry a big download over.
 *
 * His link runs at about 6 KB/s. The Network Information API says so on Android; where it is not
 * available, or where it is optimistically wrong, the heavy steps are still kept off the startup
 * run and wait for a better moment instead of competing with the screen he is on.
 */
export function isSlowLink(): boolean {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as unknown as {
    connection?: { effectiveType?: string; saveData?: boolean; downlink?: number };
  }).connection;
  if (!c) return false;
  if (c.saveData) return true;
  if (c.effectiveType === "slow-2g" || c.effectiveType === "2g") return true;
  return typeof c.downlink === "number" && c.downlink > 0 && c.downlink < 0.5;
}

export interface WarmState {
  running: boolean;
  done: number;
  total: number;
  /** Arabic key of the step running now. */
  label: string;
  failed: number;
  /** Heavy steps left for a better connection, not failures. */
  deferred: number;
  finishedAt: number;
}

const IDLE: WarmState = {
  running: false,
  done: 0,
  total: WARM_STEPS.length,
  label: "",
  failed: 0,
  deferred: 0,
  finishedAt: 0,
};

let state: WarmState = IDLE;
const listeners = new Set<() => void>();

function setState(next: WarmState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function warmStateSnapshot(): WarmState {
  return state;
}

export function subscribeWarmState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWarmState(): WarmState {
  return useSyncExternalStore(subscribeWarmState, warmStateSnapshot, warmStateSnapshot);
}

/** True until this device has filled itself once for this account. */
export function needsWarmUp(userId: string): boolean {
  try {
    return !localStorage.getItem(`${WARMED_KEY}:${userId}`);
  } catch {
    return false;
  }
}

/**
 * True only when a run has actually finished on this device and left something undone. A device
 * that has not run yet (a brand-new account in its first seconds) is not "incomplete": there is
 * nothing it failed to download, and saying so on the first screen is a warning about nothing.
 */
const LEFT_KEY = "mandoob-warm-left:v2";
export function leftUndone(userId: string): boolean {
  try {
    return localStorage.getItem(`${LEFT_KEY}:${userId}`) === "1";
  } catch {
    return false;
  }
}

function setLeftUndone(userId: string, left: boolean): void {
  try {
    if (left) localStorage.setItem(`${LEFT_KEY}:${userId}`, "1");
    else localStorage.removeItem(`${LEFT_KEY}:${userId}`);
  } catch {
    // Not remembering it only hides the card until the next run says so again.
  }
}

export function markWarmed(userId: string): void {
  try {
    localStorage.setItem(`${WARMED_KEY}:${userId}`, new Date().toISOString());
  } catch {
    // Not being able to remember it only means it runs again next start.
  }
}

/**
 * Fetches every list once, one at a time so the phone is not asked for ten requests at once.
 * A step that fails does not stop the rest: half the data on the device is worth more than none.
 */
export async function startWarmUp(
  qc: QueryClient,
  userId: string,
  /** He asked for it: run the heavy steps even on a weak link. */
  opts: { force?: boolean } = {},
): Promise<void> {
  if (state.running) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  setState({ ...IDLE, running: true });
  let failed = 0;
  let deferred = 0;
  const slow = isSlowLink() && !opts.force;
  for (let i = 0; i < WARM_STEPS.length; i += 1) {
    const step = WARM_STEPS[i]!;
    // A big download on a weak link does not run while he is using the app: it never finishes, and
    // it takes the bandwidth of the screen he is on with it.
    if (slow && step.heavy) {
      deferred += 1;
      setState({ ...state, done: i + 1 });
      continue;
    }
    setState({ ...state, label: step.label });
    try {
      await step.ensure(qc, userId);
      // A step that answered from the device copy, or with a substituted empty list, did not put
      // anything on the phone. Counting it as done is how the app ends up "filled" with nothing in
      // it, and how the next start never tries again: it has to count as a miss.
      const fromDevice = new Set(servedCopiesSnapshot().map((copy) => copy.key));
      const missed = (step.covers ?? [step.key]).some(
        (key) => isNotLoaded(key) || fromDevice.has(key),
      );
      if (missed) failed += 1;
    } catch {
      failed += 1;
    }
    setState({ ...state, done: i + 1 });
  }
  // A run that lost a list is not a finished run, and neither is one that left the heavy downloads
  // for a better connection. Remembering either as finished is how a phone ends up with an empty app
  // and a fresh "last updated" line: the next start would never try again, and the copy on the
  // device sits at the hour of that run for good. Deferred counts, not only failed.
  if (failed === 0 && deferred === 0) markWarmed(userId);
  setLeftUndone(userId, failed > 0 || deferred > 0);
  setState({ ...state, running: false, label: "", failed, deferred, finishedAt: Date.now() });
  if (failed === 0 && deferred === 0) toast.success(t("البيانات نزلت على الموبايل — التطبيق هيشتغل من غير نت."));
  else toast(t("نزّل البيانات الأساسية — الباقي هيكمل لما الشبكة تبقى أحسن."));
}
