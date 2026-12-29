import { pendingOpeningsNow } from "@/lib/pending-opening";
import { ExportButton } from "@/components/app/ExportXlsx";
import { shopName } from "@/lib/share";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cairoDay } from "@/lib/cairo-time";
import { Money } from "@/components/app/Money";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, FileDown, HandCoins, Lock, MessageCircle, MessageCircleOff, Printer, Sheet } from "lucide-react";
import { toast } from "sonner";
import { invoicesQuery, partiesQuery, paymentsQuery, settingsQuery } from "@/lib/data";
import { partiesFromInvoices } from "@/lib/parties-derived";
import { useReadAll } from "@/lib/read-all";
import { isLocalOnly, mayPush } from "@/lib/local-only";
import { agingBuckets, balancesTrusted, displayedBalance, type Aging, type PartyBalances } from "@/lib/accounting";
import { internalIdsFor } from "@/lib/internal-accounts";
import { round2, formatDateTime, currencyOf, moneyWithCurrency, arabicCount} from "@/lib/format";
import { moneyTone } from "@/components/app/Money";
import { collectionsHtml, notesText, openWhatsapp, sharePdf } from "@/lib/share";
import { downloadXlsx } from "@/lib/xlsx";
import { printDoc } from "@/lib/print-doc";
import type { Invoice, Party, PartyKind, Payment } from "@/lib/types";
import { BranchLine } from "@/components/app/BranchScope";
import { useBranchView } from "@/lib/branch-view";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { featureUnlocked } from "@/lib/license";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded, useServedSavedAt } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";

