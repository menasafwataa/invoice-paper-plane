import { useEffect, useState } from "react";
import { arabicCount } from "@/lib/format";
import { CloudOff } from "lucide-react";
import { storedUserId } from "@/lib/auth-session";
import { readMissingDeviceCopies } from "@/lib/invoice-cache";
import { t } from "@/lib/i18n";

/**
 * «فاتورة اتحفظت بس مش على الجهاز» — شارة على شاشة الفواتير.
 *
 * الفاتورة اللي اتحفظت على السيرفر ونسختها ما اتكتبتش على الجهاز (مساحة، أو خطأ كتابة) ما بتبانش
 * أوفلاين وبتفتح على «الفاتورة مش على الجهاز». من غير الشارة دي، الفرق بين «الفاتورة اختفت» و
 * «موجودة بس محتاجة نت» مش معروف. بتتشال أول ما النسخة تتكتب (فتحها أونلاين أو حفظ ناجح).
 * (قرار المنسّق، ٢٠ ديسمبر ٢٠٢٦)
 */
export function MissingDeviceCopyNotice() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const read = () => {
      // مفيش مستخدم على الجهاز ⇒ مفيش فضاء مفاتيح نتكلم عنه؛ الشارة ما تظهرش بدل ما تقرا فضاء `""`.
      const uid = storedUserId();
      setCount(uid ? readMissingDeviceCopies(uid).length : 0);
    };
    read();
    window.addEventListener("missing-copy-change", read);
    return () => window.removeEventListener("missing-copy-change", read);
  }, []);
  if (count === 0) return null;
  return (
    <div
      role="status"
      className="mt-3 flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-400"
    >
      <CloudOff className="size-4 shrink-0" />
      {t("{n} فاتورة اتحفظت بس مش على الجهاز — هتتنزّل أول ما تفتحها والنت شغال.", { n: arabicCount(count, "فاتورة", "فاتورتين", "فواتير") })}
    </div>
  );
}
