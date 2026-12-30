import { askLocationPermissionOnce } from "@/lib/location-permission";
import { useKeepFieldVisible } from "@/lib/keep-field-visible";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useBoundaryLog } from "@/lib/boundary-log";
import { Toaster } from "@/components/ui/sonner";
import { I18nGate, useLang } from "@/components/app/I18nGate";
import { initTheme } from "@/lib/theme";
import { pingInstall } from "@/lib/install-ping";
import { noteDeviceOpen } from "@/lib/device-open";
import { hydrateLicense, licenseNeedsHydration, licenseReady } from "@/lib/license";
import { registerServiceWorker } from "@/lib/pwa";
import { langInfo, t } from "@/lib/i18n";
import { TOAST_MIN_LIFT } from "@/lib/toast-lift";
import { supabase } from "@/integrations/supabase/client";
import { installNativeFetch } from "@/lib/native-fetch";
import { installCrashLog, startDeathWatch, startMemoryWatch } from "@/lib/crash-log";
import { installErrorBarrier } from "@/lib/error-barrier";
import { installLaunchLog } from "@/lib/launch-log";

import appCss from "../styles.css?url";

/**
 * **قاعدة المسار وقت البناء** (٢٧ ديسمبر ٢٠٢٦): الويب بيتخدم تحت `/Almandoub-app/`، والـAPK من جذر
 * سيرفره المحلي. الأيقونات والـmanifest كانت مكتوبة `/favicon.png` و`/manifest.webmanifest` بأيدينا،
 * ففي الويب بقت تطلب من جذر الدومين وترجع ٤٠٤ (الأصول نفسها بتتظبط بـ`base`، بس النص المكتوب هنا
 * ما بيتلمسش). `BASE_URL` = `/Almandoub-app/` في بناء الويب و`/` في الـAPK، فالاثنين يشتغلوا.
 */
const baseUrl = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/").replace(/\/+$/, "");
import { reportLovableError } from "../lib/lovable-error-reporting";
import { WebIntro } from "@/components/app/WebIntro";
import { PendingScreen } from "@/components/app/PendingScreen";
import { NEEDS_CONNECTION_PAGE, blankReason, errorDetail, userFacingDetail } from "@/lib/offline-errors";

function NotFoundComponent() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        {/* **سطر واحد** (٢٣ ديسمبر ٢٠٢٦): كان عنوان وجملة فصحى بيقولوا نفس الحاجة مرتين. */}
        <p className="mt-4 text-lg font-semibold text-foreground">{t("مفيش صفحة بالعنوان ده")}</p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary-fill px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("رجوع للرئيسية")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const reason = blankReason(error);
  const loading = reason === "loading";
  const offline = reason === "offline";
  const detail = errorDetail(error);
  // التفاصيل الكاملة في الـconsole؛ اللي على الشاشة عربي بس من غير أسماء تقنية.
  const shown = userFacingDetail(error);
  useBoundaryLog(error, "root");
  useEffect(() => {
    console.warn("[root-error]", detail);
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error, detail]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {loading ? t("لسه بنحمّل…") : offline ? t(NEEDS_CONNECTION_PAGE) : t("تعذر تحميل الصفحة")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {loading
            ? t("الشاشة دي بتجهّز أرقامها — ثانية وتفتح.")
            : offline
              ? t("الشاشة دي محتاجة تنزيل بياناتها — دوس «نزّل» والنت شغال.")
              : reason === "not-on-device"
                ? t(
                    "حصل خطأ في الشاشة دي — اضغط إعادة المحاولة. ولو فضل، ابعتلنا صورة الشاشة.",
                  )
                : t("حصلت مشكلة في تحميل الصفحة — جرّب تاني.")}
        </p>
        {!loading && shown ? (
          <p
            className="mx-auto mt-3 max-w-full break-words rounded-lg bg-muted px-3 py-2 text-start text-xs leading-4 text-muted-foreground"
          >
            {shown}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary-fill px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("إعادة المحاولة")}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {t("الرئيسية")}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "المندوب — برنامج مبيعات المندوب" },
      {
        name: "description",
        content: "فواتير البيع والشراء والمخزون وحسابات العملاء والموردين للمندوب.",
      },
      { name: "theme-color", content: "#1d7471" },
      { property: "og:title", content: "المندوب — برنامج مبيعات المندوب" },
      {
        property: "og:description",
        content: "فواتير البيع والشراء والمخزون وحسابات العملاء والموردين للمندوب.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "manifest", href: `${baseUrl}/manifest.webmanifest` },
      { rel: "icon", href: `${baseUrl}/favicon.png`, type: "image/png" },
      { rel: "apple-touch-icon", href: `${baseUrl}/icon.png` },
      // الخطوط بقت جوّه البيلد (`public/fonts` + `src/fonts.css`): كانت بتنزّل ٢٩٠ كيلوبايت من
      // Google Fonts قبل ما ترسم نص، وكل فتحة على نت ضعيف كانت بتستنى الشبكة.
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
  // Even the first load of a route says something after a few seconds instead of a bare spinner.
  pendingComponent: PendingScreen,
});

declare const __APK_SPA__: boolean | undefined;
/** بناء الـAPK بيطلع صفحة واحدة (SPA): القالب المحفوظ لازم يبقى فاضي من محتوى أي مسار. */
const SPA_SHELL = typeof __APK_SPA__ !== "undefined" && __APK_SPA__ === true;

/**
 * **أي حفظ بيحدّث القايمة فورًا** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: القايمة كانت بتاخد ~دقيقة قبل ما
 * تعرض فاتورة اتحفظت للتوّ — ٢٣ صف بعد ٣ ثواني، ٢٤ بعد دقيقة).
 *
 * الحفظ بيكتب في الطابور ويطلق `oqueue-change`، بس محدش كان بيسمعه غير نافذة «مستندات معلّقة»،
 * والقايمة تفضل على الكاش لحد ما `staleTime` يخلص. مينا بيحفظ، يروح للقايمة، مش لاقيها، فيعملها
 * تاني — فواتير مكررة على عميل حقيقي.
 *
 * الإبطال بحد أدنى ٣٠٠ مللي: دورة المزامنة بتطلق الحدث كذا مرة، وما نعملش عاصفة إبطال.
 */
function QueueChangeRefresh() {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onQueueChange = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries();
      }, 300);
    };
    window.addEventListener("oqueue-change", onQueueChange);
    return () => {
      window.removeEventListener("oqueue-change", onQueueChange);
      if (timer) clearTimeout(timer);
    };
  }, [qc]);
  return null;
}

