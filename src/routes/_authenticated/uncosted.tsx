import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { settingsQuery } from "@/lib/data";
import { EMPTY_SETTINGS } from "@/lib/types";
import { Money } from "@/components/app/Money";
import { formatQty } from "@/lib/format";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { LIST_PAGE, hasMore, windowOf } from "@/lib/list-window";
import { invoicesWithLinesSinceQuery, productsQuery } from "@/lib/data";
import { usePendingInvoices } from "@/lib/pending";
import { normalizeArabicName } from "@/lib/party-search";
import { reportFromIso, uncostedItems, type ReportRange, type UncostedItem } from "@/lib/accounting";
import { formatMoney, formatDayKey } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { SearchBox } from "@/components/app/SearchBox";
import { useCostBackfill } from "@/lib/cost-backfill";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";
import { isLocalOnly } from "@/lib/local-only";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";

const RANGE_LABELS: Array<[ReportRange, string]> = [["today", "اليوم"], ["month", "الشهر"], ["all", "الكل"]];

/** How this list is ordered. There is no date on a row here, so the amount and the line count. */
type UncostedSort = "name" | "salesDesc" | "salesAsc" | "linesDesc";
const UNCOSTED_SORTS: Array<[UncostedSort, string]> = [
  ["name", "أبجدي"],
  ["salesDesc", "المبلغ الأكثر"],
  ["salesAsc", "المبلغ الأقل"],
  ["linesDesc", "البنود الأكثر"],
];

function sortUncosted(rows: UncostedItem[], sort: UncostedSort): UncostedItem[] {
  const out = [...rows];
  const byName = (a: UncostedItem, b: UncostedItem) => a.name.localeCompare(b.name, "ar");
  if (sort === "salesDesc") return out.sort((a, b) => b.sales - a.sales || byName(a, b));
  if (sort === "salesAsc") return out.sort((a, b) => a.sales - b.sales || byName(a, b));
  if (sort === "linesDesc") return out.sort((a, b) => b.lines - a.lines || byName(a, b));
  return out.sort(byName);
}

