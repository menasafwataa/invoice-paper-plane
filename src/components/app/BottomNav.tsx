import { Link } from "@tanstack/react-router";
import { t } from "@/lib/i18n";
import { useAllowed } from "@/components/app/NotAllowed";
import { BarChart3, Home, Package, Settings, ShoppingCart, Users } from "lucide-react";

const TABS = [
  { to: "/", label: "الرئيسية", icon: Home },
  { to: "/invoices", label: "الفواتير", icon: ShoppingCart },
  { to: "/inventory", label: "المخزون", icon: Package },
  { to: "/accounts", label: "الحسابات", icon: Users },
  { to: "/reports", label: "التقارير", icon: BarChart3 },
  { to: "/settings", label: "الإعدادات", icon: Settings },
] as const;

export function BottomNav() {
  /**
   * التابات اللي ليها صلاحية: المخزون والحسابات والتقارير والإعدادات.
   * الصلاحية مقفولة ⇒ التاب مش موجود (مش موجود ومعطّل): الشاشة اللي جواه بتقول «مش متاح لك»
   * لو حد فتحها باللينك، لكن تاب بيفتح على منع أسوأ من تاب مش موجود.
   * «مش معروف» (أول فتحة أوفلاين من غير نسخة) ⇒ التاب ظاهر: السيرفر لسه بيمنع البيانات.
   */
  const stock = useAllowed("stock");
  const balances = useAllowed("party_balances");
  const reports = useAllowed("reports");
  const settings = useAllowed("settings");
  const gated: Record<string, boolean | null> = {
    "/inventory": stock,
    "/accounts": balances,
    "/reports": reports,
    "/settings": settings,
  };
  const tabs = TABS.filter((tab) => gated[tab.to] !== false);
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 shadow-float backdrop-blur safe-bottom">
      <ul
        className="mx-auto grid max-w-lg"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => (
          <li key={tab.to}>
            <Link
              to={tab.to}
              activeOptions={{ exact: tab.to === "/" }}
              className="flex flex-col items-center gap-0.5 pt-2 pb-1 text-[11px] text-muted-foreground data-[status=active]:font-semibold data-[status=active]:text-primary"
            >
              <tab.icon className="size-5" />
              <span className="max-w-full truncate px-0.5">{t(tab.label)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
