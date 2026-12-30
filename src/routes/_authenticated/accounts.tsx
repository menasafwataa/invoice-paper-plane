import { pendingOpeningsNow } from "@/lib/pending-opening";
import { createFileRoute, Link } from "@tanstack/react-router";
import { shopName } from "@/lib/share";
import { cairoDay } from "@/lib/cairo-time";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import { ChevronLeft, FileDown, HandCoins, Printer, UserCog, Users } from "lucide-react";
import { toast } from "sonner";
import { partiesQuery, partyBalancesQuery, settingsQuery } from "@/lib/data";
import { balancesTrusted, displayedBalance, type PartyBalances } from "@/lib/accounting";
import { round2, currencyOf } from "@/lib/format";
import { accountsSummaryHtml, accountsSummaryPagesHtml, accountsSummaryText, notesText, sharePdf } from "@/lib/share";
import { printDocPages } from "@/lib/print-doc";
import { Button } from "@/components/ui/button";
import { useNotLoaded } from "@/lib/offline-status";
import { PageHeader } from "@/components/app/PageHeader";
import { deviceAllows } from "@/lib/role-gate";

import { usePartyBalanceMapDeviceFirst } from "@/lib/pending";
import { t } from "@/lib/i18n";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

/** قوايم الجهاز لسه ما وصلتش: مفيش رقم، و`balancesTrusted` بترجّع false فالشاشة تقول «—». */
const EMPTY_BALANCES = { map: new Map<string, number>(), withOpening: false } as unknown as PartyBalances;

