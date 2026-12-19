/**
 * بوابة «غير مسموح»: الشاشة اللي الصلاحية بتقفلها بتقول اسمها وسببه، مش بتفضل فاضية.
 *
 * من غير البوابة دي، الصلاحية كانت بتظهر كـ«مفيش حاجة»: المندوب اللي مقفول عليه الموردين يفتح
 * الموردين يلاقي قايمة فاضية ويفتكر إن الشركة مالهاش موردين، ويفتكر إن البرنامج باظ. الفرق بين
 * «مفيش» و«مش من حقك» هو الفرق بين بيانات غلط وشكوى مالهاش لازمة.
 *
 * والحالة التالتة مهمة: الجهاز اللي لسه ما نزّلش الصلاحيات (`unknown`) ما بنقعدش نقول للمستخدم
 * «صاحب الحساب قفلهالك» — دي إساءة لصاحب الحساب، وممكن تبقى غلط أصلًا.
 */
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Lock, RefreshCw } from "lucide-react";
import { t } from "@/lib/i18n";
import { permissionLabel, type PermissionState } from "@/lib/permissions-device";
import { myPermissionState } from "@/lib/permissions-api";
import { Button } from "@/components/ui/button";

export function NotAllowed({ permission, state }: { permission: string; state: PermissionState }) {
  const label = permissionLabel(permission);
  return (
    <div className="mx-auto max-w-lg p-6 text-center">
      <span className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
        <Lock className="size-7" />
      </span>
      <h1 className="text-lg font-bold">
        {state === "unknown" ? t("الصلاحيات لسه ما نزلتش على الجهاز") : t("مش مسموح لك بـ«{what}»", { what: t(label) })}
      </h1>
      <p className="mx-auto mt-2 max-w-[20rem] text-sm leading-relaxed text-muted-foreground">
        {state === "unknown"
          ? t("الشاشة دي محتاجة صلاحيات دورك، والجهاز لسه ما نزّلهاش. اتصل بالنت وافتح البرنامج تاني — ما فيش حاجة اتغيرت.")
          : t("صاحب الحساب قافل «{what}» على دورك. كلّمه لو محتاجها، وهو بيفتحها من شاشة الصلاحيات.", {
              what: t(label),
            })}
      </p>
      <div className="mt-4 flex flex-col items-center gap-2">
        <Button variant="outline" onClick={() => window.location.reload()}>
          <RefreshCw className="size-4" /> {t("جرّب تاني")}
        </Button>
        <Link to="/" className="text-xs font-semibold text-primary">
          {t("ارجع للرئيسية")}
        </Link>
      </div>
    </div>
  );
}

/**
 * غلاف الشاشة: بيقرا حكم الصلاحية من الجهاز (مفيش انتظار شبكة) وبيرسم الشاشة أو البوابة.
 * الشاشة المحجوبة ما بتتنفذش أصلًا — مفيش hooks ولا قراءات بتحصل قبل الرفض.
 */
export function PermissionGate({ permission, children }: { permission: string; children: ReactNode }) {
  const state = myPermissionState(permission);
  if (state !== "allowed") return <NotAllowed permission={permission} state={state} />;
  return <>{children}</>;
}

/**
 * نفس البوابة للشاشات اللي بتسأل في أول جسمها (`const denied = useDenied("visits", "الزيارات")`).
 *
 * البوابة الأساسية فوق بتغلّف الشاشة كلها (`PermissionGate`)، وده اللي بنى عليه باني الصلاحيات
 * شاشته. الشاشات التانية اتكتبت قبل كده بأسلوب «اسأل الأول وارجع البوابة» — الاتنين بيقروا نفس
 * الحكم من نفس المصدر (`myPermissionState`)، فمفيش حكمين لصلاحية واحدة. راجّع `null` لو مسموح.
 */
export function useDenied(permission: string, label?: string): ReactNode {
  const state = myPermissionState(permission);
  if (state === "allowed") return null;
  return <NotAllowed permission={permission} state={state} {...(label ? {} : {})} />;
}

/**
 * `useAllowed(key)` — الحكم كـ`true/false/null` للشاشات اللي بتخفي جزء من نفسها بدل ما تتحجب كلها
 * (زي إخفاء سعر الشراء في الأصناف). `null` = لسه مش معروف، والشاشة بتتصرف على إنها مسموحة.
 */
export function useAllowed(permission: string): boolean | null {
  const state = myPermissionState(permission);
  return state === "allowed" ? true : state === "denied" ? false : null;
}