function RootShell({ children }: { children: ReactNode }) {
  // في بناء الـAPK الصفحة المحفوظة (`_shell.html`) بتتخدم لكل المسارات. لو اتخبز فيها محتوى
  // المسار `/`، أي مسار تاني بيتحمّل بعدها بيعمل hydration على شجرة مختلفة (#418) وبعدها #310 —
  // وده كان بيحصل مع تنقل داخلي عادي، مش تحميل مباشر بس (٢٠ ديسمبر ٢٠٢٦).
  // ففي البناء ده القالب على السيرفر بيفضل فاضي، والمحتوى كله بيترسم على العميل.
  /**
   * **شل ثابت في الـHTML قبل ما الـJavaScript يوصل** (٣٠ ديسمبر ٢٠٢٦، شكوى مينا: «شاشة فاضية»
   * على أول فتح). المقاس: ٩ عيّنات على بكرة لون فاضي بين ١٣٤ و١٠١٠ مللي، وأول إطار عند ١٣٥٦ —
   * يعني الفراغ بيحصل **قبل** ما React يتركّب، فحدّ Suspense ما بيمنعه.
   *
   * الحل: نفس شكل الشاشة (خلفية + شريط علوي + شريط سفلي + صفوف رمادية) مكتوب HTML ثابت في
   * `_shell.html`، من غير أي خط أو صورة أو ملف خارجي. React بيشيله أول ما يتركّب (`createRoot`
   * بيفرّغ الحاوية)، فالانتقال مش بيتشاف.
   */
  const body = SPA_SHELL && typeof document === "undefined" ? <StaticShell /> : children;
  /**
   * **الشل الثابت بيرسم المحتوى بس، مش مستند** (٢٠ ديسمبر ٢٠٢٦).
   *
   * في الـAPK الـmount بـ`createRoot` على `<div id="app-root">` (انظر `client.tsx`)، فرسم
   * `<html>/<head>/<body>` جوّه div معناه: React ١٩ بيرفع `<title>/<meta>/<link>` من `<head>`
   * لـ`document.head` في كل رسمة، و`<Scripts/>` بيعيد إدخال السكربتات — فالصفحة بتتشال وتتحط بلا
   * توقف، ومعاها `selectionchange` مالوش آخر على أي شاشة فيها خانة كتابة. الشل (`_shell.html`)
   * عنده الـhead بتاعه أصلاً، فالمحتوى لوحده هو اللي بيتحط في الحاوية.
   */
  if (SPA_SHELL && typeof document !== "undefined") {
    return <>{body}</>;
  }
  return (
    <html lang="ar" dir="rtl">
      <head>
        <HeadContent />
      </head>
      <body>
        {body}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const [licReady, setLicReady] = useState(() => !licenseNeedsHydration());
  // الحقل اللي بتكتب فيه ما يفضلش تحت الكيبورد (٢٩ ديسمبر ٢٠٢٦).
  useKeepFieldVisible();
  // The install count waits for the session (see pingInstall) and tries again a few times: the first
  // attempt can land before the phone has restored the login, and that attempt is refused.
  // إذن المكان مرة واحدة عند أول فتح (٢٤ ديسمبر ٢٠٢٦) — مش أول ما يدوس على الزرار.
  useEffect(() => {
    askLocationPermissionOnce();
  }, []);
  useEffect(() => {
    /**
     * **سجل الفتح بيتكتب الأول، من غير شبكة** (٢٤ ديسمبر ٢٠٢٦): معرّف الجهاز والنسخة وأول/آخر فتح
     * وعدد الفتحات — على الجهاز بس. الفتح ما بيستناش أي إرسال، والفشل بيسكت.
     */
    noteDeviceOpen();
    let stopped = false;
    const run = async (tries: number) => {
      if (stopped) return;
      const outcome = await pingInstall();
      // **الرفض ما يتعادش** (403/42501): إعادة المحاولة عليه ٤ مرات كانت ٥ طلبات مرفوضة في كل فتح.
      if (outcome === "retry" && tries < 4) setTimeout(() => void run(tries + 1), 4000 * (tries + 1));
    };
    void run(0);
    const onOnline = () => void pingInstall();
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      window.removeEventListener("online", onOnline);
    };
  }, []);
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  /**
   * **الحاجز الإجباري على مستوى البرنامج** (٢٣ ديسمبر ٢٠٢٦): حدود React بتمسك اللي بيحصل جوه
   * الرسم، واللي بيفلت (وعد مرفوض، استثناء في مؤقت، خطأ من WebView) كان بيروح للكونسول بس —
   * فالشاشة ساكتة، أو بيسرّب نص إنجليزي. الحاجز بيعرض جملة عربية واحدة وزرار محاولة، والتفاصيل
   * في الكونسول وسجل الأخطاء. أخطاء الشبكة مستثناة: ليها بانراتها.
   */
  useEffect(() => {
    installErrorBarrier(() => {
      void router.invalidate();
    });
  }, [router]);

  useEffect(() => {
    // The licence is restored from the phone's own store before anything reads it, so an update (or a
    // WebView storage reset) does not ask for the activation code again.
    // **مفيش حكم على الترخيص قبل ما تتقري نسخة الجهاز** (٢٣ ديسمبر ٢٠٢٦): الـWebView بيتمسح مع
    // التحديث، ونسخة الترخيص الدائمة بتتقري بعد أول رسم. قبل كده أول شاشة كانت تقول «النسخة مجانية»
    // وتطلع التفعيل، وبعد لحظة يقلب — والمستخدم يحس إن التفعيل بيروح مع كل تحديث.
    void hydrateLicense().finally(() => setLicReady(true));
    /**
     * **اللوجو مش شرط لأول شاشة** (٢٦ ديسمبر ٢٠٢٦): `share` كان مستورد ثابت هنا عشان
     * `hydrateLogoCache` بس — ٦٣٬٦١٦ بايت (١٩٬٩٤٤ مضغوط) بتتحمّل وتتنفّذ قبل أول رسم.
     * بقى dynamic بعد الرسم: الشاشة تطلع واللوجو يجي بعدها.
     */
    void import("@/lib/share")
      .then((m) => m.hydrateLogoCache())
      .catch(() => undefined);
    initTheme();
    registerServiceWorker();
    // Inside the app, a request the WebView cannot make is repeated by the phone itself.
    installNativeFetch();
    // **أثر أي خطأ** (٢٠ ديسمبر ٢٠٢٦): البرنامج كان بيقفل بلا سجل، فكل تشخيص كان تخمين. من هنا
    // كل خطأ JS وكل وعد مرفوض بيتسجل على الجهاز، ويبان في الإعدادات.
    installCrashLog();
    // قياس الذاكرة كل ٣٠ ثانية: البرنامج بيقفل من غير خطأ JS ⇒ النظام قاتله، والرقم ده بيقولنا كام.
    startMemoryWatch();
    startDeathWatch();
    // **سجل إعادة التشغيل**: سجل الأخطاء بيقول لو فيه استثناء. لو فاضي، أندرويد هو اللي بيقفل
    // الـWebView — والسجل ده بيسجّل الشاشة والمسودة في كل خبْو وبداية (٢٠ ديسمبر ٢٠٢٦).
    installLaunchLog();
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  const lang = useLang();
  // لسه بنقرا نسخة الترخيص من الجهاز: منرسمش شاشة ممكن تقول «مقفول» وتقلب بعد لحظة.
  if (!licReady && !licenseReady()) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background" aria-busy="true">
        <div className="size-8 animate-spin rounded-full border-2 border-muted border-t-primary" />
      </div>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <QueueChangeRefresh />
      <I18nGate>
        <WebIntro>
          {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
          <Outlet />
        </WebIntro>
      </I18nGate>
      {/* **التوست تحت الهيدر مش فوقه** (٢٣ ديسمبر ٢٠٢٦): كان «اتحفظ على الجهاز وبيتبعت لوحده»
          بيقع فوق اسم العميل في كشف الحساب، والمستخدم بيتأكد من الاسم قبل ما يمشي. الإزاحة بتنزّله
          تحت الهيدر الثابت، فالتوست والبَانَر ما بيتقابلوش. */}
      {/* ٢٣ ديسمبر ٢٠٢٦: كان `top-center` بإزاحة ١٩٠px — يعني بيقع بالظبط على كارت «المستحق على
          العميل» في كشف الحساب. دلوقتي تحت، فوق شريط التنقّل، فمش بيغطي رقم ولا زرار. */}
      {/*
        **الإزاحة الحقيقية في `styles.css`** (٢٧ ديسمبر ٢٠٢٦): الافتراضي بقى ارتفاع شريط التنقّل المقيس
        + مساحة صف أزرار، والشاشات اللي فيها شريط أزرار ثابت بترفعها بنفسها (`useToastLift`).
        الرقم هنا حد أدنى بس، والقاعدة في الـCSS هي اللي بتغلب (`!important`) عشان تشيل التوست من
        فوق الأزرار.
      */}
      <Toaster position="bottom-center" offset={TOAST_MIN_LIFT} mobileOffset={TOAST_MIN_LIFT} dir={langInfo(lang).dir} richColors />
    </QueryClientProvider>
  );
}


/**
 * الشل اللي بيترسم في الـHTML نفسه: خلفية الشاشة، شريط علوي، صفوف رمادية، وشريط سفلي بخمس خانات.
 * ستايلات inline بس — أي طلب شبكة هنا بيفشل بالظبط في الحالة اللي بنصلحها (تليفون بطيء).
 */
function StaticShell() {
  const bar = { background: "#efe7d8", borderTop: "1px solid #ded3bf" } as const;
  return (
    <div id="boot-shell" dir="rtl" style={{ minHeight: "100vh", background: "#f7f2e7", color: "#3b3227" }}>
      {/*
        **الشل ما يعيشش لو React ما ركبش** (٣٠ ديسمبر ٢٠٢٦، مينا على ٤٦٢: «واقف» — شل بيبان كأنه
        البرنامج وهو مش بيرد). الشل بيتمسح أول ما `createRoot` يركّب؛ لو فضل موجود بعد ١٢ ثانية
        يبقى مفيش تركيب، وساعتها بيقول الحقيقة بدل ما يفضل شبه شغّال. السكربت ده في الـHTML نفسه،
        من غير أي تحميل، وبيتأكد إن العنصر لسه في الصفحة قبل ما يغيّره.
      */}
      <script
        dangerouslySetInnerHTML={{
          __html:
            "setTimeout(function(){var el=document.getElementById('boot-shell');if(!el||!el.parentNode)return;el.innerHTML='<div style="padding:24px;text-align:center;font:600 15px system-ui;color:#3b3227">البرنامج بيحمّل…<br><span style="font-weight:400;font-size:13px;color:#7a6d5b">لو الشاشة وقفت كده، اقفل البرنامج وافتحه تاني.</span></div>';},12000);",
        }}
      />
      <div style={{ height: 56, display: "flex", alignItems: "center", padding: "0 16px", background: "#efe7d8" }}>
        <span style={{ display: "block", width: 120, height: 14, borderRadius: 7, background: "#e2d7c2" }} />
      </div>
      <div style={{ padding: 16, display: "grid", gap: 10 }}>
        <div style={{ height: 42, borderRadius: 12, background: "#eee6d6" }} />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} style={{ height: 64, borderRadius: 12, background: "#eee6d6" }} />
        ))}
      </div>
      <div style={{ position: "fixed", insetInline: 0, bottom: 0, height: 56, ...bar }} />
    </div>
  );
}
