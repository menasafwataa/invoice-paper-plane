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
  { key: "invoices_recent", label: "أحدث الفواتير", ensure: (qc) => qc.ensureQueryData(recentInvoicesQuery()) },
  { key: "home_summary", label: "ملخص الرئيسية", ensure: (qc) => qc.ensureQueryData(homeSummaryQuery()) },
  // The last 90 days of invoices with their items, so an invoice opens offline without having been
  // opened online first. The whole history (tens of thousands of lines) is too heavy for a phone.
  { key: "invoices", label: "أصناف فواتير آخر 90 يوم", ensure: async (_qc, userId) => {
    const saved = await warmLinesMirror(userId, undefined, true);
    if (!saved) throw new Error("lines mirror not saved");
  }, covers: [] },
  { key: "invoices", label: "كل الفواتير", ensure: (qc) => qc.ensureQueryData(invoicesQuery()) },
];

const WARMED_KEY = "mandoob-warm:v1";

export interface WarmState {
  running: boolean;
  done: number;
  total: number;
  /** Arabic key of the step running now. */
  label: string;
  failed: number;
  finishedAt: number;
}

const IDLE: WarmState = {
  running: false,
  done: 0,
  total: WARM_STEPS.length,
  label: "",
  failed: 0,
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
export async function startWarmUp(qc: QueryClient, userId: string): Promise<void> {
  if (state.running) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  setState({ ...IDLE, running: true });
  let failed = 0;
  for (let i = 0; i < WARM_STEPS.length; i += 1) {
    const step = WARM_STEPS[i]!;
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
  // A run that lost a list is not a finished run. Remembering it as one is how a phone ends up
  // with an empty app and a fresh "last updated" line: the next start would never try again.
  if (failed === 0) markWarmed(userId);
  setState({ ...state, running: false, label: "", failed, finishedAt: Date.now() });
  if (failed === 0) toast.success(t("البيانات نزلت على الموبايل — التطبيق هيشتغل من غير نت."));
  else toast(t("نزّل معظم البيانات — الباقي هيكمل لما الشبكة تبقى أحسن."));
}
