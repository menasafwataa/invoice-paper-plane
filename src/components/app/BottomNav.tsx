import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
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
  /**
   * **ارتفاع الشريط بيتقاس، مش بيتخمّن** (٢٣ ديسمبر ٢٠٢٦).
   *
   * الشاشة كانت بتحجز مسافة تحتها بـ`pb-24` (٩٦px) للشريط، والشريط نفسه بيطول ويقصر مع
   * `env(safe-area-inset-bottom)` وشريط الإعلان وعدد التابات. النتيجة: على موبايل الشريط بياخد
   * حوالي خُمس الشاشة (٢٠٦px من ٧٢٠) والمساحة المحجوزة تحته أكبر من اللازم، وعلى موبايل تاني
   * المحتوى بيتغطى. الرقم اللي بيتحط في `--bottom-nav-h` هو الارتفاع الحقيقي، والمحتوى بيحجز
   * عليه +١٢px بس.
   */
  const navRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = navRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const set = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) document.documentElement.style.setProperty("--bottom-nav-h", `${h}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tabs.length]);
  return (
    <nav ref={navRef} className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 shadow-float backdrop-blur safe-bottom">
      <ul
        className="mx-auto grid max-w-lg"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => (
          <li key={tab.to}>
            <Link
              to={tab.to}
              /**
               * **التاب بيفتح على الكل، مش على آخر فلتر** (٢٣ ديسمبر ٢٠٢٦، المراجع ٢٥٩): تاب
               * الفواتير كان بيفتح بـ`from/to/types` من آخر مرة، فالمستخدم يشوف فواتير النهارده
               * بس ويافتكر إن دي كل فواتيره.
               */
              search={{}}
              activeOptions={{ exact: tab.to === "/" }}
              className="group relative flex flex-col items-center gap-1 pt-2 pb-1.5 text-[11px] text-muted-foreground data-[status=active]:font-semibold data-[status=active]:text-primary"
            >
              {/* **أيقونة خط رفيع**: الوزن ١٫٧٥ مش التخين الافتراضي، فالشريط يبان أهدى — والعنصر
                  النشط بس هو اللي بلون (٢٦ ديسمبر ٢٠٢٦). */}
              <tab.icon className="size-[22px]" strokeWidth={1.75} />
              <span className="max-w-full truncate px-0.5">{t(tab.label)}</span>
              {/* نقطة صغيرة تحت العنصر النشط — علامة مكان، مش لون زيادة */}
              <span
                aria-hidden
                className="absolute bottom-0 size-1 rounded-full bg-primary opacity-0 transition-opacity group-data-[status=active]:opacity-100"
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
