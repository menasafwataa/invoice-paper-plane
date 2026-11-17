import { Link } from "@tanstack/react-router";
import { t } from "@/lib/i18n";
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
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 shadow-float backdrop-blur safe-bottom">
      <ul className="mx-auto grid max-w-lg grid-cols-6">
        {TABS.map((tab) => (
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
