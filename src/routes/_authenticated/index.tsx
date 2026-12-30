import { useAllowed } from "@/components/app/NotAllowed";
import { traceOpen } from "@/lib/open-trace";
import { pendingOpeningsNow } from "@/lib/pending-opening";
import { createFileRoute, Link } from "@tanstack/react-router";
import { shopName } from "@/lib/share";
import { useIsFetching, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { settleWithin } from "@/lib/prefetch";
import { useOrdersSeen } from "@/lib/orders-seen";
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  Tags,
  Bell,
  ClipboardList,
  CloudUpload,
  FileBadge,
  Gift,
  HandCoins,
  History,
  MapPinCheck,
  MoveHorizontal,
  Package,
  PackageSearch,
  Redo2,
  SearchCheck,
  ShoppingCart,
  Store,
  Tag,
  Truck,
  Undo2,
  UserCog,
  Users,
  Wallet,
  Warehouse as WarehouseIcon,
  Zap,
  MoreHorizontal,
} from "lucide-react";
import {
  chequesQuery,
  ordersQuery,
  homeSummaryQuery,
  notificationsQuery,
  partiesQuery,
  partyBalancesQuery,
  productsQuery,
  recentInvoicesQuery,
  localDbSalesQuery,
  localDbRecentQuery,
  settingsQuery,
  teamQuery,
  warehousesQuery,
} from "@/lib/data";
import { displayedBalance, salesBreakdown } from "@/lib/accounting";
import {
  balanceTileSide,
  HOME_SALE_TYPES,
  homeMissing,
  invoicesUnknown,
  partiesUnknown,
  salesTile,
} from "@/lib/home-tiles";
import { addDays, cairoDay, cairoMonth, firstOfMonth } from "@/lib/cairo-time";
import {
  formatDate,
  formatDateTime,
  invoiceNo,
  round2,
  moneyWithCurrency,
  arabicCount,
} from "@/lib/format";
import { Money } from "@/components/app/Money";
import { EMPTY_SETTINGS, INVOICE_TYPE_LABELS, type Invoice } from "@/lib/types";
import { stockAlertSentence, stockAlertTotal } from "@/lib/stock-alert";
import type { Order } from "@/lib/types";

