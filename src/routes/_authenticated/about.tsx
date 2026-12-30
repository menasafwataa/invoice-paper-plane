import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronLeft, Download, Store } from "lucide-react";
import { BrandIcon } from "@/components/app/BrandIcon";
import logo from "@/assets/logo.png";
import { PageHeader } from "@/components/app/PageHeader";
import { APP_VERSION_NAME, DOWNLOAD_LINKS, SOCIAL_LINKS } from "@/lib/about";
import { isNativeApp, updateNative } from "@/lib/native-bridge";
import { openLinkSafely } from "@/lib/open-link";
import { copyToClipboard } from "@/lib/clipboard";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { lastAdAttempt } from "@/lib/ads";
import { MemoryPanel } from "@/components/app/MemoryPanel";

/**
 * «عن البرنامج»: الاسم والنسخة وحسابات المندوب على السوشيال.
 * مفيهاش أي طلب شبكة: الشاشة بتفتح من غير نت، والرابط اللي ما اتفتحش مابيعملش حاجة.
 */
export const Route = createFileRoute("/_authenticated/about")({
  head: () => ({
    meta: [
      { title: "عن البرنامج — المندوب" },
      { name: "description", content: "نسخة البرنامج وحساباتنا على تيك توك وفيسبوك وإنستجرام." },
      { property: "og:title", content: "عن البرنامج — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AboutPage,
});

/**
 * **الزرار ما يقفش ساكت** (٢٧ ديسمبر ٢٠٢٦): كان `openExternal` بيرمي نتيجة `window.open`، فلو المتصفح
 * منع النافذة (أو WebView من غير متصفح) الصف يبان ميت. دلوقتي بنعرف، وبننسخ الرابط ونقول للمستخدم.
 */
function openSafely(url: string) {
  if (openLinkSafely(url)) return;
  void copyToClipboard(url).then((copied) => {
    toast.error(
      copied
        ? t("المتصفح منع فتح الرابط — اتنسخ، الصقه في المتصفح: {url}", { url })
        : t("المتصفح منع فتح الرابط — افتحه من المتصفح: {url}", { url }),
    );
  });
}

/**
 * «حدّث من أمازون» — بيظهر بس في نسخة جاية من متجر أمازون.
 *
 * النسخة اللي من المتجر ماينفعش تتحدّث بملف APK من صفحة تنزيل (توقيع مختلف)، وأمازون بيحدّثها
 * لوحده. السطر ده هو المدخل اليدوي اللي بيفتح قايمة البرنامج في المتجر (مني، ١٥ ديسمبر ٢٠٢٦).
 */
function StoreUpdateRow() {
  const [store, setStore] = useState<string | null>(null);
  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    void updateNative<{ source?: string }>("installerSource")
      .then((a) => { if (alive) setStore(a?.source ?? null); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (store !== "amazon") return null;
  return (
    <button
      type="button"
      onClick={() => { void updateNative("openStorePage", { store: "amazon" }).catch(() => undefined); }}
      className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-3 text-sm font-bold shadow-card hover:bg-secondary"
    >
      <Download className="size-4" /> {t("حدّث من أمازون")}
    </button>
  );
}

function AboutPage() {
  /**
   * **آخر محاولة تحميل إعلان** (٢٥ ديسمبر ٢٠٢٦): سطر واحد يقول النوع والوحدة والنتيجة وكود الخطأ من
   * الـSDK — عشان «مفيش إعلانات» تتشخّص من سكرين شوت، من غير log ولا كابل.
   */
  const [adAttempt, setAdAttempt] = useState<{ type: string; unit: string; ok: boolean; detail: string; at: number } | null>(null);
  useEffect(() => {
    let alive = true;
    void lastAdAttempt().then((a) => {
      if (alive) setAdAttempt(a);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div>
      <PageHeader back title={t("عن البرنامج")} />
      <div className="flex flex-col items-center py-4 text-center">
        <img src={logo} alt="" width={72} height={72} className="rounded-2xl shadow-card" />
        <h2 className="mt-3 text-2xl font-extrabold">{t("المندوب")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("النسخة")} <span dir="ltr">{APP_VERSION_NAME}</span>
        </p>
        {/* علامة البناء: المراجع بيقول «أنا على البناء الفلاني» من الشاشة، مش من التخمين. */}
        {typeof __BUILD__ !== "undefined" && __BUILD__ ? (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="build-stamp">
            {t("البناء")} <span dir="ltr">{__BUILD__}</span>
          </p>
        ) : null}
      </div>
      {adAttempt ? (
        <p className="mb-2 text-center text-xs text-muted-foreground" data-testid="ad-attempt">
          {t("آخر محاولة إعلان")}: <span dir="ltr">{adAttempt.type}</span> ·{" "}
          <span dir="ltr">{adAttempt.unit.split("/").pop() ?? adAttempt.unit}</span> ·{" "}
          {adAttempt.ok ? t("نجح") : t("فشل")}
          {adAttempt.detail ? ` · ${adAttempt.detail}` : ""}
        </p>
      ) : null}
      <StoreUpdateRow />
      {/* القياس على تليفونه: الأرقام اللي بتحكم، لأن قياس الكروم مش صالح (٢٨ ديسمبر ٢٠٢٦). */}
      <MemoryPanel />
      {/* **شاشة التشخيص** (٣٠ ديسمبر ٢٠٢٦): أسباب الأرصدة والنسخة التلقائية بالنص، وزرار نسخ.
          بتظهر في البناء التشخيصي بس — مفيش أي حساب أو كتابة فيها. */}
      <Link
        to="/diagnostics"
        className="mb-3 flex items-center justify-between rounded-xl border border-border bg-card px-3 py-3 text-sm shadow-card"
        data-testid="diagnostics-link"
      >
        <span>{t("تشخيص")}</span>
        <ChevronLeft className="size-4 rotate-180" />
      </Link>
      <p className="lbl mb-1">{t("التحميل")}</p>
      <div className="mb-3 overflow-hidden rounded-xl border border-border bg-card">
        {DOWNLOAD_LINKS.map((l) => (
          <button
            key={l.key}
            type="button"
            onClick={() => openSafely(l.url)}
            className="flex w-full items-center gap-3 px-3 py-3 text-start hover:bg-secondary"
          >
            {/* أمازون: أيقونة متجر بلون أمازون، مش شعار مرسوم بالتقليد. */}
            <span className="grid size-7 shrink-0 place-items-center rounded-lg" style={{ background: "#FF9900" }}>
              <Store className="size-4 text-white" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold">{t(l.name)}</span>
              <span className="block truncate text-xs text-muted-foreground">{t(l.handle)}</span>
            </span>
            <ChevronLeft className="size-4 text-muted-foreground ltr:rotate-180" />
          </button>
        ))}
      </div>
      <p className="lbl mb-1">{t("تابعنا")}</p>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {SOCIAL_LINKS.map((l, i) => {
          return (
            <button
              key={l.key}
              type="button"
              onClick={() => openSafely(l.url)}
              className={`flex w-full items-center gap-3 px-3 py-3 text-start hover:bg-secondary ${i > 0 ? "border-t border-border" : ""}`}
            >
              <BrandIcon brand={l.key} className="size-7 shrink-0 text-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{t(l.name)}</span>
                <span dir={l.handle.startsWith("@") ? "ltr" : undefined} className="block truncate text-end text-xs text-muted-foreground">
                  {t(l.handle)}
                </span>
              </span>
              <ChevronLeft className="size-4 text-muted-foreground ltr:rotate-180" />
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        {t("الروابط بتفتح في المتصفح وتحتاج إنترنت.")}
      </p>
    </div>
  );
}
