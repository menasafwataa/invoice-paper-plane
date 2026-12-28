import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import { t } from "@/lib/i18n";
import { markPromptShown, shouldPromptAboutDeviceOnly } from "@/lib/anon-notice";

/**
 * تنبيه الحساب «على الجهاز ده لوحده» — **شريط، مش مودال** (٢٨ ديسمبر ٢٠٢٦).
 *
 * كان `Dialog` بـ`fixed inset-0 z-50`، وقياس البوابة على حساب جهاز: **٣٦ زرار ميت في ٦ شاشات** —
 * مش عشان الأزرار مكسورة، عشان الـoverlay بتاع المودال ما بتسيبش كليك يوصل للشاشة لحد ما المستخدم
 * يدوس «بعدين». مستخدم جديد يشوف البرنامج كله واقف ويقفله ويقول بايظ.
 *
 * القاعدة اللي بقت من دلوقتي: **التنبيه ما يمنعش الشغل أبدًا**. الشريط في الصفحة (مش عائم) فما
 * بيغطيش أي زرار، وبيفضل ظاهر لحد ما المستخدم يقرر — «اربط الحساب» أو «بعدين».
 */
export function AnonymousNotice({
  userId,
  deviceOnly,
  hasDocuments,
}: {
  userId: string;
  deviceOnly: boolean;
  hasDocuments: boolean;
}) {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState(false);

  useEffect(() => {
    if (shouldPromptAboutDeviceOnly({ userId, deviceOnly, hasDocuments })) setPrompt(true);
  }, [userId, deviceOnly, hasDocuments]);

  const openAccount = () => {
    markPromptShown(userId);
    setPrompt(false);
    void navigate({ to: "/settings", search: { sec: "account" } });
  };

  const closePrompt = () => {
    // مرة واحدة، وبعدها البانر الثابت بيحمّل التذكير: الإغلاق مش معناه نسأل تاني بكرة.
    markPromptShown(userId);
    setPrompt(false);
  };

  if (!deviceOnly || !prompt) return null;

  return (
    <div
      role="status"
      className="relative z-0 mb-1.5 flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1 text-[11px]"
    >
      <ShieldAlert className="size-3.5 shrink-0 text-warning-deep" />
      <span className="min-w-0 flex-1 font-semibold">
        {t("شغلك ده على الجهاز ده لوحده — لو مسحت بيانات المتصفح أو غيّرت الموبايل مش هيتفتح تاني")}
      </span>
      <button type="button" className="shrink-0 font-bold text-primary underline" onClick={openAccount}>
        {t("اربط الحساب")}
      </button>
      <button type="button" className="shrink-0 rounded px-1 py-0.5 font-bold text-muted-foreground" onClick={closePrompt}>
        {t("بعدين")}
      </button>
    </div>
  );
}
