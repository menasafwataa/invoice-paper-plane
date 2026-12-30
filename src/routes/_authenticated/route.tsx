import { logBoundaryError } from "@/lib/boundary-log";
import { releaseHeavyQueries } from "@/lib/heavy-cache";
import { arabicCount } from "@/lib/format";
import { draftOpenNow, noteLaunchCounts } from "@/lib/launch-log";
import { createFileRoute, Outlet, redirect, useLocation, useRouter } from "@tanstack/react-router";
import { BalanceBackfillBar } from "@/components/app/BalanceBackfillBar";
import { DocRepairBar } from "@/components/app/DocRepairBar";
import { forgetRoleOnDevice, roleOnDevice, saveRoleOnDevice } from "@/lib/rep-scope";
import { forgetPermissionCache, refreshMyPermissions } from "@/lib/permissions-api";
import { storedUserId } from "@/lib/auth-session";
import { startLocalSession } from "@/lib/anon-entry";
import { AnonymousNotice } from "@/components/app/AnonymousNotice";
import { isDeviceOnlyAccount } from "@/lib/anon-notice";
import { countPendingDocuments, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { markAutoOpened, shouldAutoOpen } from "@/lib/reminders";
import { supabase } from "@/integrations/supabase/client";
import { BottomNav } from "@/components/app/BottomNav";
import { PinLock } from "@/components/app/PinLock";
import { StaleDataBanner } from "@/components/app/StaleDataBanner";
import { InvoiceLinesFillBar } from "@/components/app/InvoiceLinesFillBar";
import { SyncChip } from "@/components/app/SyncChip";
import { WarmProgress } from "@/components/app/WarmProgress";
import { isLocalOnly, localOnlyForTeam, setLocalOnly, setTeamUnknown } from "@/lib/local-only";
import { purgeLegacyQueue } from "@/lib/queue-purge";
import { noticeFadeClass, useTransientNotice } from "@/components/app/TransientNotice";
import { UpdatePrompt } from "@/components/app/UpdatePrompt";
import { RouteError } from "@/components/app/RouteError";
import { PendingScreen } from "@/components/app/PendingScreen";
import { PendingWritesDialog } from "@/components/app/PendingWritesDialog";
import { ConfirmHost } from "@/components/app/ask-confirm";
import { Onboarding, markOnboardingSeen, onboardingDone } from "@/components/app/Onboarding";
import { FirstOpen } from "@/components/app/FirstOpen";
import { firstOpenDone, firstOpenSkipped } from "@/lib/first-open";
import { KeepAccountBanner } from "@/components/keep-account-banner";
import { RESERVE_STEP, addBlock, ensureNumbers, takeInvoiceNumber } from "@/lib/invoice-numbers";
import { applyImportedLinesOnce } from "@/lib/imported-lines";
import { numberExistingReceipts } from "@/lib/doc-numbers";
import {
  reserveInvoiceNumbers,
  dataEpochQuery,
  ensureMyCompany,
  markOrderInvoiced,
  markQuotationInvoiced,
  saveInvoiceOnce,
  savePaidParts,
  savePayment,
  settingsQuery,
  teamQuery,
  updateInvoice,
  updatePayment,
  warmLinesMirror,
  reconcileListMarks,
} from "@/lib/data";
import { alreadyRecorded, isOnline, withDeadline } from "@/lib/offline-errors";
import { storedSession, verifySession } from "@/lib/auth-session";
import type { User } from "@supabase/supabase-js";
import {
  flushQueue,
  foldQueuedUpdatesIntoCreations,
  readQueue,
  sweepImpossibleEdits,
} from "@/lib/offline-queue";
import { migrateQueuedPayments } from "@/lib/local-payments";
import { pendingAsPayments } from "@/lib/pending";
import { startCostBackfill } from "@/lib/cost-backfill";
import { startInvoiceLinesFill } from "@/lib/invoice-lines-fill";
import { startInvoiceDocRepair } from "@/lib/invoice-doc-repair";
import { runStockLedgerMigration } from "@/lib/stock-ledger-migrate";
import {
  clearLocalFlags,
  flushWrites,
  queuedByOp,
  readWrites,
  settleAppliedStockWrites,
} from "@/lib/write-queue";
import { migrateLocalQueueToDevice, queueMigrationEnabled } from "@/lib/queue-migrate";
import { recordVisitForInvoice } from "@/lib/visits";
import { toast } from "sonner";
import { getLang, isLang, setLang, t } from "@/lib/i18n";
import { startLocalDbMigration } from "@/lib/local-db-start";
import { releaseLinesMirror, releaseSnapshotCache } from "@/lib/offline-cache";
import {
  AUTO_TRIM,
  memoryNowMB,
  noteMemorySample,
  noteTrimmed,
  shouldTrim,
  trimHeavyMemory,
} from "@/lib/memory-trim";
import {
  LOCAL_DATA_EPOCH,
  copyIsFromAnotherEpoch,
  hydrateOfflineCache,
  isOfflineNow,
  markCopyCheckPending,
  persistOfflineCache,
  readOfflineEntry,
  recordCopyFreshness,
  stampCopyEpoch,
  writeOfflineEntry,
  clearOfflineMirror,
} from "@/lib/offline-cache";
import {
  refreshBalancesNow,
  refreshAfterMoneyChange,
  adoptSavedInvoice,
  refreshAfterInvoiceChange,
  rememberLocalInvoice,
} from "@/lib/invoice-cache";
import { createSyncScheduler } from "@/lib/sync-scheduler";
import { refreshLandedWrites } from "@/lib/sync-refresh";
import { cacheScope, ensureScope } from "@/lib/scope";
import { recoverBranchFromDevice } from "@/lib/branch-recover";
import { enforceRoleScope, scopeWipePending, unsentOlderThanDeadline } from "@/lib/role-scope";
import { askConfirm } from "@/components/app/ask-confirm";
import { HEAVY_QUIET_MS, scheduleWarmUp } from "@/lib/warmup";
import { autoRestoreProducts, noteRestoreLine } from "@/lib/products-auto-restore";
import { preloadRouteChunks } from "@/lib/offline-routes";
import { resumeCostBackfillIfPending } from "@/lib/cost-backfill";
import { flushSettings, readPendingSettings } from "@/lib/settings-sync";
import type { AppSettings, Invoice, Payment } from "@/lib/types";
import { LOCK_EVENT, shouldAutoLock } from "@/lib/lock";
import { lastNavigationAt } from "@/lib/nav-timing";
import { useSignOut } from "@/hooks/use-sign-out";
import { adsTrialOn, applyAdsPolicy, setBannerBlocked, setBannerScreen } from "@/lib/ads";
import { subscribeLicense } from "@/lib/license";
import { ActiveSessionGuard } from "@/components/app/ActiveSessionGuard";
import { useAutoBackup } from "@/lib/auto-backup";
import { loadSyncIds } from "@/lib/sync-id-map";
import { COMPACT_ON_START, compactLocalQueue } from "@/lib/local-queue-compact";
import { refusalReason } from "@/lib/db-reason";
import { traceNow, traceOpen, traceSince } from "@/lib/open-trace";
import { enqueueStartupStep } from "@/lib/startup-queue";
import { OpenTracePanel } from "@/components/app/OpenTracePanel";

/**
 * **أول رسم للشاشة** (٢٦ ديسمبر ٢٠٢٦): العلامة بتتحط بعد ما الشل يترسم فعلاً — مش بعد `beforeLoad`،
 * لأن اللي المستخدم بيشوفه هو اللحظة دي.
 */
function markFirstPaint(): void {
  if (typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => requestAnimationFrame(() => traceOpen("أول رسم")));
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location, context }) => {
    // **تتبّع مسار الفتح** (٢٥ ديسمبر ٢٠٢٦، vc282): `?trace=open` وبعدها `__openTrace` في الكونسول.
    const tOpen = traceNow();
    traceOpen("beforeLoad:start");
    // Who is signed in is answered by the device first. A rep who signed in once opens the app with
    // no connection, and the app does not go looking for a token refresh on the way in: that is the
    // request that used to end on the login screen with no network to finish it.
    const stored = storedSession();
    let user = (
      stored?.user?.id ? ({ id: stored.user.id, email: stored.user.email ?? "" } as User) : null
    ) as User | null;
    /**
     * **الوضع المحلي ما بيسألش سيرفر عن الجلسة** (٢٦ ديسمبر ٢٠٢٦): القياس على vc385 — أول تنقّل بعد
     * فتح البرنامج بيقف على شاشة «لسه بنجهّز الشاشة…» ~٢ ثانية، وده وقت `getSession` (٨٠٠ مللي) +
     * `getUser` (١٠٠٠ مللي) اللي بيتنادوا قبل ما الكود ينزل للجلسة المحلية أصلًا. في وضع «الجهاز ده»
     * مفيش سيرفر، فبنبدأ الجلسة المحلية على طول.
     */
    if (!user && isLocalOnly()) {
      const local = startLocalSession();
      user = { id: local.userId, email: "" } as User;
    }
    if (!user) {
      /**
       * **سقف واحد على كل التحقق من الجلسة** (٢١ ديسمبر ٢٠٢٦، مينا: «شاشة فاضية النت بطيء» أول فتح).
       * الشاشة الهيكلية (`PendingScreen`) هي اللي بتظهر طول ما `beforeLoad` ما خلصش — فكل انتظار هنا
       * بيتحوّل لشاشة واقفة. السقف الكلي ١٫٨ ثانية: بعدها البرنامج بياخد قراره (يدخل بالجهاز أو
       * يروح للدخول) بدل ما يفضل معلّق.
       */
      const session = await withDeadline(
        supabase.auth
          .getSession()
          .then(({ data }) => data.session)
          .catch(() => null),
        800,
      ).catch(() => null);
      user = session?.user ?? null;
    }
    if (!user && isOnline()) {
      // A first sign-in on this device has to reach the server; with no connection it is not asked
      // at all, so the login screen can say what is missing instead of failing in the dark.
      // 1.5s, not the 4s network default: this call is on the way into every screen, and a slow
      // answer held the whole app on the pending screen. A session that arrives later still lands,
      // and the next screen reads it.
      user = await withDeadline(
        supabase.auth
          .getUser()
          .then(({ data, error }) => (error ? null : data.user))
          .catch(() => null),
        1000,
      ).catch(() => null);
    }
    if (!user) {
      /**
       * **الجهاز اللي اشتغل قبل كده ما يترميش على شاشة الدخول** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع:
       * بروفايلات محلية بقت كلها تحوّل لـ/aut بعد النشر).
       *
       * البرنامج محلي بالكامل، ومفيش سبب إن جهاز عليه معرّف محلي (`local-device-id:v1`) أو مثبّت
       * عليه الوضع المحلي يروح لشاشة الدخول لمجرد إن الجلسة ما اتقراتش في اللحظة دي. بنعيد الجلسة
       * المحلية من نفس المعرّف الثابت، وبنكمّل — بدل ما نحبس المستخدم بره شغله.
       */
      const localDevice = (() => {
        try {
          return localStorage.getItem("local-device-id:v1") ?? null;
        } catch {
          return null;
        }
      })();
      if (localDevice || isLocalOnly()) {
        const local = startLocalSession();
        user = { id: local.userId, email: "" } as User;
      }
    }
    if (!user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    traceSince("beforeLoad:user", tOpen, user.id.slice(0, 8));
    // The copy on the device goes up first. A screen that waits out a network deadline before
    // showing numbers the phone already holds is the freeze he calls «البرنامج بيهنج», and the copy
    // is only ever read under the company the device already stored: with no stored scope there is
    // nothing to read it under, so it waits for the scope as before instead of reaching for another
    // company.
    //
    // Nothing has been read yet, so nothing can disagree: hydrating with no epoch keeps the copy and
    // marks it as the device's, and every screen opens on it saying where it came from. The two
    // checks that need the server run behind it and correct it.
    const knownScope = cacheScope(user.id) !== "none";
    if (knownScope) {
      markCopyCheckPending(true);
      // ممنوع نستنى تحميل الكاش قبل أول رسم: ده كان بيأخّر كل شاشة ثواني على جهاز فيه نسخة محفوظة.
      // بنبدأ التحميل في الخلفية، والشاشات بترسم، والكويري بيتحدّث لما النسخة توصل.
      void withDeadline(hydrateOfflineCache(context.queryClient, user.id, null), 3000).catch(
        () => undefined,
      );
      // Not proven yet: a figure that needs the epoch still reads «—» until the check lands.
      recordCopyFreshness(user.id, null);
    }
    void (async () => {
      // Which company this device works in: the copy and the queue are keyed by it, and the
      // server's answers depend on it too.
      /**
       * **الوضع المحلي: مفيش سيرفر نسأله، فمفيش انتظار** (٢٤ ديسمبر ٢٠٢٦، قياس التهنيج).
       *
       * `ensureScope` بينادي `my_companies` على السيرفر، و`dataEpochQuery` بيقرا رقم النسخة من
       * السيرفر. في شركة مستخدم واحد مفيش حاجة منهم بترجع: الاتنين بيقعدوا مهلتهم كاملة (٣ + ٢.٥
       * ثانية) وبعدها بيرجعوا فاضي — والنسخة اللي على الجهاز هي الصح أصلاً. القياس أوفلاين:
       * `/invoices` ٣.٢ ثانية و`/payments` ٧.٣ ثانية لحد ما الشاشة تبقى صالحة.
       *
       * في الوضع المحلي بنعدّي الاتنين، والنسخة بتتحمّل زي ما هي.
       */
      if (!isLocalOnly()) {
        await withDeadline(ensureScope(user.id), 3000).catch(() => undefined);
      }
      /**
       * **الفرع الضايع بيتسترجع من مستندات الجهاز** (٢٨ ديسمبر ٢٠٢٦): بعد ما الشركة تتحدد، لو الجهاز
       * مش عارف فرعه (والسيرفر ما سمّاش فروع) بناخده من مستندات الجهاز نفسه — عشان مينا ما يحتاجش
       * يختار فرعه بإيده، والأرقام ما تتحسبش على كل الفروع.
       */
      await withDeadline(recoverBranchFromDevice(user.id), 1500).catch(() => undefined);
      // The cache is an optimisation: it must never be the reason a screen cannot open.
      // Which data the company is on now. A copy saved under a different epoch is data about a
      // company that no longer exists (an import replaced it, or it was wiped) and is thrown away.
      const epoch = isLocalOnly()
        ? LOCAL_DATA_EPOCH
        : await withDeadline(
            context.queryClient.ensureQueryData(dataEpochQuery()).catch(() => null),
            2500,
          ).catch(() => null);
      // Only a copy that is about to be thrown away is worth a refetch here. Everything else on the
      // screen is already stale from the time it was hydrated, so it refetches on mount by itself -
      // invalidating every query at this point only starts a second wave of reads, and every answer
      // writes the copy back to the device.
      const cleared = epoch !== null && copyIsFromAnotherEpoch(user.id, epoch);
      if (cleared || !knownScope) {
        // The copy is thrown away and rebuilt from the server, or it was never put up early and this
        // is the only hydration of the start.
        await withDeadline(
          hydrateOfflineCache(context.queryClient, user.id, epoch ?? null),
          3000,
        ).catch(() => undefined);
      } else {
        // The copy on the screen is the right one: only the stamp it is judged by next start changes.
        stampCopyEpoch(user.id, epoch);
        // العلامات بتطابق اللي على الجهاز بعد ما نسخة البيانات تبقى معروفة: كويري محفوظ طازج
        // ما بينزّلش تاني، فمكانش بيجيله دور يكتب علامة الاكتمال.
        void reconcileListMarks();
      }
      // What is on the device now was either just checked against the epoch or not: record which, so
      // a screen showing a saved figure knows whether it can print it or has to show «—».
      recordCopyFreshness(user.id, epoch ?? null);
      markCopyCheckPending(false);
      if (cleared) void context.queryClient.invalidateQueries().catch(() => undefined);
      // القاعدة المحلية بقت آخر خطوة في طابور الخلفية (`enqueueStartupStep`): هي الأتقل، ومرة
      // واحدة بعد كل تحديث، فما ينفعش تتنافس مع رسم أول شاشة.
      /**
       * **نسخة واحدة مش اتنين** (٢٠ ديسمبر ٢٠٢٦): بعد ما التحميل خلص، نسخة الجهاز اللي في الذاكرة
       * بتبقى تكرار كامل للبيانات (الفواتير والبنود والسندات) ومعاها كاش الاستعلامات. بنشيلها —
       * اللي في التخزين ما بيتلمسش، وأي قراءة بعد كده بترجع من التخزين.
       */
      releaseSnapshotCache();
    })();
    traceSince("beforeLoad:done", tOpen);
    return { user };
  },
  component: AppLayout,
  // A screen that cannot be filled in says so instead of spinning forever.
  errorComponent: RouteError,
  pendingComponent: PendingScreen,
});

