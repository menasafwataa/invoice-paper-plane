import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronLeft, HandCoins, Printer, UserCog, Users } from "lucide-react";
import { invoicesQuery, partiesQuery, paymentsQuery, settingsQuery } from "@/lib/data";
import { balanceFromMap, partyBalanceMap } from "@/lib/accounting";
import { round2 } from "@/lib/format";
import { accountsSummaryHtml, printHtml } from "@/lib/share";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/PageHeader";

import { useInvoicesWithPending } from "@/lib/pending";
import { t } from "@/lib/i18n";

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
    Promise.all([qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(partiesQuery("suppliers")), qc.ensureQueryData(invoicesQuery()), qc.ensureQueryData(paymentsQuery()), qc.ensureQueryData(settingsQuery())]),
  component: Accounts,
});

function Accounts() {
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  const invoices = useInvoicesWithPending();
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const printAll = () => {
    const balMap = partyBalanceMap(invoices, payments);
    const rows = (list: typeof customers, type: "customer" | "supplier") =>
      list.map((p) => ({ name: p.name, phone: p.phone, balance: round2(balanceFromMap(balMap, type, p.id, p.opening_balance)) })).filter((r) => Math.abs(r.balance) > 0.004);
    printHtml(
      accountsSummaryHtml(
        settings.store_name || t("مبيعاتي"),
        [
          { title: t("العملاء"), balanceLabel: t("المستحق على العميل"), rows: rows(customers, "customer") },
          { title: t("الموردين"), balanceLabel: t("المستحق للمورد"), rows: rows(suppliers, "supplier") },
        ],
        settings.currency,
      ),
    );
  };
  const items = [
    { kind: "customers" as const, title: "العملاء", sub: "حسابات العملاء وكشوف الحساب والمستحقات", icon: Users, tile: "bg-tile-6" },
    { kind: "suppliers" as const, title: "الموردين", sub: "حسابات الموردين وكشوف الحساب والمستحقات", icon: UserCog, tile: "bg-tile-7" },
  ];
  return (
    <div>
      <PageHeader title={t("الحسابات")} />
      <div className="space-y-2.5">
        {items.map((i) => (
          <Link key={i.kind} to="/parties" search={{ kind: i.kind }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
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
        <Link to="/custody" className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <span className="grid size-12 place-items-center rounded-xl bg-tile-3 text-tile-foreground">
            <HandCoins className="size-6" />
          </span>
          <div className="flex-1">
            <p className="font-bold">{t("العهدة والسلف")}</p>
            <p className="text-xs text-muted-foreground">{t("صندوق نقدية كل مندوب وتسوياته")}</p>
          </div>
          <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
        </Link>
        <Button variant="outline" className="h-12 w-full justify-start gap-2 rounded-xl" onClick={printAll}>
          <Printer className="size-5" /> {t("طباعة كشف كل العملاء والموردين (إجمالي)")}
        </Button>
        <Link to="/collections" className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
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