import { applyQueuedInvoiceWrites, applyQueuedPaymentWrites, usePartyBalanceMapDeviceFirst, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { bucketTotals, headlineTotal } from "@/lib/collections-total";
import { moneyListsOnDevice } from "@/lib/paper-account";
import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

/** قوايم الجهاز لسه ما وصلتش: مفيش رقم، و`balancesTrusted` بترجّع false فالشاشة تقول «—». */
const EMPTY_BALANCES = { map: new Map<string, number>(), withOpening: false } as unknown as PartyBalances;

export const Route = createFileRoute("/_authenticated/collections")({
  head: () => ({
    meta: [
      { title: "التحصيلات — المندوب" },
      { name: "description", content: "أعمار ديون العملاء والموردين: من يتأخر في السداد ومنذ متى، مع تذكير واتساب." },
      { property: "og:title", content: "التحصيلات — المندوب" },
      { property: "og:description", content: "أعمار الديون وتذكير العملاء بالسداد." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(partiesQuery("suppliers")),
      // Settings carry the currency: they cannot be invented, so a device without them shows the
      // not-loaded state instead of the generic error page.
      qc.ensureQueryData(settingsQuery()).catch(() => null),
    ]),
  component: Collections,
});

type BucketKey = keyof Pick<Aging, "d0_30" | "d31_60" | "d61_90" | "over90">;
const BUCKETS: Array<[BucketKey, string, string]> = [
  ["d0_30", "حتى 30 يوم", "text-success"],
  ["d31_60", "31–60", "text-warning-deep"],
  ["d61_90", "61–90", "text-warning-deep"],
  ["over90", "+90", "text-destructive-deep"],
];

function CollectionsLoaded() {
  const branchView = useBranchView();
  const [kind, setKind] = useState<PartyKind>("customers");
  // **البحث بيتأخر ٢٥٠ مللي** (٢٢ ديسمبر ٢٠٢٦): الفلترة كانت بتتنفّذ مع كل حرف على القايمة كلها.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  const [bucket, setBucket] = useState<BucketKey | null>(null);
  const { data: customersRaw } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliersRaw } = useSuspenseQuery(partiesQuery("suppliers"));
  // أعمار الديون بتتحسب على الجهاز من مستنداته — بنفس `agingBuckets` اللي كانت بتبقى المسار البديل.
  // قبل كده الشاشة كانت بتقرا `party_aging` من السيرفر الأول، فالسيرفر كان هو مصدر رقم الفلوس:
  // صف قديم على السيرفر كان بيطلّع رقم غير اللي على المستندات، وأوفلاين كان الرقم آخر نسخة محفوظة.
  // دلوقتي المستندات اللي على الجهاز هي المصدر، و`party_aging` فضلت على القاعدة كنسخة احتياطية
  // لباقي العملاء وكمقارنة.
  // **الطابور فوق الجداول** (٢٣ ديسمبر ٢٠٢٦): الفواتير والسندات على الجهاز عايشة في الطابور، وقراءة
  // الجداول لوحدها بتطلع صفر — «مفيش مستحقات» وفيه عميل عليه ١٠٠. `useReadAll` هي نفس دالة `readAll`.
  /**
   * **قوايم الجهاز بتتحمّل لما مفيش سيرفر بس** (٢٨ ديسمبر ٢٠٢٦): القايمتين دول بديل `invoicesQuery` /
   * `paymentsQuery` في الوضع المحلي (`mayPush()` هو نفس الشرط اللي بيحكم الاستخدام تحت). كانت
   * بتتحمّل مع القايمتين بتوع السيرفر — أربع قوايم كاملة في الرام على جهاز واحد. مفيش رقم بيتغيّر.
   */
  const localInvoices = useReadAll<Invoice>("invoices", { enabled: !mayPush() });
  const localPayments = useReadAll<Payment>("payments", { enabled: !mayPush() });
  const invoicesRead = useQuery({ ...invoicesQuery(), enabled: mayPush() });
  /**
   * **نفس مصدر `/parties`** (٢٣ ديسمبر ٢٠٢٦، ٢٨٨): القايمة الرسمية فاضية على جهاز محلي، والشاشة كانت
   * بتعدّ صفر عميل وتقول «مفيش مستحقات» وفيه عميل عليه ٣٨. لو القايمة فاضية بنستخرج الأطراف من
   * فواتير الجهاز بدالة واحدة (`partiesFromInvoices`) — نفس اللي `/parties` بتعمله.
   */
  const customers = useMemo(
    () =>
      customersRaw.length > 0
        ? customersRaw
        : partiesFromInvoices((mayPush() ? (invoicesRead.data ?? []) : localInvoices) as never, "customer"),
    [customersRaw, invoicesRead.data, localInvoices],
  );
  const suppliers = useMemo(
    () =>
      suppliersRaw.length > 0
        ? suppliersRaw
        : partiesFromInvoices((mayPush() ? (invoicesRead.data ?? []) : localInvoices) as never, "supplier"),
    [suppliersRaw, invoicesRead.data, localInvoices],
  );
  const paymentsRead = useQuery({ ...paymentsQuery(), enabled: mayPush() });
  /**
   * الحساب على الجهاز من غير القوايم = صفر لكل طرف، و«مفيش مستحقات — ممتاز!» على شغل عمره شهور.
   * سند أو فاتورة مش متقريّة مش صفر: الرقم «غير متاح» والزرار بيقول ينزّل إيه.
   */
  const invoicesNotLoaded = useNotLoaded("invoices");
  const paymentsNotLoaded = useNotLoaded("payments");
  const localListsMissing = !moneyListsOnDevice({
    invoicesLoaded: !invoicesNotLoaded,
    paymentsLoaded: !paymentsNotLoaded,
    invoicesData: invoicesRead.data,
    paymentsData: paymentsRead.data,
  });
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const invoices = useMemo(
    () => (mayPush() ? applyQueuedInvoiceWrites(invoicesRead.data ?? [], queue, writes) : localInvoices),
    [queue, writes, invoicesRead.data, localInvoices],
  );
  // **السند اللي على الجهاز ما يتحسبش مرتين**: `rememberLocalPayment` بيكتبه في نسخة الجهاز
  // وبيحطه في الطابور كمان، فدمج القايمتين بـ`[...pending, ...server]` كان بيعدّه مرتين — عميل
  // عليه ٥٠٠٠ وسند قبض ١٠٠٠ أوفلاين كان رصيده ٣٠٠٠ بدل ٤٠٠٠ (مني، ١٨ ديسمبر ٢٠٢٦).
  // `applyQueuedPaymentWrites` بتصفّي بالـid وبتطبّق تعديلات ومسوح الطابور.
  const payments = useMemo(
    () => (mayPush() ? applyQueuedPaymentWrites(paymentsRead.data ?? [], writes) : localPayments),
    [writes, paymentsRead.data, localPayments],
  );
  // الأرصدة من الجهاز كذلك، عشان الرقم في الهيدر وفي صف الطرف يبقوا من نفس المصدر.
  // الرصيد من الجهاز وحده: التحصيل ما يستناش السيرفر عشان يعرض أرقام.
  const balMapDevice = usePartyBalanceMapDeviceFirst();
  const balMap = balMapDevice ?? EMPTY_BALANCES;
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  /**
   * فهرسة مرة واحدة: كل طرف ومستنداته. `agingBuckets` بتتنادى لكل طرف بمستنداته هو، فالشاشة
   * بتمشي على كل فاتورة مرة واحدة بدل ما كل طرف يمشي على كل فواتير الشركة (٢٠٤ طرف × ٩٣٠٠ فاتورة).
   * نفس الدالة، نفس الأرقام — بس بترتيب يخلّي الشاشة تفتح في أقل من ثانية.
   */
  const agingMap = useMemo(() => {
    const invByParty = new Map<string, Invoice[]>();
    for (const inv of invoices) {
      if (!inv.party_id) continue;
      const list = invByParty.get(inv.party_id);
      if (list) list.push(inv);
      else invByParty.set(inv.party_id, [inv]);
    }
    const payByParty = new Map<string, Payment[]>();
    for (const pay of payments) {
      if (!pay.party_id) continue;
      const list = payByParty.get(pay.party_id);
      if (list) list.push(pay);
      else payByParty.set(pay.party_id, [pay]);
    }
    const map = new Map<string, Aging>();
    for (const p of customers) {
      map.set(`customer:${p.id}`, agingBuckets(p.id, p.opening_balance, invByParty.get(p.id) ?? [], payByParty.get(p.id) ?? [], "customer"));
    }
    for (const p of suppliers) {
      map.set(`supplier:${p.id}`, agingBuckets(p.id, p.opening_balance, invByParty.get(p.id) ?? [], payByParty.get(p.id) ?? [], "supplier"));
    }
    return map;
  }, [customers, suppliers, invoices, payments]);
  const { data: settings } = useSuspenseQuery(settingsQuery());
  // أعمار الديون (٣٠/٦٠/٩٠+) من التقارير المتقدمة. الشاشة والأرقام المستحقة والتذكير اليدوي مجاني.
  const agingUnlocked = featureUnlocked("advancedReports");

  const isCustomer = kind === "customers";
  const partyType = isCustomer ? "customer" : "supplier";
  // Balances not on the device must not read as "nothing owed — great!", and a balance built from
  // an old saved party list must not read as a current one.
  const notLoaded =
    !balancesTrusted(balMap, kind);
  // A dash belongs only where the list the rows are built from is not on the phone at all. A server
  // list that has not answered is not that: the rows below are computed here from the documents.
  const customersListMissing = useNotLoaded("customers");
  const suppliersListMissing = useNotLoaded("suppliers");
  const partiesListMissing = isCustomer ? customersListMissing : suppliersListMissing;
  // When the figures were computed on the device, the screen says so and says when the numbers it
  // was built from were last answered for: the copy's own stamp, or the last live answer.
  const invoicesCopyAt = useServedSavedAt("invoices");
  const parties = isCustomer ? customers : suppliers;

  // Two views of the same party, kept apart on purpose:
  //  - balance: the signed account balance, the figure the old app prints (credits reduce it).
  //  - aging: the unpaid debts split into age buckets, which is what you actually chase.
  // They differ whenever a party has a credit balance, so the screen shows both instead of
  // letting one quietly stand in for the other.
  /**
   * **«المستحق» = الرصيد بالحرف** (٢٤ ديسمبر ٢٠٢٦، vc268): القايمة والرئيسية والكشف بيقولوا ٥٠٠ لأحمد
   * علي، والتحصيلات كانت بتقول **٥١٠** — `agingBuckets` بتحسب المستحق من المستندات وحدها (سند القبض
   * بيتحسب بإشارة تانية)، فالرقم يختلف عن الرصيد بنفس الطرف. الشاشة دي بتطارد فلوس: الرقم اللي فيها
   * لازم يكون نفس الرقم اللي في القايمة. الأعمدة (٣٠/٦٠/٩٠) تفضل من `agingBuckets` — دي أعمار الدين.
   */
  const rows = parties.map((p) => {
    const balance = round2(displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpenings.get(p.id)));
    const aging = agingMap.get(`${partyType}:${p.id}`) ?? agingBuckets(p.id, p.opening_balance, invoices, payments, partyType);
    return { party: p, balance, aging: { ...aging, owed: round2(Math.max(balance, 0)) } };
  });
  /**
   * **الحساب الداخلي مش مديونية** (٢٩ ديسمبر ٢٠٢٦): التصنيف اللي المستخدم علّمه على الجهاز
   * (`internal-accounts.ts`) بيتشال من أعمار الديون. كشفه وحركته زي ما هما في شاشة الطرف.
   */
  const internalIds = useMemo(() => internalIdsFor(), []);
  const owing = rows
    .filter((r) => r.aging.owed > 0.004 && !internalIds.has(String(r.party.id)))
    .sort((a, b) => b.aging.owed - a.aging.owed);

  const s = search.trim().toLowerCase();
  // A picked bucket shows only the parties who owe inside it; tapping it again shows everyone.
  const inBucket = (r: (typeof owing)[number]) => !bucket || r.aging[bucket] > 0.004;
  const list = owing.filter(inBucket).filter((r) => !s || normalizeArabicName(`${r.party.name} ${r.party.phone ?? ""}`).includes(normalizeArabicName(s)));
  const bucketLabel = bucket ? t(BUCKETS.find(([k]) => k === bucket)?.[1] ?? "") : "";

  // The headline is the sum of the buckets by construction, so the four tiles always add up to it.
  // The headline and the tiles come from the rows on screen, by construction: the rep can add the
  // list up himself and reach the same number.
  const totalsByBucket = bucketTotals(owing.map((r) => r.aging));
  const tiles = BUCKETS.map(([key, label, cls]) => ({
    key,
    label,
    cls,
    // الرقم بيتعرض من اللي على الموبايل حتى لو القوايم ناقصة — والنقص بيتقال في سطر فوق.
    value: totalsByBucket.find((b) => b.key === key)?.value ?? 0,
  }));
  const totalOwed = headlineTotal(owing.map((r) => r.aging));
  const creditTotal = round2(rows.reduce((sum, r) => sum + Math.max(-r.balance, 0), 0));
  const netTotal = round2(rows.reduce((sum, r) => sum + r.balance, 0));

  /**
   * تحذيرات الشاشة بتروح مع الورق. الشاشة بتقول «أرقام من نسخة محفوظة — ١٥ ديسمبر»، والورقة كانت
   * بتطلع بأرقام النهاردة وبلا سطر بيقول من إمتى — وبتتبعت للعميل على الواتساب كأنها أرقام اليوم.
   */
  const paperNotes = [
    invoicesCopyAt
      ? t("أرقام من نسخة محفوظة — {at}", { at: formatDateTime(new Date(invoicesCopyAt).toISOString()) })
      : "",
    partiesListMissing ? t("قايمة العملاء/الموردين لسه ما نزلتش على الجهاز — الأرقام ناقصة") : "",
  ].filter(Boolean) as string[];
  const listRows = () =>
    list.map(({ party: p, aging }) => ({ name: p.name, owed: aging.owed, oldestDays: aging.oldestDays, d0_30: aging.d0_30, d31_60: aging.d31_60, d61_90: aging.d61_90, over90: aging.over90 }));
  const printList = () =>
    void printDoc(
      collectionsHtml(
        shopName(settings),
        isCustomer ? t("إجمالي المستحق على العملاء") : t("إجمالي المستحق للموردين"),
        listRows(),
        currencyOf(settings),
        settings,
        totalOwed,
        paperNotes,
      ),
      { text: collectionsText() },
    );

  const collectionsText = () =>
    `${shopName(settings)}\n${isCustomer ? t("إجمالي المستحق على العملاء") : t("إجمالي المستحق للموردين")}\n------------------------\n` +
    listRows().map((r, i) => `${i + 1}. ${r.name}: ${moneyWithCurrency(r.owed, settings)}`).join("\n") +
    `\n------------------------\n${t("الإجمالي")}: ${moneyWithCurrency(totalOwed, settings)}` +
    notesText(paperNotes);

  const listDoc = () =>
    collectionsHtml(
      shopName(settings),
      isCustomer ? t("إجمالي المستحق على العملاء") : t("إجمالي المستحق للموردين"),
      listRows(),
      currencyOf(settings),
      settings,
      totalOwed,
      paperNotes,
    );
  const pdfList = async () => {
    try {
      const { result } = await sharePdf(listDoc(), `${isCustomer ? t("تحصيلات العملاء") : t("مستحقات الموردين")}-${cairoDay(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };
  const csvList = () => {
    downloadXlsx(
      `${isCustomer ? t("تحصيلات العملاء") : t("مستحقات الموردين")}-${cairoDay(new Date())}`,
      ([[t("الاسم"), t("الهاتف"), t("المستحق"), t("أقدم مستحق (يوم)"), "0-30", "31-60", "61-90", t("أكثر من 90")]] as Array<Array<string | number>>)
        .concat(list.map(({ party: p, aging }) => [p.name, p.phone ?? "", round2(aging.owed), aging.oldestDays ?? t("افتتاحي"), round2(aging.d0_30), round2(aging.d31_60), round2(aging.d61_90), round2(aging.over90)]))
        // التحذير على الإكسل كمان: ملف بيتفتح على كمبيوتر المحاسب من غير سطر «نسخة محفوظة» = رقم ناقص.
        .concat(paperNotes.length ? [paperNotes.map((n) => `⚠ ${n}`).join(" | ")] : []),
    );
  };
  const remind = (p: Party, aging: Aging) => {
    const text = t("عميلنا الكريم {name}، تحية طيبة وبعد.\nنود تذكيركم بالرصيد المستحق لدى {store} حتى اليوم: {owed}.\nنرجو التفضل بالسداد في أقرب وقت، وشكراً لتعاونكم الدائم.", {
      name: p.name,
      store: shopName(settings),
      // العملة جوه `moneyWithCurrency`: السطر كان بيطبع «12,345.00 ج.م ج.م».
      owed: moneyWithCurrency(aging.owed, settings),
    });
    openWhatsapp(text, p.phone, settings.whatsapp_country_code);
  };

  return (
    <div>
      <PageHeader back title={t("التحصيلات وأعمار الديون")} />
      {/* A customer's balance and his aging are the whole company's by decision: they are the same
          number in every branch, so the line says «كل الفروع» rather than the branch on screen. */}
      <BranchLine view={branchView} scope="company" kind={kind} />
      <div className="flex min-w-0 gap-1.5">
        <Button size="chip" variant={isCustomer ? "chipActive" : "chip"} className="flex-1" onClick={() => { setKind("customers"); setBucket(null); }}>
          {t("العملاء")}
        </Button>
        <Button size="chip" variant={!isCustomer ? "chipActive" : "chip"} className="flex-1" onClick={() => { setKind("suppliers"); setBucket(null); }}>
          {t("الموردين")}
        </Button>
      </div>

      {/* **الرقم ما يتقصّش**: `truncate` على السطر كان بيقص «ج.م» ويلزقها في الرقم في الكارت
          الأخضر (٢٣ ديسمبر ٢٠٢٦) — أهم رقم في الشاشة. الرقم والوحدة على سطر واحد بلا قص. */}
      <div className="mt-3 min-w-0 overflow-hidden rounded-2xl bg-primary-fill p-4 text-primary-foreground shadow-card sm:p-5">
        <p className="text-sm opacity-90">{isCustomer ? t("إجمالي المستحق على العملاء") : t("إجمالي المستحق للموردين")}</p>
        <p className="mt-1 font-display text-2xl font-extrabold leading-tight tabular-nums sm:text-3xl">
          {/* الرقم بيتعرض دايمًا من اللي على الموبايل؛ الناقص بيتقال في السطر تحته. */}
          <Money value={totalOwed} settings={settings} />
        </p>
        {/* ٢٢٧ (٢٣ ديسمبر ٢٠٢٦): «1 عميل عليه مستحقات» ← «عميل واحد عليه مستحقات»، و«3 عملاء». */}
        <p className="mt-1 text-xs opacity-80">
          {isCustomer
            ? arabicCount(owing.length, t("عميل عليه مستحقات"), t("عميلين عليهم مستحقات"), t("عملاء عليهم مستحقات"))
            : arabicCount(owing.length, t("مورد له مستحقات"), t("موردين لهم مستحقات"), t("موردين لهم مستحقات"))}
        </p>
        {/* السطر بيقول «نسخة محفوظة» لما القراءة **جت** من النسخة المحفوظة بس. كان بيطلع كمان
            لما الأرقام جايّة من السيرفر (بس لأن الجهاز اتزامن قبل كده)، فالشاشة كانت تقول للمندوب
            إن أرقامه قديمة وهو أونلاين — عيب عرض في مراجعة ١٥ ديسمبر (بند ٦). */}
        {!partiesListMissing && invoicesCopyAt ? (
          <p className="mt-1 text-xs opacity-75">
            {t("أرقام من نسخة محفوظة — {at}", {
              at: formatDateTime(new Date(invoicesCopyAt).toISOString()),
            })}
          </p>
        ) : null}
        <p className="mt-1 break-words text-xs opacity-75">
          {isCustomer
            ? t("منها أرصدة دائنة للعملاء {credit} — صافي حساب العملاء {net}", { credit: moneyWithCurrency(creditTotal, settings), net: moneyWithCurrency(netTotal, settings) })
            : t("منها مدفوع مقدماً للموردين {credit} — صافي حساب الموردين {net}", { credit: moneyWithCurrency(creditTotal, settings), net: moneyWithCurrency(netTotal, settings) })}
        </p>
      </div>

      {agingUnlocked ? (
      <Link to="/reminders" className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary-soft p-2.5">
        <span className="flex min-w-0 items-center gap-2">
          <MessageCircle className="size-4 shrink-0 text-primary" />
          <span className="truncate text-sm font-bold">{t("تذكيرات النهاردة")}</span>
        </span>
        <ChevronLeft className="size-4 shrink-0 text-primary ltr:rotate-180" />
      </Link>
      ) : null}

      {agingUnlocked ? (
      <div className="mt-3 grid min-w-0 grid-cols-4 gap-2">
        {tiles.map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setBucket(bucket === b.key ? null : b.key)}
            aria-pressed={bucket === b.key}
            className={`min-w-0 overflow-hidden rounded-xl border p-2 text-center shadow-card ${bucket === b.key ? "border-primary bg-primary-soft" : "border-border bg-card"}`}
          >
            <p className="truncate text-xs text-muted-foreground">{t(b.label)}</p>
            <p className={`mt-0.5 truncate text-[13px] font-bold tabular-nums ${moneyTone(b.value ?? 0, b.cls)}`}>
              <Money value={b.value ?? 0} settings={settings} />
            </p>
          </button>
        ))}
      </div>
      ) : (
        // الجزء المدفوع ظاهر ومقفول: أعمار الدين نفسها، والدوس بيودي على شاشة التفعيل.
        <Link to="/settings" search={{ sec: "general" }} className="mt-3 block rounded-xl border border-dashed border-border bg-card p-3 shadow-card">
          <div className="flex items-center gap-2">
            <Lock className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{t("أعمار الديون (30 / 60 / 90+ يوم)")}</p>
              <p className="text-xs text-muted-foreground">{t("مين متأخر من إمتى — وكمان تذكيرات النهاردة وإشعار يومي. تتفتح بالتفعيل.")}</p>
              <p className="mt-0.5 text-xs font-semibold text-primary">{t("تتفتح بالتفعيل — 50 ج.م في الشهر")}</p>
            </div>
            <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
          </div>
        </Link>
      )}
      {agingUnlocked && bucket && (
        <div className="mt-2 flex min-w-0 items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary-soft p-2.5">
          <p className="min-w-0 truncate text-xs font-bold text-primary">
            {bucketLabel} — {list.length} {isCustomer ? t("عميل") : t("مورد")}
          </p>
          <Button size="chip" variant="chip" onClick={() => setBucket(null)}>{t("كل المتأخرين")}</Button>
        </div>
      )}

      <div className="mt-3 flex min-w-0 gap-2">
        <div className="min-w-0 flex-1"><SearchBox value={searchInput} onChange={setSearchInput} placeholder={t("بحث بالاسم أو الهاتف...")} /></div>
        <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("طباعة")} onClick={printList} disabled={list.length === 0 || localListsMissing}><Printer className="size-5" /></Button>
        <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("مشاركة PDF")} onClick={() => void pdfList()} disabled={list.length === 0 || localListsMissing}><FileDown className="size-5" /></Button>
        <ExportButton onExport={csvList} disabled={list.length === 0 || localListsMissing}><Sheet className="size-5" /></ExportButton>
      </div>

      <div className="mt-3 space-y-2">
        {list.map(({ party: p, aging }) => (
          <div key={p.id} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="flex items-center gap-2">
              <Link to="/statement/$kind/$id" params={{ kind, id: p.id }} className="min-w-0 flex-1">
                <p className="whitespace-normal break-words leading-tight font-bold">{p.name}</p>
                <p className="text-xs text-muted-foreground">
                  {agingUnlocked ? (aging.oldestDays === null ? t("أقدم مستحق: رصيد افتتاحي") : t("أقدم مستحق منذ {n} يوم", { n: arabicCount(aging.oldestDays, "يوم", "يومين", "أيام") })) : null}
                  {aging.credit > 0.004 ? ` — ${t("رصيد دائن {v}", { v: moneyWithCurrency(aging.credit, settings) })}` : ""}
                </p>
              </Link>
              <Link to="/statement/$kind/$id" params={{ kind, id: p.id }} search={{ pay: true }}>
                <Button variant="success" size="icon" aria-label={isCustomer ? t("تحصيل") : t("سداد")}>
                  <HandCoins className="size-5" />
                </Button>
              </Link>
              {isCustomer &&
                (p.phone ? (
                  <Button variant="whatsapp" size="icon" aria-label={t("تذكير واتساب")} onClick={() => remind(p, aging)}>
                    <MessageCircle className="size-5" />
                  </Button>
                ) : (
                  // من غير رقم، واتساب بيفتح على شاشة اختيار جهة اتصال — أسوأ من إن الزرار يقول الحقيقة.
                  <Button variant="outline" size="icon" disabled aria-label={t("مفيش رقم مسجل للعميل")} title={t("مفيش رقم مسجل للعميل")}>
                    <MessageCircleOff className="size-5" />
                  </Button>
                ))}
              <span className={`shrink-0 text-base font-bold tabular-nums ${moneyTone(aging.owed, "text-destructive-deep")}`}><Money value={aging.owed} settings={settings} /></span>
            </div>
            {/* **قفل مرة واحدة فوق، مش جوه كل صف** (٢٣ ديسمبر ٢٠٢٦): كل عميل كان شايل بانر
                «تتفتح بالتفعيل» تحته، فالصفحة كلها تكرار لنفس الجملة. البانر فوق بيقولها مرة. */}
            {agingUnlocked && (
            <Link to="/statement/$kind/$id" params={{ kind, id: p.id }} className="mt-2 flex items-center gap-1.5">
              {BUCKETS.map(([key, label, cls]) => (
                <span key={key} className="min-w-0 flex-1 truncate rounded-lg bg-secondary px-1 py-1 text-center">
                  <span className="block text-xs text-muted-foreground">{t(label)}</span>
                  <span className={`block text-xs font-bold tabular-nums ${moneyTone(aging[key], cls)}`}><Money value={aging[key]} settings={settings} /></span>
                </span>
              ))}
              <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
            </Link>
            )}
          </div>
        ))}
        {list.length === 0 &&
          (search.trim() ? (
            /**
             * **«مفيش نتايج» مش «مفيش مستحقات»** (٢٣ ديسمبر ٢٠٢٦): بحث مش لاقي حاجة كان بيقول
             * «مفيش مستحقات على العملاء — تمام!» والكارت فوقه لسه بيقول ٧٥١ ج.م مستحقة. اللي
             * بيقراها يقفل الشاشة فاكر إنه حصّل كل حاجة.
             */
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
          ) : notLoaded || localListsMissing ? (
            <NotLoadedState what={t("التحصيلات")} queryKey={["party_aging"]} />
          ) : (
            <EmptyState>{isCustomer ? t("مفيش مستحقات على العملاء — تمام!") : t("مفيش مستحقات للموردين — تمام!")}</EmptyState>
          ))}
      </div>
    </div>
  );
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * التحصيلات: صلاحية «التحصيلات».
 */
function Collections() {
  const denied = useDenied("collections", "التحصيلات");
  if (denied) return denied;
  return <CollectionsBody />;
}

function CollectionsBody() {
  const { data: settings } = useQuery(settingsQuery());
  // الشاشة نفسها مجانية: مين عليه فلوس وكام، وتذكير واتساب بإيد المندوب. المدفوع هو أعمار الديون
  // (٣٠/٦٠/٩٠+) والتذكير التلقائي، والقفل عليهم جوه الشاشة — مش عليها.
  if (!settings) {
    return (
      <div>
        <PageHeader title={t("التحصيلات")} />
        <NotLoadedState what={t("التحصيلات")} queryKey={["settings"]} />
      </div>
    );
  }
  return <CollectionsLoaded />;
}
