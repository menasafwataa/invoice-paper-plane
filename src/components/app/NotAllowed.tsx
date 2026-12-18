/**
 * «مش متاح لك» — الشاشة اللي بتظهر لما الصلاحية مقفولة.
 *
 * مينا (١٩ ديسمبر ٢٠٢٦): «أي شاشة صلاحية مقفولة تقول «مش متاح لك» — مش صفر ومش «مفيش بيانات»».
 * الفرق مهم: «مفيش بيانات» معناها الحاجة موجودة وفاضية، و«مش متاح لك» معناها إن ده مش من حقك،
 * وصفر جنبها كان بيخلي المالك يفتكر إن الرقم غلط.
 *
 * القرار بييجي من `can()` في القاعدة (مش من شاشة بتخفي حاجة): الشاشات هنا بتسأل نفس الدالة اللي
 * الـRLS بيسألها، والنتيجة بتتحفظ على الجهاز عشان الأوفلاين. ولو لسه ما عرفناش (أول فتحة أوفلاين
 * من غير نسخة محفوظة) الشاشة **بتفتح**: السيرفر لسه بيمنع البيانات، و«مش متاح» من غير دليل أسوأ
 * من شاشة فاضية.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldX } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { t } from "@/lib/i18n";
import { storedUserId } from "@/lib/auth-session";
import { roleOnDevice } from "@/lib/rep-scope";
import { loadMyPermissions, readPermissionCache } from "@/lib/permission-admin";
import { isPermissionKey, type PermissionKey } from "@/lib/permissions";

/**
 * هل الصلاحية دي مفتوحة للمستخدم اللي على الجهاز؟
 * `true` مفتوح · `false` مقفول · `null` لسه مش معروف.
 */
export function useAllowed(key: PermissionKey): boolean | null {
  const uid = storedUserId();
  const role = roleOnDevice(uid);
  const query = useQuery({
    queryKey: ["my-permissions", uid],
    queryFn: loadMyPermissions,
    // المالك مش محتاج يسأل: `can()` بترجّع له true لكل مفتاح في القاعدة.
    enabled: !!uid && role !== "owner",
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (role === "owner") return true;
  const map = query.data ?? readPermissionCache(uid)?.map ?? null;
  if (!map) return null;
  const value = map[key];
  return typeof value === "boolean" ? value : null;
}

/** نفس الحاجة لمفتاح جاي من الشاشة (زي العملاء/الموردين من نفس الشاشة). */
export function useAllowedKey(key: string): boolean | null {
  return useAllowed(isPermissionKey(key) ? key : "customers");
}

/** الشاشة المقفولة نفسها. */
export function NotAllowed({ title, back = true }: { title?: string; back?: boolean }): ReactNode {
  return (
    <div>
      <PageHeader back={back} title={title ? t(title) : t("مش متاح لك")} />
      <div
        className="mx-auto mt-6 max-w-sm rounded-xl border border-border bg-card p-6 text-center shadow-card"
        role="status"
        data-testid="not-allowed"
      >
        <span className="mx-auto mb-2 grid size-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <ShieldX className="size-6" />
        </span>
        <p className="text-base font-bold">{t("مش متاح لك")}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t("الشاشة دي مش ضمن صلاحياتك في الشركة. كلّم صاحب الحساب لو محتاجها.")}
        </p>
      </div>
    </div>
  );
}

/**
 * بوابة الشاشة: بترجع الشاشة المقفولة أو `null`.
 * بتتحط في مكوّن غلاف (سطر واحد) عشان الشاشة الأصلية تفضل زي ما هي وما يحصلش تغيير في ترتيب
 * الـhooks: `if (useDenied("reports")) return <NotAllowed/>;`
 */
export function useDenied(key: PermissionKey, title?: string): ReactNode | null {
  const allowed = useAllowed(key);
  if (allowed !== false) return null;
  return title ? <NotAllowed title={title} /> : <NotAllowed />;
}
