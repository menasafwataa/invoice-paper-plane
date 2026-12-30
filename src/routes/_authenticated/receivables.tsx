import { usePartyBalanceMapDeviceFirst } from "@/lib/pending";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { invoicesQuery, partiesQuery, paymentsQuery, settingsQuery } from "@/lib/data";
import { Money } from "@/components/app/Money";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { receivablesReport } from "@/lib/receivables";
import { internalIdsFor } from "@/lib/internal-accounts";
import { downloadXlsx } from "@/lib/xlsx";
import { cairoDay } from "@/lib/cairo-time";
import { formatDate } from "@/lib/format";
import { useNotLoaded } from "@/lib/offline-status";
import { t } from "@/lib/i18n";
import type { Invoice, Party, Payment } from "@/lib/types";

/**
 * **«العملاء اللي عليهم فلوس»** (٢٩ ديسمبر ٢٠٢٦، طلب مينا).
 *
 * كان بيطلب من حد يحسبله مين عليه فلوس، والحساب من التصدير طلع غلط لأن التصدير فيه مستندات
 * معلّقة (L-CR-16729 مدفوعة على الجهاز ومش مسجّلة في الملف). القاعدة هنا: **الرقم من مستندات
 * الجهاز بنفس دالة الكشف** (`deviceBalancesFor`: نفس توحيد معرّف الطرف ونفس حساب أثر السند)،
 * مش من أي رقم مخزّن على صف الطرف.
 *
 * الحسابات الداخلية (المحل نفسه، العربية، المحفظة، كرتونة) بتتقري «علينا» مش «علينا فلوس من
 * عميل»، فبتتعرض في قسم لوحدها بدل ما تختلط بقايمة العملاء.
 */
export const Route = createFileRoute("/_authenticated/receivables")({
  component: Receivables,
});

function Receivables() {
  const { data: settings = null } = useQuery(settingsQuery());
  const customers = useQuery(partiesQuery("customers"));
  const invoices = useQuery(invoicesQuery());
  const payments = useQuery(paymentsQuery());
  const invoicesMissing = useNotLoaded("invoices");
  const paymentsMissing = useNotLoaded("payments");
  const partiesMissing = useNotLoaded("parties");

  const notReady = invoicesMissing || paymentsMissing || partiesMissing;
  const balView = usePartyBalanceMapDeviceFirst();

  const { owing: customersOwing, internal, total, count } = useMemo(
    () =>
      receivablesReport({
        customers: (customers.data ?? []) as Party[],
        invoices: (invoices.data ?? []) as Invoice[],
        payments: (payments.data ?? []) as Payment[],
        // التصنيف اللي المستخدم علّمه بنفسه على الجهاز، مش تخمين من الاسم.
        internalIds: internalIdsFor(),
        /**
         * **نفس خريطة الأرصدة بتاعة القايمة والرئيسية والكشف** (٣٠ ديسمبر ٢٠٢٦): الشاشة كانت
         * بتحسب الأرصدة بنفسها جوه `receivablesReport` — سطح تالت لنفس الرقم. الخريطة بتيجي من
         * الـhook، ولو لسه ما وصلتش (`null`) الحساب بيرجع للطريق القديم زي ما هو.
         */
        balances: balView?.map ?? null,
      }),
    [customers.data, invoices.data, payments.data, balView],
  );

  /**
   * **ملف الإكسل من نفس الأرقام اللي على الشاشة** (٢٩ ديسمبر ٢٠٢٦): مينا طلب التقرير ده بعد ما
   * لقي ملف «العملاء» بيصدّر عمود غلط. الملف هنا بياخد `owing` نفسه، مش بيحسب حاجة تانية.
   */
  const exportXlsx = () =>
    downloadXlsx(`العملاء-اللي-عليهم-فلوس-${cairoDay(new Date())}.xlsx`, [
      [t("الاسم"), t("الهاتف"), t("الرصيد"), t("آخر حركة")],
      ...customersOwing.map((r) => [r.name, r.phone ?? "", r.balance, formatDate(r.lastAt)]),
      [t("الإجمالي"), "", total, `${count} ${t("عميل")}`],
    ]);

  return (
    <div>
      <PageHeader back backTo="/reports" title={t("العملاء اللي عليهم فلوس")} />
      {notReady ? (
        <div className="mt-3">
          <NotLoadedState what={t("المستندات")} queryKey={["invoices"]} />
        </div>
      ) : (
        <>
          {/* الرقمان فوق قبل أي قايمة: العدد والإجمالي. */}
          <div className="mx-1 mt-2 grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-muted-foreground">{t("عدد العملاء اللي عليهم فلوس")}</p>
              <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">{count}</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-muted-foreground">{t("إجمالي المستحق")}</p>
              <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">
                <Money value={total} settings={settings} />
              </p>
            </div>
          </div>
          <p className="mx-1 mt-2 text-xs leading-relaxed text-muted-foreground">
            {t("الرقم محسوب من مستندات الجهاز (فواتير وسندات) — نفس حساب كشف الحساب، مش من رقم مخزّن.")}
          </p>
          {customersOwing.length > 0 && (
            <button
              type="button"
              onClick={exportXlsx}
              className="mx-1 mt-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-primary shadow-card"
            >
              {t("نزّل ملف إكسل")}
            </button>
          )}

          {customersOwing.length === 0 ? (
            <EmptyState>{t("مفيش عملاء عليهم فلوس")}</EmptyState>
          ) : (
            <div className="mt-3 overflow-hidden rounded-xl border border-border bg-card shadow-card">
              <div className="grid grid-cols-[1fr_auto] gap-3 border-b border-border bg-secondary px-3 py-2 text-xs font-semibold text-muted-foreground">
                <span>{t("الاسم")}</span>
                <span className="w-24 text-end">{t("الرصيد")}</span>
              </div>
              {customersOwing.map((r) => (
                <Link
                  key={r.id}
                  to="/statement/$kind/$id"
                  params={{ kind: "customer", id: r.id }}
                  className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{r.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t("آخر حركة:")} {formatDate(r.lastAt)}
                      {r.phone ? ` · ${r.phone}` : ""}
                    </span>
                  </span>
                  <span className="w-24 text-end text-sm font-bold tabular-nums text-destructive-deep">
                    <Money value={r.balance} settings={settings} />
                  </span>
                </Link>
              ))}
            </div>
          )}

          {internal.length > 0 && (
            <>
              <p className="mx-1 mt-4 text-xs font-bold text-muted-foreground">{t("حسابات داخلية (مش عملاء)")}</p>
              <div className="mt-2 overflow-hidden rounded-xl border border-border bg-card shadow-card">
                {internal.map((r) => (
                  <Link
                    key={r.id}
                    to="/statement/$kind/$id"
                    params={{ kind: "customer", id: r.id }}
                    className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5 last:border-b-0"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{r.name}</span>
                      <span className="block text-xs text-muted-foreground">{t("آخر حركة:")} {formatDate(r.lastAt)}</span>
                    </span>
                    <span className="text-sm font-bold tabular-nums">
                      <Money value={r.balance} settings={settings} />
                    </span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
