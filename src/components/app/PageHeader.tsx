import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";

export function PageHeader({
  title,
  back,
  backTo,
  actions,
  subtitle,
  stackActions,
}: {
  title: string;
  back?: boolean;
  /**
   * الوجهة اللي زرار الرجوع بيروحها.
   *
   * `history.back()` بترجع خطوة واحدة في السجل — ولو السجل فيه خطوات زيادة (فاتورة اتفتحت من
   * توست بعد الحفظ، أو شاشة اتنقلت لنفسها بمعامل بحث) الضغطة بترجع لنفس المكان أو لشاشة قديمة،
   * فمينا يدوس كذا مرة (16 ديسمبر 2026). الشاشة اللي بتعرف وجهتها بتقولها هنا، وضغطة واحدة تكفي.
   */
  backTo?: string;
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
    <header className="sticky top-0 z-20 -mx-4 mb-3 flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-3">
      {back && (
        <button
          type="button"
          aria-label={t("رجوع")}
          onClick={() => {
            if (backTo) {
              void router.navigate({ to: backTo });
              return;
            }
            if (window.history.length > 1) router.history.back();
            else void router.navigate({ to: "/" });
          }}
          className="-ms-1 grid size-9 place-items-center rounded-full text-foreground hover:bg-secondary"
        >
          <ChevronRight className="size-5 ltr:rotate-180" />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="line-clamp-2 text-xl font-bold leading-tight">{title}</h1>
        {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && !stackActions && actions}
      {actions && stackActions && (
        <div className="flex w-full flex-wrap items-center gap-1.5 pt-0.5">{actions}</div>
      )}
    </header>
  );
}

/**
 * **حالة فاضية واحدة لكل الشاشات** (٢٣ ديسمبر ٢٠٢٦، ٢٨٤): كانت كل شاشة بتعمل الفراغ بطريقتها —
 * واحدة بنص واضح وواحدة بمساحة بيضا — فالمراجع يلاقي نفس العيب في مكان جديد كل مرة. المكوّن ده
 * بيعرض السبب، وسطر يشرح اللي بعده، وزرار اختياري يعمل الحاجة دي في خطوة واحدة.
 */
export function EmptyState({
  children,
  hint,
  action,
}: {
  children: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="py-10 text-center">
      <p className="text-sm font-semibold text-muted-foreground">{children}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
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