import { isLocalOnly } from "@/lib/local-only";
import { noteNumbersTrace } from "@/lib/numbers-trace";
import { storedUserId } from "@/lib/auth-session";
import {
  countPendingDocuments,
  useInvoicesWithPendingLoose,
  usePartiesWithPendingLoose,
  usePartyBalanceMapDeviceFirst,
  usePendingQueue,
  usePendingWrites,
} from "@/lib/pending";
import { OfflineReadyCard } from "@/components/app/OfflineReadyCard";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded, useServedSavedAt } from "@/lib/offline-status";
import { readHomeSnapshot, writeHomeSnapshot } from "@/lib/home-snapshot";
import { useWarmState } from "@/lib/warmup";
import { t } from "@/lib/i18n";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { useInventoryRows } from "@/lib/inventory-source";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({
    meta: [
      { title: "الرئيسية — المندوب" },
      {
        name: "description",
        content: "ملخص مبيعات اليوم والشهر ومستحقات العملاء والموردين مع الإجراءات السريعة.",
      },
      { property: "og:title", content: "الرئيسية — المندوب" },
      {
        property: "og:description",
        content: "ملخص مبيعات اليوم والشهر ومستحقات العملاء والموردين.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  /**
   * التحميل المسبق مالهوش سلطة على فتح الشاشة.
   *
   * كان `Promise.all` على ١١ قايمة، والراوتر بيعرض شاشة «بنجيب البيانات…» طول ما اللودر شغال: على
   * نت بطيء أو فاشل، أبطأ قايمة منهم كانت بتحدد مدة السبنر الكامل — على جهاز فيه البيانات أصلاً
   * (Mena، 16 ديسمبر: «أول ما بيفتح بياخد وقت طويل في التحميل، عاوزين نلغيها»). دلوقتي اللودر
   * بيدي القوايم ١٥٠ مللي وبعدها الشاشة تفتح؛ اللي ما خلصش بيكمّل في الخلفية وبيوصل الكاش لما يوصل.
   * الشاشة نفسها بتقرا من نسخة الجهاز (copy-first) زي ما هي.
   */
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin(
      [
        qc.ensureQueryData(homeSummaryQuery()),
        qc.ensureQueryData(recentInvoicesQuery()),
        qc.ensureQueryData(partiesQuery("customers")),
        qc.ensureQueryData(partiesQuery("suppliers")),
        qc.ensureQueryData(partyBalancesQuery()),
        qc.ensureQueryData(productsQuery()),
        qc.ensureQueryData(settingsQuery()),
        qc.ensureQueryData(teamQuery()).catch(() => null),
        qc.ensureQueryData(warehousesQuery()).catch(() => []),
        qc.ensureQueryData(notificationsQuery()).catch(() => []),
        qc.ensureQueryData(chequesQuery()).catch(() => []),
      ],
      150,
    ),
  component: Home,
});

const ACTIONS = [
  {
    title: "بيع سريع",
    sub: "بدون عميل (كاشير)",
    to: "/new-invoice",
    type: "sale",
    pos: "1",
    icon: Zap,
    tile: "bg-tile-1",
  },
  {
    title: "فاتورة بيع",
    sub: "نقدي أو آجل",
    to: "/new-invoice",
    type: "sale",
    icon: ShoppingCart,
    tile: "bg-tile-2",
  },
  {
    title: "فاتورة شراء",
    sub: "توريد من مورد",
    to: "/new-invoice",
    type: "purchase",
    icon: Truck,
    tile: "bg-tile-2",
  },
  {
    title: "مرتجع بيع",
    sub: "استرجاع من عميل",
    to: "/new-invoice",
    type: "sale_return",
    icon: Undo2,
    tile: "bg-tile-3",
  },
  {
    title: "مرتجع شراء",
    sub: "إرجاع لمورد",
    to: "/new-invoice",
    type: "purchase_return",
    icon: Redo2,
    tile: "bg-tile-8",
  },
  {
    title: "عرض سعر",
    sub: "يتحول لفاتورة بضغطة",
    to: "/quotations",
    icon: FileBadge,
    tile: "bg-tile-5",
  },
  {
    title: "طلبيات",
    sub: "طلبات العملاء بمواعيد التسليم",
    to: "/orders",
    icon: ClipboardList,
    tile: "bg-tile-4",
  },
  {
    title: "زيارات اليوم",
    sub: "من اتزار ومن فاضل",
    to: "/visits",
    icon: MapPinCheck,
    tile: "bg-tile-9",
  },
  {
    title: "حركة الصنف",
    sub: "حركات الأصناف",
    to: "/product-movement",
    icon: MoveHorizontal,
    tile: "bg-tile-4",
  },
  { title: "الأصناف", sub: "الأصناف والأسعار", to: "/products", icon: Package, tile: "bg-tile-5" },
  {
    title: "بحث الأصناف",
    sub: "صنف في فواتير العملاء والموردين",
    to: "/item-search",
    icon: SearchCheck,
    tile: "bg-tile-6",
  },
  {
    title: "العملاء",
    sub: "حسابات العملاء",
    to: "/parties",
    kind: "customers",
    icon: Users,
    tile: "bg-tile-6",
  },
  {
    title: "الموردين",
    sub: "حسابات الموردين",
    to: "/parties",
    kind: "suppliers",
    icon: UserCog,
    tile: "bg-tile-7",
  },
  { title: "السندات", sub: "قبض وصرف", to: "/payments", icon: HandCoins, tile: "bg-tile-8" },
  { title: "الشيكات", sub: "متأخر ومستحق", to: "/cheques", icon: CalendarClock, tile: "bg-tile-3" },
  { title: "المصروفات", sub: "تسجيل المصروفات", to: "/expenses", icon: Wallet, tile: "bg-tile-3" },
  {
    title: "المخازن",
    sub: "الرئيسي والسيارات",
    to: "/warehouses",
    icon: WarehouseIcon,
    tile: "bg-tile-2",
  },
  { title: "التقارير", sub: "مبيعات وأرباح", to: "/reports", icon: BarChart3, tile: "bg-tile-9" },
  {
    title: "عروض الكميات",
    sub: "خصم أو بونص تلقائي",
    to: "/promotions",
    icon: Gift,
    tile: "bg-tile-1",
  },
  {
    title: "ضبط سعر البيع",
    sub: "عام أو حسب التاجر",
    to: "/pricing",
    icon: Tag,
    tile: "bg-tile-4",
  },
  {
    title: "قوائم الأسعار",
    sub: "سعر كل صنف لكل نوع عميل",
    to: "/price-lists",
    icon: Tags,
    tile: "bg-tile-5",
  },
  {
    title: "النسخ الاحتياطي",
    sub: "على جهازك أو درايف",
    to: "/backup",
    icon: CloudUpload,
    tile: "bg-tile-10",
  },
] as const;

function Home() {
  // «المزيد» في الإجراءات السريعة: الستة الأساسيين ظاهرين، والباقي بدوسة (٢٦ ديسمبر ٢٠٢٦).
  const [actionsExpanded, setActionsExpanded] = useState(false);
  // النداء ده محلي (ملخص الرئيسية كله من مستندات الجهاز)، وبيتنادى عشان خطوة التنزيل تفضل زي ما هي.
  const summaryQ = useQuery(homeSummaryQuery());
  // أحدث الفواتير من نفس المصدر اللي شاشة الفواتير وكشف الحساب بيقروا منه: المحلي واللي لسه ما
  // اتبعتش. قبل كده كانت أول ٦ صفوف من السيرفر لوحدها، فأي فاتورة لسه على الجهاز أو أي قراءة رجعت
  // فاضية كانت بتخلي الرئيسية تقول «لا توجد فواتير» والحساب فيه فواتير.
  // بلا تعليق: الرئيسية بترسم من اللقطة، والقايمة توصل بعدين (قياس: التعليق كان بيحبس أول رسم ٢٫٤ ثانية).
  /**
   * **أرقام الرئيسية من القاعدة، مش من قايمة في الرام** (٢٧ ديسمبر ٢٠٢٦): القايمة الكاملة كانت
   * بتفضل محجوزة (~٦ كيلو لكل فاتورة = ~٦٥ ميجا على مخزن مينا) عشان تلات أرقام وعدّاد وخمس صفوف.
   * بيع اليوم/الشهر والعدّاد بقوا من SQL (`localDbSalesQuery`)، والقايمة بقت صفحة ٥٠ صف
   * (`localDbRecentQuery`) — والاحتياطي هو القديم بالحرف لما القاعدة ما تكونش جاهزة.
   */
  const dbSales = useQuery(localDbSalesQuery());
  /**
   * **القايمة ما تفتحش القاعدة لما الأرقام جايه من الملخص** (٢٨ ديسمبر ٢٠٢٦): الملخص المحفوظ بيحمل
   * أحدث ٦ صفوف كمان (`home-sales-cache`)، فلو الأرقام من الملخص (`source === "cache"`) مفيش داعي
   * نبني القاعدة عشان القايمة — ولو الملخص مش معه صفوف، القايمة تجيب من القاعدة زي الأول.
   */
  const salesFromCache = dbSales.data?.source === "cache";
  const dbRecent = useQuery({
    ...localDbRecentQuery(),
    enabled: !!dbSales.data && !salesFromCache,
  });
  /**
   * **الفواتير ما تتحمّلش والقراءة من القاعدة لسه بتبدأ** (٢٨ ديسمبر ٢٠٢٦، قياس الذاكرة: الرئيسية
   * peak ٣٨٫٦ → steady ٦٨٫٣ ميجا). `enabled: !dbSales.data` كان بيسمح بالتحميل في اللحظة اللي
   * `dbSales.data` فيها `undefined` — يعني **قبل** ما القاعدة تجاوب — فالفواتير وبنودها (١٠٬٨٣١ +
   * ٥٤٬٢٨٧ صف) بتتحمّل في الرام وتفضل في كاش الكويري بعد ما الرقم يظهر من القاعدة أصلًا. الرقم
   * بيطلع من القاعدة، والنسخة الكاملة تفضل ماسكة الذاكرة.
   *
   * القاعدة: التحميل بس لما القاعدة **ترد** إنها مش قادرة (`null`) أو تفشل — مش وهي لسه بتحسب.
   */
  const allInvoices = useInvoicesWithPendingLoose({
    enabled: (dbSales.isSuccess && !dbSales.data) || dbSales.isError,
  });
  const cachedRecent = (dbSales.data as { recent?: Invoice[] } | undefined)?.recent ?? [];
  const listInvoices = salesFromCache
    ? cachedRecent
    : dbSales.data
      ? (dbRecent.data ?? [])
      : allInvoices;
  const branchView = useBranchView();
  const invoicesBusy = useIsFetching({ queryKey: ["invoices"] }) > 0;
  const settingsQ = useQuery(settingsQuery());
  const teamQ = useQuery(teamQuery());
  const notificationsQ = useQuery(notificationsQuery());
  /**
   * **نفس ليستة شاشة العملاء/الموردين** (٢٤ ديسمبر ٢٠٢٦، عيب ٣١٤): صفوف القاعدة **+ الطرفين اللي
   * لسه في طابور الكتابة**. الرئيسية كانت بتقرا `partiesQuery` لوحدها، فالعميل اللي بيتعمل مع فاتورة
   * لسه ما اترفعتش كان بيغيب عن الجمع تمامًا: كارت «مستحقات العملاء» يقول 0 والقايمة تقول الرقم
   * الصح لنفس الحساب. النداء ده مابيستناش حد — الطابور قراءة محلية، فالشاشة بتفتح زي ما هي.
   */
  const customers = usePartiesWithPendingLoose("customers");
  const suppliers = usePartiesWithPendingLoose("suppliers");
  const chequesQ = useQuery(chequesQuery());
  /**
   * **مفيش بوابة** (٢٠ ديسمبر ٢٠٢٦، مينا: «البيانات لسه بتنزل دي مش عايزين اي حاجه تبان منها خالص»):
   * الشاشة بتترسم من المحلي فورًا، والناقص بيتعرض على إنه ناقص جوه الشاشة نفسها — مش شاشة كاملة
   * بتحجز المستخدم. اللي مش موجود بييجي في الخلفية. (النسخة القديمة كانت تقف على شاشة تنزيل،
   * والقرار ده بيلغيها.)
   */
  const settings = settingsQ.data ?? EMPTY_SETTINGS;
  const team = teamQ.data ?? null;
  const notifications = notificationsQ.data ?? [];
  const cheques = chequesQ.data ?? [];
  const { data: orders } = useQuery({ ...ordersQuery(), placeholderData: [] as Order[] });
  /**
   * **حساب أرقام الرئيسية** (٢٦ ديسمبر ٢٠٢٦): أول ما الفواتير والأرصدة تبقى جاهزة، بنسجّل اللحظة —
   * ده اللي بيورينا إذا الـ١٣ ثانية في التخزين ولا في الحساب.
   */
  const invoiceCount = dbSales.data
    ? dbSales.data.count
    : Array.isArray(allInvoices)
      ? allInvoices.length
      : 0;
  useEffect(() => {
    if (invoiceCount > 0) traceOpen("أرقام الرئيسية", t("{n} فاتورة", { n: String(invoiceCount) }));
  }, [invoiceCount]);
  // Orders he has not opened yet: counted on this phone, cleared when he opens the orders screen.
  const { unseenCount } = useOrdersSeen(orders);
  // Per-party balances come from the database (party_balances), not from a download of every
  // invoice and payment, so the tiles keep the owed/credit split without the heavy lists.
  // الرقم من الجهاز وحده: الرئيسية ما تستناش السيرفر عشان ترسم.
  const balMap = usePartyBalanceMapDeviceFirst();
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  // A tile whose figure is not on the device must not read 0: zeros look like real money.
  // The two sales figures are built from the invoices on the device, and the two balances from the
  // parties on it. A dash belongs only where that list is genuinely absent - not where a summary
  // call the screen does not even read failed to answer.
  // القاعدة بترجّع الأرقام ⇒ القايمة الكاملة مش محمّلة **بالقصد**، ومش «ناقصة»: من غير كده
  // شريط «بعض البيانات مش موجودة» كان هيظهر على الرئيسية كل مرة (٢٧ ديسمبر ٢٠٢٦).
  // **`source` هو اللي بيحكم** (٢٨ ديسمبر ٢٠٢٦): الرقم اللي جاي من القاعدة كامل، واللي جاي من
  // مستندات الجهاز (والقاعدة لسه بتتبني) مش كامل بالضرورة — فالناقص يتقال زي ما كان.
  // «cache» نفس حكم «db»: الملخص المحفوظ بيتولد من القاعدة وبيتحقق ببصمة الكتابة قبل ما يتعرض
  // (`home-sales-cache.ts`)، فهو رقم كامل زي اللي جاي من القاعدة بالحرف.
  const salesFromDb = dbSales.data?.source === "db" || dbSales.data?.source === "cache";
  const invoicesMissing = !salesFromDb && useNotLoaded("invoices");
  // قايمة فاضية مش صفر: على جهاز لسه بينزّل، الفواتير مش موجودة بعد فالمجموع بيطلع 0 وده مش رقم.
  // الصفر بيبقى حقيقي بس لما خطوة «كل الفواتير» تكون خلصت والقايمة فاضية فعلاً.
  const warm = useWarmState();
  const invoicesStepDone = warm.finishedLabels.includes("كل الفواتير");
  const salesUnavailable = salesFromDb
    ? false
    : invoicesUnknown({
        missing: invoicesMissing,
        count: dbSales.data?.count ?? allInvoices.length,
        stepDone: invoicesStepDone,
        localOnly: isLocalOnly(),
      });
  // Both called, always: a hook on the right of || is skipped when the left one answers, and the
  // order of the hooks is the state of the screen.
  const customersMissing = useNotLoaded("customers");
  const suppliersMissing = useNotLoaded("suppliers");
  /**
   * **الرئيسية بتقرا نفس حكم شاشة العملاء** (٢٥ ديسمبر ٢٠٢٦): `balMap === null` كانت «مش معروفة»
   * على طول، والشاشة التانية بتقول ٠ على نفس الجهاز. صفر هو صفر.
   */
  const partiesMissing = partiesUnknown({
    customersMissing,
    suppliersMissing,
    balanceMapReady: balMap !== null,
    localOnly: isLocalOnly(),
  });
  const invoicesCopyAt = useServedSavedAt("invoices");
  // الأرقام دي محسوبة من مستندات الجهاز (رصيد افتتاحي + فواتير + سندات + الطابور)، فبتظهر أوفلاين
  // زي أونلاين. «—» تفضل بس لما مفيش نسخة محفوظة أصلاً: صفر مكان رقم حقيقي أسوأ من شرطة.
  const balancesMissing = useNotLoaded("party_balances");
  const recentMissing = useNotLoaded("invoices_recent");
  // تنبيهات الشيكات والمخزون والطلبيات بتتقرا من قوايم ليها هي. لما واحدة منهم ما تكونش على
  // الجهاز، الشاشة مكانت بتسكت: «مفيش شيك متأخر» و«مفيش صنف خلص» بيبقوا غياب تنبيه مش غياب
  // مشكلة، واللي بيعتمد على السكوت ده بيضيّع شيك (١٨ ديسمبر ٢٠٢٦).
  const chequesMissing = useNotLoaded("cheques");
  const productsMissing = useNotLoaded("products");
  const ordersMissing = useNotLoaded("orders");
  const alertsMissing = chequesMissing || productsMissing || ordersMissing;

  const me = team?.me ?? null;
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const unreadCount = isAdmin
    ? notifications.filter((n) => !n.read_by?.includes(me?.user_id ?? "")).length
    : 0;
  // Cheques that need him today: overdue ones and the ones due within a week. A cheque that is not
  // followed up is money lost quietly, so it gets a line on the home screen, not only its own page.
  const chequeWatch = useMemo(() => {
    const today = cairoDay(new Date());
    const soonKey = addDays(today, 7);
    const pending = cheques.filter((c) => c.status === "pending");
    const overdue = pending.filter((c) => c.due_date < today);
    const dueSoon = pending.filter((c) => c.due_date >= today && c.due_date <= soonKey);
    return { overdue, dueSoon };
  }, [cheques]);
  /**
   * **أزرار الشراء والموردين بتحترم المفتاح** (٢٥ ديسمبر ٢٠٢٦، مراجعة الصلاحيات): الرئيسية كانت
   * بتعرض «فاتورة شراء» و«مرتجع شراء» و«الموردين» لكل مندوب، ومحدش بيسأل عن الصلاحية — فيدوس،
   * يبني فاتورة كاملة، وبعدين الحفظ يترفض. القفل قبل الشغل، مش بعده.
   * `useAllowed` بترجّع `null` وهي لسه بتقرا — بنسيب الزرار ظاهر في الحالة دي (ما نخبيش عن المالك).
   */
  const canPurchaseInvoices = useAllowed("purchase_invoices");
  const canSuppliers = useAllowed("suppliers");
  const visibleActions = ACTIONS.filter((a) => {
    const type = (a as { type?: string }).type;
    const kind = (a as { kind?: string }).kind;
    if (type === "purchase" || type === "purchase_return") return canPurchaseInvoices !== false;
    if (kind === "suppliers") return canSuppliers !== false;
    return true;
  });
  const actions = isAdmin
    ? [
        ...visibleActions,
        {
          title: "سجل النشاط",
          sub: "من عمل إيه",
          to: "/activity",
          icon: History,
          tile: "bg-tile-7",
        } as const,
      ]
    : visibleActions;

  // بيع اليوم والشهر من مستندات الجهاز نفسها (فواتير السيرفر + الطابور): فواتير البيع **صافي بعد
  // المرتجعات** (قرار مينا ١٣ ديسمبر)، على يوم/شهر القاهرة. الرقم بيشتغل أوفلاين زي الأرصدة —
  // السيرفر بقى فحص مش مصدر. قبل كده كان رقم السيرفر (إجمالي بدون خصم مرتجعات) + الطابور.
  /**
   * **مبيعات · مرتجعات · صافي — تلاتة، مش رقم واحد بالسالب** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307):
   * يوم فيه مرتجع ١٥٠ وبس كان بيعرض «بيع اليوم = −١٥٠». مفيش بيع بالسالب.
   */
  const { today, month } = useMemo(() => {
    // القاعدة بتحسب التلاتة بنفس العمود المخزّن بنفس دوال البرنامج (salesEffect + kept) — نفس الرقم.
    if (dbSales.data) return { today: dbSales.data.today, month: dbSales.data.month };
    const d = cairoDay(new Date());
    const m = cairoMonth(new Date());
    return {
      today: salesBreakdown(allInvoices, (i) => cairoDay(i.created_at) === d),
      month: salesBreakdown(allInvoices, (i) => cairoMonth(i.created_at) === m),
    };
  }, [allInvoices, dbSales.data]);
  /** سطر تحت الكارت: المرتجعات والصافي، وبيظهر بس لما فيه مرتجع. */
  const splitNote = (b: { returns: number; net: number }) =>
    b.returns > 0 ? `${t("مرتجعات")} ${b.returns} · ${t("الصافي")} ${b.net}` : undefined;

  // The tiles show the same figure the accounts screen prints: the balances added up as they are,
  // so a customer in credit brings the total down by that credit. Showing only the positive side
  // made this card read 1,147 higher than the accounts screen under the same label. The credit is
  // still named under the figure, so the money owed back to those customers is not invisible.
  const side = (list: typeof customers, kind: "customer" | "supplier") => {
    let owed = 0;
    let credit = 0;
    // القوايم لسه ما وصلتش: صفر هنا معناه «مفيش فلوس»، والصح إن البطاقة تقول «—» (partiesMissing).
    if (!balMap) return { owed: 0, credit: 0, net: 0 };
    for (const p of list) {
      const bal = displayedBalance(
        balMap,
        kind,
        p.id,
        p.opening_balance,
        pendingOpenings.get(p.id),
      );
      if (bal > 0) owed += bal;
      else credit -= bal;
    }
    return { owed: round2(owed), credit: round2(credit), net: round2(owed - credit) };
  };
  const customerSide = side(customers, "customer");
  const supplierSide = side(suppliers, "supplier");
  /**
   * **الرئيسية بتسجّل الرقم اللي عرضته** (٢٨ ديسمبر ٢٠٢٦، مينا: «الشاشة الرئيسية تقرا من نفس المصدر»).
   * نفس دالة القايمة (`displayedBalance` على `partyBalanceMapOf`) — والسجل ده بيخلّي «نفس الرقم»
   * يتقاس: البوابة تقارن `home` بـ`parties` في `numbers-trace-v1`.
   */
  /**
   * **`balancesLive` بتتعرّف قبل الـeffect اللي بيقراها** (٢٨ ديسمبر ٢٠٢٦، بوابة `tsc`:
   * `TS2448 Block-scoped variable 'balancesLive' used before its declaration`). الـeffect كان
   * فوق تعريفها، و`tsc` رفضها — يعني ده كان خطأ نوع حقيقي مش تحذير.
   */
  const balancesLive = balMap !== null;
  useEffect(() => {
    const uid = storedUserId();
    if (!uid) return;
    const source = !balancesLive ? "snapshot" : (balMap?.source ?? "documents");
    noteNumbersTrace(uid, {
      at: Date.now(),
      screen: "home",
      kind: "customer",
      value: customerSide.net,
      rows: customers.length,
      source,
    });
    noteNumbersTrace(uid, {
      at: Date.now(),
      screen: "home",
      kind: "supplier",
      value: supplierSide.net,
      rows: suppliers.length,
      source,
    });
  }, [
    customerSide.net,
    supplierSide.net,
    customers.length,
    suppliers.length,
    balancesLive,
    balMap,
  ]);
  // الكارت بيعرض الرقم موجب ومعاه الكلمة (لنا/علينا/لهم) — نفس قراءة شاشة العملاء بالحرف.
  const customerTile = balanceTileSide(customerSide.net, partiesMissing, "customer");
  const supplierTile = balanceTileSide(supplierSide.net, partiesMissing, "supplier");
  /**
   * **الرئيسية بترسم من لقطة صغيرة قبل ما تلمس بيانات الجهاز** (٢٧ ديسمبر ٢٠٢٦، مينا: «عايز البرنامج
   * يظهر في خلال ثانية واحدة»). على جهاز فيه ١٠٨٠٠ فاتورة، حساب «بيع اليوم/الشهر» والأرصدة بيقرا
   * عشرات الميجابايت، فأول رسم بيطلع صفر أو شرطة لحد ما يخلص. اللقطة بتتكتب مع كل حفظ، والرسم الأول
   * بياخد منها؛ أول ما الحساب الحي يجهز، الرقم الحي بياخد مكانه في نفس اللحظة (مفيش رقم قديم بيفضل).
   */
  const snapshot = useMemo(() => readHomeSnapshot(), []);
  // القاعدة بترجّع الأرقام مباشرة ⇒ الرقم حي من أول لحظة (والقايمة الكاملة مش محمّلة أصلًا).
  const salesLive = !!dbSales.data || allInvoices.length > 0 || invoicesStepDone;
  const shownToday = salesLive ? today : (snapshot?.day ?? today);
  const shownMonth = salesLive ? month : (snapshot?.month ?? month);
  /**
   * **مفيش لقطة ومفيش أرقام ⇒ شرطة، مش صفر** (٢٧ ديسمبر ٢٠٢٦): أول فتح على جهاز جديد أو بعد مسح
   * البيانات، القايمة لسه ما وصلتش. صفر هناك معناه «مفيش بيع»، والصح «لسه مش معروف». الشرطة بتفضل
   * لحد ما الرقم الحي يوصل، وبعدها بتتبدل بيه.
   */
  const waitingForNumbers = !salesLive && !snapshot;
  const shownCustomers = balancesLive ? customerSide : (snapshot?.customers ?? customerSide);
  const shownSuppliers = balancesLive ? supplierSide : (snapshot?.suppliers ?? supplierSide);
  /**
   * **رقم لسه ما اتحسبش ما يطبعش صفر** (٢٧ ديسمبر ٢٠٢٦): أثناء بناء قاعدة الجهاز `balancesLive` فولس
   * و`partiesMissing` فولس، فالكارت كان بيطبع ٠ لحد ما القاعدة تخلص (مقيس: ٠ ⇒ ٧٤٬٢١٠٫٠١). دلوقتي
   * بيقول «لسه بيتحسب».
   */
  const balancesComputing = !balancesLive && !snapshot;
  const shownCustomerTile = balancesLive
    ? customerTile
    : balanceTileSide(shownCustomers.net, partiesMissing, "customer", balancesComputing);
  const shownSupplierTile = balancesLive
    ? supplierTile
    : balanceTileSide(shownSuppliers.net, partiesMissing, "supplier", balancesComputing);
  // اللقطة بتتكتب بعد ما الأرقام الحية تتوفر — بنفس الدالة اللي الشاشة بتحسب بيها، مفيش حساب تاني.
  const latestSnapshot = useRef<{
    day: typeof today;
    month: typeof month;
    customers: typeof customerSide;
    suppliers: typeof supplierSide;
  } | null>(null);
  useEffect(() => {
    if (!salesLive || !balancesLive) return;
    const payload = { day: today, month, customers: customerSide, suppliers: supplierSide };
    latestSnapshot.current = payload;
    writeHomeSnapshot(payload);
  }, [salesLive, balancesLive, today, month, customerSide, supplierSide]);
  /**
   * **آخر رقم محسوب بيتكتب لما البرنامج يخرج من الشاشة** (٢٧ ديسمبر ٢٠٢٦): مينا بيحفظ الفاتورة ويقفل
   * البرنامج من شاشة تانية، والرئيسية ما بترجعش تتفتح فما بتكتبش. الكتابة هنا من نفس القيم اللي
   * اتحسبت في آخر رسم — مفيش أي حساب جديد، ومفيش رقم من مصدر تاني.
   */
  useEffect(() => {
    const flush = () => {
      if (latestSnapshot.current) writeHomeSnapshot(latestSnapshot.current);
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);
  // الأرقام دي شاملة المستندات اللي لسه على الجهاز. من غير السطر ده الرقم بيختلف عن السيرفر من غير
  // ما يقول ليه، واللي بيشوفه بيحسبه غلط (مني، 16 ديسمبر 2026).
  const pendingQueue = usePendingQueue();
  const pendingWrites = usePendingWrites();
  const pendingDocs = countPendingDocuments(pendingQueue, pendingWrites);

  const invoices = useMemo(
    () =>
      filterByBranch(listInvoices, branchView)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 5),
    [listInvoices, branchView],
  );
  // «خلص من المخزون» و«وصل حد الطلب» حاجتين مختلفتين، وكل واحدة ليها جملتها على الشاشة.
  /**
   * **تنبيه المخزون في الرئيسية بنفس رقم شاشة المخزون** (٢١ ديسمبر ٢٠٢٦): الرئيسية كانت بتعدّ على
   * كمية الشركة كلها، والمخزون بيفلتر على الفرع المختار — فكارت فوق يقول «٣ أصناف خلصت» والقايمة
   * تحته ما فيها ولا واحد. دلوقتي الاتنين من نفس المصدر.
   *
   * **وأرصدة الفروع مش على الجهاز ≠ صفر**: لو الفلتر شغال والأرصدة مش متحمّلة، ما بنقولش رقم
   * (بنخفي التنبيه) بدل ما نقول «كل الأصناف خلصت».
   */
  /**
   * **نفس قايمة شاشة المخزون بالحرف** (٢٦ ديسمبر ٢٠٢٦، بند ٢٧): الرئيسية كانت بتبني قايمة المخزون
   * بنفسها (`homeStockSource`)، والنسختين اختلفوا في حاجتين: الجرد اللي لسه على الجهاز (الشاشة
   * بتاخده والرئيسية ما كانتش بتاخده)، وأرصدة الفروع اللي مش نازلة (الرئيسية كانت بتخفي، والشاشة
   * كانت بتعدّهم «خلصوا»). النتيجة: «١ صنف مخزونه سالب» فوق و«٥» تحت لنفس الأصناف.
   *
   * القايمة والعدّاد من `useInventoryRows` — نفس الدالة اللي شاشة المخزون بتقرا منها. و`counts`
   * بـ`null` لما الرقم مش على الجهاز: بنخفي التنبيه بدل ما نقول رقم مش حقيقي.
   */
  const { counts: stockCounts } = useInventoryRows(branchView);

  // Every tile opens the list its number was built from, on the same days.
  const todayKey = cairoDay(new Date());
  const monthStartKey = firstOfMonth(cairoMonth(new Date()));

  return (
    <div className="pt-5">
      <header className="mb-5 flex items-center gap-3">
        <div className="icon-3d grid size-12 place-items-center rounded-xl bg-primary-fill text-primary-foreground shadow-card">
          <Store className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-extrabold leading-tight">{shopName(settings)}</h1>
          {settings.rep_name ? (
            <p className="truncate text-sm font-semibold text-info">
              {t("المندوب:")} {settings.rep_name}
              {settings.rep_phone ? ` — ${settings.rep_phone}` : ""}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t("برنامج مبيعات المندوب")}</p>
          )}
        </div>
        {isAdmin && (
          <Link
            to="/notifications"
            className="relative grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-card shadow-card"
            aria-label={t("التنبيهات")}
          >
            <Bell className="size-5 text-primary" />
            {unreadCount > 0 && (
              <span className="absolute -top-1.5 -end-1.5 grid min-w-5 place-items-center rounded-full bg-destructive-fill px-1 text-xs font-bold text-destructive-foreground">
                {unreadCount}
              </span>
            )}
          </Link>
        )}
      </header>

      {/* **التنبيه فوق الكروت مش تحتها** (٢١ ديسمبر ٢٠٢٦): الرقم اللي فوق بيتقرا الأول، واللي
          بيشرح إنه للشركة كلها لازم يبقى قبله — قبل كده كان تحت الكروت، فاللي بيشوف ١٥٠٠ ما كانش
          بيعرف إنها كل الفروع غير لما ينزل لتحت. الأرقام نفسها ما اتغيّرتش. */}
      {/* **سطر واحد صغير** (٢٦ ديسمبر ٢٠٢٦): الصندوق الطويل كان بياخد نظر من الأرقام. نفس المعنى
          في سطر، والتفصيل الكامل في شاشة التقارير. */}
      {branchView.multi && (
        <p className="mb-3 text-xs font-medium leading-tight text-muted-foreground">
          {t("أرقام الشركة كلها · آخر الفواتير للفرع الحالي")}
        </p>
      )}

      {/*
        **«بياناتك محفوظة على الجهاز ده»** (٢٩ ديسمبر ٢٠٢٦): جزء من التصميم اللي مينا وافق عليه
        (ردّ ❤️ على صورة البديل الأول). ده **مش** شريط حالة اتصال ولا مزامنة — الشريط اللي كان
        بيقول «نسخة محفوظة» اتشال ٢٥ ديسمبر وطلب مينا إنه يختفي. ده سطر بيقول إن الأرقام دي على
        الجهاز نفسه، فمفيش أي حالة شبكة وراه ومش بيختفي ومش بيتحدّث.
      */}
      <p className="saved-bar">
        <span className="saved-bar-mark" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={3.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 12.5 9 17.5 20 6.5" />
          </svg>
        </span>
        {t("بياناتك محفوظة على الجهاز ده")}
      </p>

      <div className="grid grid-cols-2 gap-2.5">
        <Link
          to="/invoices"
          // الكارت بيجمع كل الفروع، فالقايمة تفتح على «كل الفروع» (كانت تفتح على الفرع الحالي:
          // كارت ١٥٠٠ وقايمة ١٠٠٠ على نفس الشاشة — ١٨ ديسمبر ٢٠٢٦).
          search={{ types: HOME_SALE_TYPES, from: todayKey, to: todayKey, branch: "all" }}
          className="card-3d p-3.5 text-primary"
        >
          <Tile
            label={t("بيع اليوم")}
            value={salesTile(shownToday.sales, salesUnavailable, waitingForNumbers).value}
            note={splitNote(today)}
            settings={settings}
          />
        </Link>
        <Link
          to="/invoices"
          search={{ types: HOME_SALE_TYPES, from: monthStartKey, to: todayKey, branch: "all" }}
          className="card-3d p-3.5 text-info"
        >
          <Tile
            label={t("بيع الشهر")}
            value={salesTile(shownMonth.sales, salesUnavailable, waitingForNumbers).value}
            note={splitNote(month)}
            settings={settings}
          />
        </Link>
        <Link
          to="/parties"
          search={{ kind: "customers" }}
          className="card-3d p-3.5 text-destructive-deep"
        >
          <Tile
            label={t("مستحقات العملاء")}
            value={shownCustomerTile.value}
            after={shownCustomerTile.after}
            settings={settings}
            note={
              balancesMissing
                ? ""
                : shownCustomers.credit > 0.004
                  ? t("بعد خصم أرصدة دائنة {v}", {
                      v: moneyWithCurrency(shownCustomers.credit, settings),
                    })
                  : ""
            }
          />
        </Link>
        <Link
          to="/parties"
          search={{ kind: "suppliers" }}
          className="card-3d p-3.5 text-warning-deep"
        >
          <Tile
            label={t("مستحقات الموردين")}
            value={shownSupplierTile.value}
            after={shownSupplierTile.after}
            settings={settings}
            note={
              balancesMissing
                ? ""
                : shownSuppliers.credit > 0.004
                  ? t("بعد خصم مدفوع مقدماً {v}", {
                      v: moneyWithCurrency(shownSuppliers.credit, settings),
                    })
                  : ""
            }
          />
        </Link>
      </div>

      {/* **مفيش رفع في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦، مينا: «شامل ٤ مستند لسه ما اترفعش» على شاشة
          برنامج محلي بالكامل). عدّاد بيقول للمستخدم إن فيه حاجة ناقصة وهو مش ناقص حاجة بيقنعه إن
          البرنامج بايظ. */}
      {pendingDocs > 0 && !isLocalOnly() ? (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event("open-pending-writes"))}
          className="mt-2 w-full rounded-xl bg-muted p-2.5 text-start text-xs font-semibold leading-relaxed text-muted-foreground"
        >
          {/*
            **نفس كلمة البانر** (٢٣ ديسمبر ٢٠٢٦): الطابور كان بيتقال بثلاث كلمات في نفس الوقت —
            «مستند» في الكارت، «تغيير» في البانر، «حركة» في التوست — واللي بيقرا يفتكرهم تلات
            حاجات مختلفة. الكلمة واحدة: **تغيير**.
          */}
          {t("شامل {n} تغيير لسه ما اترفعش — اضغط تشوف كل واحد وسببه", {
            n: arabicCount(pendingDocs, "تغيير", "تغييرين", "تغييرات"),
          })}
        </button>
      ) : null}
      {!isLocalOnly() && homeMissing({ invoicesMissing, partiesMissing }) && (
        <p className="mt-2 rounded-xl bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("أرقام الرئيسية دي مش متحمّلة على الموبايل — محتاجة نت مرة واحدة.")}
        </p>
      )}
      {!isLocalOnly() && alertsMissing && (
        <p className="mt-2 rounded-xl bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t(
            "تنبيهات الشيكات والمخزون والطلبيات مش متحمّلة على الموبايل — ممكن يكون فيه تنبيه مش ظاهر. محتاجة نت مرة واحدة.",
          )}
        </p>
      )}
      {/* شريط «الأرقام من نسخة محفوظة» اتشال (٢٥ ديسمبر ٢٠٢٦): مينا طلب إن أي شريط اتصال/مزامنة
          يختفي — وفي برنامج محلي مفيش «نسخة محفوظة» أصلًا، دي أرقام الجهاز نفسه. */}

      {stockCounts && stockAlertTotal(stockCounts) > 0 && (
        <Link
          to="/inventory"
          className="mt-3 flex items-center gap-2 rounded-xl bg-destructive-soft p-3 text-sm font-semibold text-destructive-deep"
        >
          <AlertTriangle className="size-4 shrink-0" />{" "}
          {t("تنبيه: {what} — عرض المخزون", { what: stockAlertSentence(stockCounts, t) })}
        </Link>
      )}

      {chequeWatch.overdue.length > 0 && (
        <Link
          to="/cheques"
          className="mt-3 flex items-center gap-2 rounded-xl bg-destructive-soft p-3 text-sm font-semibold text-destructive-deep"
        >
          <CalendarClock className="size-4 shrink-0" />{" "}
          {t("تنبيه: {n} شيك متأخر — عرض الشيكات", { n: chequeWatch.overdue.length })}
        </Link>
      )}
      {chequeWatch.overdue.length === 0 && chequeWatch.dueSoon.length > 0 && (
        <Link
          to="/cheques"
          className="mt-3 flex items-center gap-2 rounded-xl bg-warning/10 p-3 text-sm font-semibold text-warning-deep"
        >
          <CalendarClock className="size-4 shrink-0" />{" "}
          {t("{n} شيك مستحق خلال أسبوع", { n: chequeWatch.dueSoon.length })}
        </Link>
      )}

      {unseenCount > 0 && (
        <Link
          to="/orders"
          className="mt-3 flex items-center gap-2 rounded-xl bg-primary-soft p-3 text-sm font-semibold text-primary-deep"
        >
          <ClipboardList className="size-4 shrink-0" />{" "}
          {t("عندك {n} طلبية جديدة — عرض الطلبيات", { n: unseenCount })}
        </Link>
      )}

      {/* دورة التنزيل (٣٠ خطوة) مش موجودة في الوضع المحلي: مفيش سيرفر ينزّل منه. */}
      {!isLocalOnly() && <OfflineReadyCard />}

      <h2 className="mt-7 mb-3 text-base font-bold">{t("الإجراءات السريعة")}</h2>
      {/* **٦ أزرار وبعدهم «المزيد»** (٢٦ ديسمبر ٢٠٢٦): ٩ أزرار في ٣ صفوف كانت بتزحم الرئيسية وتخفي
          الأرقام. الستة الأساسية دايمًا ظاهرة، والباقي بدوسة واحدة — نفس الأزرار، مش شاشة جديدة. */}
      <div className="grid grid-cols-3 gap-3">
        {actions.slice(0, actionsExpanded ? actions.length : 6).map((a) => {
          const body = (
            <>
              <span
                className={`mb-1.5 grid size-11 place-items-center rounded-xl text-tile-foreground ${a.tile}`}
              >
                <a.icon className="size-5" />
              </span>
              <span className="text-xs font-semibold leading-tight">{t(a.title)}</span>
              <span className="mt-0.5 text-xs leading-tight text-muted-foreground">
                {t(a.sub)}
                {a.to === "/orders" && unseenCount > 0
                  ? ` · ${t("{n} جديد", { n: unseenCount })}`
                  : ""}
              </span>
            </>
          );
          const cls =
            "flex flex-col items-center rounded-xl border border-border bg-card p-2.5 text-center shadow-card transition-transform active:scale-95";
          if ("type" in a)
            return (
              <Link
                key={a.title}
                to="/new-invoice"
                search={"pos" in a ? { type: a.type, pos: a.pos } : { type: a.type }}
                className={cls}
              >
                {body}
              </Link>
            );
          if ("kind" in a)
            return (
              <Link key={a.title} to="/parties" search={{ kind: a.kind }} className={cls}>
                {body}
              </Link>
            );
          return (
            <Link key={a.title} to={a.to} className={cls}>
              {body}
            </Link>
          );
        })}
        {actions.length > 6 && !actionsExpanded && (
          <button
            type="button"
            onClick={() => setActionsExpanded(true)}
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-secondary/60 p-2.5 text-center transition-transform active:scale-95"
          >
            <span className="mb-1.5 grid size-11 place-items-center rounded-xl bg-secondary text-foreground">
              <MoreHorizontal className="size-5" />
            </span>
            <span className="text-xs font-semibold leading-tight">{t("المزيد")}</span>
            <span className="mt-0.5 text-xs leading-tight text-muted-foreground">
              {t("{n} إجراء تاني", { n: String(actions.length - 6) })}
            </span>
          </button>
        )}
      </div>

      <div className="mt-6 mb-2.5 flex items-center justify-between">
        <h2 className="text-base font-bold">{t("أحدث الفواتير")}</h2>
        <Link to="/invoices" className="text-sm text-primary">
          {t("عرض الكل")}
        </Link>
      </div>
      <div className="space-y-2">
        {invoices.slice(0, 5).map((inv) => (
          <Link
            key={inv.id}
            to="/invoice/$id"
            params={{ id: inv.id }}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {invoiceNo(inv.number)} — {inv.party_name || t("نقدي")}
              </p>
              <p className="text-xs text-muted-foreground">
                {INVOICE_TYPE_LABELS[inv.invoice_type]} • {formatDate(inv.created_at)}
              </p>
            </div>
            <span className="font-bold text-primary">
              <Money value={inv.total} settings={settings} />
            </span>
          </Link>
        ))}
        {invoices.length === 0 &&
          !invoicesBusy &&
          (recentMissing ? (
            <NotLoadedState what={t("أحدث الفواتير")} queryKey={["invoices_recent"]} />
          ) : branchView.filtering && invoiceCount > 0 ? (
            // «لا توجد فواتير بعد» على فرع فاضي والشركة فيها فواتير: اللي بيقراها يفتكر البرنامج
            // ضايع أو يبدأ يسجّل من الأول. الحالتين مختلفتين وليهم جملتين (١٨ ديسمبر ٢٠٢٦).
            <div className="py-6 text-center">
              <p className="text-sm text-muted-foreground">
                {t("الفرع اللي انت فيه مفيهوش فواتير — الشركة فيها {n} على فروع تانية.", {
                  n: arabicCount(invoiceCount, "فاتورة", "فاتورتين", "فواتير"),
                })}
              </p>
              <Link
                to="/invoices"
                search={{ branch: "all" }}
                className="mt-2 inline-block text-sm font-semibold text-primary"
              >
                {t("شوف فواتير كل الفروع")}
              </Link>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("مفيش فواتير لسه — ابدأ بفاتورة بيع.")}
            </p>
          ))}
      </div>
    </div>
  );
}

