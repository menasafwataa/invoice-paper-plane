import { unitOf, unitSuffix } from "@/lib/units";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { invoicesQuery, itemSearchLinesQuery, settingsQuery, withLinesFromHeaders } from "@/lib/data";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";
import { inRange, reportFromIso, type ReportRange } from "@/lib/accounting";
import { round2, currencyOf, formatDate, formatQty, moneyWithCurrency } from "@/lib/format";
import { Money, moneyTone } from "@/components/app/Money";
import { useAllowed } from "@/components/app/NotAllowed";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useNotLoaded } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import type { Invoice } from "@/lib/types";
import { t } from "@/lib/i18n";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { isLocalOnly } from "@/lib/local-only";
import { leftUndone, needsWarmUp, useWarmState } from "@/lib/warmup";

export const Route = createFileRoute("/_authenticated/item-search")({
  head: () => ({
    meta: [
      { title: "بحث الأصناف — المندوب" },
      { name: "description", content: "ابحث عن صنف في فواتير العملاء أو فواتير الموردين وشوف الكمية والسعر والإجمالي." },
      { property: "og:title", content: "بحث الأصناف — المندوب" },
      { property: "og:description", content: "بحث الأصناف في فواتير البيع والشراء." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ItemSearch,
});

type Side = "customers" | "suppliers";

/**
 * **الشاشة دي ما بتعتمدش على فهرس العملاء** (٢٨ ديسمبر ٢٠٢٦، البوابة: نفس الخطأ
 * `Cannot read properties of undefined (reading 'length')` من موديول `party-search` عند فتح بحث
 * الأصناف، والستاك مصغّر فمش باين أي دالة بالظبط). الشاشة دي بتدوّر في أسماء الأصناف، مش في العملاء —
 * فبدل ما نلفّ حوالين دالة مش بتاعتنا، بقى عندها توحيدها المحلي بنفس القواعد بالظبط
 * (همزات/تاء مربوطة/ياء/تشكيل/تطويل)، وما بترميش على أي شكل.
 */
const itemKey = (text: unknown): string => {
  let raw: string;
  try {
    raw = String(text ?? "");
  } catch {
    return "";
  }
  return raw
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ئ/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
};

const isSale = (k: string) => k === "cash_sale" || k === "credit_sale" || k === "sale_return";
const isPurchase = (k: string) => k === "purchase" || k === "purchase_return";

function ItemSearch() {
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("month"));
  const win = periodWindow(period);
  const range: ReportRange = win ? "custom" : "all";
  /**
   * **الشاشة ما بتقعش لما بنود الفواتير مش على الجهاز** (٢٥ ديسمبر ٢٠٢٦، vc287).
   *
   * كانت `useSuspenseQuery` على استعلام بيرمي `NeedsConnectionError` لما البنود مش محمّلة، فشاشة
   * «بحث الأصناف» كانت تطلع «تعذر تحميل الصفحة» كل مرة — والبحث أصلًا مالوش لازمة بالبنود عشان
   * يفتح. دلوقتي: استعلام عادي، ولو فشل البحث بيدوّر في اللي موجود ويقول الحقيقة في سطر.
   */
  /**
   * **في الوضع المحلي البنود من الجهاز** (٢٥ ديسمبر ٢٠٢٦): الاستعلام ده بيقرا بنود الفواتير من
   * السيرفر، والشركة المحلية مالهاش سيرفر — فالبحث كان بيرجّع «0 بند» على صنف موجود، والمستخدم
   * يفتكر إنه مش عنده. البنود بتتقرا من `readAll("invoices")` (المحفوظ + الطابور) في الوضع ده.
   */
  const deviceMode = isLocalOnly();
  /**
   * **العضوية من قايمة الفواتير، والبنود من نسخة البنود** (٢٨ ديسمبر ٢٠٢٦، البوابة: صفر نتيجة لاسم
   * موجود في ٣٬٦٥٥ بند على ٣ بناءات). الشاشة كانت بتاخد الاتنين من `invoicesWithLinesSinceQuery`،
   * ولما الفترة «كل الفترات» القاعدة بترفض المرآة (نافذة سنتين ما تدّعيش كل التاريخ) فبتروح على
   * نسخة الجهاز: رؤوس مقصوصة **بلا بنود** ⇒ صفر سطر، والشاشة تقول «مفيش بنود بالاسم ده في كل
   * الفترات» وهي ما بحثتش. نفس نمط التقارير: `invoicesQuery` للعضوية، و`itemSearchLinesQuery` للبنود.
   */
  const { data: headerInvoices = [] } = useQuery(invoicesQuery());
  const { data: lineRows = [], isError: linesUnavailable } = useQuery({
    ...itemSearchLinesQuery(),
    throwOnError: false,
    retry: false,
  });
  const allInvoices = useMemo(() => withLinesFromHeaders(headerInvoices ?? [], lineRows ?? [], null), [headerInvoices, lineRows]);
  /**
   * **ما تسيبش المستخدم يبحث وهو ما يعرفش إن النتيجة هتطلع فاضية** (٢٨ ديسمبر ٢٠٢٦، صورة البوابة:
   * توست «البيانات لسه بتنزل» + زرار «بحث» شغال + مساحة فاضية). البحث هنا بيقرا بنود الفواتير من
   * السيرفر، وطالما التنزيل ما خلصش مفيش بنود ⇒ نتيجة صفر بلا سبب مفهوم.
   * الشرط بيتقفل لما: فيه دورة تنزيل شغالة، أو الجهاز لسه ما اكتملش (`needsWarmUp`/`leftUndone`) —
   * **و** مفيش صفوف راجعة. أول ما صفوف توصل، البحث بيفتح حتى لو التنزيل لسه بيكمّل (مفيش زرار ميت).
   */
  const warm = useWarmState();
  const { user } = useRouteContext({ from: "/_authenticated" });
  const dataStillLoading =
    !deviceMode && lineRows.length === 0 && (warm.running || needsWarmUp(user.id) || leftUndone(user.id));
  // **الفرع**: باقي الشاشات (التقارير/الأرباح/المخزون) بتفلتر بالفرع، وبحث الصنف كان بيجمع
  // فروع الشركة كلها في رقم واحد من غير ما يقول (١٨ ديسمبر ٢٠٢٦).
  const branchView = useBranchView();
  const invoices = useMemo(
    () => filterByBranch(Array.isArray(allInvoices) ? allInvoices : [], branchView),
    [allInvoices, branchView],
  );
  /**
   * **اللي البحث شافه فعلًا** (٢٨ ديسمبر ٢٠٢٦، البوابة: «٦ بنود» والجهاز حامل ٥٤٬٢٨٧): سطر بيقول
   * عدد البنود والفواتير وأقدم تاريخ في اللي اتبحث فيه، مش وعد بإن ده كل التاريخ.
   */
  const coverage = useMemo(() => {
    let lines = 0;
    let invoicesWithLines = 0;
    let oldest = "";
    for (const inv of invoices) {
      const n = inv.invoice_items?.length ?? 0;
      if (!n) continue;
      lines += n;
      invoicesWithLines += 1;
      const at = String(inv.created_at ?? "");
      if (at && (!oldest || at < oldest)) oldest = at;
    }
    return { lines, invoicesWithLines, oldest };
  }, [invoices]);
  // بنود الفواتير مش على الجهاز ⇒ البحث بيدوّر في لا شيء، فـ«مفيش بنود بالاسم ده» تبقى كدبة.
  // في الوضع المحلي البنود موجودة على الجهاز، فمفيش «ناقصة» تتقال.
  /**
   * **الـhook بيتنادى في مكانه، مش جوه شرط** (٢٨ ديسمبر ٢٠٢٦، البوابة: `TypeError: Cannot read
   * properties of undefined (reading 'length')` جوه React نفسه، من `useEffect` في موديول مساعد، عند
   * فتح بحث الأصناف وقبل أي بحث).
   *
   * `useNotLoaded` كانت بتتنادى **جوه `&&`**: أول رسم `lineRows` فاضية فالـhook بيتنادى، وأول ما
   * الصفوف توصل الشرط بيبقى `false` فالـhook ما بيتناداش — عدد الـhooks بيتغيّر بين رسمتين، وReact
   * بيفشل في الـhook اللي بعده. النداء بقى فوق على طول، والشرط بيقرا نتيجته.
   */
  const linesNotLoaded = useNotLoaded("invoices_lines_since");
  const linesMissing = lineRows.length === 0 && (linesUnavailable || linesNotLoaded);
  const { data: settings } = useSuspenseQuery(settingsQuery());
  // Whose invoices the item is looked for in: what a customer bought, or what a supplier sold him.
  const [side, setSide] = useState<Side>("customers");
  /**
   * **جانب الموردين بيتقفل بالصلاحيتين مع بعض** (٢٥ ديسمبر ٢٠٢٦): التاب كان بيرسم دايمًا وصفر فحص،
   * فالمندوب يدوس «فواتير الموردين» ويلاقي **قايمة فاضية** — والمالك يفتكر الشركة ما اشترتش حاجة.
   * دلوقتي محتاج `suppliers` **و** `purchase_invoices`، ولو مقفول بيبان **مقفول مع السبب** مش قايمة
   * فاضية. جانب العملاء مفتوح دايمًا: المندوب لازم يعرف صنفه اتباع لمين وبكام.
   * `null` = لسه مش معروف، وبنعامله مسموح زي `useAllowed` بالظبط.
   */
  /**
   * **نفس العيب في سطر الصلاحيات**: `useAllowed("suppliers") === true && useAllowed("purchase_invoices")`
   * — لو الأولى رجعت `false` التانية ما بتتناداش، فعدد الـhooks بيتغيّر. النداءين بقوا فوق، والحكم بعدهم.
   */
  const canSuppliers = useAllowed("suppliers");
  const canPurchaseInvoices = useAllowed("purchase_invoices");
  const suppliersGate = canSuppliers === true && canPurchaseInvoices === true;
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  // **نتايج البحث بتترسم ٥٠ صف والباقي مع السحب** (٢١ ديسمبر ٢٠٢٦): بحث باسم عام كان بيرسم آلاف
  // الصفوف مرة واحدة. الإجمالي تحت بيفضل محسوب على كل النتايج، مش على المعروض.
  const [shown, setShown] = useState(LIST_PAGE);
  const moreRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo(() => {
    // نفس توحيد البحث العربي (همزات/تاء مربوطة/ياء/تشكيل): «كرتونه» لازم تلاقي «كرتونة».
    const q = itemKey(query);
    type Row = { key: string; name: string; qty: number; unit: string; price: number; total: number; invoice: Invoice };
    if (!q) return [] as Row[];
    const out: Row[] = [];
    for (const inv of invoices) {
      const wanted = side === "customers" ? isSale(inv.invoice_type) : isPurchase(inv.invoice_type);
      if (!wanted) continue;
      // The read starts at the window's first day and runs to now, so a past month would otherwise
      // carry every later month into «إجمالي الكمية» and «إجمالي القيمة».
      if (!inRange(inv.created_at, range, new Date(), win)) continue;
      // A return goes in with a minus, so «صافي الكمية» and «صافي القيمة» are what actually stayed
      // with the customer: sold 10 and returned 2 reads 8, not 10.
      const sign = inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return" ? -1 : 1;
      for (const it of inv.invoice_items ?? []) {
        if (!itemKey(it.product_name).includes(q)) continue;
        out.push({
          key: `${inv.id}:${it.id ?? it.product_name}`,
          name: it.product_name ?? "",
          qty: sign * (Number(it.qty) || 0),
          // الكمية بوحدة السطر نفسه — بيع بالكرتونة ما يختلطش ببيع بالقطعة.
          unit: it.unit ?? "",
          price: Number(it.price) || 0,
          total: sign * (Number(it.total) || round2((Number(it.qty) || 0) * (Number(it.price) || 0))),
          invoice: inv,
        });
      }
    }
    return out.sort((a, b) => (a.invoice.created_at < b.invoice.created_at ? 1 : -1));
  }, [invoices, query, side]);

  const totals = useMemo(() => {
    // جمع كميات بوحدات مختلفة رقم مالوش معنى: بنجمعه بس لما كل السطور بنفس الوحدة.
    const units = new Set(rows.map((r) => r.unit));
    return {
      qty: units.size === 1 ? round2(rows.reduce((s, r) => s + r.qty, 0)) : null,
      unit: units.size === 1 ? [...units][0] : "",
      amount: round2(rows.reduce((s, r) => s + r.total, 0)),
    };
  }, [rows]);

  const run = () => {
    // Enter في مربع البحث بيعمل submit حتى لو الزرار مقفول — فالحراسة هنا كمان.
    if (dataStillLoading) return;
    setQuery(typed);
    setSearched(true);
  };

  return (
    <div>
      <PageHeader back title={t("بحث الأصناف")} />
      <div className="flex gap-1.5">
        <Button size="chip" variant={side === "customers" ? "chipActive" : "chip"} className="flex-1" onClick={() => setSide("customers")}>
          {t("فواتير العملاء")}
        </Button>
        <Button
          size="chip"
          variant={side === "suppliers" ? "chipActive" : "chip"}
          className="flex-1"
          disabled={!suppliersGate}
          onClick={() => setSide("suppliers")}
        >
          {t("فواتير الموردين")}
        </Button>
      </div>
      {!suppliersGate && (
        <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-5 text-muted-foreground">
          {t("فواتير الموردين مقفولة — محتاجة صلاحية «الموردين» و«فواتير الشراء»")}
        </p>
      )}
      <div className="mt-2">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      <form
        className="mt-2"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <SearchBox value={typed} onChange={setTyped} placeholder={t("اسم الصنف...")} />
        {/*
          **ما تبحثش وانت عارف إن النتيجة فاضية** (٢٨ ديسمبر ٢٠٢٦، صورة البوابة): البنود لسه بتنزل،
          والزرار كان شغال — فالمستخدم يدوس «بحث» ويطلع له توست وشاشة فاضية، وما يعرفش إن البحث
          ما اشتغلش أصلًا. دلوقتي الزرار مقفول وسطر تحته بيقول السبب.
        */}
        <Button type="submit" className="mt-2 w-full" disabled={!typed.trim() || dataStillLoading}>
          <Search className="size-4" /> {t("بحث")}
        </Button>
        {dataStillLoading && (
          <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-5 text-muted-foreground">
            {t("البيانات لسه بتنزل — البحث هيشتغل أول ما تخلص")}
          </p>
        )}
      </form>

      {searched && (
        <p className="mt-3 text-xs text-muted-foreground">
          {totals.qty === null
            ? t("{a} بند — صافي القيمة {c}", { a: String(rows.length), c: moneyWithCurrency(totals.amount, settings) })
            : t("{a} بند — صافي الكمية {b} {u} — صافي القيمة {c}", { a: String(rows.length), b: formatQty(totals.qty), u: totals.unit, c: moneyWithCurrency(totals.amount, settings) })}
        </p>
      )}

      {rows.length > 0 && (
        <div className="mt-2 overflow-hidden rounded-xl border border-border shadow-card">
          <div className="grid grid-cols-[minmax(0,1fr)_52px_76px_80px] items-center gap-1 bg-muted px-2 py-1.5 text-xs font-semibold text-muted-foreground">
            <span>{t("الصنف")}</span>
            <span className="text-center">{t("الكمية")}</span>
            <span className="text-center">{t("السعر")}</span>
            <span className="text-center">{t("الإجمالي")}</span>
          </div>
          {windowOf(rows, shown).map((r) => (
            <Link
              key={r.key}
              to="/invoice/$id"
              params={{ id: r.invoice.id }}
              className="grid grid-cols-[minmax(0,1fr)_52px_76px_80px] items-center gap-1 border-t border-border px-2 py-2 text-xs"
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold">{r.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.invoice.party_name || t("نقدي")} • {formatDate(r.invoice.created_at)}
                </span>
              </span>
              <span className="whitespace-nowrap text-center">
                {formatQty(r.qty)} <span className="text-xs text-muted-foreground">{unitOf(r)}</span>
              </span>
              <span className="whitespace-nowrap text-center"><Money value={r.price} settings={settings} /></span>
              <span className={`whitespace-nowrap text-center font-bold ${moneyTone(r.total, r.total < 0 ? "text-destructive-deep" : "")}`}><Money value={r.total} settings={settings} /></span>
            </Link>
          ))}
          {hasMore(rows.length, shown) && (
            <div ref={moreRef} className="border-t border-border py-2 text-center text-xs text-muted-foreground" data-testid="item-search-more">
              {t("معروض {a} من {b} — اسحب لتحميل الباقي", { a: String(Math.min(shown, rows.length)), b: String(rows.length) })}
            </div>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_52px_76px_80px] items-center gap-1 border-t-2 border-primary bg-primary-soft px-2 py-2 text-xs font-bold text-primary-deep">
            <span>{t("الإجمالي")}</span>
            <span className="whitespace-nowrap text-center">
              {totals.qty === null ? "—" : `${formatQty(totals.qty)}${unitSuffix(totals)}`}
            </span>
            <span />
            <span className="whitespace-nowrap text-center"><Money value={totals.amount} settings={settings} /></span>
          </div>
        </div>
      )}

      {linesMissing && !isLocalOnly() && (
        <p className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("بنود الفواتير لسه ما نزلتش على الجهاز — البحث ده ناقص، ومش معناه إن الصنف ماباعش.")}
        </p>
      )}
      {searched && rows.length === 0 && (
        <EmptyState>
          {linesMissing
            ? t("مش هنقول «مفيش» — البنود نفسها مش على الجهاز. نزّلها وجرّب تاني.")
            : t("مفيش بنود بالاسم ده في {period} — جرّب اسم أقصر أو وسّع الفترة.", { period: periodLabelOf(period) })}
        </EmptyState>
      )}
      {searched && coverage.lines > 0 && (
        <p className="mt-2 rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-5 text-muted-foreground">
          {coverage.oldest
            ? t("بحث في {n} بند في {m} فاتورة — أقدمها {d}.", { n: String(coverage.lines), m: String(coverage.invoicesWithLines), d: formatDate(coverage.oldest) })
            : t("بحث في {n} بند في {m} فاتورة.", { n: String(coverage.lines), m: String(coverage.invoicesWithLines) })}
        </p>
      )}
      {/* «العملة: ج.م» كانت سطر تايه تحت زرار البحث — كل مبلغ في الشاشة معاه عملته أصلاً. */}
      <p className="mt-2 text-xs text-muted-foreground">
        {t("الأرقام من نسخة محفوظة على الجهاز — العملة {c}", { c: currencyOf(settings) })}
      </p>
    </div>
  );
}