// «طلبية جديدة» شاشة تحرير كاملة زي الفاتورة: شريط الحفظ بتاعها `fixed bottom-0`، فشريط
// التنقّل كان بيطلع تحته والزرار يغطي التنقّل (٢٣ ديسمبر ٢٠٢٦).
const NO_TABS = ["/new-invoice", "/invoice/", "/statement/", "/new-order"];

function AppLayout() {
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  /**
   * **حد للذاكرة** (٢٠ ديسمبر ٢٠٢٦): أندرويد بيقتل العملية من غير أي إشعار، والبرنامج واخد ٣٦٨
   * ميجا على موبايل ٢ جيجا. لو عدّينا السقف بنفضّي اللي بيتكرر (نسخة الجهاز + كاش الاستعلامات
   * الثقيل) بدل ما نستنى النظام يقتلنا. مفيش بيانات بتتمسح: كلها في التخزين.
   */
  // **إقرارات المزامنة تتقرا مرة واحدة عند الفتح**: بيها الحساب يعرف إن نسخة الجهاز ونسخة السيرفر
  // لنفس المستند مستند واحد (وإلا بيتحسب مرتين — ٣٥٧٠ بدل ٣٦٢٠).
  useEffect(() => {
    if (!user?.id) return;
    loadSyncIds(user.id);
  }, [user?.id]);
  useEffect(() => {
    if (!user) return undefined;
    const timer = setInterval(() => {
      const now = memoryNowMB();
      // بنسجّل القمة كل ٣٠ ثانية. التفضية التلقائية متوقفة (AUTO_TRIM) لحد ما نعرف سبب القفلة.
      noteMemorySample(now);
      // **التفضية الآمنة** (٢٢ ديسمبر ٢٠٢٦): فوق السقف، وبعد تهدئة، و**بلا مساس بأي شغل مفتوح**.
      if (!AUTO_TRIM || !shouldTrim(now)) return;
      // فاتورة بيتكتب فيها أو بتتعدّل: مفيش تفضية خالص. الشغل اللي لسه ما اتحفظش يفضل في الرام.
      if (draftOpenNow()) return;
      trimHeavyMemory({
        releaseSnapshot: () => releaseSnapshotCache(),
        dropQueries: () => {
          // الثقيل: الفواتير · بنودها (٦٧ ألف سطر) · السندات · المخزون · وكل فاتورة مفتوحة
          // محفوظة لوحدها ببنودها. الشاشة اللي محتاجة حاجة منهم بتقراها تاني من التخزين.
          for (const key of [
            "invoices",
            "invoices_page",
            "invoices_recent",
            "invoice_items",
            "payments",
            "product_stock",
            "invoice",
            "returns_of",
            "party_invoices",
            "party_items",
          ]) {
            // **اللي ليه شاشة مفتوحة ما بيتلمسش**: `removeQueries` على استعلام شغال بيخلّي الشاشة
            // ترجع تحمّله من أول وجديد في عز ما هو مستخدم — وده اللي كان بيعمل حلقة التفضية.
            for (const q of qc.getQueryCache().findAll({ queryKey: [key] })) {
              if (q.getObserversCount() > 0) continue;
              qc.removeQueries({ queryKey: q.queryKey, exact: true });
            }
          }
          // نسخة البنود المقروءة (٢٤ ميجا) بتتشال دايمًا: مش شغل محفوظ، والتخزين فيه الأصل.
          releaseLinesMirror();
        },
      });
      noteTrimmed();
    }, 30_000);
    return () => clearInterval(timer);
  }, [user, qc]);
  // النسخة الاحتياطية التلقائية على الموبايل: بتشتغل أول ما البرنامج يفتح، مش لما حد يفتح شاشتها.
  useAutoBackup(user?.id);
  /**
   * **الطابور المحلي بيتفضّى** (٢٠ ديسمبر ٢٠٢٦): في الشركة ذات المستخدم الواحد مفيش إرسال، فكل
   * فاتورة كانت بتفضل في طابور localStorage للأبد لحد ما السعة تتملى وكل حفظ يفشل. المستند بيتحول
   * نسخة جهاز (اللي الشاشات بتقرا منها) وبعدها يتشال من الطابور — دفعات ٥٠، في الخلفية.
   *
   * الإبطال مرة واحدة بعد ما الدفعات تخلص: إبطال قايمة فواتير ١٠ آلاف صف بعد كل دفعة كان هيبقى
   * ٤٠ قراءة كاملة عند الفتح. واللي بيتشال هو **الأقدم** (أول الطابور)، فأبعد حاجة عن الشاشة.
   */
  useEffect(() => {
    // **مقفول في بناء الرجوع** (٢٠ ديسمبر ٢٠٢٦): الترحيل التلقائي كان بيشتغل مع كل فتحة على مئات
    // المستندات. الطابور بيفضل زي ما هو؛ لو احتجناه بعدين يبقى بزرار وبإذن المستخدم.
    if (!COMPACT_ON_START) return undefined;
    if (!user?.id) return undefined;
    let alive = true;
    const run = async () => {
      let moved = 0;
      for (let i = 0; i < 40 && alive; i += 1) {
        const n = await compactLocalQueue(user.id).catch(() => 0);
        if (!n) break;
        moved += n;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!alive || moved === 0) return;
      for (const key of [
        "invoices",
        "invoices_full",
        "invoices_page",
        "invoices_recent",
        "payments",
        "party_invoices",
        "party_payments",
        "party_balances",
        "doc_counts",
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [user?.id, qc]);
  // A document of his own, on the device or waiting to be sent: the moment there is something real
  // to lose is the moment the device-only account is worth mentioning in full.
  // كان `useInvoicesWithPending().length` = `useSuspenseQuery(invoicesQuery())`: الغلاف معلّق على
  // تاريخ الفواتير كله، فكل شاشة تستناه وكل تنقلة تعيد تنزيله لما نسخته مش في الكاش (مينا،
  // ١٨ ديسمبر ٢٠٢٦). الغلاف محتاج عدد بس، والجهاز شايله: بيقراه من نسخة الجهاز ومش بيسأل السيرفر.
  const [savedInvoices, setSavedInvoices] = useState(0);
  useEffect(() => {
    let alive = true;
    void readOfflineEntry<Invoice[]>("invoices", user?.id ?? "")
      .then((entry) => {
        const rows = Array.isArray(entry) ? entry : [];
        if (alive) setSavedInvoices(rows.length);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user?.id]);
  const documentsOnDevice =
    savedInvoices + countPendingDocuments(usePendingQueue(), usePendingWrites());
  // قيمة تفاعلية لدور الفريق: بتتغيّر لما الفريق يوصل، فالإفكت اللي تحت بيتنفّذ.
  const teamData = useQuery(teamQuery()).data as
    | { me?: { role?: string | null; is_active?: boolean | null } | null; members?: unknown[] }
    | undefined;
  const teamMe = teamData?.me ?? null;
  /**
   * **محلي بالكامل للشركة اللي فيها مستخدم واحد** (٢٠ ديسمبر ٢٠٢٦، قرار مينا): الحفظ بيخلص على
   * الجهاز، والسيرفر للنسخة الاحتياطية وللشركة اللي فيها أكتر من مندوب بس.
   */
  useEffect(() => {
    // الشل بيفتح: لحد ما الفريق يوصل، مفيش إرسال.
    setTeamUnknown();
    void noteLaunchCounts();
  }, []);
  /**
   * **الأصناف بترجع لوحدها لو ضاعت** (٢٩ ديسمبر ٢٠٢٦، ٤٤١): مينا وقف مش قادر يفوتر و٦ أصناف بس على
   * جهازه، والزرار اليدوي ما اشتغلش. المحاولة دي بتقرا أحدث نسخة على الجهاز (IndexedDB، أوفلاين) ولو
   * النقص كبير بتضمّ الأصناف الناقصة بالمعرّف — أصناف بس، ونسخة أمان قبلها، وسطر بيقول اللي حصل.
   * بتشتغل بعد أول رسم عشان ما توقفش فتح البرنامج.
   */
  useEffect(() => {
    const timer = setTimeout(() => {
      void autoRestoreProducts()
        .then((out) => {
          if (!out.line) return;
          noteRestoreLine(out.line);
          if (out.restored) toast.success(out.line, { duration: 20_000 });
          else toast.warning(out.line, { duration: 20_000 });
        })
        .catch(() => undefined);
    }, 2500);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    // **مش بنقرر قبل ما الفريق يوصل**: «مفيش بيانات» مش «مستخدم واحد». القرار بيتاخد على بيانات
    // حقيقية بس، وإلا شركة فيها مندوبين تتحوّل محلي في أول ثانية من كل فتحة.
    /**
     * **القرار ما ينفعش يوقّع البرنامج**: أي رمي هنا كان بيطفّي شاشة كاملة عند الفتح. لو فشل، بنرجع
     * للحالة الآمنة (ممنوع الإرسال) والبرنامج بيكمّل.
     */
    try {
      // الفريق لسه ما وصلش ⇒ «مش عارف»: ممنوع أي إرسال لحد ما نعرف.
      if (!teamData?.me) {
        setTeamUnknown();
        return;
      }
      const local = localOnlyForTeam(teamData);
      setLocalOnly(local);
      // الشركة المحلية: طابور الإرسال القديم بيتنضف — اللي ليه سجل محفوظ بس، والباقي بيتسيب.
      if (local && user.id) void purgeLegacyQueue(user.id).catch(() => undefined);
      // شركة فيها أكتر من مندوب: أي صف اتخزن محلي وقت ما الفريق ما كانش معروف يرجع يتبعت.
      if (!local) clearLocalFlags(user.id);
      /**
       * **إيه اللي لسه في الطابور؟** (٢٦ ديسمبر ٢٠٢٦) عدّاد مؤقت بيكتب كل `op` وكام صف في سجل
       * القياسات، في الوضع المحلي بس. الهدف صفر؛ والرقم هو اللي بيقول إيه اللي محتاج كتابة محلية.
       */
      if (local && user.id) {
        /**
         * **الجرد والحركة أثرهم على الجهاز خلاص** (٢٧ ديسمبر ٢٠٢٦): تعليم `applied` مش مسح، والعدّاد
         * بيبقى صفر من غير ما نلمس أي رقم. القائمة مقفولة على `stock_count` و`stock_movement`.
         */
        const settled = settleAppliedStockWrites(user.id);
        if (settled > 0) noteScreenCost("queue", `settled ${settled} stock rows (local mode)`);
        const byOp = queuedByOp(user.id);
        const total = Object.values(byOp).reduce((a, b) => a + b, 0);
        if (total > 0)
          noteScreenCost(
            "queue",
            t("محلي: {n} صف · {ops}", {
              n: String(total),
              ops: Object.entries(byOp)
                .map(([k, v]) => `${k} ${v}`)
                .join(" · "),
            }),
          );
      }
    } catch {
      setTeamUnknown();
    }
  }, [teamData?.members?.length]);
  const roleOfTeam = teamMe?.role ?? null;
  // **حساب مقفول**: صاحب الحساب قفله من شاشة الصلاحيات (`company_members.is_active`). القفل في
  // القاعدة بيمنع القراءة والكتابة، بس الشاشة كانت بتفضل شغالة على نسخة الجهاز وتقول «مفيش بيانات».
  const accountLocked = teamMe?.is_active === false;
  const { pathname } = useLocation();
  /**
   * **تفريغ الكاش التقيل بعد كل تنقل** (٣٠ ديسمبر ٢٠٢٦، مينا: «تجميد أثناء التنقل بين الشاشات»).
   *
   * بعد ما الشاشة الجديدة ترسم، أي نتيجة تقيلة **مفيش شاشة مفتوحة بتستخدمها** بتتشال من الرام.
   * الشاشة اللي بترجع بتقراها تاني من قاعدة الجهاز — مقبول ومتوقع. مفيش رقم بيتغيّر: البيانات في
   * القاعدة زي ما هي، اللي بيتشال نسخة الرام بس.
   */
  useEffect(() => {
    const id = window.setTimeout(() => releaseHeavyQueries(qc), 0);
    return () => window.clearTimeout(id);
  }, [pathname, qc]);
  // An account created while the signup trigger was missing has no company row at all, and every
  // screen behind this route assumes one exists. This heals it once, on open, instead of leaving a
  // new user to discover it one refusal at a time.
  useEffect(() => {
    void (async () => {
      try {
        const team = await qc.ensureQueryData(teamQuery());
        if (team.me) return;
        const id = await ensureMyCompany();
        if (id) await qc.invalidateQueries();
      } catch {
        // Offline, or nothing to heal yet: the next open tries again.
      }
    })();
  }, [qc]);
  /**
   * الدور اتغيّر (أو اتعرّف أول مرة): القوايم المحسوبة بنطاق قديم لازم تتحسب تاني.
   *
   * الفلتر بيمشي بالمنع الافتراضي: قبل ما الدور يتعرف، الشاشة بتعرض مستندات المستخدم نفسه بس.
   * لما الدور يوصل «مالك» أو «مدير» النطاق بيتوسّع — والقايمة اللي اتخزنت بالنطاق الضيق كانت
   * هتفضل ناقصة (المالك يشوف شغله هو بس) لحد ما الـstaleTime يخلص. القياس اللي كشفها: مالك أوفلاين
   * كان بيشوف ٤ فواتير بدل ٨ (P76).
   */
  useEffect(() => {
    const team = qc.getQueryData<{ me?: { role?: string | null } | null }>(teamQuery().queryKey);
    const role = team?.me?.role ?? null;
    if (!role) return;
    if (roleOnDevice(storedUserId()) === role) return;
    saveRoleOnDevice(storedUserId(), role);
    void qc.invalidateQueries();
  }, [qc, roleOfTeam]);

  /**
   * صلاحية الدور على الجهاز: القوايم بتتفلتر بالدور، ولما الدور ينزل لمندوب (أو الشركة تتغيّر)
   * نسخة الشركة اللي على الموبايل بتتمسح وتتنزّل تاني باللي من حقه بس. من غير ده، موبايل كان
   * لمدير واتسلّم لمندوب بيفضل شايل شغل الشركة كله أوفلاين (انظر src/lib/role-scope.ts).
   */
  /**
   * **رفض السيرفر بعد الحفظ بيظهر هنا، مرة واحدة لكل شاشة** (١٨ ديسمبر ٢٠٢٦).
   *
   * الحفظ على الجهاز أولًا، ومحاولة سيرفر واحدة في الخلفية: لو رجعت رفض حقيقي (صلاحية أو تحقق)
   * المستخدم لازم يعرف في وقته — قبل كده كان السبب يستنى ٥ محاولات (٧٫٥ دقيقة على الأقل) والحركة
   * تفضل في الطابور تعيد المحاولة على الفاضي.
   */
  useEffect(() => {
    const onRefused = (e: Event) => {
      const raw = String((e as CustomEvent).detail?.message ?? "").trim();
      // **نص القاعدة الخام في الكونسول بس**: «duplicate key value violates unique constraint» أو
      // «permission denied for table» كانوا بيطلعوا تحت عنوان عربي، فالرسالة كلها إنجليزي في نص
      // عربي (٢٣ ديسمبر ٢٠٢٦). اللي على الشاشة سبب مفهوم، والتفاصيل للمراجعة في اللوج.
      if (raw) console.warn("[refused]", raw);
      toast.error(t("السيرفر رفض الحركة — مش هتتحفظ"), { description: refusalReason(raw) });
    };
    window.addEventListener("owrite-refused", onRefused);
    return () => window.removeEventListener("owrite-refused", onRefused);
  }, [t]);

  const applyRoleScope = useCallback(async () => {
    if (!user?.id) return;
    try {
      const team = await qc.ensureQueryData(teamQuery());
      if (!team.me) return;
      let outcome = enforceRoleScope({
        userId: user.id,
        role: team.me.role,
        companyId: team.me.company_id,
      });
      // الصلاحيات بتنزل مع الفريق: البوابات بتقراها من الجهاز، فلازم تبقى محفوظة قبل ما حد يفتح
      // شاشة. لو النت قطع، الحكم بيرجع لافتراضي الدور (والسيرفر لسه بيمنع).
      void refreshMyPermissions(user.id, team.me.company_id).catch(() => undefined);
      if (outcome === "blocked") {
        // سطر عالق من أكتر من ٧ أيام: بنعرض اللي هيتشال بالاسم والتاريخ، وما بيتشالش غير بتأكيد.
        const stale = unsentOlderThanDeadline(user.id);
        if (stale.length > 0) {
          const list = stale.map((s) => `• ${s.label}`).join("\n");
          // **سؤال جوه البرنامج، مش `window.confirm`**: في الـAPK الدالة دي بترجّع `false` فورًا من
          // غير نافذة (المشروع كله ممنوع فيه `confirm`/`alert` — `no-native-confirm.test.ts`)،
          // يعني السؤال ده كان هيترد عليه «لأ» في السكوت والسطر العالق يقفل المسح للأبد.
          const ok = await askConfirm({
            message: `${t("فيه حركات لسه ما اتبعتتش من أكتر من 7 أيام:")}\n${list}`,
            title: t("حركات لسه ما اتبعتتش"),
            confirmLabel: t("شيل وامسح"),
            cancelLabel: t("إلغاء"),
            danger: true,
          });
          if (ok)
            outcome = enforceRoleScope({
              userId: user.id,
              role: team.me.role,
              companyId: team.me.company_id,
              discardUnsent: true,
            });
        }
      }
      if (outcome === "blocked") {
        toast.error(t("فيه حركات لسه ما اتبعتتش — ابعتها الأول، وبعدين نسخة الجهاز هتتحدّث"));
      }
      if (outcome === "cleared") {
        // النسخة القديمة اتشالت: كل قايمة تتقرا تاني، والشاشات تقول «لسه مش محمّلة» بدل أرقام قديمة.
        await qc.invalidateQueries();
        toast(t("النسخة اللي على الجهاز اتحدّثت لصلاحية دورك الحالي"));
      }
    } catch {
      // أوفلاين قبل أول قراءة للفريق: الفلتر بيشتغل بالعلامة اللي على الجهاز، والمسح بيتأجل.
    }
  }, [qc, user?.id, t]);

  useEffect(() => {
    void applyRoleScope();
  }, [applyRoleScope]);

  /**
   * فاتورة مستنية وصلت السيرفر: الدالة في القاعدة بتكون عملت عميلها الجديد من الاسم.
   *
   * القوايم (العملاء/الموردين) محفوظة على الجهاز، فلازم تتقرا تاني وإلا العميل بيفضل غايب عن
   * «العملاء» لحد ما الـstaleTime يخلص — واللي شافه مينا: كتب عميل، فتح العملاء، مش لاقيه
   * (15 ديسمبر 2026). المستمع هنا في الغلاف عشان يشتغل والشاشة اللي اتكتب منها الفاتورة اتقفلت.
   */
  useEffect(() => {
    const onLanded = () => {
      void qc.invalidateQueries({ queryKey: ["customers"] });
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
      void qc.invalidateQueries({ queryKey: ["party_balances"] });
      void qc.refetchQueries({ queryKey: ["customers"] });
      void qc.refetchQueries({ queryKey: ["suppliers"] });
    };
    // عميل أو صنف وصل السيرفر: الصف بيدخل الكاش على طول، فما بيختفيش من الشاشة ولا الرقم بيفضل
    // قديم لو إعادة القراءة اللي بعد الرفع فشلت. (٢٠ ديسمبر ٢٠٢٦)
    const onRowLanded = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        { op?: string; row?: { id?: string } } | undefined;
      const row = detail?.row;
      if (!row?.id) return;
      const keys = detail?.op === "product" ? ["products"] : ["customers", "suppliers"];
      for (const key of keys) {
        qc.setQueryData<Array<{ id?: string }>>([key], (rows) => {
          if (!Array.isArray(rows)) return rows;
          return rows.some((r) => r?.id === row.id)
            ? rows.map((r) => (r?.id === row.id ? { ...r, ...row } : r))
            : [row, ...rows];
        });
      }
    };
    window.addEventListener("oqueue-row-landed", onRowLanded);
    return () => {
      window.removeEventListener("oqueue-invoice-landed", onLanded);
      window.removeEventListener("oqueue-row-landed", onRowLanded);
    };
  }, [qc]);

  const router = useRouter();
  const { data: settings } = useQuery(settingsQuery());
  const signOut = useSignOut();
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  // **تعديل فاتورة مش متبعت مستند مستني الإرسال زي أي واحد**: كان بيتشال من العدّاد (باعتباره
  // «مش فاتورة جديدة») وما كانش بيتعدّ في «حركات» كمان، فكان بيختفي من الشريط خالص — ومينا
  // اتحرقت منه تعديلات (١٩ ديسمبر ٢٠٢٦). بقى ليه عدّاده وبيبان في نفس الشريط.
  const [pendingEdits, setPendingEdits] = useState(0);
  // Items, expenses, receipts and parties waiting on the device are not invoices, and saying
  // "١ فاتورة" for one of them reads like a sale the man never made.
  const [pendingMoves, setPendingMoves] = useState(0);
  // المستندات المرفوضة: الشريط بتاعها ثابت مش بيختفي (مينا، ١٧ ديسمبر — كان بيدوس بعد ما اختفى).
  const [refusedDocs, setRefusedDocs] = useState(0);
  /**
   * **رقم واحد للطابور** (٢٣ ديسمبر ٢٠٢٦): الكارت في الرئيسية كان بيعدّ **كل** الطابور، والبَانَر
   * كان بيعدّ **المرفوض** بس — فرقمين لنفس الحاجة على شاشتين، واللي بيقرا يفتكر إن في غلط.
   * البَانَر بقى بيعرض **إجمالي الطابور** زي الكارت بالحرف؛ مين مرفوض منهم تفصيل جوه النافذة.
   */
  const [pendingTotal, setPendingTotal] = useState(0);
  // الحساب المقفول: المسح بيحصل مرة واحدة، أو أول ما الطابور يفضى لو كان فيه شغل وقت القفل.
  const lockedWipe = useRef(false);
  const [showPendingWrites, setShowPendingWrites] = useState(false);
  /**
   * **الشريط الأحمر بيتقفل** (٢٣ ديسمبر ٢٠٢٦، مينا: «قاعد على كل الشاشات ومفيش طريقة تقفله»).
   * الدوس على الشريط بيفتح قايمة المستندات المعلقة (زي الأول)، وعلامة × بتخفيه لبقية الجلسة —
   * الشريط اللي مفيش منه مخرج بيغطّي شغل ويضايق من غير فايدة.
   */
  const [pendingBannerHidden, setPendingBannerHidden] = useState(false);
  // Each staleness notice says its piece once per change: two seconds, a fade, and gone.
  const offlineNotice = useTransientNotice(!online);
  const pendingNotice = useTransientNotice(pending > 0 || pendingMoves > 0 || pendingEdits > 0);
  /**
   * How far down the screen's own header reaches, so the notices float under it and never over
   * the title or the back arrow. A tap on back during those two seconds has to land on back.
   * Every screen puts a <header> at the top of the page, sticky or not, so one measurement
   * covers all of them; it is redone when the screen changes or the phone turns.
   */
  const unlockKey = `pin-unlocked:${user.id}`;
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  /**
   * **أول فتح** (٢٤ ديسمبر ٢٠٢٦): الاسم والرقم قبل أي حاجة تانية — قبل شاشة التعريف، لأن الاسم
   * بيروح على الورق. الاتنين على الجهاز بس، والشاشة بتقفل لوحدها بعد الحفظ.
   */
  const [showFirstOpen, setShowFirstOpen] = useState(false);
  /**
   * **التعريف مرة واحدة، وأول فتح مرة واحدة** (٢٤ ديسمبر ٢٠٢٦): «شافه مرة واحدة» معناها مرة واحدة
   * بالظبط — التسجيل بيحصل وقت **العرض**، فلو المستخدم قفل التطبيق قبل ما يدوس «تخطي» ما يرجعش
   * تاني. وأول فتح (الاسم والرقم) بيتعرض قبل شاشة التعريف لأن الاسم بيروح على الورق.
   */
  useEffect(() => {
    if (!onboardingDone()) {
      markOnboardingSeen();
      setShowOnboarding(true);
    } else {
      setShowOnboarding(false);
    }
    // **اتخطى = ما تتطلبش في نص الشغل** (٢٤ ديسمبر ٢٠٢٦): البيانات تتطلب في وقت مناسب بعدين.
    setShowFirstOpen(!firstOpenDone(user.id) && !firstOpenSkipped(user.id));
  }, [user.id]);
  // التنبيهات عائمة، فالمحتوى بياخد مسافة سفلية وقت ظهورها بدل ما تتغطى سطر منه.
  const lastActive = useRef(Date.now());
  const hasPin = !!settings?.app_pin_hash;
  const timeout = settings?.lock_timeout_minutes ?? -1;

  useEffect(() => {
    setUnlocked(sessionStorage.getItem(unlockKey) === "1");
  }, [unlockKey]);

  /**
   * الإشعار مرفوض؟ القايمة تفتح لوحدها أول ما البرنامج يفتح في اليوم — مرة واحدة بس، عشان الميزة
   * ما تبقاش وعد من غير تنفيذ. لو الإشعار شغال، الإشعار نفسه هو اللي بيوديه للقايمة.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    // دوس على إشعار التذكير والبرنامج شغال: المنبّه الأندرويدي بيبعت الحدث ده.
    const onReminder = () => {
      if (!window.location.pathname.startsWith("/reminders")) window.location.assign("/reminders");
    };
    window.addEventListener("reminder-open", onReminder);
    return () => window.removeEventListener("reminder-open", onReminder);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.pathname.startsWith("/reminders")) return;
    if (!shouldAutoOpen()) return;
    markAutoOpened();
    window.location.replace("/reminders");
  }, []);

  // A session the server has really dropped ends here, with the login screen and a reason. A session
  // that only lost its connection keeps the app exactly where it is, so nothing about being offline
  // can sign the rep out.
  useEffect(() => {
    let stopped = false;
    const check = () => {
      void verifySession().then((rejected) => {
        if (rejected && !stopped) window.location.replace("/auth?expired=1");
      });
    };
    check();
    window.addEventListener("online", check);
    return () => {
      stopped = true;
      window.removeEventListener("online", check);
    };
  }, []);

  // Where the ad banner belongs, and when it has to go. The strip is a native view under the page,
  // so the app tells it on every move: every screen carries it, the lock screen shows nothing at all,
  // and the keyboard or a dialog takes it away until they close.
  useEffect(() => {
    // نفس شرط القفل: شاشة القفل ما عليها إعلان، وحتى قبل ما نعرف حالة الفتح (null) المحتوى مش ظاهر.
    setBannerScreen(hasPin && unlocked !== true ? "" : pathname);
  }, [pathname, unlocked, hasPin]);

  // سياسة الإعلانات مع **كل تغيير** في الترخيص، مش عند الفتح بس: نفس شرط الترخيص بيوصل للـnative،
  // فإعلان فتح التطبيق ما يظهرش على جهاز الترخيص فيه شغال. قبل كده كانت بتتنادى مرة واحدة عند
  // الفتح، فاللي بيدفع وهو جوه البرنامج كان لازم يقفل التطبيق ويفتحه عشان الإعلان يختفي — وده
  // بالظبط اللي بيدفع عشانه (١٨ ديسمبر ٢٠٢٦). `subscribeLicense` بتنادي عند الحفظ والمسح
  // والاسترجاع، فالاتجاهين متغطيين.
  useEffect(() => {
    applyAdsPolicy();
    return subscribeLicense(() => applyAdsPolicy());
  }, []);

  // الطباعة نافذة نظام فوق التطبيق: الشريط يختفي وهي مفتوحة ويرجع بعدها.
  useEffect(() => {
    const hide = () => setBannerBlocked(true);
    const back = () => setBannerBlocked(false);
    window.addEventListener("beforeprint", hide);
    window.addEventListener("afterprint", back);
    return () => {
      window.removeEventListener("beforeprint", hide);
      window.removeEventListener("afterprint", back);
    };
  }, []);

  useEffect(() => {
    // A dialog over the list, or the keyboard for a field, takes the bottom of the screen. The banner
    // cannot slide away from a keyboard, so it leaves until the dialog closes and the field is done.
    const TEXT_FIELDS = new Set([
      "text",
      "search",
      "number",
      "tel",
      "email",
      "password",
      "url",
      "date",
      "datetime-local",
      "month",
      "time",
      "week",
    ]);
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || !el.tagName) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName.toLowerCase();
      if (tag === "textarea" || tag === "select") return true;
      return (
        tag === "input" && TEXT_FIELDS.has(((el as HTMLInputElement).type || "text").toLowerCase())
      );
    };
    const dialogOpen = () =>
      document.querySelector(
        '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
      ) !== null;
    // A timer, not a frame: the frame callback stops coming while the app is in the background or the
    // screen is off, and a pending frame would then freeze the banner on whatever it was showing.
    let timer: number | undefined;
    const sync = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        setBannerBlocked(typing() || dialogOpen());
      }, 60);
    };
    // Capture, so a component that stops the event on its way up cannot hide the keyboard rule.
    document.addEventListener("focusin", sync, true);
    document.addEventListener("focusout", sync, true);
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    sync();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("focusin", sync, true);
      document.removeEventListener("focusout", sync, true);
      observer.disconnect();
      setBannerBlocked(false);
      setBannerScreen("");
    };
  }, []);

  // Keep the offline mirror of the app's lists up to date.
  useEffect(() => persistOfflineCache(qc, user.id), [qc, user.id]);

  // A cost sweep that could not finish last time (the app closed, or the server did not answer)
  // carries on here by itself, in small rounds. He is never asked to save the cost again.
  useEffect(() => {
    resumeCostBackfillIfPending(qc);
  }, [qc]);

  /**
   * **بنود الفواتير ما بتتحمّلش مع الفتح** (٢٨ ديسمبر ٢٠٢٦، قياس الذاكرة: ١٠٧٬٦٢٨ كائن سطر =
   * ٣٦٫٢٤ ميجا + ١٫١٤ مليون نص على الرئيسية).
   *
   * كان فيه هنا خطوة بتقرا **كل** سطور الفواتير في كاش الاستعلامات مع كل فتح، على كل شاشة،
   * وسببها المكتوب: «عشان النسخة الاحتياطية اللي بتتعمل في الشارع تحمل الورق كله». النسخة
   * الاحتياطية مابتعتمدش على الخطوة دي: بتبني من التخزين (`readOfflineEntry("invoice_items")`،
   * `readLinesMirror`، `savedRowsRaw`)، والبنود بتتنزّل مرة واحدة وتكمّل من حيث وقفت بالعلامة
   * `items-coverage` في `backup.ts`. يعني الخطوة كانت بتشتري ٣٦ ميجا في الرام مقابل لا حاجة.
   *
   * اللي محتاج البنود بيطلبها بنفسه: شاشة الفاتورة، التقارير التفصيلية، النسخة الاحتياطية.
   */
  // (لو التحميل رجع يوم، يرجع بقياس ذاكرة قبله وبعده في نفس الشوط.)

  /**
   * **بنود الفواتير المستوردة: تعبئة مرة واحدة، بعد ما الشاشة ترسم** (٢٤ ديسمبر ٢٠٢٦).
   *
   * جهاز مينا فيه ٩٠٠٠ فاتورة مستوردة بتفتح فاضية. الملف بيوصل مع البناء (١ ميجا مضغوط)، وبيتطبّق
   * هنا في الخلفية — **مش في مسار الفتح**، فالشاشة ما بتستناهش. المرة الجاية لو البرنامج اتقفل في
   * النص، الدالة بتكمّل من غير ما تكرر اللي اتكتب.
   */
  useEffect(() => {
    enqueueStartupStep({
      name: "ترقيم السندات القديمة",
      run: async () => {
        const r = await numberExistingReceipts();
        if (r && r.assigned > 0) void qc.invalidateQueries({ queryKey: ["payments"] });
      },
    });
    enqueueStartupStep({
      name: "بنود الفواتير المستوردة",
      run: async () => {
        const report = await applyImportedLinesOnce();
        if (report && report.rows > 0) void qc.invalidateQueries({ queryKey: ["invoice_items"] });
      },
    });
    /**
     * **تعمير بنود ٢٥٨ فاتورة مستوردة كان الاستيراد سايبها فاضية** (٢٨ ديسمبر ٢٠٢٦، مينا وافق على
     * الخطة: ٣٤١ بند · ١٤٥٬٣٦٤٫٥٠ جنيه). بنود بس: مفيش لمسة على إجمالي ولا مدفوع ولا رصيد ولا مخزون.
     * مرة واحدة بعلامة، ولو اتقطع يكمّل. التفاصيل في `lib/invoice-lines-fill.ts`.
     */
    enqueueStartupStep({
      name: "بنود الفواتير القديمة الناقصة",
      run: async () => {
        const report = await startInvoiceLinesFill();
        if (report && report.rows > 0) {
          void qc.invalidateQueries({ queryKey: ["invoice_items"] });
          void qc.invalidateQueries({ queryKey: ["invoice"] });
        }
      },
    });
    /**
     * **كل فاتورة على الجهاز لها صف مستند** (٢٩ ديسمبر ٢٠٢٦، مينا وافق ١٢:٢٣ ص: «عاوز المستندات
     * تطلع كاملة»): ٣٧٦ فاتورة على نسخته مالهاش `invoice:<id>` (كلهم مالهاش بنود)، فواحدة زي
     * `L-CR-16729` فتحت صفحة فاضية تمامًا. الصف بيتكتب هنا — ببنوده لو موجودة في مرآة البنود، أو
     * رأس بس — فالشاشة تفتح وتقول الحقيقة. **يضيف الناقص بس**: أي فاتورة لها مستند ما تتلمسش،
     * ومفيش بند بيتمسح، ومفيش رقم بيتغيّر. مرة واحدة بعلامة، ومقسومة على دفعات.
     */
    /**
     * **ترحيل سجل حركات المخزون قبل أي حفظ** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد: الترحيل الأول وبعده
     * التوصيل). الافتتاحي = الرقم المخزّن الحالي، والتسوية = سالب مجموع الحركات، فالمجموع بعد
     * الترحيل يساوي المخزّن لكل صنف. مفيش رقم معروض بيتغيّر، والحركات بتتضاف على السجل الموجود.
     */
    enqueueStartupStep({
      name: "ترحيل سجل حركات المخزون",
      run: async () => {
        await runStockLedgerMigration(user.id).catch(() => undefined);
      },
    });
    /**
     * **الترميم الشامل اتوقف** (٢٩ ديسمبر ٢٠٢٦). كان بيعيد بناء بنود **٢١٬٥٠٨ فاتورة** في الخلفية:
     * قياس مراجع السرعة ١٢٣ فاتورة في ~٣٥ ثانية (٣٫٥/ثانية) ⇒ **~١٫٧ ساعة** من الكتابة، والذاكرة
     * ٧١٣ ميجا في اللحظة دي. ده سبب التجميد اللي بيشكوه، وهو أول مشتبه في الـ٦٦ فاتورة اللي طلعت
     * بلا بنود (يكتب نسخة فوق السليمة).
     *
     * القاعدة دلوقتي: الترميم **للفاتورة اللي بتتفتح بس**، وعند الطلب (`ensureInvoiceDocument` في
     * مسار الفتح). مفيش مسار بيلف على كل الفواتير.
     */
    void startInvoiceDocRepair;
  }, [qc]);

  // Keep a year of invoice lines on the device, so the reports, the profits and the uncosted screen
  // open with no connection inside the periods he actually reports on. Once a day, a few seconds
  // after the app is usable.
  useEffect(() => {
    // Coming back online is the best moment to fill it, before the next trip out of coverage.
    const onOnline = () => {
      void warmLinesMirror(user.id).catch(() => undefined);
    };
    window.addEventListener("online", onOnline);
    if (navigator.onLine) {
      enqueueStartupStep({ name: "مرايا بنود الفواتير", run: () => warmLinesMirror(user.id) });
    }
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [user.id]);

  // First login on this phone: fetch every list once, so a trip out of coverage is not the moment
  // he finds out the app only held the screens he happened to open. Once per account, then only
  // when he asks for it from the home card.
  //
  // The lists are the data; the screens are the code, and each route is its own hashed file. The
  // second step puts every screen's code on the phone, once per build, so a screen he has never
  // opened still works with no signal. It runs after the warm-up so two downloads never compete for
  // the same weak link.
  useEffect(() => {
    enqueueStartupStep({
      name: "تسخين القوايم وكود الشاشات",
      run: async () => {
        // Asked on every open, not only on the first: a run that was cut off by a bad link comes
        // back by itself instead of leaving the lists off the phone until he presses something.
        scheduleWarmUp(qc, user.id);
        if (navigator.onLine) await preloadRouteChunks(router);
      },
    });
    // An app kept open in the background is opened again without remounting this screen, and that
    // is the moment he is about to walk out of coverage.
    /**
     * **الرجوع من الخلفية رخيص** (٢٢ ديسمبر ٢٠٢٦، مينا: «خرجت للشات ورجعت في أقل من دقيقة، اتجمد على
     * طول»). كان كل رجوع بيبدأ دورة تسخين جديدة (قراءات + نداءات) فوق الشاشة اللي لسه بترسم —
     * والتنزيل أصلًا شغال من أول ما البرنامج فتح. الرجوع ما بيعملش حاجة: الشاشات بتقرا من الذاكرة،
     * والتنزيل بيكمّل على حاله.
     */
    const onVisible = () => {
      // مفيش نداء شبكة ولا تسخين هنا: الرجوع بيعيد الرسم من اللي في الذاكرة.
      if (document.visibilityState === "visible") return;
    };
    document.addEventListener("visibilitychange", onVisible);
    // القايمة نزلت في الخلفية: الشاشات تقراها من غير ما حد يدوس حاجة.
    const onInvoices = () => {
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      refreshBalancesNow(qc);
    };
    window.addEventListener("invoices-downloaded", onInvoices);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("invoices-downloaded", onInvoices);
    };
  }, [qc, router, user.id]);

  /**
   * **قاعدة الجهاز آخر خطوة** (٢٧ ديسمبر ٢٠٢٦): بناء القاعدة بيقرا النسخة كلها (١٠٬٨٠٥ فاتورة و٥٤٬١٠٧
   * بند) ومرة واحدة بعد كل تحديث — أتقل خطوة في الفتح، فمش بتشتغل غير لما الطابور يفضى.
   */
  useEffect(() => {
    enqueueStartupStep({ name: "قاعدة الجهاز", run: () => startLocalDbMigration(user.id) });
  }, [user.id]);

  /**
   * **ترحيل الطابور المحلي لقاعدة الجهاز** (٢٤ ديسمبر ٢٠٢٦، قرار المنسّق): الأصناف والعملاء
   * والطلبيات وعروض الأسعار كانت بتفضل في `owrites-v1` للأبد (`runWritePass` بيتخطّى كل صف `local`
   * — `write-queue.ts:1045`)، فالبرنامج كان عنده مصدرين للبيانات. المرحلة ١ بتنقل الأربعة لقاعدة
   * الجهاز وتشيلهم من الطابور، والمرايا تبقى المصدر الوحيد. المرحلة ٢ (فلوس ومخزون) لسه على مسارها.
   *
   * مرة واحدة لكل جلسة، وفي الوضع المحلي بس: مع المزامنة الصفوف ليها مسار سيرفر، والترحيل هيسرقها.
   */
  useEffect(() => {
    if (!isLocalOnly()) return;
    // **مقفول افتراضيًا** (٢٤ ديسمبر ٢٠٢٦): الترحيل بيمسح من الطابور ويكتب في قاعدة الجهاز، فمش
    // بيتشغّل غير لما الفلاج يتفتح صريح في بناء الويب. الـAPK مقفول دايمًا (شوف `queue-migrate.ts`).
    if (!queueMigrationEnabled()) return;
    let alive = true;
    void (async () => {
      const r = await migrateLocalQueueToDevice(user.id).catch(() => null);
      if (!alive || !r || r.applied === 0) return;
      for (const key of [
        "products",
        "customers",
        "suppliers",
        "orders",
        "quotations",
        "party_balances",
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      if (r.failed.length > 0) {
        logBoundaryError(new Error(`queue-migrate: ${r.failed.length} failed`), "queue-migrate");
      }
    })();
    return () => {
      alive = false;
    };
  }, [qc, user.id]);

  useEffect(() => {
    // Edits to existing invoices are not invoices waiting to be sent, so the banner counts creates only.
    /**
     * **العدّادات بتتخطى المحلي** (٢٠ ديسمبر ٢٠٢٦): في الشركة اللي فيها مستخدم واحد كل فاتورة بتفضل
     * في الطابور (مش هتتبعت)، فعدّها كان بيخلّي «مستندات لسه ما اتبعتتش» و«شامل N مستند» يطلعوا
     * طول اليوم على شغل محفوظ تمامًا. الصفوف المحلية على الجهاز وفي النسخة الاحتياطية — بس مش
     * «مستنية إرسال».
     */
    const waitingInvoices = () =>
      readQueue(user.id).filter((q) => q.kind !== "update" && !q.local).length;
    const waitingEdits = () =>
      readQueue(user.id).filter((q) => q.kind === "update" && !q.local).length;
    const waitingMoves = () => readWrites(user.id).filter((w) => !w.local).length;
    // كل فاتورة في الطابور عليها نص خطأ = لسه محتاجة تدخل منه، والشريط بيفضل ظاهر طول ما هي موجودة.
    const refused = () =>
      readQueue(user.id).filter((q) => !q.local && (q.stuck || q.lastError)).length +
      readWrites(user.id).filter((w) => !w.local && !!w.lastError).length;
    const count = () => {
      setPending(waitingInvoices());
      setPendingEdits(waitingEdits());
      setPendingMoves(waitingMoves());
      setRefusedDocs(refused());
      setPendingTotal(countPendingDocuments(readQueue(user.id), readWrites(user.id)));
      // **الطابور فضى**: النسخة اللي مستنية مسح بتتمسح فورًا، من غير ما تستنى فتحة تانية
      // (قرار المنسّق، ٢٠ ديسمبر ٢٠٢٦).
      if (readQueue(user.id).length === 0 && readWrites(user.id).length === 0) {
        if (scopeWipePending(user.id)) void applyRoleScope();
        if (accountLocked && !lockedWipe.current) {
          lockedWipe.current = true;
          clearOfflineMirror(user.id);
          forgetPermissionCache(user.id);
        }
      }
    };
    let flushing = false;
    const flush = async () => {
      if (
        !navigator.onLine ||
        (readQueue(user.id).length === 0 && readWrites(user.id).length === 0)
      )
        return;
      // One pass at a time. A second pass running beside the first is how a delete and an edit of
      // the same invoice reach the server in the wrong order; whatever arrives while a pass runs is
      // asked for again by the scheduler, after this one finishes (P56).
      // Each entry carries its own deadline, so a hung request cannot hold the queue either.
      if (flushing) return;
      flushing = true;
      const before = readQueue(user.id);
      // The invoice each queued entry turned into, so the order it came from can be marked invoiced.
      const savedByLocalId = new Map<string, string>();
      // تفصيل طرق الدفع اللي ما اترفعش: الفاتورة بتروح للسيرفر، والتفصيل لوحده بيفشل. كان بيتبلع
      // بصمت، فالسند يبان ناقص التفصيل ومحدش يعرف (P71).
      const splitFailed = new Set<string>();
      // A voucher is written on the device first and reaches the server a moment later, so the
      // read that follows the tap is answered before the row is there.
      let moneyLanded = false;
      try {
        const r = await flushQueue(
          user.id,
          (inv, items, localId, payment) =>
            saveInvoiceOnce(inv, items, localId, payment).then(async (saved) => {
              savedByLocalId.set(localId, saved.id);
              // The breakdown rides in the payload, which save_invoice ignores, so it is written here
              // on the row that came back: a parked invoice lands with its methods too.
              try {
                await savePaidParts(saved.id, inv.paid_parts ?? null);
              } catch {
                /* the invoice is in; a missing breakdown must not hold the queue entry */
                splitFailed.add(saved.id);
              }
              // The invoice the server made from this entry is kept on the device, so it opens with
              // no connection even though it is newer than the saved lines.
              await adoptSavedInvoice(qc, user.id, saved, items).catch((e) =>
                logBoundaryError(e, "adoptSavedInvoice"),
              );
              // والقوايم المحفوظة على الجهاز: `adoptSavedInvoice` بتكتب نسخة الفاتورة لوحدها، والقايمة
              // المحفوظة كانت تفضل من غيرها، فأول إعادة فتح أوفلاين الفاتورة تغيب عن القايمة وهي متحفوظة
              // (٢٠ ديسمبر ٢٠٢٦). **قبل** ما سطر الطابور يتمسح، زي السند والصف.
              await rememberLocalInvoice(user.id, saved).catch((e) =>
                logBoundaryError(e, "rememberLocalInvoice"),
              );
              // الفاتورة اللي كانت في الطابور بقت على السيرفر: الأرصدة تتقرأ تاني قبل ما حد يفتح شاشة.
              refreshBalancesNow(qc);
              return saved;
            }),
          undefined,
          // A voucher carries the id it was made with on the phone, so the same payment sent again
          // after a lost answer is refused as a duplicate. That is the money already being in: the
          // row is brought to the figures being sent instead of a second one being added or a real
          // payment being reported as a failure.
          async (p) => {
            // The voucher is written down on the device the moment the server answers, and only
            // then does the pending entry that carried it go. A phone that loses the signal in
            // that moment had a receipt it had just taken disappear from it, because the entry was
            // cleared and the list on the device had not been read since.
            let landed: Payment | undefined;
            try {
              landed = await savePayment(p);
            } catch (e) {
              if (!p.id || !alreadyRecorded(e)) throw e;
              await updatePayment(p.id, {
                amount: p.amount,
                notes: p.notes ?? null,
                method: p.method ?? null,
                reference: p.reference ?? null,
              });
              landed = { ...(p as unknown as Payment) };
            }
            moneyLanded = true;
            if (landed?.id) {
              const row = landed;
              qc.setQueryData<Payment[]>(["payments"], (rows) => [
                row,
                ...(rows ?? []).filter((x) => x.id !== row.id),
              ]);
              void writeOfflineEntry(user.id, "payments", {
                data: qc.getQueryData(["payments"]),
                savedAt: Date.now(),
              }).catch((e) => logBoundaryError(e, "payments copy"));
            }
          },
          (id, inv, items, paidParts, expected) =>
            updateInvoice(id, inv, items, expected).then(async (saved) => {
              // The edit moved what was paid: the split of methods moves with it, on the row that
              // was just updated. A failure costs the split, never the edit.
              if (paidParts !== undefined) {
                try {
                  await savePaidParts(id, paidParts);
                } catch {
                  /* the edit is in; the split is tried again only by the next edit */
                  splitFailed.add(id);
                }
              }
              // The row the server returned goes to the screen and to the copy on the device at
              // once, before anything refetches: the edit is in, so no screen may keep showing the
              // value it had before it.
              await adoptSavedInvoice(qc, user.id, saved, items);
              // التعديل كمان: القايمة المحفوظة تتكتب بالصف اللي رجع، مش بس نسخة الفاتورة.
              await rememberLocalInvoice(user.id, saved).catch((e) =>
                logBoundaryError(e, "rememberLocalInvoice edit"),
              );
              return saved;
            }),
          // A number the server refuses — used by a server-side save, outside the block, or invalid —
          // is replaced from the device's own block and the invoice goes again in the same pass. Only
          // when the block is spent is another one reserved, and only when that fails does it stop.
          {
            next: (inv) => {
              const me = (
                qc.getQueryData(teamQuery().queryKey) as
                  { me?: { rep_code?: string | null } } | undefined
              )?.me;
              return takeInvoiceNumber(user.id, inv.invoice_type, me?.rep_code ?? null);
            },
            reserve: async () => {
              const block = await reserveInvoiceNumbers(RESERVE_STEP);
              if (block) addBlock(user.id, block.first, block.last);
            },
          },
        );
        if (moneyLanded) refreshAfterMoneyChange(qc);
        if (splitFailed.size > 0) {
          // مش بنقول «اتحفظت» وخلاص: التفصيل ناقص، واللي بيقراه بعد كده لازم يعرف.
          toast.warning(
            t("{n} فاتورة اتحفظت من غير تفصيل طرق الدفع — لو عدّلتها وحفظت تاني هيتحاول", {
              n: String(splitFailed.size),
            }),
          );
        }
        if (r.sent === 1 && savedByLocalId.size === 1) {
          // The invoice he just made reached the server: one tap opens it to print or share.
          const savedId = [...savedByLocalId.values()][0]!;
          toast.success(t("اتبعتت الفاتورة"), {
            duration: 15_000,
            action: {
              label: t("فتح الفاتورة"),
              onClick: () =>
                void router.navigate({
                  to: "/invoice/$id",
                  params: { id: savedId },
                  replace: true,
                }),
            },
          });
        } else if (r.sent > 0) {
          toast.success(t("تم إرسال {n} فاتورة محفوظة بدون اتصال", { n: r.sent }));
        }
        // A queued sale invoice is a visit too, dated the day it was made, not the day it was sent.
        // Sent after the fact and not awaited: flushing invoices must not wait on visit writes.
        const still = new Set(readQueue(user.id).map((q) => q.localId));
        const pendingVisits = before.filter(
          (q) => !still.has(q.localId) && (q.kind ?? "create") === "create",
        );
        if (pendingVisits.length > 0) {
          void Promise.allSettled(
            pendingVisits.map((q) => recordVisitForInvoice(q.invoice, new Date(q.createdAt))),
          ).then((results) => {
            if (results.some((r) => r.status === "fulfilled" && r.value))
              void qc.invalidateQueries({ queryKey: ["visits"] });
          });
        }
        // An order invoiced with no signal is done now that its invoice landed: without this the
        // order kept its «حوّلها لفاتورة» button and a second tap invoiced the same sale twice.
        const sentOrders = before.filter((q) => q.orderId && savedByLocalId.has(q.localId));
        if (sentOrders.length > 0) {
          void Promise.allSettled(
            sentOrders.map((q) =>
              markOrderInvoiced(q.orderId as string, savedByLocalId.get(q.localId) as string),
            ),
          ).then((results) => {
            if (results.some((x) => x.status === "fulfilled"))
              void qc.invalidateQueries({ queryKey: ["orders"] });
          });
        }
        const sentQuotes = before.filter((q) => q.quotationId && savedByLocalId.has(q.localId));
        if (sentQuotes.length > 0) {
          void Promise.allSettled(
            sentQuotes.map((q) =>
              markQuotationInvoiced(
                q.quotationId as string,
                savedByLocalId.get(q.localId) as string,
              ),
            ),
          ).then((results) => {
            if (results.some((x) => x.status === "fulfilled"))
              void qc.invalidateQueries({ queryKey: ["quotations"] });
          });
        }
        if (r.updated > 0) {
          toast.success(t("تم حفظ تعديل {n} فاتورة على السيرفر", { n: r.updated }));
        }
        // P56: the figures the server owns, and only those. This used to be `invalidateQueries()`
        // with no keys, which pulled every list back — the whole invoice history for one sale —
        // while he was standing in the shop. The saved rows themselves are already on the screens
        // and on the device copy (rememberInvoice/adoptSavedInvoice), so the history is not re-read.
        if (r.sent > 0 || r.updated > 0) refreshAfterInvoiceChange(qc);
        // تعديل اترفض رفضًا مستحيل ينجح خلال الدورة دي: يتشال دلوقتي مش بعد إعادة تشغيل.
        sweep();
        // The queue is background work: waiting for the network, or a refusal it is still retrying,
        // is not news he should get in his face while he is selling. Only an invoice that has
        // stopped trying and needs him speaks, once, and its reason is written on the invoice.
        // الشريط ده كان شكله زرار ومش بيفتح حاجة (مينا، ١٧ ديسمبر): بقى فيه زرار «افتح» بيفتح
        // قايمة المستندات المعلّقة بالسبب الخام من السيرفر وزرار محاولة لكل واحد.
        // مفيش toast هنا: التنبيه العابر اختفى قبل ما مينا يدوس عليه (الـGitHub agent قاسه:
        // ظاهر عند ٠٫٤ ثانية ومختفي عند ٣٫٤). المستند المرفوض شريطه ثابت تحت في نفس الصفحة.
        // Receipts, expenses, advances, quotations, products and parties that waited on the device.
        // A cost saved on an existing item makes its old cost-less lines costed too; that used to start
        // when the save came back, and now that saves are queued it starts when the queue has sent it.
        const costEdited = readWrites(user.id).some(
          (x) =>
            x.op === "product" &&
            !!x.args.id &&
            Number((x.args.payload as { cost_price?: number }).cost_price) > 0,
        );
        // اللي في الطابور قبل الدورة: بنعرف بيه إيه اللي اتبعت فعلًا (سند مثلًا) عشان الأرصدة تتقرا تاني.
        const beforeWrites = readWrites(user.id);
        const w = await flushWrites(user.id);
        if (w.sent > 0 && costEdited) void startCostBackfill(qc);
        if (w.sent > 0) {
          toast.success(t("اتبعتت {n} حركة", { n: w.sent }));
          // سند قبض/صرف وصل السيرفر: الأرصدة اللي على الشاشات جاية من السيرفر (party_balances)، ولازم
          // تتقرا تاني **وتتعلّم إن نسختها على الجهاز قديمة** — من غير كده إعادة فتح البرنامج بتحمّل
          // نسخة الأرصدة اللي قبل السند، والرقم يرجع زي ما كان (بلاغ مينا، ١٨ ديسمبر).
          const stillQueued = new Set(readWrites(user.id).map((x) => x.qid));
          const landedOps = beforeWrites.filter((x) => !stillQueued.has(x.qid)).map((x) => x.op);
          if (
            landedOps.some(
              (op) =>
                op === "payment" ||
                op === "payment_update" ||
                op === "cheque_collect" ||
                op === "cheque_return",
            )
          ) {
            refreshAfterMoneyChange(qc);
          }
          // ...and the lists those writes belong to: the voucher list, the items, the parties, the
          // stock. Not the invoice history (P56) — one expense does not change it.
          refreshLandedWrites(qc, landedOps);
        }
        // A sync that reached the server proves the link is real: the lists still missing from the
        // phone are downloaded now, not on the next start.
        if (r.sent > 0 || r.updated > 0 || w.sent > 0) scheduleWarmUp(qc, user.id);
        // A refusal or a lost connection both stay on the device and are tried again; nothing is
        // dropped. Same rule as the invoices: a send still trying is not news, so only a movement
        // that has failed over and over speaks, and it says why.
        const stuckWrites = readWrites(user.id).filter((x) => x.attempts >= 5);
        if (stuckWrites.length > 0) {
          /**
           * **التوست بيقول الحالة بالعربي وبس** (٢٣ ديسمبر ٢٠٢٦): كان «{n} حركة مش بتوصل — {why}»
           * و`why` هو نص السيرفر الخام، فمينا شاف في كل شاشة:
           * «6 حركة مش بتوصل ومحتاجة تدخل منك — The project's backend is paused or unreachable».
           * التفاصيل مكانها الكونسول؛ اللي على الشاشة سطر واحد مفهوم.
           */
          console.warn(
            "[stuck-writes]",
            stuckWrites.length,
            String(stuckWrites[0]?.lastError ?? "").slice(0, 200),
          );
          toast.error(
            t("{n} مش بتوصل — السيرفر مش متاح", {
              n: arabicCount(stuckWrites.length, "حركة", "حركتين", "حركات"),
            }),
          );
        }
      } finally {
        flushing = false;
        count();
      }
    };
    /**
     * P56: the one place a sync cycle is asked for.
     *
     * Every queued change used to call `update()` — a warm-up, a number reservation and a full pass
     * over both queues, then a read of every list. One voucher put a download behind it. A burst of
     * changes is one cycle now, started in an idle slot, and never while the app is in the background
     * or the phone is offline.
     */
    const scheduler = createSyncScheduler({ run: () => flush() });
    const update = () => {
      setOnline(navigator.onLine);
      // Opening the app and the network coming back: the lists still missing from the phone are
      // fetched, and the numbers for the next invoices are reserved — once, not on every save.
      scheduleWarmUp(qc, user.id);
      const me = (
        qc.getQueryData(teamQuery().queryKey) as { me?: { rep_code?: string | null } } | undefined
      )?.me;
      void ensureNumbers(user.id, reserveInvoiceNumbers, me?.rep_code);
      // The link just came back: the queue goes now, not after the quiet window.
      scheduler.request({ urgent: true });
    };
    /**
     * التعديلات اللي السيرفر رفضها رفضًا مستحيل ينجح بتتشال لوحدها — مينا (١٧ ديسمبر): «أنا مش هعمل
     * أي حاجة من عندي عشان تظبط لي الموضوع ده». الحالة الوحيدة: تحويل نوع فاتورة محفوظة، والسيرفر
     * بيرفضه قبل أي كتابة، فالفاتورة الأصلية ما اتلمستش. إشعار واحد هادي، مش واحد لكل تعديل.
     */
    const sweep = () => {
      /**
       * **الترحيل قبل الكنس** (٢٠ ديسمبر ٢٠٢٦): صفوف التعديل القديمة اللي ليها صف إنشاء على الجهاز
       * بتتطوى فيه الأول — وإلا الكنس كان بيمسحها (متصنّفة «مستحيلة») وتعديلاته تختفي في السكوت.
       */
      /**
       * **الترحيل ما ينفعش يوقّع البرنامج** (٢٠ ديسمبر ٢٠٢٦): ده بيشتغل على طابور حقيقي أول ما البرنامج
       * يفتح، وأي رمي جواه كان بيموت الشاشة قبل ما ترسم. لو فشل: ما بنطويش، وما بنكنسش كمان (عشان
       * ما نمسحش صفوف الترحيل كان هينقذها)، والبرنامج بيكمّل زي قبل الترحيل.
       */
      try {
        foldQueuedUpdatesIntoCreations(user.id);
      } catch {
        return;
      }
      const done = sweepImpossibleEdits(user.id);
      if (done.removed === 0) return;
      toast.success(
        t("اتشال {n} تعديل مش ممكن يتحفظ (تحويل نوع فاتورة محفوظة) — فواتيرك زي ما هي.", {
          n: String(done.removed),
        }),
      );
      count();
      void qc.invalidateQueries({ queryKey: ["invoices"] });
    };
    update();
    count();
    sweep();
    // سندات لسه في الطابور من نسخة قديمة: بتتحول صفوف محلية مرة واحدة. بتضيف بس — ما بتمسحش entry،
    // فالتحويل لو وقع في النص ما بيضيّعش حاجة.
    void migrateQueuedPayments(user.id, pendingAsPayments(readWrites(user.id))).catch(
      () => undefined,
    );
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("oqueue-change", count);
    // A save just parked an invoice: a cycle is asked for, and a burst of saves becomes one cycle.
    window.addEventListener("oqueue-flush", () => scheduler.request());
    // أي مكان في البرنامج يقدر يفتح قايمة اللي ما اترفعش (زرار «شامل N مستند» على الرئيسية).
    const openPending = () => setShowPendingWrites(true);
    window.addEventListener("open-pending-writes", openPending);
    // The phone does not always announce that the network is back (a WebView can miss it), so the
    // queue is also tried on a beat while anything is waiting, and whenever the app returns.
    // The beat is short because the queue itself decides when an entry is due: a refused entry waits
    // its own backoff, so a pass over nothing costs a read of the device list and no request. A long
    // beat was how an edit that had been refused stayed on the phone while the shop kept selling.
    const retry = setInterval(() => {
      if (navigator.onLine && (readQueue(user.id).length > 0 || readWrites(user.id).length > 0))
        scheduler.request();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      // A cycle held while the app was in the background starts now, and a queue that is waiting
      // gets its chance the moment he is back — as before, through the same single gate.
      // مش «urgent»: الطابور بيدور بدورته، والرجوع مش سبب لنداء شبكة فوري على الشاشة.
      scheduler.onVisible();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(retry);
      scheduler.stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("oqueue-change", count);
      window.removeEventListener("oqueue-flush", update);
      window.removeEventListener("open-pending-writes", openPending);
    };
  }, [qc, user.id, applyRoleScope, accountLocked]);

  // Settings saved with no connection are sent the moment there is one, and their values stay on
  // screen until then instead of being replaced by the server's older copy.
  useEffect(() => {
    const pending = readPendingSettings(user.id);
    if (pending)
      qc.setQueryData<AppSettings>(settingsQuery().queryKey, (old) =>
        old ? { ...old, ...pending } : old,
      );
    const run = () => {
      void flushSettings(user.id).then((done) => {
        if (done) void qc.invalidateQueries({ queryKey: ["settings"] });
      });
    };
    run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, [qc, user.id]);

  // The account's saved language wins over the device's last choice.
  useEffect(() => {
    if (settings?.language && isLang(settings.language) && settings.language !== getLang())
      void setLang(settings.language);
  }, [settings?.language]);

  useEffect(() => {
    if (!hasPin) return undefined;
    const lock = () => {
      sessionStorage.removeItem(unlockKey);
      setUnlocked(false);
    };
    const touch = () => {
      lastActive.current = Date.now();
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        touch();
        return;
      }
      if (shouldAutoLock(timeout, Date.now() - lastActive.current)) lock();
      touch();
    };
    const tick = setInterval(() => {
      if (timeout > 0 && shouldAutoLock(timeout, Date.now() - lastActive.current)) lock();
    }, 15_000);
    window.addEventListener(LOCK_EVENT, lock);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      window.removeEventListener(LOCK_EVENT, lock);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hasPin, timeout, unlockKey]);

  /**
   * الحساب المقفول: نسخة الجهاز بتتمسح مرة واحدة لما نعرف إنه مقفول.
   *
   * القفل معناه «مفيش بيانات على جهازه»، والنسخة اللي كانت نازلة قبل القفل بتفضل تقرا أوفلاين لو
   * سبناها. البيانات نفسها على السيرفر مكانها، وأول ما يتفتح بتنزل تاني.
   */
  /**
   * علامة «أول رسم» مرة واحدة لكل فتح: اللحظة اللي مينا بيشوف فيها الشاشة، مش نهاية `beforeLoad`.
   */
  useEffect(() => {
    markFirstPaint();
  }, []);

  useEffect(() => {
    if (!accountLocked || !user?.id) return;
    // **الحساب المقفول ما يمسحش شغل لسه ما اتبعتش** (قرار المنسّق، ٢٠ ديسمبر ٢٠٢٦): بنقوله يبعته
    // الأول، والمسح بيحصل أول ما الطابور يفضى.
    if (readQueue(user.id).length > 0 || readWrites(user.id).length > 0) {
      toast.error(t("فيه حركات لسه ما اتبعتتش — ابعتها الأول"));
      return;
    }
    clearOfflineMirror(user.id);
    forgetPermissionCache(user.id);
    forgetRoleOnDevice();
  }, [accountLocked, user?.id]);

  const showTabs = !NO_TABS.some((p) => pathname.startsWith(p));
  // **مقفول لحد ما نعرف**: `unlocked` بيبدأ `null` لحد الإفكت اللي بيقرا `sessionStorage`،
  // و`=== false` كانت بتخلّي المحتوى يترسم قبل شاشة القفل في أول فتحة (اللي ماسك الموبايل
  // بيشوف الشاشة) — ١٨ ديسمبر ٢٠٢٦. `!== true` بتقفل في الحالتين (مش عارف / مقفول).
  const locked = hasPin && unlocked !== true;

  // الحساب المقفول ما بيفتحش البرنامج: رسالة واحدة بتقول السبب وزر خروج. من غير السطر ده الشاشة
  // كانت بتفضل شغالة على آخر نسخة، وكل حفظ يترفض من السيرفر من غير سبب مفهوم.
  if (accountLocked) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-bold">{t("الحساب مقفول")}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t("صاحب الحساب قفل حسابك. بياناتك مكانها ومش اتمسحت — كلّمه يفتحه وترجع شغال زي ما كنت.")}
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="text-xs font-semibold text-primary underline"
        >
          {t("تسجيل الخروج")}
        </button>
      </div>
    );
  }

  /**
   * **الهوامش على المحتوى، مش على الحاوية** (٢٣ ديسمبر ٢٠٢٦).
   *
   * `px-4` كانت على الحاوية (٥١٢px)، والهيدر والتابات جواها `-mx-4` عشان ياخدوا العرض كله —
   * فكانوا بيخرجوا ١٦px برة الحاوية من كل ناحية، والقص في RTL بيبان على اليمين: عنوان الشاشة
   * والتاب وخانة البحث والكارت الأخضر مقطوعين. لما الهوامش تبقى على `<main>`، `-mx-4` بترجّع
   * العنصر لحد الحاوية بالظبط ومفيش خروج.
   *
   * **تعليق JSX مش JS مش ينفع هنا** (٢٣ ديسمبر ٢٠٢٦): `{/* … *\/}` بعد `return (` وقبل `<div>`
   * مش تعبير JSX صالح، فـ`tsc` كان بيرمي ٥ أخطاء والملف كله بيتقري غلط — وده الـlayout، يعني
   * التطبيق كله ما بيرسمش. التعليق مكانه فوق `return`.
   */
  return (
    <div className="mx-auto min-h-dvh max-w-lg">
      {/* وضع التجربة بيتكتب فوق كل الشاشات، عشان ما يتنساش شغال بعد ما يتأكد إن الإعلانات بتظهر */}
      {adsTrialOn() && (
        <div className="mx-4 mb-1 rounded-md bg-warning-fill px-3 py-1 text-center text-xs font-bold text-warning-foreground">
          {t("وضع تجربة: الإعلانات شغالة")}
        </div>
      )}
      <ActiveSessionGuard />
      {/* قياس الفتح: يظهر بس لما ?trace=open يتفتح مرة على الجهاز. */}
      <OpenTracePanel />
      {/*
        **المساحة تحت المحتوى = ارتفاع الشريط الفعلي + ١٢px** (٢٣ ديسمبر ٢٠٢٦): كانت `pb-24` رقم ثابت
        (٩٦px) محجوز للشريط مهما كان طوله — على موبايل الشريط بياخد ٢٠٦px من ٧٢٠، والفرق ده كان
        بيتبهدل في آخر الشاشة. `--bottom-nav-h` بيتكتب من `BottomNav` بعد القياس.
      */}
      <main
        className={`px-4 ${showTabs ? "pb-[calc(var(--bottom-nav-h,3.5rem)_+_0.75rem)]" : "pb-6"} min-w-0 overflow-x-hidden`}
      >
        {user && <KeepAccountBanner userId={user.id} hasDocuments={documentsOnDevice > 0} />}
        {/* كارت «ما نزلش: الخطوة ٢٢ من ٣٠» — دورة تنزيل من وضع السيرفر، مالهاش وجود محليًا. */}
        {!isLocalOnly() && <WarmProgress />}
        {/*
          The staleness notices are transient and out of the page flow.

          They used to sit in the flow, permanently, and on a phone that works offline all day that
          meant «لا يوجد اتصال», «آخر تحديث من السيرفر» and «الأرقام دي من نسخة محفوظة» were on every
          screen all the time, saying the same thing. Now each one says its piece for two seconds and
          fades out, and comes back the next time its condition becomes true again.

          They render into an overlay that takes no room, so nothing under them moves when one
          appears or goes. The overlay is anchored to the top: the old fixed layer was at the bottom
          and landed on top of «عرض المزيد» in the invoices list, so a tap went to the wrong thing.
        */}
        {/*
          مكان التنبيهات: تحت، فوق شريط التنقل — مش فوق.

          كانت مثبّتة تحت الهيدر، والهيدر ملزوق فيه شرائح الفترة (اليوم / أسبوع / شهر)، فالستاك
          العائم كان بيغطيها: مينا شاف «1 فاتورة مستنية» و«الأرقام من نسخة محفوظة» فوق شرائح
          مش مقروءة. الشريطين نفسهم مش فوق بعض (الترتيب flex-col gap-1) — اللي كان متغطي هو
          عناصر التحكم اللي تحتهم. فالنقل لتحت بيخلّي التغطية على محتوى مش على أزرار، والتنبيه
          نفسه عائم زي ما هو فمفيش قفزة في المحتوى.
        */}
        <div className="mx-auto mb-2 flex max-w-lg flex-col gap-2">
          {/*
            شريط واحد بس في المرة: الستاك عائم، فلو ظهر تنبيهين في نفس اللحظة بيركبوا على بعض
            في نفس المكان. الأولوية: مفيش اتصال، بعده فواتير مستنية، بعده الأرقام من نسخة
            محفوظة. الباقي بيستنى دوره — ومش بيضيع، لأن كل تنبيه بيظهر تاني لما حالته ترجع.
          */}
          {offlineNotice.shown && (
            <div className="rounded-xl bg-warning-fill px-3 py-1.5 text-center text-xs font-bold text-warning-foreground shadow-card">
              {t("مفيش نت — البيانات من الموبايل")}
            </div>
          )}
          {!offlineNotice.shown && pendingNotice.shown && (
            <button
              type="button"
              className="pointer-events-auto w-full rounded-xl bg-info-fill px-3 py-1.5 text-center text-xs font-bold text-info-foreground shadow-card"
              onClick={() => setShowPendingWrites(true)}
            >
              {[
                pending > 0 ? t("{n} فاتورة", { n: pending }) : "",
                pendingEdits > 0 ? t("{n} تعديل", { n: pendingEdits }) : "",
                pendingMoves > 0 ? t("{n} حركة", { n: pendingMoves }) : "",
              ]
                .filter(Boolean)
                .join(" و ")}{" "}
              {t("مستنيين الإرسال — اضغط للتفاصيل")}
            </button>
          )}
          <SyncChip />
          <StaleDataBanner suppress={offlineNotice.shown || pendingNotice.shown} />
          <InvoiceLinesFillBar />
        </div>
        {/* In the page, not in the fixed notice stack: the toasts live at the top of the screen and a
          banner under them would be covered by the first toast that arrives. */}
        <AnonymousNotice
          userId={user.id}
          deviceOnly={isDeviceOnlyAccount({ email: user.email })}
          hasDocuments={documentsOnDevice > 0}
        />
        <UpdatePrompt />
        {/* شريط ثابت: بيفضل على الشاشة طول ما فيه مستند مرفوض، وزرار بيفتح قايمة الأسباب.
            مكانه في الصفحة مش في ستاك التنبيهات العائم، عشان ما يختفيش وما يتغطاش. */}
        {/* **مفيش شريط أحمر في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦): الشركة ذات المستخدم الواحد مفيش فيها
            إرسال، فمفيش «مستند مش بيتبعت». الشريط ده كان لسه بيظهر في الشل بعد ما اتشال من شاشة
            الفواتير. */}
        {refusedDocs > 0 && !isLocalOnly() && !pendingBannerHidden && (
          <button
            type="button"
            onClick={() => setShowPendingWrites(true)}
            /**
             * **الأحمر الغامق في الوضع الداكن** (٢٣ ديسمبر ٢٠٢٦): `--destructive` في الداكن
             * `oklch(0.62 0.19 27)`، والنص الأبيض عليه ٣٫٩٩:١ — تحت الحد المقروء (٤٫٥:١).
             * البانر بياخد أحمر أغمق في الداكن بس (`oklch(0.5 0.19 27)` ≈ ٥٫٣:١)، وأزرار
             * «افتح» الداخلية بقت بخلفية أوضح بدل `white/20` اللي كان بيقلّل التباين كمان.
             */
            className="mx-auto mb-2 flex w-full max-w-lg items-center justify-between gap-2 rounded-xl bg-destructive-fill px-3 py-2.5 text-start text-xs font-bold text-destructive-foreground shadow-card dark:bg-[oklch(0.5_0.19_27)]"
          >
            <span>
              {/*
                **«تغيير» مش «مستند»** (٢٣ ديسمبر ٢٠٢٦): اللي في الطابور أطراف وأصناف وسندات، مش
                مستندات فواتير بس — والعدّاد بيقول عدد التغييرات.
              */}
              {t("{n} لسه ما اترفعش — اضغط تشوف السبب", {
                n: arabicCount(pendingTotal, "تغيير", "تغييرين", "تغييرات"),
              })}
            </span>
            <span className="shrink-0 rounded-lg bg-white/30 px-2 py-1 text-xs">{t("افتح")}</span>
          </button>
        )}
        {refusedDocs > 0 && !isLocalOnly() && !pendingBannerHidden && (
          <button
            type="button"
            aria-label={t("إخفاء الشريط")}
            onClick={() => setPendingBannerHidden(true)}
            className="mx-auto -mt-1 mb-2 block text-xs font-semibold text-muted-foreground underline"
          >
            {t("إخفاء الشريط")}
          </button>
        )}
        <BalanceBackfillBar />
        {/* **شريط الترميم اتشال** (٢٩ ديسمبر ٢٠٢٦): الترميم الشامل اتوقف، فمفيش حالة تتقرا. */}
        {/*
          **إطار الشاشة بيفضل ظاهر لما الصفحة تستنى** (٣٠ ديسمبر ٢٠٢٦، شكوى مينا: «شاشة العملاء
          فاضية خالص»). الشاشات بتفتح بـ`useSuspenseQuery` (الإعدادات والفريق)، ومكانش فيه حد
          Suspense فوق `<Outlet />`، فالصفحة كلها كانت بتتشال من الرسم وتفضل فاضية لحد ما الكويري
          يرجع — من غير إطار ولا رسالة. الفريم بقى هو اللي بيظهر، والشاشة نفسها ترسم أول ما تجهز.
        */}
        <Suspense fallback={<PageFrameSkeleton />}>
          <Outlet />
        </Suspense>
      </main>
      {showTabs && <BottomNav />}
      {showFirstOpen && <FirstOpen userId={user.id} onDone={() => setShowFirstOpen(false)} />}
      {showOnboarding && <Onboarding onDone={() => setShowOnboarding(false)} />}
      <ConfirmHost />
      <PendingWritesDialog
        userId={user.id}
        open={showPendingWrites && !isLocalOnly()}
        onOpenChange={setShowPendingWrites}
        onChanged={() => setPendingMoves(readWrites(user.id).length)}
      />
      {locked && settings?.app_pin_hash && (
        <PinLock
          pinHash={settings.app_pin_hash}
          userId={user.id}
          onSignOut={signOut}
          onUnlock={() => {
            sessionStorage.setItem(unlockKey, "1");
            lastActive.current = Date.now();
            setUnlocked(true);
          }}
        />
      )}
    </div>
  );
}

/**
 * إطار الشاشة اللي بيظهر وقت الانتظار: عنوان وخانة بحث وهيكل صفوف — نفس شكل الصفحة اللي جاية،
 * مش سبينر في الفراغ. الشريط السفلي والشريط العلوي أصلاً بره `<Outlet />` فبيفضلوا مكانهم.
 */
function PageFrameSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-3 pt-2">
      <div className="h-8 w-40 animate-pulse rounded-lg bg-muted" />
      <div className="h-11 w-full animate-pulse rounded-xl bg-muted" />
      <div className="space-y-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 w-full animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    </div>
  );
}
