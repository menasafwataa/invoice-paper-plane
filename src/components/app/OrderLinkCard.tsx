import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Link2, Lock } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { teamQuery } from "@/lib/data";
import { featureUnlocked } from "@/lib/license";
import { openWhatsapp } from "@/lib/share";
import { PUBLIC_ORDER_LIVE, publicOrderLink } from "@/lib/public-order";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * لينك الطلب للعميل: لينك واحد للشركة، العميل يفتحه من غير حساب.
 *
 * ميزة مدفوعة: الكارت بيظهر للكل، والمجاني بيشوف اسمه وسطر عنه، والضغط عليه بيوديه للتفعيل.
 * اللينك نفسه مش بيتولد ولا بيظهر غير لما التفعيل يبقى شغال.
 */
export function OrderLinkCard() {
  const { data } = useQuery(teamQuery());
  const token = data?.company?.public_order_token ?? null;
  const link = publicOrderLink(token);
  const [copied, setCopied] = useState(false);
  if (!link) return null;
  if (!featureUnlocked("publicOrderLink")) {
    // مقفول مش مخفي: يشوف إن الميزة موجودة وإيه اللي بتعمله، والضغط بيوديه للتفعيل.
    return (
      <Link to="/settings" search={{ sec: "general" }} className="block">
        <section className="rounded-xl border border-dashed border-border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 font-bold">
            <Lock className="size-5 text-muted-foreground" />
            {t("لينك الطلب للعميل")}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("العميل يفتحه من أي موبايل، يختار الأصناف ويبعت طلبه — من غير حساب ومن غير ما ينزّل البرنامج")}
          </p>
          <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-primary">
            {t("بتفتح بالتفعيل — اضغط هنا")}
            <ChevronLeft className="size-3.5 ltr:rotate-180" />
          </p>
        </section>
      </Link>
    );
  }

  // الرسالة لوحدها من غير رقم: واتساب بيفتح على اختيار العميل. قبل كده كان الرسالة بتتبعت
  // مكان رقم الموبايل، فالزرار كان بيفتح على رقم غلط ومن غير كلام.
  const message = `${t("اطلب من")} ${data?.company?.name ?? ""}: ${link}`;

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">
        <Link2 className="size-5 text-primary" />
        {t("لينك الطلب للعميل")}
      </div>
      <p className="-mt-1.5 text-xs text-muted-foreground">
        {t("العميل يفتحه من أي موبايل، يختار الأصناف ويبعت طلبه — من غير حساب ومن غير ما ينزّل البرنامج")}
      </p>
      <p className="select-all break-all rounded-lg border border-border bg-muted/40 p-2 text-xs" dir="ltr">
        {link}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              toast.error(t("مقدرتش أنسخ — اضغط على اللينك وانسخه بإيدك"));
            }
          }}
        >
          {copied ? t("اتنسخ") : t("انسخ اللينك")}
        </Button>
        <Button variant="outline" onClick={() => openWhatsapp(message)}>
          {t("ابعته واتساب")}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {PUBLIC_ORDER_LIVE
          ? t("الطلب بيوصلك في شاشة الطلبيات، ومش بيأثر على المخزون ولا على رصيد العميل لحد ما تحوّله فاتورة.")
          : t("اللينك ده هيفتح للعملاء بعد ما ننشر الصفحة العامة — خطوة واحدة لسه، وبعدها يشتغل على طول.")}
      </p>
    </section>
  );
}