/** One home figure. The tile around it carries the link. */
function Tile({
  label,
  value,
  note,
  after,
  settings,
}: {
  label: string;
  value: number | string;
  note?: string;
  /** كلمة الاتجاه بعد الرقم: «لنا» / «علينا» / «لهم». */
  after?: string;
  settings?: { currency?: string | null } | null;
}) {
  return (
    <>
      {/* **الرقم هو البطل** (٢٦ ديسمبر ٢٠٢٦): العنوان صغير وخفيف، والمبلغ كبير وثقيل — الفرق بين
          الرقم والكلام يبان من أول نظرة. نفس المكوّن بيستخدمه كارت المبيعات والمستحقات. */}
      <p className="text-xs font-medium tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-1.5">
        {typeof value === "string" ? (
          // كلمة حالة («لسه بيتحسب») مش رقم: صغيرة ورمادية. الرقم بس هو اللي بياخد حجم البطل.
          /[\d\u0660-\u0669]/.test(value) ? (
            <p className="amount-fit">{value}</p>
          ) : (
            <p className="amount-pending">{value}</p>
          )
        ) : (
          <Money value={value} settings={settings} after={after || undefined} stack />
        )}
      </div>
      {note ? <p className="mt-0.5 text-xs leading-tight text-muted-foreground">{note}</p> : null}
    </>
  );
}
