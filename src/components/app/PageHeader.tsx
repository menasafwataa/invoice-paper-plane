import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";

export function PageHeader({
  title,
  back,
  actions,
  subtitle,
  stackActions,
}: {
  title: string;
  back?: boolean;
  actions?: ReactNode;
  subtitle?: ReactNode;
  /**
   * الأزرار تنزل سطر تحت العنوان. بيتستخدم في الشاشات اللي فيها رجوع + أزرار كتير + زرار بكلام:
   * على عرض الموبايل مفيش مكان للاتنين في سطر واحد، والعنوان كان بيتقص لـ«ال...».
   */
  stackActions?: boolean;
}) {
  const router = useRouter();
  return (
    <header className="sticky top-0 z-20 -mx-4 mb-3 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
      {back && (
        <button
          type="button"
          aria-label={t("رجوع")}
          onClick={() => (window.history.length > 1 ? router.history.back() : router.navigate({ to: "/" }))}
          className="-ms-1 grid size-9 place-items-center rounded-full text-foreground hover:bg-secondary"
        >
          <ChevronRight className="size-5 ltr:rotate-180" />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-bold leading-tight">{title}</h1>
        {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && !stackActions && actions}
      {actions && stackActions && (
        <div className="flex w-full flex-wrap items-center gap-1.5 pt-0.5">{actions}</div>
      )}
    </header>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-border bg-card p-4 shadow-card ${className}`}>{children}</div>;
}

export function PagePending() {
  return (
    <div className="grid min-h-[50vh] place-items-center">
      <div className="size-9 animate-spin rounded-full border-4 border-primary-soft border-t-primary" aria-label={t("جارٍ التحميل")} />
    </div>
  );
}
