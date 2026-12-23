import { RefreshCw } from "lucide-react";
import { isNotLoaded } from "@/lib/offline-cache";
import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";

/**
 * **شاشة لسه بتنزّل — مش أرقام** (٢٠ ديسمبر ٢٠٢٦).
 *
 * أي شاشة بتعلّق (suspense) على قايمة مالهاش نسخة على الجهاز كانت بتعرض spinner فاضي لحد ما الطلب
 * يرجع — على ٦ كيلو/ث ده دقايق. البديل هنا: تقول إنها لسه بتنزّل، وتسمّي القايمة، **وما تعرضش ولا
 * رقم**. الصفر أو الرسم الفاضي بيتقري «مافيش بيانات»، وده أسوأ من الانتظار.
 */
const LIST_LABELS: Record<string, string> = {
  invoices: "الفواتير",
  invoice_items: "بنود الفواتير",
  payments: "السندات",
  customers: "العملاء",
  suppliers: "الموردين",
  products: "الأصناف",
  product_stock: "أرصدة المخازن",
  warehouses: "المخازن",
  cheques: "الشيكات",
  expenses: "المصروفات",
  orders: "الطلبات",
  quotations: "عروض الأسعار",
  party_balances: "أرصدة العملاء",
  party_aging: "أعمار الديون",
  settings: "الإعدادات",
  team: "الفريق",
  notifications: "التنبيهات",
  activity: "سجل النشاط",
  home_summary: "ملخص الرئيسية",
};

/** أسماء القوايم اللي لسه ما نزلتش من اللي الشاشة محتاجاها. */
export function missingLists(keys: string[]): string[] {
  try {
    return keys.filter((key) => isNotLoaded(key)).map((key) => t(LIST_LABELS[key] ?? key));
  } catch {
    // الحالة دي بتترسم وسط فتح البرنامج: أي رمي هنا يطفّي الشاشة. بنرجع فاضي.
    return [];
  }
}

export function ScreenDownloading({ lists = [] }: { lists?: string[] }) {
  // الجهاز هو المصدر: مفيش «بيانات بتنزّل» تمنع شاشة صاحب الحساب المحلي.
  if (isLocalOnly()) return null;
  return (
    <div className="grid min-h-[50vh] place-items-center p-4">
      <div className="rounded-2xl border border-border bg-card p-6 text-center shadow-card">
        <RefreshCw className="mx-auto size-6 animate-spin text-primary" />
        <p className="mt-3 font-display text-base font-extrabold">{t("البيانات لسه بتنزّل")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {lists.length ? t("لسه جاي: {lists}", { lists: lists.join(" · ") }) : t("لحظة…")}
        </p>
      </div>
    </div>
  );
}
