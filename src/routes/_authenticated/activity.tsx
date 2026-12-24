import { createFileRoute, Link } from "@tanstack/react-router";
import { memberLabel } from "@/lib/member-name";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronLeft, FileText, Receipt, Wallet } from "lucide-react";
import { activityQuery, teamQuery } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import type { ActivityEntry } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { BranchLine } from "@/components/app/BranchScope";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/activity")({
  head: () => ({
    meta: [
      { title: "سجل النشاط — المندوب" },
      { name: "description", content: "من أنشأ أو عدّل أو حذف الفواتير والسندات والمصروفات، ومتى." },
      { property: "og:title", content: "سجل النشاط — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([qc.ensureQueryData(activityQuery()), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: ActivityPage,
});

/**
 * **أسماء عربية لكل كيان في السجل** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): `customers` و`products`
 * كانوا بيطلعوا إنجليزي جوّه جملة عربية، لأن الجدول ما كانش فيهم. أي كيان مش في الجدول بيتكتب
 * بالعربي اللي في `ENTITY_FALLBACK`، ولو مش معروف خالص بيفضل زي ما هو بدل ما يختفي.
 */
const ENTITY_LABEL: Record<string, string> = {
  invoices: "فاتورة",
  payments: "سند",
  expenses: "مصروف",
  customers: "عميل",
  suppliers: "مورد",
  products: "صنف",
  quotations: "عرض سعر",
  orders: "طلبية",
  stock_movements: "حركة مخزون",
  warehouses: "مخزن",
  categories: "تصنيف",
  advances: "سلفة",
  cheques: "شيك",
  visits: "زيارة",
  price_lists: "قايمة أسعار",
  company_settings: "إعدادات",
  memberships: "عضو",
};
/**
 * **الفعل بيتبع الفاعل** (٢٤ ديسمبر ٢٠٢٦): «أنت أنشأ customers» ناقصة تاء الخطاب. الصف اللي فاعله
 * المستخدم نفسه بياخد «أنشأت»، والصف اللي فاعله حد تاني بياخد «أنشأ».
 */
const ACTION_LABEL: Record<ActivityEntry["action"], { self: string; other: string }> = {
  create: { self: "أنشأت", other: "أنشأ" },
  update: { self: "عدّلت", other: "عدّل" },
  delete: { self: "حذفت", other: "حذف" },
};
const FILTERS = [
  { key: "all", label: "الكل" },
  { key: "invoices", label: "الفواتير" },
  { key: "payments", label: "السندات" },
  { key: "expenses", label: "المصروفات" },
] as const;

function entityIcon(entity: string) {
  if (entity === "payments") return <Receipt className="size-4 text-success" />;
  if (entity === "expenses") return <Wallet className="size-4 text-warning-deep" />;
  return <FileText className="size-4 text-primary" />;
}

function ActivityPage() {
  const { data: entries } = useSuspenseQuery(activityQuery());
  const branchView = useBranchView();
  const missingNow = useNotLoaded("activity");
  const { data: team } = useSuspenseQuery(teamQuery());
  // Without the team list every role reads as "rep", which would refuse the screen to its owner.
  const teamMissing = useNotLoaded("team");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");

  const me = team?.me ?? null;
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const nameOf = (id: string) => {
    if (id === me?.user_id) return t("أنت");
    const m = team?.members.find((x) => x.user_id === id);
    return memberLabel(m);
  };
  const list = entries.filter((e) => filter === "all" || e.entity === filter);
  /**
   * The log row carries the id of the row it recorded (entity_label), so a tap goes straight to the
   * document: the invoice screen, or the voucher/expense opened on its screen. A row whose record is
   * gone has nothing to open and stays a plain row instead of looking tappable.
   */
  const targetOf = (e: ActivityEntry): { kind: "invoices" | "payments" | "expenses"; id: string } | null => {
    const id = (e.entity_label ?? "").trim();
    if (!id) return null;
    if (e.entity === "invoices" || e.entity === "payments" || e.entity === "expenses") return { kind: e.entity, id };
    return null;
  };

  if (teamMissing) {
    return (
      <div>
        <PageHeader back title={t("سجل النشاط")} />
        {missingNow && (
        <p className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("سجل النشاط مش نازل على الجهاز — القايمة تحت ناقصة، مش معناها إن مفيش حركة.")}
        </p>
      )}

        <NotLoadedState what={t("سجل النشاط")} queryKey={["team"]} />
      </div>
    );
  }
  if (!isAdmin) {
    return (
      <div>
        <PageHeader back title={t("سجل النشاط")} />
        <EmptyState>{t("سجل النشاط متاح للمالك والمدير فقط")}</EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageHeader back title={t("سجل النشاط")} />
      <BranchLine view={branchView} scope="company" companyNote="السجل ده لكل الشركة. كل حركة بتتسجل بغض النظر عن الفرع." />
      <div className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Button key={f.key} size="chip" variant={filter === f.key ? "chipActive" : "chip"} onClick={() => setFilter(f.key)}>
            {t(f.label)}
          </Button>
        ))}
      </div>
      <div className="space-y-2">
        {list.map((e) => {
          const target = targetOf(e);
          const rowClass = "flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-start shadow-card transition-transform active:scale-[0.99]";
          const body = (
            <>
            {entityIcon(e.entity)}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                {nameOf(e.actor)} {t(e.actor === me?.user_id ? ACTION_LABEL[e.action].self : ACTION_LABEL[e.action].other)} {t(ENTITY_LABEL[e.entity] ?? e.entity)}
              </p>
              <p className="text-xs text-muted-foreground">{formatDateTime(e.created_at)}</p>
              {e.note ? <p className="text-xs font-semibold text-foreground">{e.note}</p> : null}
            </div>
            <span className={`text-xs font-bold ${e.action === "delete" ? "text-destructive-deep" : e.action === "update" ? "text-warning-deep" : "text-success"}`}>
              {t(e.actor === me?.user_id ? ACTION_LABEL[e.action].self : ACTION_LABEL[e.action].other)}
            </span>
            {target ? <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" /> : null}
            </>
          );
          if (!target) return <div key={e.id} className={rowClass}>{body}</div>;
          if (target.kind === "invoices") {
            return <Link key={e.id} to="/invoice/$id" params={{ id: target.id }} resetScroll className={rowClass}>{body}</Link>;
          }
          return (
            <Link key={e.id} to={target.kind === "payments" ? "/payments" : "/expenses"} search={{ focus: target.id }} className={rowClass}>
              {body}
            </Link>
          );
        })}
        {list.length === 0 &&
          (missingNow ? (
            // «لا يوجد نشاط مسجل بعد» كانت كذبة لما السجل مش نازل على الجهاز: الشاشة بتقول مفيش حركة
            // والحركة موجودة على السيرفر (١٩ ديسمبر ٢٠٢٦).
            <NotLoadedState what={t("سجل النشاط")} queryKey={["activity"]} />
          ) : (
            <EmptyState>{t("مفيش نشاط متسجل لسه")}</EmptyState>
          ))}
      </div>
    </div>
  );
}