export const Route = createFileRoute("/_authenticated/uncosted")({
  // from/to (YYYY-MM-DD) carry the exact period chosen on the reports screen, so this list
  // adds up to the number on the banner that opened it.
  validateSearch: (s: Record<string, unknown>): { range?: ReportRange | undefined; from?: string | undefined; to?: string | undefined } => {
    const r = s["range"];
    const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const from = day(s["from"]);
    const to = day(s["to"]);
    if (from && to) return { range: "custom", from, to };
    return { range: r === "today" || r === "month" || r === "all" ? r : undefined };
  },
  head: () => ({
    meta: [
      { title: "أصناف من غير تكلفة — المندوب" },
      { name: "description", content: "الأصناف التي اتباعت من غير سعر شراء مسجّل، عشان تسجّل التكلفة ويبقى الربح صح." },
      { property: "og:title", content: "أصناف من غير تكلفة — المندوب" },
      { property: "og:description", content: "أصناف اتباعت من غير تكلفة مسجّلة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({ range: search.range ?? "month", from: search.from, to: search.to }),
  /**
   * **التحضير ما يوقفش الشاشة** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «لسه بنجهّز الشاشة…» بتفضل بدل
   * المحتوى على `/uncosted`).
   *
   * اللودر كان بيرجع وعد `settleWithin`، وأي لودر بيرجع وعد بيخلي الراوتر يرسم `PendingScreen`
   * («لسه بنجهّز الشاشة…») لحد ما يخلص. الشاشة دي بتقرا **كل صفوف المستندات** عشان تجمّع البنود،
   * فالمدة مش مضمونة — والنتيجة إن المستخدم يقف على شاشة انتظار مالهاش محتوى. التحضير بقى
   * fire-and-forget: بيملا الكاش في الخلفية، والشاشة بترسم نفسها فورًا (والهيكل المؤقت جواها).
   */
  loader: ({ context: { queryClient: qc }, deps }) => {
    void Promise.allSettled([
      qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso(deps.range, new Date(), deps.from && deps.to ? { from: deps.from, to: deps.to } : null))),
      qc.ensureQueryData(productsQuery()),
    ]);
  },
  component: UncostedPage,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * بنود من غير تكلفة: صلاحية «أسعار الشراء والتكلفة».
 */
function UncostedPage() {
  const denied = useDenied("purchase_cost", "بنود من غير تكلفة");
  if (denied) return denied;
  return <UncostedPageBody />;
}

function UncostedPageBody() {
  const { range, from, to } = Route.useSearch();
  const rangeKey: ReportRange = range ?? "month";
  const win = rangeKey === "custom" && from && to ? { from, to } : null;
  /**
   * **الشاشة ما تعلّقش أبدًا** (٢٦ ديسمبر ٢٠٢٦، شاشة مينا الواقفة على `/uncosted`).
   *
   * كانت الشاشة بتقرا الفواتير والبنود بـ`useSuspenseQuery`: الكويري ده بيمشي على **كل صفوف
   * المستندات** (`invoice:<id>`) ويجمّع البنود منها، وعلى جهاز فيه سنتين استيراد ده بياخد وقت
   * طويل — والـsuspense معناه إن الشاشة كلها تستنى، فمينا يشوف سكلتون «لسه بنجهّز الشاشة» ومفيش
   * حاجة يتعمل. دلوقتي القراءة عادية (`useQuery`)، والشاشة تعرض هيكل مؤقت جوّاها وتفضل قابلة
   * للاستخدام، وزرار «إعادة المحاولة» يظهر لو خدت أكتر من ثانيتين. المنطق نفسه ما اتغيّرش.
   */
  const invoicesQ = useQuery(invoicesWithLinesSinceQuery(reportFromIso(rangeKey, new Date(), win)));
  const allSavedInvoices = invoicesQ.data ?? [];
  // The list is the branch's own sales with no cost on them, not the company's.
  const branchView = useBranchView();
  const savedInvoices = filterByBranch(allSavedInvoices, branchView);
  // Unsent sales count here too, so this list adds up to the number on the profits banner.
  const pending = usePendingInvoices();
  // **فواتير الطابور بتتفلتر على الفرع كمان**: كانت بتضاف زي ما هي، فشاشة على «فرع ب» تعرض
  // بنود فاتورة اتعملت في «فرع أ» — والبانر اللي فتحها يقول صفر. نفس `filterByBranch` اللي
  // التقارير والأرباح بيستخدموها بعد الطابور (١٨ ديسمبر ٢٠٢٦).
  const invoices = pending.length ? filterByBranch([...pending, ...allSavedInvoices], branchView) : savedInvoices;
  const productsQ = useQuery(productsQuery());
  const products = productsQ.data ?? [];
  // الصفر مش قيمة افتراضية: لو الأصناف مش على الجهاز، الأرقام تحت ناقصة ومش أصفار حقيقية.
  const productsMissing = useNotLoaded("products");
  const settingsQ = useQuery(settingsQuery());
  const settings = settingsQ.data ?? EMPTY_SETTINGS;
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<UncostedSort>("name");
  // **٥٠ صف وبس في أول رسم**، والباقي مع السحب (٢١ ديسمبر ٢٠٢٦): القايمة كانت بترسم كل الأصناف مرة
  // واحدة، وده بيتحسّ بطء على جهاز فيه آلاف الأصناف. نفس نمط الأصناف والعملاء.
  const [shown, setShown] = useState(LIST_PAGE);
  const moreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => n + LIST_PAGE);
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  const costFill = useCostBackfill();
  // لسه بيقرا؟ الهيكل المؤقت جوّه الشاشة، ومش بيمنع أي حاجة تانية.
  const loading = invoicesQ.isPending || productsQ.isPending || settingsQ.isPending;
  /**
   * **الهيكل المؤقت مش هو الحالة النهائية** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧): الشاشة كانت بتفضل
   * هيكل مؤقت («بنجهّز القايمة…») والمحتوى ما بيظهرش أبدًا لو القراءة طولت. بعد ثانيتين الشاشة
   * بتعرض اللي عندها فعلًا (المحتوى أو حالة فاضية واضحة) وسطر يقول إن الباقي لسه بينزل، وزرار
   * إعادة محاولة — بدل انتظار مفتوح.
   */
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return undefined;
    }
    const id = setTimeout(() => setSlow(true), 2000);
    return () => clearTimeout(id);
  }, [loading]);
  // الهيكل المؤقت للثانيتين الأولى بس؛ بعد كده المحتوى (ولو فاضي) بيظهر.
  const waiting = loading && !slow;

  // الحساب بيمشي على كل فاتورة وكل بند (عند مينا ١٠ آلاف فاتورة و٦٠ ألف بند): من غير `useMemo`
  // كان بيعيد المشي في كل رندر — كل حرف في البحث، وكل ضغطة «اعرض أكتر». نفس قاعدة تقرير الأرباح
  // في `reports.tsx`. «دلوقتي» بتتقري مرة عند فتح الشاشة، فالحدود ما بتتحركش تحت إيده.
  const now = useMemo(() => new Date(), []);
  /**
   * **التكلفة من نفس مصدر الكروت** (٣٠ ديسمبر ٢٠٢٦): الأرقام هنا كانت بتتحسب على `cost_price` الخام،
   * فالصنف اللي كارتِه صفر وسعره في فاتورة شراء (٢٦٥ صنف عند مينا) كان بيتحسب بصفر — والكارت جنبه
   * بيقيّمه بسعر الفاتورة. باراميتر `costOf` اختياري، فمفيش رقم بيتغيّر غير اللي الشاشة دي بتمرّره.
   */
  const invoiceCosts = useInvoicePurchaseCosts(products.some((p) => !(Number(p.cost_price) > 0)));
  const costOf = (p: { id: string; cost_price?: number | string | null }) => shownPurchaseCost(p, invoiceCosts.data).value;
  const rows = useMemo(
    () => uncostedItems(invoices, products, rangeKey, now, win, costOf),
    [invoices, products, rangeKey, now, win, invoiceCosts.data],
  );
  // **البحث بيوحّد العربي زي شاشة الأصناف**: «شاى» ما كانش بيلاقي «شاي» (١٨ ديسمبر ٢٠٢٦).
  const s = search.trim();
  const ns = normalizeArabicName(s);
  const list = sortUncosted(rows.filter((r) => !s || normalizeArabicName(r.name).includes(ns)), sort);
  const lines = rows.reduce((n, r) => n + r.lines, 0);
  // **التواريخ بتتطبع زي باقي البرنامج**: كانت الفترة بتطلع «2026-12-18 → 2026-12-20» خام في
  // نص عربي، وكل شاشة تانية بتكتب 18/12/2026 (١٩ ديسمبر ٢٠٢٦).
  const rangeLabel = win
    ? win.from === win.to
      ? formatDayKey(win.from)
      : `${formatDayKey(win.from)} → ${formatDayKey(win.to)}`
    : t(RANGE_LABELS.find(([k]) => k === rangeKey)?.[1] ?? "الكل");

  return (
    <div>
      <PageHeader back title={t("بنود من غير تكلفة")} />
      <BranchLine view={branchView} />
      {/* **مفيش هيكل تحميل** (٢٩ ديسمبر ٢٠٢٦، مينا: «صفر شاشات انتظار»). الشاشة بتفتح باللي على
          الجهاز، ولو مفيش حاجة بتفتح على حالتها الفاضية، والحساب بيكمّل في الخلفية. */}
      {waiting ? null : (
        <>
      {/* سطر «البنود لسه بتنزل» وزرار «إعادة المحاولة» اتشالوا (٢٩ ديسمبر ٢٠٢٦): الأرقام بتحتسب من
          اللي على الجهاز في هدوء، والقراءة بتكمّل في الخلفية. */}
      {productsMissing && !isLocalOnly() && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("بيانات الأصناف لسه ما نزلتش على الجهاز — الأرقام تحت ناقصة، مش صفر.")}
        </p>
      )}
      <p className="rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
        {t("{n} بند في {c} صنف ({p}) اتسابوا من الربح لأن مفيش تكلفة مسجّلة. اللي قدامه فاتورة شراء بتاريخ قبل البيع بيتصلّح لوحده؛ واللي مفيش قدامه فاتورة بياخد سعر شراء الصنف مرة واحدة وبيتجمّد بعدها.", {
          n: String(lines),
          c: String(rows.length),
          p: rangeLabel,
        })}
      </p>
      {costFill.status === "missing" ? (
        <p className="mt-2 rounded-xl border border-destructive/40 bg-destructive-soft p-2.5 text-xs font-semibold leading-relaxed text-destructive-deep">
          {t("تصليح التكلفة لسه مش جاهز — كلّم الدعم. لحد ما يجهز، سعر الشراء اللي بتسجّله على الصنف مش هيوصل للبنود القديمة.")}
        </p>
      ) : costFill.status === "stuck" && costFill.remaining > 0 ? (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {t("{n} بند لسه من غير تكلفة — مفيش فاتورة شراء ولا سعر على كارت الصنف، فمفيش حاجة تتاخد منها.", { n: String(costFill.remaining) })}
        </p>
      ) : null}
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن صنف...")} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {UNCOSTED_SORTS.map(([key, label]) => (
          <Button key={key} size="chip" variant={sort === key ? "chipActive" : "chip"} onClick={() => setSort(key)}>
            {t(label)}
          </Button>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        {windowOf(list, shown).map((r) => (
          <Link
            key={r.productId ?? r.name}
            to="/products"
            search={{ id: r.productId ?? undefined }}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{r.name}</p>
              <p className="text-xs text-muted-foreground">
                {t("{n} بند", { n: String(r.lines) })} {"\u2022"} {t("المباع (وحدة أساسية):")} {formatQty(r.qty)} {"\u2022"} <Money value={r.sales} settings={settings} />
              </p>
            </div>
            <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
          </Link>
        ))}
        {hasMore(list.length, shown) && (
          <div ref={moreRef} className="py-2 text-center text-xs text-muted-foreground" data-testid="uncosted-more">
            {t("معروض {a} من {b} — اسحب لتحميل الباقي", { a: String(Math.min(shown, list.length)), b: String(list.length) })}
          </div>
        )}
        {list.length === 0 &&
          (search.trim() ? (
            // **مفيش نتايج ≠ مفيش أصناف** (٢٣ ديسمبر ٢٠٢٦): نفس عيلة ٢٤٦/٢٤٩.
            <div className="py-6 text-center">
              <p className="text-sm text-muted-foreground">{t("مفيش أصناف مطابقة للبحث")}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setSearch("")}>
                {t("مسح البحث")}
              </Button>
            </div>
          ) : (
            <EmptyState hint={t("البند = سطر في فاتورة، والصنف = مادة في قايمة الأصناف. الصفحة دي بتعدّ البنود.")}>{t("مفيش بنود من غير تكلفة في الفترة دي")}</EmptyState>
          ))}
      </div>
        </>
      )}
    </div>
  );
}
