import { isLocalOnly, showsQueueWords } from "@/lib/local-only";
import { shopName } from "@/lib/share";
import { readAll } from "@/lib/read-all";
import { ExportButton } from "@/components/app/ExportXlsx";
import { refreshAfterMoneyChange } from "@/lib/invoice-cache";
import { partyDocumentCount, partyKeys, PartyHasDocumentsError, type PartyDocument } from "@/lib/party-docs";
import { Money } from "@/components/app/Money";
import { cairoDay } from "@/lib/cairo-time";
import { interstitialAtBreak } from "@/lib/ads";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useIsFetching, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useDenied } from "@/components/app/NotAllowed";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Ban,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { Cheque } from "@/lib/types";
import {
  DuplicateNameError,
  NotAllowedError,
  docCountsQuery,
  localDbPartyLastAtQuery,
  chequesQuery,
  invoicesCountQuery,
  invoicesQuery,
  partiesQuery,
  partyBalancesQuery,
  paymentsCountQuery,
  paymentsQuery,
  priceListsQuery,
  settingsQuery,
  teamQuery,
  upsertParty,
  OpeningBalanceNotSavedError,
} from "@/lib/data";
import { roleOnDevice } from "@/lib/rep-scope";
import { mayPush } from "@/lib/local-only";
import { usePriceListsWithPending } from "@/lib/pending";
import { readWrites, writeOrQueue } from "@/lib/write-queue";
import { readPendingOpenings, rememberPendingOpening, settlePendingOpenings } from "@/lib/pending-opening";
import { currentUserId } from "@/lib/session";
import { nameTaken } from "@/lib/name-check";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { documentsNeededForLastAt } from "@/lib/parties-last-at";
import { balanceFigureTrusted, displayedBalance, dayKey, partyBalanceTone, totalSideWord } from "@/lib/accounting";
import { moneyWithCurrency, parseNumber, round2, currencyOf, arabicCount} from "@/lib/format";
import { NumberField } from "@/components/app/NumberField";
import { downloadXlsx } from "@/lib/xlsx";
import { accountsSummaryPagesHtml, accountsSummaryText, openWhatsapp, shareText } from "@/lib/share";
import { printDocPages } from "@/lib/print-doc";
import type { Invoice, Party, PartyKind, Payment } from "@/lib/types";
import { isOfflineNow, readSavedList } from "@/lib/offline-cache";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { readCompleteMark } from "@/lib/list-completeness";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { ListDownloading } from "@/components/app/ListDownloading";
import { listPresence } from "@/lib/list-presence";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded, useServedSavedAt } from "@/lib/offline-status";
import { COMPANY_WIDE_BRANCH, figuresGateReason, getCurrentDataVersion, readGateNote, serverSummaryAllowed, serverSummaryTotals } from "@/lib/list-completeness";
import { activeBranchId, activeCompanyId } from "@/lib/scope";
import { SearchBox } from "@/components/app/SearchBox";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { countPendingDocuments, useInvoicesWithPendingLoose, usePaymentsWithPendingLoose, useInvoicesWithPending, usePartiesWithPending, usePartiesWithPendingLoose, usePartyBalanceMapDeviceFirst, usePaymentsWithPending, useExpensesWithPending, usePendingQueue, usePendingWrites, type PendingParty } from "@/lib/pending";
import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { leftUndone, needsAnyDownload, useWarmState } from "@/lib/warmup";
import { storedUserId } from "@/lib/auth-session";
import { noteNumbersTrace } from "@/lib/numbers-trace";
import { clearPartyLocation, locationLabel, mapLinkFor, partyLocationOf, readPartyLocations, savePartyLocation } from "@/lib/party-location";
import { partyHasFoldedData } from "@/lib/party-form";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/parties")({
  validateSearch: (s: Record<string, unknown>): { kind: PartyKind; new?: boolean } => ({
    kind: s["kind"] === "suppliers" ? "suppliers" : "customers",
    // **`?new=1` بيفتح فورم الطرف على طول** (٢٦ ديسمبر ٢٠٢٦): سند قبض على جهاز فيه صفر عملاء
    // كان بيقف على «مفيش أسماء محفوظة» بلا طريق. الشاشة اللي بتحتاج طرف بتبعت المستخدم هنا
    // والفورم مفتوح، مش تديله قايمة فاضية وتسيبه يدوّر على الزرار.
    ...(s["new"] === "1" || s["new"] === 1 || s["new"] === true ? { new: true } : {}),
  }),
  head: () => ({
    meta: [
      { title: "العملاء والموردين — المندوب" },
      { name: "description", content: "قائمة العملاء والموردين مع الأرصدة المستحقة وكشوف الحساب." },
      { property: "og:title", content: "العملاء والموردين — المندوب" },
      { property: "og:description", content: "قائمة العملاء والموردين والأرصدة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({ kind: search.kind }),
  loader: ({ context: { queryClient: qc }, deps }) =>
    settleWithin([
      qc.ensureQueryData(partiesQuery(deps.kind)),
      qc.ensureQueryData(partyBalancesQuery()),
      qc.ensureQueryData(settingsQuery()),
      /**
       * **«آخر عملية» ما بتمنعش رسم الشاشة** (٢٧ ديسمبر ٢٠٢٦): الـloader كان بيستنى `invoicesQuery()`
       * — **كل** فواتير الجهاز (١٠٬٨٣٠) — و`paymentsQuery()` قبل ما الشاشة ترسم. على جهاز مينا ده
       * ثواني، والنتيجة إن الشاشة كانت بتبان كأنها معلّقة. العمود بيتعبّى لما القايمة توصل، والشاشة
       * ترسم بالأسماء والأرصدة فورًا.
       */
      qc.ensureQueryData(teamQuery()).catch(() => null),
      qc.ensureQueryData(priceListsQuery()).catch(() => []),
    ]),
  component: PartiesPage,
});

const EMPTY = { name: "", code: "", phone: "", address: "", opening: 0, credit_limit: 0, price_list_id: "" };

type PartySort = "recent" | "name" | "owedDesc" | "owedAsc";
// الأحدث فوق (P55): العميل اللي اتعمل عليه حركة دلوقتي (أو اللي اتفتح حسابه دلوقتي) هو أول
// واحد في القايمة. الأبجدي والأرصدة زي ما هم — اختيار بيختاره بنفسه.
const SORTS: Array<[PartySort, string]> = [
  ["recent", "الأحدث"],
  ["name", "أبجدي"],
  ["owedDesc", "المبلغ الأكثر"],
  ["owedAsc", "المبلغ الأقل"],
];

/**
 * البوابة: العملاء صلاحية والموردين صلاحية تانية — الشاشة واحدة واللي يتقفل بيتقفل لوحده.
 */
function PartiesPage() {
  const { kind } = Route.useSearch();
  const denied = useDenied(kind === "suppliers" ? "suppliers" : "customers", kind === "suppliers" ? "الموردين" : "العملاء");
  if (denied) return denied;
  return <PartiesBody />;
}

function PartiesBody() {
  const { kind, new: openFormOnLoad } = Route.useSearch();
  const isSupplier = kind === "suppliers";
  // Nothing saved for this list and no answer from the server: it is not "none", it is not here yet.
  const notLoaded = useNotLoaded(kind);
  // لسه بتجيب؟ ما تقولش «مفيش حسابات» والبيانات المحلية بتتحمّل.
  const listBusy = useIsFetching({ queryKey: [kind] }) > 0;
  const partyType = isSupplier ? "supplier" : "customer";
  // الأطراف اللي لسه على الجهاز بتظهر مع اللي على السيرفر: عميل اتكتب من غير شبكة لازم يتشاف
  // ويتعمل له فاتورة، وتعديل اتعمل أوف لاين لازم يبان على طول مش بعد ما يوصل.
  const parties = usePartiesWithPending(kind);
  // The other side of the ledger, so the footer can total both without a second screen. Loaded here
  // rather than below because the disagreement list names parties from both sides.
  /**
   * **الطرف التاني بنفس مصدر القايمة** (٢٤ ديسمبر ٢٠٢٦): كان `useQuery(partiesQuery(...))` — صفوف
   * القاعدة بس. في الوضع المحلي القاعدة مش مصدر، والعملاء اللي في الطابور مش موجودين فيها، فإجمالي
   * العملاء في صفحة الموردين كان **٠** وفي صفحة العملاء **١٧٨**. نفس دالة القايمة (`…Loose`: القايمة
   * + الطابور) للطرفين.
   */
  const otherParties = usePartiesWithPendingLoose(isSupplier ? "customers" : "suppliers");
  const otherNames = new Map(otherParties.map((p) => [p.id, p.name]));
  // الرصيد بييجي من السيرفر (party_balances) زي الرئيسية و«كل الحسابات»، وكشف الحساب بيحسب نفس
  // المعادلة من حركات الطرف نفسه. قبل كده الاتنين كانوا بيقروا تحميل كامل لكل فواتير الشركة،
  // والتحميل ده بيعدّي الـ٤ ثواني على شبكة بطيئة فبيرجع لنسخة قديمة محفوظة على الجهاز من قبل
  // الاستيراد — قايمة العملاء تقول رقم والكشف يقول حاجة تانية. دلوقتي الاتنين بيقروا داتا كاملة.
  // السندات اللي لسه على الجهاز بتتضاف فوق رقم السيرفر.
  // الأرصدة **مش** suspense: الشاشة بترسم الأسماء فورًا، والرقم بيوصل ورا. اللي لسه ما وصلش
  // بيتكتب «—» (تحت)، مش صفر.
  /**
   * **نفس دالة الرئيسية** (٢٣ ديسمبر ٢٠٢٦، ٣١٤): الشاشة كانت بتقرا `usePartyBalanceMapLoose` والرئيسية
   * `usePartyBalanceMapDeviceFirst` — مسارين لرقم واحد، والنتيجة ١٠٠ في الكشف و٠ في القايمة. الرقم
   * بقى من نفس الـhook اللي الرئيسية بتستخدمه.
   */
  const balView = usePartyBalanceMapDeviceFirst();
  // رصيد لسه ما وصلش: خريطة فاضية و`withOpening: false` — والعمود بيكتب «—» مش صفر (تحت).
  const balMap = balView ?? { map: new Map<string, number>(), withOpening: false, disagreements: [], missingDocs: 0 };
  const [showDisagreements, setShowDisagreements] = useState(false);
  // While the first download is still filling the phone, a difference from the server is expected
  // and means nothing: the warning waits (Mena, 14 December 2026).
  const warmState = useWarmState();
  const downloadStillRunning =
    warmState.running || leftUndone(storedUserId() ?? "") || needsAnyDownload(storedUserId() ?? "");
  // The names this screen already has, so the disagreement list reads as names and not ids. Both
  // sides: a customer shows up in the list while the suppliers tab is open, and that is where the
  // id was printed instead of the name.
  const nameOf = (id: string) =>
    parties.find((p) => p.id === id)?.name ?? otherNames.get(id) ?? null;
  /** **رقم التليفون جنب رقم السيرفر** (٢٥ ديسمبر ٢٠٢٦، vc279): من غير الرقم مينا مش عارف يطابق الطرف. */
  const phoneOf = (id: string) => parties.find((p) => p.id === id)?.phone ?? null;
  // الرصيد مش على الجهاز: ما نكتبش صفر مكان رقم حقيقي.
  // أرصدة السيرفر. لو الخدمة الجديدة لسه ما اشتغلتش واللستة دي نسخة محفوظة على الجهاز، الرصيد
  // مش معروف: الشاشة تقول «—» بدل ما تجمع رقم افتتاحي قديم مع حركة جديدة.
  // الرقم بيتحسب من مستندات الجهاز نفسها (رصيد افتتاحي + فواتير + سندات + اللي في الطابور)، فمش
  // محتاج شبكة: أوفلاين بيعرض نفس الرقم اللي هيبقى بعد المزامنة. «—» تفضل بس لما مفيش نسخة محفوظة
  // أصلاً، لأن ساعتها مفيش رقم يتقال. النسخة اللي قبل الاستيراد بيقفلها الـepoch عند التشغيل
  // (copyIsFromAnotherEpoch في route.tsx)، والباقي بيتقال صريح في شريط «نسخة محفوظة».
  // **البوابة على المستندات مش على جدول أرصدة السيرفر** (٢٠ ديسمبر ٢٠٢٦): الرقم بيتحسب على الجهاز
  // من الرصيد الافتتاحي + الفواتير + السندات، لكن البوابة كانت على `party_balances` (RPC السيرفر)
  // — أوفلاين الجدول مش موجود، فكل الأرصدة تطلع «غير متاح»: العملاء والموردين. والقاعدة اللي
  // اتفقنا عليها: «غير متاح» بس لما **مستندات الجهاز نفسها** ناقصة.
  // **كل النداءات بره الشرط** (٢٠ ديسمبر ٢٠٢٦): `a || b || c` بيقصّر، فلو الأول بقى true النداءين
  // التانيين ما بيتنفذوش ⇒ عدد الخطّافات بيتغيّر بين رسمة ورسمة، وReact بيرمي
  // «Rendered more hooks than during the previous render» والشاشة تموت.
  const invoicesNotLoaded = useNotLoaded("invoices");
  const paymentsNotLoaded = useNotLoaded("payments");
  const kindNotLoaded = useNotLoaded(kind);
  /**
   * **الوضع المحلي مالوش سيرفر يستنى** (٢٧ ديسمبر ٢٠٢٧، مينا: «كل صف الرصيد غير متاح»): العلامة دي
   * بتتنضّف بس من مسارات التنزيل من السيرفر (`offline-cache.ts:1282/1295/3093/3183/3224`)، وفي
   * الوضع المحلي مفيش تنزيل أصلًا — فالعلم بيفضل مرفوع للأبد، وكل رصيد يطلع «غير متاح» **والرقم
   * موجود على الجهاز**. في الوضع المحلي الاكتمال = مستندات الجهاز، مش علامة السيرفر.
   */
  const balancesMissing = !isLocalOnly() && (invoicesNotLoaded || paymentsNotLoaded || kindNotLoaded);
  // القوائم دي فضلت للترتيب بـ«الأحدث حركة» بس — الأرصدة نفسها مبقتش بتتحسب منها.
  /**
   * **القوائم الكاملة ما تتحمّلش لو القاعدة ردّت** (٢٩ ديسمبر ٢٠٢٦، Phase A): السطرين دول كانوا
   * بيجيبوا كل الفواتير وكل السندات في الرام لسببين بس — ترتيب «الأحدث» (`lastAt`) واستخراج الأطراف
   * لما قايمة الأطراف تبقى فاضية. القياس على بروفايل فيه ٢١٬٥٠٩ فاتورة: تحميل بارد ٥٠٤ مللي، وساخن
   * ٥٨ مللي. القاعدة بقت بتجيب تاريخ آخر حركة لكل طرف بـSQL، فالقوائم تتحمّل بس لما القاعدة ما تردّش.
   */
  const dbLastAt = useQuery(localDbPartyLastAtQuery());
  const dbLast = dbLastAt.data ?? null;
  /**
   * **التحميل بس لما الاستعلام يخلص** (٢٩ ديسمبر ٢٠٢٦): `dbLast === null` كانت بتعدّي في حالة «لسه
   * بيتحسب» كمان، فالقوائم الكاملة كانت بتتحمّل في أول رسمة بارد — نفس العيب اللي القاعدة اتصلحت
   * عشانه. القرار في دالة واحدة متستتة (`documentsNeededForLastAt`).
   */
  const needDocuments = documentsNeededForLastAt({
    isSuccess: dbLastAt.isSuccess,
    isError: dbLastAt.isError,
    data: dbLastAt.data,
  });
  const allInvoices = useInvoicesWithPendingLoose({ enabled: needDocuments });
  const allPayments = usePaymentsWithPendingLoose({ enabled: needDocuments });
  /**
   * الرقم المؤكد بس هو اللي بيتعرض. الرصيد بيتحسب من مستندات الجهاز (فواتير + سندات + افتتاحي)،
   * فلو سند ناقص عميل متقفل بيبان مديون. التحذير لوحده مش كفاية: المديونية دي هي اللي بيتطالب بيها.
   * مؤكد = نفس نسخة البيانات + العدّاد معروف + خطوتين التنزيل خلصوا + الأعداد مطابقة.
   */
  // الرقم المؤكد بس هو اللي بيتعرض: الفواتير والسندات كاملين لنفس الشركة والفرع ونفس نسخة
  // البيانات، بعدد صفوف مطابق للي على الجهاز. معرّف المستخدم من التخزين (مش من الشبكة).
  // عدد الصفوف اللي جت من السيرفر بس: السند اللي لسه في الطابور على الجهاز مش صف على السيرفر،
  // فلو اتحسب هنا العلامة عمرها ما هتطابق — وجهاز شغال أوفلاين كانت كل أرصدته تبقى «غير متاح»
  // وهو ماسك كل مستنداته. الرصيد نفسه بيتحسب من الطابور فوق، اللي بيتقاس هنا هو اكتمال التنزيل.
  /**
   * **العدّاد من كويري خفيف، مش من القايمة الكاملة** (٣٠ ديسمبر ٢٠٢٦، قياس البوابة: شاشة العملاء
   * +٩٤ ميجا لحظيًا). `select: rows => rows.length` بيقصّر اللي الشاشة بتستهلكه، بس الكويري بيفضل
   * **مشترك** فكاش react-query بيمسك المصفوفة الكاملة (١٠٬٨٣٢ فاتورة + ٣٬٩٢٤ سند) عشان رقم واحد.
   *
   * `invoicesCountQuery` بينادي **نفس دالة القراءة** اللي `invoicesQuery` بيناديها — مصدر واحد،
   * نفس الرقم بالحرف — بس الكاش بياخد عدد، والمصفوفة بتترمي بعد `.length`.
   */
  const { data: serverInvoiceRows = 0 } = useQuery(invoicesCountQuery());
  const { data: serverPaymentRows = 0 } = useQuery(paymentsCountQuery());
  // نطاق القوايم هو الشركة كلها (مفيش فلتر فرع في التنزيل)، فالعلامة بتتقارن بنفس النطاق.
  /**
   * عدد الصفوف المحفوظة على الجهاز — ده اللي بيتحاكم، مش طول القايمة اللي على الشاشة.
   *
   * أونلاين الشاشة ممكن تكون بتعرض صفحة أو نسخة جزئية في نص تنزيل، والباقي محفوظ وكامل — وكان
   * الفحص بيقارن طول الشاشة بالعلامة، فالأرقام تبقى «غير متاح» أونلاين وتشتغل أوفلاين (Mena،
   * 16 ديسمبر). المستندات اللي في الطابور مش داخلة في العدد ده أصلاً: دي مش صفوف منزّلة.
   */
  /**
   * **العدّاد من عدّاد البرنامج، مش من قراءة تانية للمستندات** (٢٩ ديسمبر ٢٠٢٦).
   *
   * الشاشة كانت بتقرا **كل** الفواتير (١٠٬٨٣٢ صف) و**كل** السندات (٣٬٩٢٤) تاني، لمجرد `.length` —
   * فوق القراءة اللي `useInvoicesWithPending` بيعملها أصلًا. على جهاز مينا ده ٢٠ ميجا زيادة في
   * الرام ووقت كامل ضايع. `docCountsQuery` بيعدّ نفس الحاجة من نفس المصدر، ونتيجته متكاشة ومشتركة
   * مع باقي الشاشات، فالشاشة ما بتدفعش تمنها تاني.
   */
  const savedRowCounts = useQuery(docCountsQuery());
  const gateReason = figuresGateReason({
    userId: storedUserId() ?? "",
    companyId: activeCompanyId() ?? "",
    branchId: COMPANY_WIDE_BRANCH,
    // **في الوضع المحلي العدّاد بيعدّ اللي على الجهاز** (٢٣ ديسمبر ٢٠٢٦، ٢٩٤): كان بياخد أرقام
    // السيرفر (صفر) فيقول «٠ فاتورة و٠ سند» والقايمة فيها صفوف.
    // **`!mayPush()` مش `isLocalOnly()`** (٢٥ ديسمبر ٢٠٢٦، vc281): الوضع ممكن يكون `unknown` —
    // و`isLocalOnly()` بترجّع false وقتها، فالعدّاد كان بياخد أرقام السيرفر وهي مش فيها المستندات
    // اللي على الجهاز (ولا اللي في الطابور). نفس قاعدة الأرصدة: مالناش ندفع ⇒ نعدّ على الجهاز.
    invoicesRows: !mayPush() ? (savedRowCounts.data?.invoices ?? 0) : serverInvoiceRows,
    paymentsRows: !mayPush() ? (savedRowCounts.data?.payments ?? 0) : serverPaymentRows,
    savedRows: savedRowCounts.data,
    dataVersion: getCurrentDataVersion(),
  });
  const figuresTrusted = gateReason.code === "ok" || gateReason.code === "ok-device";
  /**
   * مينا (١٧ ديسمبر ٢٠٢٦): «احنا اتفقنا عايزين كل حاجة بدون نت».
   *
   * الرقم بيتعرض **دايمًا** من المستندات اللي على الموبايل، والناقص بيتقال في سطر تحته. ممنوع
   * «الرصيد غير متاح» يمنع رقم: ده كان بيقفل شاشة الفلوس كلها على راجل ماسك كل مستنداته.
   */
  /**
   * القايمة الرسمية ما نزلتش: نعرض الأطراف اللي في **فواتير الجهاز** بدل ما الشاشة ترفض تعرض حاجة.
   *
   * مينا على نت ضعيف، وجهاز لسه بينزّل ما يصحّش يقول «مفيش حاجة» وفيه فواتير بأسماء عملاء.
   * القاعدة: الدمج بالـ`party_id` لو موجود، وإلا بالاسم بعد trim وتوحيد المسافات — من غير أي
   * تطبيع تاني، عشان ما ندمجش «محمد علي» و«محمد على». الأرصدة لهؤلاء تفضل «غير متاح» (تحت)،
   * لأن القايمة نفسها ناقصة.
   */
  /** افتتاحي كل طرف من صفوف الجهاز (عملاء وموردين) — مصدر واحد للافتتاحي. */
  const openingOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of [...parties, ...otherParties] as Array<{ id?: string; opening_balance?: unknown }>) {
      const id = p?.id;
      if (id) map.set(id, Number(p.opening_balance) || 0);
    }
    return map;
  }, [parties, otherParties]);
  const derivedParties = useMemo<Party[]>(() => {
    if (parties.length > 0) return [];
    const kindOf = (type: string): "customer" | "supplier" | null =>
      type === "purchase" || type === "purchase_return"
        ? "supplier"
        : type === "sale_return" || type === "cash_sale" || type === "credit_sale"
          ? "customer"
          : null;
    const seen = new Set<string>();
    const out: Party[] = [];
    for (const inv of allInvoices) {
      if (kindOf(String(inv.invoice_type)) !== partyType) continue;
      const name = (inv.party_name ?? "").trim().replace(/\s+/g, " ");
      const key = inv.party_id ? `id:${inv.party_id}` : name ? `n:${name}` : "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: inv.party_id ?? `derived:${key}`,
        name: name || "—",
        phone: inv.party_phone ?? null,
        party_type: partyType,
        // **الافتتاحي ما بيضيعش** (٢٣ ديسمبر ٢٠٢٦، ٣١٤): الطرف المستخرج كان بياخد صفر، فعميل
        // افتتاحيه ١٠٠ كان يبان ٠ في القايمة و١٠٠ في الكشف. الافتتاحي من صف الطرف على الجهاز.
        opening_balance: openingOf.get(inv.party_id ?? "") ?? 0,
        created_at: inv.created_at,
      } as unknown as Party);
    }
    return out;
  }, [allInvoices, parties.length, partyType, openingOf]);
  /** اللي بيترسم فعلًا: القايمة الرسمية لو نزلت، وإلا المستخرجة من فواتير الجهاز. */
  const rows = parties.length > 0 ? parties : derivedParties;
  const showingPartial = parties.length === 0 && derivedParties.length > 0;

  /**
   * **مفيش أطراف ولا مستندات = صفر حقيقي، مش «غير متاح»** (٢٧ ديسمبر ٢٠٢٦، عيب #٣): شاشة فيها صفر
   * عملاء كانت بتقول «إجمالي حساب العملاء — غير متاح»، و«غير متاح» معناها عند المستخدم «فيه عطل».
   * «غير متاح» تفضل للحالة اللي الحساب فيها فعلًا مش جاهز (نسخة ناقصة)، وساعتها مفيش رقم جنبها.
   */
  const nothingToTotal =
    rows.length === 0 && (savedRowCounts.data?.invoices ?? 0) + (savedRowCounts.data?.payments ?? 0) === 0;
  // أطراف مستخرجة من فواتير ناقصة: مفيش رصيد يتقال — «غير متاح»، مش صفر.
  /**
   * **السندات الناقصة على الجهاز** (٢٨ ديسمبر ٢٠٢٦، مينا: رصيد المورد ٢٬٦٢٩٬٧٩٥٫٥١ = فواتير − مدفوع
   * مع الفواتير بس، **بدون أي سند**، والشريط بيقول «٠ لسه ما نزلش»).
   *
   * فحص الاكتمال كان بيعدّ **الفواتير** وبس، فسندات ناقصة كانت بتعدّي على إنها «كاملة» والرقم يطلع
   * غلط من غير تحذير. دلوقتي بنقارن عدد السندات على الجهاز بعدد السندات اللي العلامة سجّلته: أي نقص
   * ⇒ الأرقام تتحوّل «غير متاح» والسطر بيقول السبب، بدل رقم ناقص السندات.
   */
  const paymentsMarkRows = (() => {
    try {
      return readCompleteMark(storedUserId() ?? "", "payments")?.rows ?? 0;
    } catch {
      return 0;
    }
  })();
  const paymentsOnDevice = savedRowCounts.data?.payments ?? 0;
  const paymentsShort = Math.max(paymentsMarkRows - paymentsOnDevice, 0);
  const noBalanceFigure =
    !nothingToTotal && (balView === null || balancesMissing || showingPartial || paymentsShort > 0);
  /** عدد المستندات اللي الرقم محسوب منها، واللي لسه ما نزلش — للسطر اللي تحت الأرقام. */
  const docsOnDevice = (savedRowCounts.data?.invoices ?? 0) + (savedRowCounts.data?.payments ?? 0);
  // سبب الرفض بالأرقام — «غير متاح» لوحدها مابتقولش لمينا ولا لينا إيه اللي ناقص.
  const gateNote = readGateNote(storedUserId() ?? "");
  /**
   * **كلام المستخدم مش كلام السجلات** (٢٧ ديسمبر ٢٠٢٦، عيب #٣): السطر كان بيعرض نص الفحص الداخلي
   * («التنزيل ما سجّلش اكتمال فواتير وسندات على الجهاز»)، وده مش كلام يتقال لصاحب محل. السبب الفني
   * نفسه لسه موجود للدعم جوّه زرار التنزيل (بيتنسخ بالخطوات).
   */
  const gateWhy = paymentsShort > 0
    ? t("السندات على الجهاز أقل من اللي اتسجل — الأرقام ناقصة، اضغط «نزّل» تحت.")
    : balancesMissing
    ? t("أرصدة السيرفر مش على الجهاز")
    : gateReason.code === "ok"
      ? gateNote
      : t("نسخة الفواتير والسندات اللي على الجهاز لسه ناقصة");

  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  // Editing and deleting accounts is the owner's or a manager's job: the database refuses it for a rep.
  /**
   * **صاحب الحساب على الجهاز يعدّل** (٢٥ ديسمبر ٢٠٢٦، vc276): الدور جاي من `team` اللي بيتقرا من
   * السيرفر — وعلى جهاز في وضع محلي بيرجع فاضي، فزرار «تعديل» و«حذف» ما كانوا موجودين خالص
   * لصاحب الحساب. بنقرا الدور من الجهاز كمان.
   */
  const isAdmin =
    team?.me?.role === "owner" ||
    team?.me?.role === "manager" ||
    roleOnDevice(storedUserId() ?? null) === "owner";
  // ملخص أرصدة مؤكد من السيرفر بنداء واحد — بيتعرض بس للمالك/المدير على «كل الفروع» ولما الأرقام
  // المحلية مش موثوقة. مش كشف حركة ولا إجمالي أوفلاين: اسمه بيقول هو إيه.
  const { data: serverBalances } = useQuery(partyBalancesQuery());
  const queue = usePendingQueue();
  const pendingWrites = usePendingWrites();
  // السند اللي اتعمل أوفلاين بيتخزن في طابور الكتابة مش في طابور الفواتير: العدد لازم يجمع الاتنين.
  const pendingDocs = countPendingDocuments(queue, pendingWrites);
  /**
   * الرصيد الافتتاحي من الكتابات اللي لسه في الطابور: الصف على الجهاز لسه شايل القديم، والطابور
   * فيه الجديد — فالشاشة كانت تقول «اتحفظ» والرقم ما يتحركش (٢٠ ديسمبر ٢٠٢٦).
   */
  useEffect(() => {
    settlePendingOpenings(storedUserId(), parties);
  }, [parties]);
  /**
   * **مُشغّل إعادة الحساب** (٢٠ ديسمبر ٢٠٢٦): `pendingOpening` ميمو على `[pendingWrites, kind]`،
   * والحفظ بيحفظ القيمة في `pending-opening` من غير ما `pendingWrites` تتغير في نفس اللحظة ⇒ الميمو
   * بيفضل بالقيمة القديمة و`balanceById` كمان. العدّاد ده بيتبعت مع حدث `opening-pending-change`.
   */
  const [openingStamp, setOpeningStamp] = useState(0);
  useEffect(() => {
    const bump = () => setOpeningStamp((n) => n + 1);
    window.addEventListener("opening-pending-change", bump);
    return () => window.removeEventListener("opening-pending-change", bump);
  }, []);
  const pendingOpening = useMemo(() => {
    const map = new Map<string, number>();
    // **من التخزين نفسه، مش من حالة الـhook** (٢٠ ديسمبر ٢٠٢٦): `usePendingWrites` بيحدّث حالته على
    // `oqueue-change` بس، والحفظ كان بيرسم الشاشة قبل الحدث — فالخريطة تطلع فاضية والرقم ما يتحركش.
    // القراءة المتزامنة هنا مضمونة عند كل رسمة، و`pendingWrites` فاضل كمُشغّل لإعادة الحساب.
    const uid = storedUserId();
    // **القيمة اللي المستخدم كتبها بنفسه أولاً**، وبعدها الطابور لو لسه فيه السطر.
    for (const [id, value] of readPendingOpenings(uid ?? "")) map.set(id, value);
    const rows = uid ? readWrites(uid) : pendingWrites;
    for (const w of rows) {
      if (w.op !== "party") continue;
      const args = w.args as { kind?: string; id?: string | null; payload?: { opening_balance?: unknown } };
      if (args.kind !== kind) continue;
      /**
       * **عميل جديد لسه في الطابور** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠): السطر ده كان بيرفض أي كتابة من غير
       * `id` — يعني عميل جديد برصيد افتتاحي ٢٠٠ ما كانش بيدخل الخريطة، والقايمة تعرض صفر. والصف
       * اللي `applyQueuedPartyWrites` بتعمله بمعرّفه `clientId` — فالمفتاح هنا نفس المعرّف.
       */
      const key = args?.id ?? w.clientId;
      if (!key) continue;
      const value = args.payload?.opening_balance;
      if (value === undefined || value === null || !Number.isFinite(Number(value))) continue;
      map.set(key, Number(value));
    }
    return map;
  }, [pendingWrites, kind, openingStamp]);
  const role = team?.me?.role ?? null;
  const showServerSummary =
    serverSummaryAllowed({ role, branchId: activeBranchId(), localTrusted: !noBalanceFigure }) &&
    (serverBalances?.rows.length ?? 0) > 0;
  const serverTotals = useMemo(
    () => serverSummaryTotals(serverBalances?.rows ?? []),
    [serverBalances],
  );

  const qc = useQueryClient();
  /**
   * **إخفاء اللي رصيدهم صفر** (طلب مينا، ٣٠ ديسمبر ٢٠٢٦ — من فحص «احفظ الفواتير والحسابات»):
   * العلامة كانت بتفلتر الكشف المطبوع بس، والقايمة على الشاشة تفضل ٢٠٤ عميل أغلبهم صفر.
   * دلوقتي بتخفي الصفوف من الشاشة والورق مع بعض — نفس الشرط، نفس الرقم.
   */
  const [hideZero, setHideZero] = useState(false);
  /**
   * الصفوف اللي بتترسم مرة واحدة.
   *
   * الشاشة كانت بترسم كل الأطراف (٢٠٤ عميل) في أول رسم، وده كان أطول حاجة في فتح الشاشة —
   * أطول من قراءة النسخة نفسها (Mena، 16 ديسمبر: «البرنامج تقيل وهو شغال بيه»). أول ٥٠ صف
   * بيرسموا فورًا، والباقي بينزل مع التمرير — كل الأرقام زي ما هي، الرسم بس اللي اتقسّم.
   */
  const [shownRows, setShownRows] = useState(50);
  const moreRef = useRef<HTMLDivElement | null>(null);
  /**
   * **البحث بيتأخر ٢٥٠ مللي** (٢٢ ديسمبر ٢٠٢٦، بموافقة صريحة من صاحب الحساب).
   *
   * الخانة بتتكتب فورًا، والفلترة بتتنفّذ بعد ما يبطّل كتابة — **الفلترة على الاسم والتليفون بس**.
   * مفيش أي لمس لـ`balView` ولا `displayedBalance` ولا الـdeps بتاعتهم: الرصيد بيتحسب زي ما هو
   * بالحرف، والحارس اللي بيضمن ده إن مفيش حاجة من دول في الـdiff.
   */
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  const [sort, setSort] = useState<PartySort>("recent");
  // الفورم بيفتح من نفسه لما الشاشة تتبعت من مكان محتاج طرف (`?new=1`).
  const [open, setOpen] = useState(openFormOnLoad === true);
  const [editing, setEditing] = useState<Party | null>(null);
  const [form, setForm] = useState(EMPTY);
  /**
   * **مكان الطرف على الخريطة** (٢٤ ديسمبر ٢٠٢٦): اختياري، ومحفوظ على الجهاز، و**الإذن بيتطلب لما
   * يدوس الزرار بس** — مش أول ما الشاشة تفتح. مفيش مكان = مفيش سطر في الفورم ولا في الكارت.
   */
  const [partyLocation, setPartyLocation] = useState<ReturnType<typeof partyLocationOf>>(null);
  // كل أماكن العملاء/الموردين على الجهاز، مقروءة مرة واحدة للقايمة (مش قراءة لكل صف).
  const partyLocations = useMemo(() => {
    const uid = storedUserId();
    return uid ? readPartyLocations(uid) : {};
    // المكان بيتغيّر من الشيت بس، فالحالة دي هي اللي بتعيد القراءة.
  }, [partyLocation]);
  const [locationNote, setLocationNote] = useState("");
  const captureLocation = () => {
    const uid = storedUserId();
    if (!uid) {
      setLocationNote(t("مفيش مستخدم معروف على الجهاز — المكان ما اتسجلش"));
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationNote(t("الجهاز ده مش بيدّي مكان"));
      return;
    }
    setLocationNote(t("بنجيب المكان..."));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (editing?.id) {
          // طرف محفوظ: المكان بيتكتب على طول ويظهر في الكارت.
          try {
            setPartyLocation(savePartyLocation(uid, editing.id, { lat, lng, label: form.address || "" }));
            setLocationNote(t("اتسجّل مكان الطرف"));
          } catch (e) {
            setLocationNote(e instanceof Error ? t(e.message) : t("المكان ما اتسجلش"));
          }
          return;
        }
        // طرف جديد: لسه مالهوش معرّف — المكان بيتسجل لما الحفظ يخلص.
        setPendingLocation({ lat, lng, label: form.address || "" });
        setLocationNote(t("المكان اتسجل — هيتحفظ مع الطرف"));
      },
      (err) => {
        setLocationNote(
          err && err.code === 1
            ? t("من غير إذن المكان ما نقدرش نسجله — تقدر تكمّل عادي")
            : t("مقدرناش نجيب المكان — جرّب تاني"),
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };
  const [pendingLocation, setPendingLocation] = useState<{ lat: number; lng: number; label: string } | null>(null);
  // ١٩١ (٢٣ ديسمبر ٢٠٢٦): «اكتب الاسم» كان توست بيطير، ونافذة الدفع بتكتب رسالتها تحت الخانة
  // نفسها. الشكل بقى واحد: رسالة حمرا جوّه النافذة، وبتختفي أول ما تكتب.
  const [nameError, setNameError] = useState<string | null>(null);
  // «طفل يعرف يتعامل معاها»: a new customer asks for the name. Phone, code, address, opening
  // balance, price list and credit limit are all optional, so they sit under «تفاصيل أكتر» -
  // folded, never dropped, and nothing required is ever inside the fold.
  const [more, setMore] = useState(false);
  // قوائم الأسعار للعميل: القايمة الافتراضية بتظهر كخيار أول، والباقي اللي أنشأه.
  // **القوايم اللي على الجهاز كمان** (٢٥ ديسمبر ٢٠٢٦، vc276): `priceListsQuery` بيرجّع المحفوظ بس،
  // فقايمة اتعملت على الجهاز ما كانتش بتظهر في منسدلة العميل — «القايمة الافتراضية» بس.
  const priceLists = usePriceListsWithPending();
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Party | null>(null);

  const openNew = () => {
    setMore(false);
    setEditing(null);
    setForm(EMPTY);
    setOpen(true);
  };
  const openEdit = (p: Party) => {
    // A party that already has something in the folded fields opens with them showing: nobody saves
    // a form while blind to a phone number or a credit limit they set earlier.
    setMore(partyHasFoldedData(p));
    setEditing(p);
    setForm({
      name: p.name,
      code: p.code ?? "",
      phone: p.phone ?? "",
      address: p.address ?? "",
      opening: Number(p.opening_balance),
      credit_limit: Number(p.credit_limit ?? 0),
      price_list_id: p.price_list_id ?? "",
    });
    // المكان المحفوظ بيظهر في الفورم على طول (لو فيه).
    const uidForLocation = storedUserId();
    setPartyLocation(uidForLocation ? partyLocationOf(uidForLocation, p.id) : null);
    setLocationNote("");
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      setNameError(t("اكتب الاسم الأول — الاسم اللي هيتطبع على الفاتورة"));
      return;
    }
    setNameError(null);
    // Known on the device (the saved list and what still waits to be sent): refuse a duplicate here.
    {
      const uid = await currentUserId();
      const waiting = uid
        ? readWrites(uid).flatMap((w) => (w.op === "party" && w.args.kind === kind && w.args.id !== (editing?.id ?? null) ? [{ id: w.qid, name: String((w.args.payload as { name?: string }).name ?? "") }] : []))
        : [];
      if (nameTaken([...parties, ...waiting], form.name, editing?.id)) {
        toast.error(t("الاسم موجود بالفعل — اختار اسم تاني"));
        return;
      }
    }
    setSaving(true);
    try {
      // A rep cannot set the opening balance or credit limit: leave them out so a save never overwrites them.
      const payload = {
        name: form.name.trim(),
        code: form.code.trim() || null,
        phone: form.phone.trim() || null,
        address: form.address.trim() || null,
        ...(isAdmin ? { opening_balance: form.opening } : {}),
        ...(isAdmin && !isSupplier
          ? {
              credit_limit: Math.max(form.credit_limit, 0),
              price_list_id: form.price_list_id || null,
            }
          : {}),
      } as never;
      let outcome: Awaited<ReturnType<typeof writeOrQueue>>;
      try {
        outcome = await writeOrQueue({
          op: "party",
          args: { kind, id: editing?.id ?? null, payload },
        });
      } catch (e) {
        // A column this build sends can be missing on a database that is behind the app. Losing the
        // whole account over an optional field is worse than saving it without that field: drop the
        // column PostgREST named and try once more.
        const msg = e instanceof Error ? e.message : String(e);
        const named = /['"]([a-z_]+)['"]\s+column/i.exec(msg)?.[1] ?? /column ['"]?([a-z_]+)['"]?/i.exec(msg)?.[1];
        if (!named || !/(schema cache|PGRST204)/i.test(msg)) throw e;
        const rest = { ...(payload as Record<string, unknown>) };
        delete rest[named];
        outcome = await writeOrQueue({
          op: "party",
          args: { kind, id: editing?.id ?? null, payload: rest as never },
        });
      }
      // القيمة اللي كتبها بتفضل معروضة لحد ما صف السيرفر يوصل بنفس الرقم.
      if (isAdmin && editing?.id) rememberPendingOpening(storedUserId(), editing.id, form.opening);
      /**
       * **الصف في الكاش بيتحدّث بالرقم اللي كتبه** (٢٠ ديسمبر ٢٠٢٦): خريطة أرصدة الجهاز بتحسب
       * الافتتاحي من صف الطرف (`party-balances.ts:57`)، فطول ما الصف شايل القديم الخريطة ناقصاها
       * القيمة و`displayedBalance` بتثق في الخريطة (`withOpening: true`) ⇒ الرقم يفضل زي ما هو.
       */
      if (isAdmin && editing?.id) {
        qc.setQueryData<Array<{ id?: string; opening_balance?: unknown }>>([kind], (rows) =>
          Array.isArray(rows) ? rows.map((r) => (r?.id === editing.id ? { ...r, opening_balance: form.opening } : r)) : rows,
        );
      }
      if (outcome === "queued") {
        /**
         * **مكان الطرف الجديد بيتحفظ بمعرّف الكتابة** (٢٤ ديسمبر ٢٠٢٦): الطرف اللي لسه في الطابور
         * معرّفه هو `clientId` بتاع الكتابة (نفس اللي المرايا بتستخدمه)، فالمكان يتسجل عليه.
         */
        const uid = storedUserId();
        if (uid && pendingLocation && !editing?.id) {
          const write = readWrites(uid).find(
            (w) => w.op === "party" && String((w.args.payload as { name?: string }).name ?? "") === form.name.trim(),
          );
          if (write) {
            try {
              const writeId = (write.args as { id?: string | null }).id ?? write.clientId;
              savePartyLocation(uid, String(writeId), pendingLocation);
            } catch {
              /* المكان اختياري: فشله ما يمنعش حفظ الطرف */
            }
          }
        }
        setPendingLocation(null);
        setOpen(false);
        toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
        interstitialAtBreak();
        return;
      }
      await qc.invalidateQueries({ queryKey: [kind] });
      refreshAfterMoneyChange(qc);
      setOpen(false);
      toast.success(t("تم الحفظ"));
      interstitialAtBreak();
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : e instanceof NotAllowedError
            ? t("مش مسموح بتعديل الحسابات — كلّم صاحب الحساب")
            : e instanceof OpeningBalanceNotSavedError
              ? t("الرصيد الافتتاحي ما اتحفظش على الحساب — جرّب تاني، ولو فضل كده قول للدعم.")
              : isNetworkFailure(e)
                ? t(NEEDS_CONNECTION)
                : t("تعذر الحفظ — جرّب تاني"),
      );
    } finally {
      setSaving(false);
    }
  };

  /**
   * **مفيش مسح لطرف عليه فواتير أو سندات** (مينا، ١٨ ديسمبر ٢٠٢٦).
   *
   * مديونية ١٩٥٠ بقت ٩٥٠ بعد ما اتحذف عميل: الحذف كان بيمسح الطرف وسايب مستنداته بلا صاحب.
   * الفحص على مستندات **الجهاز** (`readAll`: المخزن + الطابور) مش على كاش الاستعلامات: الكاش ممكن
   * يكون فاضي (شاشة لسه ما نزّلتش الفواتير)، والمستند ممكن يكون مسجّل بمفتاح تاني للطرف
   * (`clientId` وقت الإنشاء) — الحارس بيشوف كل المفاتيح (شوف `party-docs.ts`).
   */
  const documentsOf = (party: Party): number => {
    const invoices = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? [];
    const payments = qc.getQueryData<Payment[]>(paymentsQuery().queryKey) ?? [];
    const cheques = qc.getQueryData<Cheque[]>(chequesQuery().queryKey) ?? [];
    return partyDocumentCount(partyKeys(party), { invoices, payments, cheques });
  };
  /** نفس الحارس، بس من مستندات الجهاز — اللي بيفضل صح حتى لو الكاش فاضي. */
  const deviceDocumentsOf = async (party: Party): Promise<number> => {
    const [invoices, payments] = await Promise.all([
      readAll("invoices").catch(() => []),
      readAll("payments").catch(() => []),
    ]);
    const cheques = qc.getQueryData<Cheque[]>(chequesQuery().queryKey) ?? [];
    return partyDocumentCount(partyKeys(party), {
      invoices: invoices as PartyDocument[],
      payments: payments as PartyDocument[],
      cheques,
    });
  };
  const hasDocumentsMessage = (p: Party) =>
    t("مش هينفع تمسح {name} — عليه فواتير/سندات. لو مش شغال معاه، استخدم إيقاف بدل الحذف.", { name: p.name });

  /**
   * إيقاف/تشغيل طرف — على الطابور زي الحفظ والحذف على نفس الشاشة.
   *
   * كان بيمشي على السيرفر مباشرة (`setPartyActive`)، فمن غير نت الزرار يقول «محتاج نت» والطرف
   * يفضل شغال — والعميل الموقوف بيتبعتله تذكير وتحذير حد الائتمان. الحركة بقت `party` (نفس نوع
   * حركة التعديل، بتنفّذ `upsertParty`)، وبندفع الصف في كاش الشاشة عشان الحالة تتشاف من غير نت.
   * الصف بيتشال منه id و created_at: التحديث مابيبعتش مفتاح أساسي.
   */
  const toggleActive = async (p: Party) => {
    const next = !(p.active ?? true);
    const { id: _id, created_at: _createdAt, ...row } = p;
    try {
      const how = await writeOrQueue({ op: "party", args: { kind, id: p.id, payload: { ...row, active: next } } });
      if (how === "queued") {
        qc.setQueryData<Party[]>([kind], (old) => old?.map((x) => (x.id === p.id ? { ...x, active: next } : x)));
        toast.success(next ? t("اتشغّل تاني") : t("اتوقف — تاريخه باقي ومش بيظهر في القوايم الجديدة"));
        return;
      }
      await qc.invalidateQueries({ queryKey: [kind] });
      toast.success(next ? t("اتشغّل تاني") : t("اتوقف — تاريخه باقي ومش بيظهر في القوايم الجديدة"));
    } catch (e) {
      toast.error(
        e instanceof NotAllowedError ? t("مش مسموح بتعديل الحسابات — كلّم صاحب الحساب") : isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ — جرّب تاني"),
      );
    }
  };

  const remove = async (p: Party) => {
    // الحارس على مستندات الجهاز الأول، وبعدين الكاش كفحص سريع (لو الكاش شايف مستند ما اتحمّلش
    // على الجهاز لسه).
    if ((await deviceDocumentsOf(p)) > 0 || documentsOf(p) > 0) {
      toast.error(hasDocumentsMessage(p));
      return;
    }
    try {
      const outcome = await writeOrQueue({ op: "party_delete", args: { kind, id: p.id } });
      if (outcome === "queued") {
        qc.setQueryData<Party[]>([kind], (old) => (old ?? []).filter((x) => x.id !== p.id));
        toast.success(t("اتحذف على الجهاز وبيتبعت لوحده"));
        return;
      }
      await qc.invalidateQueries({ queryKey: [kind] });
      refreshAfterMoneyChange(qc);
      toast.success(t("تم الحذف"));
    } catch (e) {
      // الحارس رفض (القاعدة أو الطابور): الطرف عنده مستندات.
      if (
        e instanceof PartyHasDocumentsError ||
        String((e as { message?: string } | null)?.message ?? "").includes("PARTY_HAS_DOCUMENTS")
      ) {
        toast.error(hasDocumentsMessage(p));
        return;
      }
      toast.error(
        e instanceof NotAllowedError
          ? t("مش مسموح بحذف الحسابات — كلّم صاحب الحساب")
          : isNetworkFailure(e)
            ? t(NEEDS_CONNECTION)
            : t("تعذر الحذف — جرّب تاني"),
      );
    }
  };

  const s = search.trim().toLowerCase();
  /**
   * الرصيد بيتحسب **مرة** لكل طرف، مش جوه المقارنة.
   *
   * `displayedBalance` بتقرا `localStorage` (هل القايمة دي جاية من السيرفر؟) لما الرصيد مش شامل
   * الرصيد الافتتاحي. في الترتيب بالمبلغ، الدالة كانت بتتنادى داخل المقارنة — يعني آلاف المرات
   * (١٠٠٠ عميل × ~١٠ مقارنات = ~١٠ آلاف قراءة من التخزين في رندر واحد)، وده اللي كان بيخلي
   * /parties تاخد ٢.٤ ثانية على موبايل مينا و٣٠ ثانية على ١٠ آلاف فاتورة. الرقم نفسه ما اتغيّرش:
   * نفس الدالة، نفس المدخلات، بس مرة واحدة.
   */
  const balanceById = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of parties) {
      const out = round2(displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id)));
      m.set(p.id, out);
    }
    return m;
    // **`pendingOpening` في الـdeps** (٢٠ ديسمبر ٢٠٢٦): من غيرها الميمو بيفضل محفوظ بالقيمة القديمة
    // بعد الحفظ، لأن `parties` و`balMap` ما بيتغيروش ⇒ الرقم اللي بيترسم يفضل ٢٠٠ والـlog يقول
    // `forId = 100`. ده اللي خلّى أربع إصلاحات ما تبيّنش على الشاشة.
  }, [parties, balMap, partyType, pendingOpening]);
  const balanceOf = (p: Party) => balanceById.get(p.id) ?? 0;
  // When each account last moved: an invoice or a payment, whichever came last.
  const lastAt = useMemo(() => {
    if (dbLast) return dbLast;
    const m = new Map<string, number>();
    const note = (id: string | null | undefined, when: string) => {
      if (!id) return;
      const t = new Date(when).getTime();
      if (!Number.isFinite(t)) return;
      if ((m.get(id) ?? 0) < t) m.set(id, t);
    };
    for (const i of allInvoices) note(i.party_id, i.created_at);
    for (const p of allPayments) note(p.party_id, p.created_at);
    return m;
  }, [allInvoices, allPayments, dbLast]);
  /**
   * التاريخ اللي الحساب بيترتب بيه: آخر حاجة حصلت عليه (فاتورة أو سند)، واللي لسه محصلش عليه
   * حاجة بيتاخد يوم ما اتفتح. عميل اتضاف دلوقتي هو أحدث حساب عندنا، فما يصحّش ينزل تحت القايمة
   * لمجرد إن مفيش عليه فاتورة لسه (P55).
   */
  const whenById = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of parties) {
      const opened = new Date(p.created_at ?? "").getTime();
      m.set(p.id, Math.max(lastAt.get(p.id) ?? 0, Number.isFinite(opened) ? opened : 0));
    }
    return m;
  }, [parties, lastAt]);
  /**
   * الترتيب والفلترة مرة واحدة لكل تغيير، مش في كل رندر.
   *
   * `String.localeCompare(x, "ar")` بيبني `Collator` جوّه كل مقارنة — على ٥٠٠٠ عميل ده ~٦٠ ألف
   * مقارنة، وده اللي كان بياكل ~٨٠٠ مللي بعد ما الهيدر يرسم (مراجعة ٤٠). `Intl.Collator` واحد
   * متبني مرة واحدة بيدّي نفس الترتيب بجزء بسيط من التكلفة، والـ`useMemo` بيمنع إعادة الحساب في
   * كل رندر (الرندر بيتكرر مع كل ٥٠ صف جديد بينزلوا).
   */
  const collator = useMemo(() => new Intl.Collator("ar"), []);
  const list = useMemo(() => {
    const byName = (a: Party, b: Party) => collator.compare(a.name, b.name);
    const picked = s
      ? rows.filter((p) => normalizeArabicName(`${p.name} ${p.phone ?? ""}`).includes(normalizeArabicName(s)))
      : rows;
    // **الفلتر ما بيشتغلش والأرقام لسه مش محسوبة**: قبل ما الأرصدة توصل كل رصيد بيطلع ٠، والفلتر
    // كان هيخفي القايمة كلها ويقول للمستخدم إن مفيش عملاء. الشرط مربوط بـ`noBalanceFigure`.
    const filtered = hideZero && !noBalanceFigure ? picked.filter((p) => Math.abs(balanceById.get(p.id) ?? 0) > 0.004) : picked;
    const out = [...filtered];
    if (sort === "name") out.sort(byName);
    else if (sort === "recent")
      out.sort((a, b) => (whenById.get(b.id) ?? 0) - (whenById.get(a.id) ?? 0) || byName(a, b));
    else if (sort === "owedDesc") out.sort((a, b) => balanceOf(b) - balanceOf(a) || byName(a, b));
    else out.sort((a, b) => balanceOf(a) - balanceOf(b) || byName(a, b));
    return out;
  }, [rows, s, sort, collator, whenById, balanceById, hideZero, noBalanceFigure]);
  /**
   * القايمة وهي لسه بتنزّل: الصفوف اللي على الجهاز (واللي في الطابور) بتتعرض، والكلام عن «مفيش
   * بيانات» بيستنى التنزيل يخلص. كانت الشاشة تقول «معروض ٠ من ٠ — أضف أول عميل» وفوقها في الفوتر
   * «ما نزلش: الخطوة ٤ من ٣٠ — العملاء» (مراجعة ٢٠ ديسمبر).
   */
  const presence = listPresence({ rows: list.length, busy: listBusy, downloading: downloadStillRunning, partial: showingPartial });
  // الصفوف اللي تحت آخر واحد: أول ما تبان، ٥٠ كمان. البحث والفلترة بيصغّروا القايمة، فالحساب
  // بيتعمل على `list` نفسها.
  useEffect(() => {
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShownRows((n) => n + 50);
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shownRows, list.length]);

  const summarySection = () => ({
    title: isSupplier ? t("الموردين") : t("العملاء"),
    balanceLabel: isSupplier ? t("المستحق للمورد") : t("المستحق على العميل"),
    rows: list
      .map((p) => ({
        name: p.name,
        phone: p.phone,
        balance: round2(displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id))),
      }))
      .filter((r) => !hideZero || Math.abs(r.balance) > 0.004),
    // The search and «أصحاب الأرصدة فقط» narrow the rows on screen; the paper prints this figure
    // too, so a filtered total is never read as the whole book.
    allTotal: round2(parties.reduce((sum, p) => sum + displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id)), 0)),
    /**
     * **القايمة بتسجّل مجموعها** (٢٨ ديسمبر ٢٠٢٦، «الرئيسية تقرا من نفس المصدر»): نفس الدالة
     * (`displayedBalance` على `balMap`) — والسجل ده بيخلّي مطابقة الرئيسية بالقايمة رقم مقاس.
     */
    trace: noteNumbersTrace(storedUserId(), {
      at: Date.now(),
      screen: "parties",
      kind: partyType,
      value: round2(parties.reduce((sum, p) => sum + displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id)), 0)),
      rows: parties.length,
      source: balView?.source ?? "documents",
    }),
  });
  /**
   * **كشف العملاء/الموردين على الطابعة الحرارية** (٣٠ ديسمبر ٢٠٢٦): كان بيتطبع صورة واحدة مهما
   * طال — ٢٠٠+ عميل في لفة واحدة، والطابعة بترفضها أو بتقطع في نص سطر. دلوقتي الورقة بتتقسم
   * على صفوف (اسم + رصيد) وكل ورقة بتطلع لوحدها؛ على A4 مفيش تغيير (ورقة واحدة).
   */
  const printSummary = () => {
    const store = shopName(settings);
    const sections = [summarySection()];
    void printDocPages(accountsSummaryPagesHtml(store, sections, currencyOf(settings), settings), {
      text: accountsSummaryText(store, sections, currencyOf(settings)),
    });
  };
  const shareSummary = async () => {
    const r = await shareText(
      accountsSummaryText(
        shopName(settings),
        [summarySection()],
        currencyOf(settings),
      ),
    );
    if (r === "copied") toast.success(t("تم النسخ — الصقه في أي تطبيق"));
    else if (r === "failed") toast.error(t("مش قادر أنسخ — علّم النص وانسخه بنفسك"));
  };

  const exportCsv = () =>
    downloadXlsx(
      `${isSupplier ? t("الموردين") : t("العملاء")}-${cairoDay(new Date())}.xlsx`,
      [
        [
          t("الاسم"),
          t("الهاتف"),
          t("العنوان"),
          t("الرصيد الافتتاحي"),
          isSupplier ? t("المستحق للمورد") : t("المستحق على العميل"),
        ],
        ...list.map((p) => [
          p.name,
          p.phone ?? "",
          p.address ?? "",
          Number(p.opening_balance),
          round2(displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id))),
        ]),
      ],
    );

  const totals = useMemo(() => {
    const sumOf = (rows: Party[], type: "customer" | "supplier") =>
      round2(
        rows.reduce((acc, p) => acc + displayedBalance(balMap, type, p.id, p.opening_balance, pendingOpening.get(p.id)), 0),
      );
    const customers = sumOf(isSupplier ? otherParties : parties, "customer");
    const suppliers = sumOf(isSupplier ? parties : otherParties, "supplier");
    // Owed to the suppliers minus owed by the customers: what the shop still has to find.
    return { customers, suppliers, net: round2(suppliers - customers) };
  }, [parties, otherParties, balMap, isSupplier]);

  return (
    <div>
      <PageHeader
        back
        stackActions
        title={isSupplier ? t("الموردين") : t("العملاء")}
        actions={
          <div className="flex w-full items-center gap-1.5">
            <Button onClick={openNew} className="flex-1">
              <Plus /> {isSupplier ? t("مورد جديد") : t("عميل جديد")}
            </Button>
            <Button
              size="icon"
              variant="outline"
              className="shrink-0 rounded-xl"
              aria-label={t("طباعة كشف الحسابات")}
              onClick={printSummary}
              disabled={list.length === 0 || noBalanceFigure}
            >
              <Printer className="size-5" />
            </Button>
            <Button
              size="icon"
              variant="outline"
              className="shrink-0 rounded-xl"
              aria-label={t("مشاركة")}
              onClick={shareSummary}
              disabled={list.length === 0 || noBalanceFigure}
            >
              <MessageCircle className="size-5" />
            </Button>
            <ExportButton
              className="shrink-0 rounded-xl"
              onExport={exportCsv}
              disabled={list.length === 0 || noBalanceFigure}
            >
              <FileSpreadsheet className="size-5" />
            </ExportButton>
          </div>
        }
      />
      {/**
       * **«ناقص ٩ مستندات» اتشال** (٢٩ ديسمبر ٢٠٢٦): الرقم كان مقارنة بين عدّاد الجهاز وقايمة
       * السيرفر — مش تنزيل — وطلع على الشاشة في نفس الوقت اللي فيه شريطين أدق منه تحت:
       * «لسه ما نزلش من السيرفر» و«على الموبايل ولسه ما اترفع». تلاتة يقولوا نفس الحكاية برقمين
       * مختلفين = تناقض. الشريطين هما اللي بيفضلوا، وكل واحد بيقول اتجاهه.
       */}
      {/**
       * **العملاء والموردين على نفس الشاشة** (٣٠ ديسمبر ٢٠٢٦، البوابة: «الموردين ما بيطلعوش في
       * `/parties` الافتراضي — لازم `?kind=suppliers`»). الطريق الوحيد للموردين كان كارت في
       * «الحسابات»؛ اللي جوه الشاشة ما كانش قدامه أي طريق للتاب التاني، فالموردين يبقوا مخفيين.
       * التبديل بيغيّر `?kind=` بس — نفس الشاشة ونفس الصلاحيات (كل تاب بيتقفل لوحده).
       */}
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {(["customers", "suppliers"] as const).map((k) => (
          <Link
            key={k}
            to="/parties"
            search={{ kind: k }}
            className={`rounded-xl border px-3 py-2 text-center text-sm font-semibold ${
              kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"
            }`}
          >
            {k === "suppliers" ? t("الموردين") : t("العملاء")}
          </Link>
        ))}
      </div>
      <SearchBox value={searchInput} onChange={setSearchInput} placeholder={t("بحث بالاسم أو الهاتف...")} />
      <div className="mt-2">
        <p className="mb-1 text-xs text-muted-foreground">
          {t("الترتيب")}:{" "}
          <b className="text-primary">{t(SORTS.find(([k]) => k === sort)?.[1] ?? "الأحدث")}</b>
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {SORTS.map(([k, l]) => (
            <Button
              key={k}
              size="chip"
              variant={sort === k ? "chipActive" : "chip"}
              className="w-full"
              onClick={() => setSort(k)}
            >
              {t(l)}
            </Button>
          ))}
        </div>
      </div>
      {/* الزرار اللي مينا طلبه: يخفي اللي رصيدهم صفر من القايمة نفسها، مش من الورق بس. */}
      <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={hideZero}
          disabled={noBalanceFigure}
          onChange={(e) => setHideZero(e.target.checked)}
        />{" "}
        {t("إخفاء اللي رصيدهم صفر")}
        {noBalanceFigure && <span className="text-warning-deep">— {t("بيشتغل لما الأرصدة تتحسب")}</span>}
      </label>
      {presence.count && !notLoaded && (
        <p className="mt-3 text-xs text-muted-foreground">
          {t("معروض {a} من {b}", { a: String(list.length), b: String(rows.length) })}
        </p>
      )}
      {/* القايمة الرسمية ما نزلتش: بنقول ده صريح فوق الأطراف اللي في فواتير الجهاز، بدل ما نعرض
          لا حاجة أو نوهم إن دي القايمة الكاملة. */}
      {showingPartial && (
        <div className="mt-3 rounded-xl border border-dashed border-warning/60 bg-warning/10 p-3 text-center">
          <p className="text-xs font-bold text-warning-deep">
            {t("القايمة نزلت جزئيًا — دي الأطراف اللي في فواتيرك على الجهاز.")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("نزّل البيانات كاملة لما النت يبقى كويس، وساعتها دي بتختفي والقايمة الرسمية بتحل مكانها.")}
          </p>
        </div>
      )}
      <div className="mt-2 overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_minmax(6.5rem,auto)] items-center gap-x-2 border-b border-border bg-card/95 px-3 py-2 text-xs font-semibold text-muted-foreground backdrop-blur sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
          <span>{t("الاسم")}</span>
          <span className="text-start">{t("المستحق")}</span>
          <span className="col-span-2 text-end sm:col-span-1 sm:w-[7.5rem] sm:text-center">{t("إجراءات")}</span>
        </div>
        {/* **حالة فاضية بكلام** (٢٣ ديسمبر ٢٠٢٦، ٣١٢): جهاز جديد كان بيعرض عناوين الجدول وبس، من غير
            أي كلمة تقول إن مفيش عملاء ولا إن فيه زرار يضيف. العنوان الفاضي شكله عطل، مش شاشة فاضية. */}
        {presence.empty && (
          <EmptyState>
            {isSupplier ? t("مفيش موردين لسه — اضغط + مورد جديد") : t("مفيش عملاء لسه — اضغط + عميل جديد")}
          </EmptyState>
        )}
        {/* الفلتر خبّى الكل: لازم يتقال إن السبب هو الفلتر، مش إن مفيش عملاء. */}
        {!presence.empty && list.length === 0 && hideZero && !noBalanceFigure && (
          <EmptyState>
            {t("كلهم رصيدهم صفر — شيل علامة «إخفاء اللي رصيدهم صفر» عشان تشوفهم")}
          </EmptyState>
        )}
        {list.slice(0, shownRows).map((p) => {
          const bal = displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id));
          // رقم الطرف ده بيختلف عن صف السيرفر؟ ده اللي بيقول «ناقص» — مش رقم عام للجهاز.
          const rowDisagrees = balMap.disagreements.some(
            (d) => d.partyType === partyType && d.partyId === p.id && Math.abs(d.difference) > 0.004,
          );
          /**
           * **مكان العميل/المورد في الكارت** (طلب مينا، ٢٤ ديسمبر ٢٠٢٦): كان في شيت التعديل بس.
           * الخريطة نفسها مش هنا — الكارت بيعرض الاسم، ودوسة عليه تفتح الخريطة في تاب جديد.
           * القراءة من خريطة واحدة اتحسبت مرة (`partyLocations`)، مش قراءة لكل صف.
           */
          const where = partyLocations[p.id];
          return (
            <div
              key={p.id}
              className="grid grid-cols-[minmax(0,1fr)_minmax(6.5rem,auto)] items-center gap-x-2 gap-y-1 border-b border-border/60 px-3 py-2.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_9rem_auto]"
            >
              <Link
                to="/statement/$kind/$id"
                params={{ kind, id: p.id }}
                className="min-w-0"
              >
                <p className="whitespace-normal break-words text-[15px] leading-snug font-extrabold tracking-tight">
                {(p as PendingParty).pending && showsQueueWords() && (
                  <span className="me-1 inline-block rounded-md bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">
                    {t("بانتظار الإرسال")}
                  </span>
                )}
                {p.name}
              </p>
                {p.phone && (
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <Phone className="size-3 opacity-70" />
                  <span dir="ltr">{p.phone}</span>
                </p>
              )}
                {where && (
                  <span
                    role="link"
                    className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-primary underline"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      window.open(mapLinkFor(where), "_blank");
                    }}
                  >
                    📍 {locationLabel(where)}
                  </span>
                )}
              </Link>
              <Link
                to="/statement/$kind/$id"
                params={{ kind, id: p.id }}
                className="block min-w-0 text-start"
              >
                <span className="block text-xs font-medium text-muted-foreground">
                  {noBalanceFigure
                    ? t("الرصيد غير متاح")
                    : isSupplier
                      ? bal < -0.004
                        ? t("رصيد لنا عند المورد")
                        : t("المستحق للمورد")
                      : bal < -0.004
                        ? t("رصيد للعميل (له)")
                        : t("المستحق على العميل")}
                </span>
                {!noBalanceFigure && (
                  <span
                    className={`text-[15px] font-bold tabular-nums ${partyBalanceTone(bal, isSupplier ? "supplier" : "customer")}`}
                  >
                    {/**
                     * **«ناقص» للطرف اللي عليه نقص، مش للقايمة كلها** (٢٩ ديسمبر ٢٠٢٦، مينا شاف كل
                     * الأرصدة «ناقص»). `missingDocs` رقم عام للجهاز، مش حالة الطرف: الطرف اللي رقمه
                     * بيختلف عن صف السيرفر (`disagreements`) هو اللي عليه نقص فعلي، والباقي بيعرض رقمو.
                     * البانر فوق لسه بيقول المستندات بتنزل.
                     */}
                    {rowDisagrees ? (
                      <span className="text-muted-foreground">{t("ناقص")}</span>
                    ) : (
                      <Money value={bal < -0.004 ? Math.abs(bal) : bal} settings={settings} />
                    )}
                  </span>
                )}
                {!isSupplier && Number(p.credit_limit) > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {t("حد الائتمان:")} {moneyWithCurrency(Number(p.credit_limit), settings)}
                  </span>
                )}
              </Link>
              <div className="col-span-2 flex items-center justify-end gap-0.5 sm:col-span-1">
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={t("واتساب")}
                disabled={balancesMissing}
                onClick={() =>
                  p.phone
                    ? openWhatsapp(
                        isSupplier
                          ? t("المستحق لكم عند {store}: {v}.", {
                              store: shopName(settings),
                              v: moneyWithCurrency(Math.abs(bal), settings),
                            })
                          : t("عميلنا الكريم {name}، المستحق عليكم لـ{store}: {v}.", {
                              name: p.name,
                              store: shopName(settings),
                              v: moneyWithCurrency(Math.abs(bal), settings),
                            }),
                        p.phone,
                        settings.whatsapp_country_code,
                      )
                    : toast.error(t("مفيش رقم محفوظ — ضيف رقم {name} الأول", { name: p.name }))
                }
              >
                <MessageCircle className="text-whatsapp" />
              </Button>
              <Button asChild variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t("كشف حساب")}>
                <Link to="/statement/$kind/$id" params={{ kind, id: p.id }}>
                  <FileText className="text-info" />
                </Link>
              </Button>
              {/* **العميل اللي لسه على الجهاز بيتعدّل ويتشال كمان** (٢٥ ديسمبر ٢٠٢٦، vc277):
                  الشرط كان بيخفي الأزرار لأي طرف لسه في الطابور (`pending`)، وكل عميل اتعمل على
                  الجهاز في وضع محلي في الطابور — فالشاشة كانت بلا «تعديل» ولا «حذف» خالص. */}
              {isAdmin && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={t("تعديل")}
                    onClick={() => openEdit(p)}
                  >
                    <Pencil className="text-muted-foreground" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={(p.active ?? true) ? t("إيقاف") : t("تشغيل")}
                    onClick={() => void toggleActive(p)}
                  >
                    {(p.active ?? true) ? <Ban className="text-muted-foreground" /> : <RotateCcw className="text-success" />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label={t("حذف")}
                    onClick={() => setToDelete(p)}
                  >
                    <Trash2 className="text-destructive-deep" />
                  </Button>
                </>
              )}
              </div>
            </div>
          );
        })}
        {list.length === 0 &&
          /**
           * **البحث الأول** (٢٣ ديسمبر ٢٠٢٦، ٢٤٦): «لسه بتنزّل» كانت بتغلب على «مفيش نتايج»، فالمستخدم
           * اللي عنده بيانات وبيعمل بحث مش لاقي حاجة كان يقرا إن قايمته لسه ما نزلتش. البحث ليه
           * جملته، وبعدها حالة التنزيل.
           */
          (search.trim() ? (
            <div className="py-6 text-center">
              <p className="text-sm text-muted-foreground">{t("مفيش نتايج للبحث ده")}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                }}
              >
                {t("مسح البحث")}
              </Button>
            </div>
          ) : notLoaded ? (
            <NotLoadedState what={isSupplier ? t("الموردين") : t("العملاء")} queryKey={[kind]} />
          ) : presence.downloading ? (
            // لسه بتنزّل: ما نقولش «مفيش بيانات» ولا «أضف أول عميل» — ده اللي كان بيخلي اللي حفظ
            // عميل دلوقتي يفتكر البرنامج ضيّعه.
            <ListDownloading what={isSupplier ? t("الموردين") : t("العملاء")} />
          ) : (
            <EmptyState
              action={
                <Button className="rounded-xl bg-primary-fill px-4 py-2 text-sm font-bold text-primary-foreground" onClick={() => openNew()}>
                  {isSupplier ? t("مورد جديد") : t("عميل جديد")}
                </Button>
              }
            >
              {isSupplier ? t("مفيش موردين لسه — ضيف أول مورد") : t("مفيش عملاء لسه — ضيف أول عميل")}
            </EmptyState>
          ))}
        {/* الباقي بينزل مع التمرير: علامة تحت آخر صف، أول ما تبان الشاشة بتزيد ٥٠. */}
        {list.length > shownRows && (
          <div
            ref={moreRef}
            className="py-2 text-center text-xs text-muted-foreground"
            data-testid="parties-more"
          >
            {t("معروض {a} من {b} — اسحب لتحميل الباقي", {
              a: String(Math.min(shownRows, list.length)),
              b: String(list.length),
            })}
          </div>
        )}
      </div>

      {showServerSummary && (
            <div className="border-t border-border bg-muted/60 px-3 py-2 text-xs leading-relaxed">
              <div className="font-semibold">
                {t("ملخص أرصدة من السيرفر")}{" "}
                <span className="font-normal text-muted-foreground">
                  {t("— مش كشف حركة، ومش إجمالي من مستندات الموبايل")}
                </span>
              </div>
              {/**
                * **رقم مقابل «غير متاح» في نفس الشاشة** (٢٦ ديسمبر ٢٠٢٦): الصفوف كانت بتقول «الرصيد
                * غير متاح» والملخص تحت يقول «إجمالي حساب العملاء ٠ ج.م» — رقمين متضادين لنفس الحساب
                * على جهاز فاضي. لما الرقم مش معروف، الملخص بيقول «—» زي الصفوف بالحرف.
                */}
              <div className="mt-1 flex items-center justify-between">
                <span>{t("إجمالي حساب العملاء")}</span>
                <span className="w-[9rem] text-start font-bold tabular-nums">
                  {noBalanceFigure ? t("—") : <Money value={Math.abs(serverTotals.customers)} settings={settings} after={totalSideWord(serverTotals.customers, "customer") && `(${totalSideWord(serverTotals.customers, "customer")})`} />}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{t("إجمالي حساب الموردين")}</span>
                <span className="w-[9rem] text-start font-bold tabular-nums">
                  {noBalanceFigure ? t("—") : <Money value={Math.abs(serverTotals.suppliers)} settings={settings} after={totalSideWord(serverTotals.suppliers, "supplier") && `(${totalSideWord(serverTotals.suppliers, "supplier")})`} />}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{serverTotals.net < 0 ? t("الصافي (لنا)") : t("الصافي (علينا)")}</span>
                <span className="w-[9rem] text-start font-bold tabular-nums">
                  {noBalanceFigure ? t("—") : <Money value={Math.abs(serverTotals.net)} settings={settings} />}
                </span>
              </div>
              <div className="mt-1 text-muted-foreground">
                {t("الأرقام دي محسوبة على السيرفر من كل المستندات، ومستندات الموبايل لسه ناقصة — عشان كده الأرقام اللي فوق «غير متاح».")}
              </div>
            </div>
          )}
      {pendingDocs > 0 && showsQueueWords() && (
            <div className="border-t border-border px-3 py-2 text-xs font-semibold text-muted-foreground">
              {/*
                **الاتجاه مكتوب** (٢٧ ديسمبر ٢٠٢٦، عيب #٣): الرقمين اللي في الصندوق بيعدّوا حاجتين
                مختلفتين — واحد «لسه ما نزلش من السيرفر» والتاني «على الموبايل ولسه ما اترفع». من غير
                كلمة الاتجاه، ٠ و١٤ جنب بعض بيتقروا كتناقض. الكلمتين بقوا صريحين، والأرقام ما اتغيّرتش.
              */}
              {t("على الموبايل ولسه ما اترفع للسيرفر: {n}", { n: arabicCount(pendingDocs, "مستند", "مستندين", "مستندات") })}
            </div>
          )}
      {gateReason.code === "ok-device" && !noBalanceFigure ? (
        <p className="mx-1 mt-2 text-xs leading-relaxed text-muted-foreground">{gateReason.detail}</p>
      ) : null}
      {/*
        **مفيش نافذة لما مفيش حاجة ناقصة** (٢٨ ديسمبر ٢٠٢٦، كلام مينا: «الفواتير دايمًا بتقول لي مش موجود
        على الجهاز»). الشاشة كانت بتطبع «الرقم ده من ١٤٧٥٥ مستند، وفيه ٠ لسه ما نزلش — السبب: نسخة
        الفواتير والسندات لسه ناقصة». صفر ناقص و«لسه ناقصة» في سطر واحد = تناقض بيخلّي الرقم يبان
        مشكوك فيه وهو كامل. النافذة بقت بتظهر بس لما فيه مستند فعلًا ناقص (سندات أقل من اللي اتسجل،
        أو أرصدة السيرفر مش على الجهاز)، وسطر «الرقم ده من N مستند» بيتشال لما مفيش ناقص.
      */}
      {!figuresTrusted && gateWhy && (paymentsShort > 0 || balancesMissing) ? (
        <p className="mx-1 mt-2 rounded-xl bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {paymentsShort > 0 && docsOnDevice > 0
            ? t("الرقم ده من {docs} مستند على الجهاز، وفيه {pending} لسه ما نزلش — السبب: {why}", {
                docs: String(docsOnDevice),
                pending: String(Math.max(pendingDocs, 0)),
                why: gateWhy,
              })
            : t("الرقم ده من المستندات اللي على الموبايل — وفيه {pending} لسه ما نزلش. السبب: {why}", {
                pending: String(Math.max(pendingDocs, 0)),
                why: gateWhy,
              })}
          {/* زرار واحد يخلّص التنزيل بدل ما الشاشة تقول «ناقص» وما فيش حل قدامه. */}
          <DownloadNowButton what={t("الفواتير والسندات")} />
        </p>
      ) : null}
      {!notLoaded && (
        <div className="mt-3 rounded-xl border border-border shadow-card">
          {/* A half-downloaded phone disagrees with the server by definition. Saying «السيرفر بيقول رقم
              مختلف» before the lists have landed turns a download in progress into a scare about the
              numbers, so the warning waits for the walk to finish (Mena, 14 December 2026). */}
          {/* **الشريط مش مكانه في الوضع المحلي** (٢٥ ديسمبر ٢٠٢٦، vc279): السيرفر مش مصدر حقيقة على
              جهاز المندوب، فتحذير «السيرفر بيقول رقم مختلف» بيقلق بلا سبب. التفاصيل لسه في نافذة
              «فحص الأرصدة» اللي بتفتح من التحصيلات. */}
          {mayPush() && balMap.disagreements.length > 0 && !downloadStillRunning && (
            <button
              type="button"
              className="block w-full whitespace-normal rounded-t-xl border-b border-warning/40 bg-warning/10 px-3 py-2.5 text-start text-xs font-semibold leading-relaxed text-foreground"
              onClick={() => setShowDisagreements(true)}
            >
              {t("الأرقام دي محسوبة من الفواتير والسندات على الموبايل. السيرفر بيقول رقم مختلف في {n} طرف — اضغط للتفاصيل", {
                n: String(balMap.disagreements.length),
              })}
            </button>
          )}
          <div className="flex items-center justify-between bg-muted px-3 py-2 text-sm">
            <span className="font-semibold">{t("إجمالي حساب العملاء")}</span>
            <span className="w-[9rem] text-start font-bold tabular-nums">{noBalanceFigure ? t("غير متاح") : <Money value={Math.abs(totals.customers)} settings={settings} after={totalSideWord(totals.customers, "customer") && `(${totalSideWord(totals.customers, "customer")})`} />}</span>
          </div>
          <div className="flex items-center justify-between border-t border-border bg-muted px-3 py-2 text-sm">
            <span className="font-semibold">{t("إجمالي حساب الموردين")}</span>
            <span className="w-[9rem] text-start font-bold tabular-nums">{noBalanceFigure ? t("غير متاح") : <Money value={Math.abs(totals.suppliers)} settings={settings} after={totalSideWord(totals.suppliers, "supplier") && `(${totalSideWord(totals.suppliers, "supplier")})`} />}</span>
          </div>
          <div className="flex items-center justify-between border-t border-border bg-primary-soft px-3 py-2 text-sm text-primary-deep">
            <span className="font-semibold">
              {noBalanceFigure
                ? t("الصافي")
                : Math.abs(totals.net) < 0.004
                ? t("الصافي")
                : totals.net < 0
                  ? t("الصافي (لنا)")
                  : t("الصافي (علينا)")}
            </span>
            <span className="w-[9rem] text-start font-bold tabular-nums">{noBalanceFigure ? t("غير متاح") : <Money value={Math.abs(totals.net)} settings={settings} />}</span>
          </div>
          {balMap.disagreements.length > 0 && (
            <Dialog open={showDisagreements} onOpenChange={setShowDisagreements}>
              <DialogContent className="max-w-sm">
                <DialogHeader>
                  <DialogTitle>{t("أرقام السيرفر مش زي المستندات")}</DialogTitle>
                </DialogHeader>
                <p className="text-xs text-muted-foreground">
                  {t("الرقم اللي على الشاشة محسوب من الفواتير والسندات اللي على الموبايل. ده اللي السيرفر شايله، والفرق بينهم:")}
                </p>
                <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto text-xs">
                  {balMap.disagreements.slice(0, 100).map((d) => (
                    <li key={`${d.partyType}:${d.partyId}`} className="rounded-lg border border-border p-2">
                      <p className="font-bold">
                        {nameOf(d.partyId) ?? t("{kind} — {id}", {
                          kind: d.partyType === "supplier" ? t("مورد") : t("عميل"),
                          id: d.partyId.slice(0, 8),
                        })}
                      </p>
                      {phoneOf(d.partyId) && (
                        <p className="text-xs text-muted-foreground" dir="ltr">{phoneOf(d.partyId)}</p>
                      )}
                      <p className="text-muted-foreground">
                        {t("على الشاشة: {a} · السيرفر: {b} · الفرق: {c}", {
                          a: moneyWithCurrency(d.device, settings),
                          b: moneyWithCurrency(d.server, settings),
                          c: moneyWithCurrency(d.difference, settings),
                        })}
                      </p>
                    </li>
                  ))}
                </ul>
                <Button variant="outline" className="mt-3 w-full" onClick={() => setShowDisagreements(false)}>
                  {t("تمام")}
                </Button>
              </DialogContent>
            </Dialog>
          )}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>
              {editing ? t("تعديل") : isSupplier ? t("مورد جديد") : t("عميل جديد")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2.5">
            <div className="space-y-1">
              <Input
                placeholder={t("الاسم *")}
                aria-label={t("الاسم")}
                value={form.name}
                aria-invalid={nameError ? true : undefined}
                className={nameError ? "border-destructive" : undefined}
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value });
                  if (nameError) setNameError(null);
                }}
              />
              {nameError && <p role="alert" className="text-xs font-bold text-destructive-deep">{nameError}</p>}
            </div>
            {/* الهاتف في الفورم الأساسي: البرنامج بيستخدمه في واتساب، ومن غير ما يتسجل
                الميزة نفسها مش شغالة — فمكانه مش ورا «تفاصيل أكتر» (٢٣ ديسمبر ٢٠٢٦). */}
            <Input
              placeholder={t("رقم الهاتف")}
              aria-label={t("رقم الهاتف")}
              inputMode="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
            <button
              type="button"
              className="w-full text-start text-xs font-bold text-primary underline underline-offset-4"
              onClick={() => setMore((v) => !v)}
            >
              {more ? t("إخفاء التفاصيل") : t("تفاصيل أكتر")}
            </button>
            {more && (
            <>
            <Input
              placeholder={t("الكود (اختياري)")}
              inputMode="numeric"
              dir="ltr"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
            <Input
              placeholder={t("العنوان")}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
            {/**
             * **مكان العميل/المورد** (طلب مينا، ٢٢ و٢٤ ديسمبر ٢٠٢٦): اختياري تمامًا، و**الإذن
             * بيتطلب عند الاستخدام بس** — لما يدوس الزرار، مش أول ما الشاشة تفتح. مفيش مكان
             * متسجل = مفيش سطر، ومفيش طلب إذن.
             */}
            <div className="space-y-1">
              <button
                type="button"
                className="w-full text-start text-xs font-bold text-primary underline underline-offset-4"
                onClick={() => void captureLocation()}
              >
                {isSupplier
                  ? partyLocation
                    ? t("غيّر مكان المورد على الخريطة")
                    : t("سجّل مكان المورد على الخريطة")
                  : partyLocation
                    ? t("غيّر مكان العميل على الخريطة")
                    : t("سجّل مكان العميل على الخريطة")}
              </button>
              {partyLocation ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <a href={mapLinkFor(partyLocation)} target="_blank" rel="noreferrer" className="font-semibold text-primary underline">
                    {locationLabel(partyLocation)}
                  </a>
                  <button
                    type="button"
                    className="text-xs text-destructive-deep underline"
                    onClick={() => {
                      const uid = storedUserId();
                      if (uid && editing) clearPartyLocation(uid, editing.id);
                      setPartyLocation(null);
                    }}
                  >
                    {t("امسح المكان")}
                  </button>
                </div>
              ) : null}
              {locationNote ? <p className="text-xs text-muted-foreground">{locationNote}</p> : null}
            </div>
            {isAdmin && (
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">{t("رصيد افتتاحي")}</span>
                <NumberField
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
                  placeholder={t("سيبه فاضي لو مفيش")}
                  value={form.opening}
                  onValue={(v) => setForm({ ...form, opening: v })}
                  emptyWhenZero
                />
              </label>
            )}
            {!isSupplier && (
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">{t("قايمة الأسعار")}</span>
                <Select
                  value={form.price_list_id || "default"}
                  onValueChange={(v) =>
                    setForm({ ...form, price_list_id: v === "default" ? "" : v })
                  }
                >
                  <SelectTrigger aria-label={t("قايمة الأسعار")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">{t("القايمة الافتراضية")}</SelectItem>
                    {priceLists.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            {isAdmin && !isSupplier && (
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("حد الائتمان (0 = بلا حد)")}
                </span>
                <NumberField
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
                  placeholder={t("بلا حد")}
                  value={form.credit_limit}
                  onValue={(v) => setForm({ ...form, credit_limit: v })}
                  emptyWhenZero
                />
              </label>
            )}
            </>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={save} disabled={saving}>
              {saving ? "..." : t("حفظ")}
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("إلغاء")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف")}
        description={t('حذف "{v0}"؟ الحذف بيتم بس لو مفيش عليه فواتير ولا سندات — غير كده استخدم «إيقاف».', { v0: toDelete?.name ?? "" })}
        confirmLabel={t("حذف")}
        onConfirm={() => toDelete && remove(toDelete)}
      />
    </div>
  );
}