export const Route = createFileRoute("/_authenticated/accounts")({
  head: () => ({
    meta: [
      { title: "الحسابات — المندوب" },
      { name: "description", content: "حسابات العملاء والموردين وكشوف الحساب والمستحقات." },
      { property: "og:title", content: "الحسابات — المندوب" },
      { property: "og:description", content: "حسابات العملاء والموردين." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(partiesQuery("suppliers")), qc.ensureQueryData(partyBalancesQuery()), qc.ensureQueryData(settingsQuery())]),
  component: Accounts,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الحسابات والأرصدة: صلاحية «أرصدة العملاء».
 */
function Accounts() {
  const denied = useDenied("party_balances", "الحسابات");
  if (denied) return denied;
  return <AccountsBody />;
}

function AccountsBody() {
  const { user } = Route.useRouteContext();
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  // قايمة الأطراف مش على الجهاز: الأرصدة تحت ناقصة، والسطر بيقول كده بدل ما تبقى أصفار.
  // هوك على يمين `||` بيتنداه مرة ويتخطى مرة، فترتيب الهوكس يتغيّر بين رندر ورندر. الاتنين بيتندوا
  // دايماً، والنتيجة هي اللي بتتجمع.
  const customersMissing = useNotLoaded("customers");
  const suppliersMissing = useNotLoaded("suppliers");
  const partiesMissingBase = customersMissing || suppliersMissing;
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  // الرصيد من الجهاز وحده: الحسابات ما تستناش السيرفر. صفوف السيرفر للمقارنة بس.
  const balMapDevice = usePartyBalanceMapDeviceFirst();
  const balMap = balMapDevice ?? EMPTY_BALANCES;
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  // الرقم مش محسوب على الجهاز بعد: الأرصدة تحت ناقصة، مش صفر.
  const partiesMissing = partiesMissingBase || balMapDevice === null;
  const { data: settings } = useSuspenseQuery(settingsQuery());
  // القدرة اللي `permissions.ts` معرّفها للفلوس: المالك والمدير بس. المندوب بيشوف لافتة.
  const canSeeCompanyBalances = deviceAllows(user?.id ?? null, "seeCompanyBalances");
  const summary = () => {
    // Nothing rather than a wrong number: the printed sheet leaves the section out when the figure
    // and the party list are not equally fresh, instead of printing a mixed total.
    const rows = (list: typeof customers, type: "customer" | "supplier") =>
      !balancesTrusted(balMap, type === "customer" ? "customers" : "suppliers")
        ? []
        : list
            .map((p) => ({ name: p.name, phone: p.phone, balance: round2(displayedBalance(balMap, type, p.id, p.opening_balance, pendingOpenings.get(p.id))) }))
            .filter((r) => Math.abs(r.balance) > 0.004);
    const store = shopName(settings);
    const sections = [
      { title: t("العملاء"), balanceLabel: t("المستحق على العميل"), rows: rows(customers, "customer") },
      { title: t("الموردين"), balanceLabel: t("المستحق للمورد"), rows: rows(suppliers, "supplier") },
    ];
    return { store, sections };
  };
  // تحذير الشاشة بيمشي مع الورق: كشف حسابات بأرقام ناقصة من غير سطر بيقول كده = ورقة بتضلّل.
  const paperNotes = partiesMissing ? [t("قايمة العملاء والموردين لسه ما نزلتش على الجهاز — الأرقام ناقصة، مش صفر")] : [];
  const printAll = () => {
    const { store, sections } = summary();
    // **الورقة الحراري بتتقسم** (٣٠ ديسمبر ٢٠٢٦): نفس سبب كشف الشاشة — ٢٠٠+ طرف في صورة واحدة
    // الطابعة بترفضها. على A4 بتفضل ورقة واحدة زي ما هي.
    void printDocPages(accountsSummaryPagesHtml(store, sections, currencyOf(settings), settings, paperNotes), {
      text: accountsSummaryText(store, sections, currencyOf(settings), paperNotes),
    });
  };
  /**
   * **الزرار بيقول إنه بيشتغل** (٢٣ ديسمبر ٢٠٢٦): كشف كل العملاء والموردين بيتعمل على الجهاز،
   * وبياخد ثواني على الأرقام الكبيرة. الزرار كان سايبه من غير أي إشارة، فالمراجع شاف ١٥ ثانية
   * من غير حاجة («تاب فاضي») وحسبه عطل. دلوقتي: الزرار بيتقفل وبيقول «بيتجهّز…» لحد ما يخلص،
   * ولو المشاركة محتاجة ضغطة تانية (المتصفح بيرفض مشاركة اتأخرت) الشاشة بتقولها.
   */
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfAll = async () => {
    if (pdfBusy) return;
    setPdfBusy(true);
    try {
      const { store, sections } = summary();
      const { result } = await sharePdf(accountsSummaryHtml(store, sections, currencyOf(settings), settings, paperNotes), `${t("كشف الحسابات")}-${cairoDay(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
      if (result === "needs-tap") toast.error(t("اضغط «مشاركة الكشف PDF» تاني — المتصفح محتاج ضغطة جديدة"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    } finally {
      setPdfBusy(false);
    }
  };
  const items = [
    { kind: "customers" as const, title: "العملاء", sub: "حسابات العملاء وكشوف الحساب والمستحقات", icon: Users, tile: "bg-tile-6" },
    { kind: "suppliers" as const, title: "الموردين", sub: "حسابات الموردين وكشوف الحساب والمستحقات", icon: UserCog, tile: "bg-tile-7" },
  ];
  return (
    <div>
      <PageHeader title={t("الحسابات")} />
      {/* رصيد المندوب هو **شغله هو** (مستنداته + رصيد افتتاحي صفر)، مش حساب العميل الكامل. قبل كده
          كان بيشوف نص الحساب من غير ما حد يقول له. */}
      {!canSeeCompanyBalances && (
        <p className="mt-2 rounded-xl border border-info/50 bg-info/10 p-2.5 text-xs font-semibold text-info" role="status">
          {t("الأرقام دي رصيد شغلك إنت — الحساب الكامل عند صاحب الحساب.")}
        </p>
      )}
      {partiesMissing && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("قايمة العملاء والموردين لسه ما نزلتش على الجهاز — الأرقام والقوايم تحت ناقصة، مش صفر.")}
        </p>
      )}
      <div className="space-y-2.5">
        {items.map((i) => (
          <Link key={i.kind} to="/parties" search={{ kind: i.kind }} className="flex min-h-[92px] items-center gap-4 rounded-xl border border-border bg-card px-4 py-5 shadow-card">
            <span className={`grid size-12 place-items-center rounded-xl text-tile-foreground ${i.tile}`}>
              <i.icon className="size-6" />
            </span>
            <div className="flex-1">
              <p className="font-bold">{t(i.title)}</p>
              <p className="text-xs text-muted-foreground">{t(i.sub)}</p>
            </div>
            <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
          </Link>
        ))}
        <Link to="/custody" className="flex min-h-[92px] items-center gap-4 rounded-xl border border-border bg-card px-4 py-5 shadow-card">
          <span className="grid size-12 place-items-center rounded-xl bg-tile-3 text-tile-foreground">
            <HandCoins className="size-6" />
          </span>
          <div className="flex-1">
            <p className="font-bold">{t("العهدة والسلف")}</p>
            <p className="text-xs text-muted-foreground">{t("صندوق نقدية كل مندوب وتسوياته")}</p>
          </div>
          <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
        </Link>
        {/* ٢٣٣ (٢٣ ديسمبر ٢٠٢٦): الاتنين كانوا `outline` بنفس شكل كروت التنقّل اللي فوقهم (أبيض،
            `rounded-xl`، عرض الشاشة) — والفرق الوحيد إن مفيش سهم «‹»، فالمستخدم يدوس متوقعًا إنه
            هيفتح شاشة. دلوقتي لونهم بيقول إنهم **إجراء**: خلفية ملونة خفيفة وأيقونة، مش كارت. */}
        <Button variant="soft" className="h-12 w-full justify-start gap-2 rounded-xl font-bold" onClick={printAll}>
          <Printer className="size-5" /> {t("طباعة كشف كل العملاء والموردين (إجمالي)")}
        </Button>
        <Button variant="soft" className="h-12 w-full justify-start gap-2 rounded-xl font-bold" onClick={() => void pdfAll()} disabled={pdfBusy}>
          <FileDown className="size-5" /> {pdfBusy ? t("بيتجهّز…") : t("مشاركة الكشف PDF")}
        </Button>
        <Link to="/collections" className="flex min-h-[92px] items-center gap-4 rounded-xl border border-border bg-card px-4 py-5 shadow-card">
          <span className="grid size-12 place-items-center rounded-xl bg-tile-9 text-tile-foreground">
            <HandCoins className="size-6" />
          </span>
          <div className="flex-1">
            <p className="font-bold">{t("التحصيلات وأعمار الديون")}</p>
            <p className="text-xs text-muted-foreground">{t("من يتأخر في السداد ومنذ متى، مع تذكير واتساب")}</p>
          </div>
          <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
        </Link>
      </div>
    </div>
  );
}
