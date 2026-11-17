import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, UserCog, Users } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";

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
  component: Accounts,
});

function Accounts() {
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
      </div>
    </div>
  );
}
