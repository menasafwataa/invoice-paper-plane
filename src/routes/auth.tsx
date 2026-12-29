import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "@/assets/logo.png";
import { Download } from "lucide-react";

import { t } from "@/lib/i18n";
import { isNetworkFailure, isOnline, withDeadline } from "@/lib/offline-errors";
import { forgetLocalSession, storedSession } from "@/lib/auth-session";
import { markAutoTried, shouldAutoEnter, startAnonymousSession } from "@/lib/anon-entry";
import { claimActiveSession, readKicked, setKicked } from "@/lib/active-session";
import { ANDROID_APK_URL, isNativeApp } from "@/lib/android-app";

type Mode = "signin" | "signup" | "forgot";

/**
 * Links in confirmation and reset emails must open the website. Inside the Android app the page
 * origin is https://localhost, which a phone browser cannot open, so use the published address.
 */
const PUBLISHED_SITE = "https://invoice-paper-plane.lovable.app";
function siteOrigin(): string {
  const { hostname, origin } = window.location;
  return hostname === "localhost" || hostname === "127.0.0.1" ? PUBLISHED_SITE : origin;
}

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { redirect?: string; expired?: boolean } => {
    const redirect = typeof s["redirect"] === "string" ? s["redirect"] : undefined;
    const expired = s["expired"] === "1" || s["expired"] === true || s["expired"] === "true";
    // Only what was actually there: a bare /auth stays a bare /auth in the address bar.
    return { ...(redirect ? { redirect } : {}), ...(expired ? { expired } : {}) };
  },
  beforeLoad: async () => {
    // A session saved on this phone is enough to be inside the app. This screen is for someone who
    // never signed in here, or whose session the server itself ended.
    if (storedSession()) throw redirect({ to: "/" });
    /**
     * **سقف على قراءة الجلسة** (٢٩ ديسمبر ٢٠٢٦): دي كانت **الوحيدة** في البرنامج اللي بتستنى طلب
     * شبكة من غير مهلة جوّه لودر. `getSession` على لينك ميت ما بيرجعش، والراوتر بيفضل مستني على
     * شاشة الدخول للأبد. المهلة ٨٠٠ مللي، وبعدها الشاشة بتفتح زي ما هي (والجلسة لو وصلت بعد كده
     * بتتحوّل من الراوت نفسه).
     */
    const session = await withDeadline(
      supabase.auth
        .getSession()
        .then(({ data }) => data.session)
        .catch(() => null),
      800,
    ).catch(() => null);
    if (session) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "تسجيل الدخول — المندوب" },
      {
        name: "description",
        content: "سجّل الدخول إلى برنامج المندوب لإدارة الفواتير والمخزون والحسابات.",
      },
      { property: "og:title", content: "تسجيل الدخول — المندوب" },
      {
        property: "og:description",
        content: "سجّل الدخول إلى برنامج المندوب لإدارة الفواتير والمخزون والحسابات.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function safePath(p?: string): string {
  if (!p) return "/";
  try {
    const u = new URL(p, window.location.origin);
    if (u.origin !== window.location.origin || u.pathname.startsWith("/auth")) return "/";
    return u.pathname + u.search;
  } catch {
    return "/";
  }
}

/**
 * What actually went wrong, in words a rep can act on.
 *
 * The generic line used to cover everything: a connection that never happened, a server asking us
 * to slow down, an outage. Three different situations, three different ways forward, so they are
 * told apart here. Anything still unknown keeps its own text underneath, so the next occurrence
 * names itself instead of hiding.
 */
function authFailure(err: unknown): { text: string; detail?: string } {
  const e = err as { message?: string; code?: string; status?: number } | null;
  const msg = String(e?.message ?? err ?? "");
  const status = Number(e?.status ?? 0);
  if (!isOnline() || isNetworkFailure(err)) return { text: "مفيش نت — أول تسجيل دخول محتاج اتصال" };
  if (status === 429 || /rate limit/i.test(msg))
    return { text: "محاولات كتير — استنى شوية وجرّب تاني" };
  if (/invalid login/i.test(msg)) return { text: "البريد أو كلمة المرور غير صحيحة" };
  if (/not confirmed/i.test(msg))
    return { text: "أكّد بريدك من الرسالة اللي وصلتلك الأول" };
  if (/not allowed|invalid/i.test(msg) && /email/i.test(msg))
    return { text: "البريد ده مش صالح — اكتب بريد حقيقي" };
  if (/already registered/i.test(msg)) return { text: "هذا البريد مسجل بالفعل — سجّل الدخول" };
  if (/password/i.test(msg)) return { text: "كلمة المرور ضعيفة — استخدم 6 أحرف على الأقل" };
  if (status >= 500) return { text: "الخدمة مشغولة دلوقتي — جرّب بعد شوية" };
  return { text: "تعذر إتمام العملية، حاول مرة أخرى", detail: msg.slice(0, 200) };
}

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [online, setOnline] = useState(isOnline());
  // الجهاز ده كان مسجّل دخول وجهاز تاني سجّل بعده: بنقول السبب على شاشة الدخول نفسها.
  const [kicked, setWasKicked] = useState(() => readKicked());

  // أول مرة على الجهاز: مفيش حساب ومفيش جلسة، فالزائر بيتسأل قبل ما يتعمل له حساب.
  // الدخول الفوري بقى بضغطة منه مش لوحده: اللي بيفتح لينك البرنامج من برّه ما يشوفش شركة فاضية
  // اسمها «مبيعاتي» كأنها بياناته، وهو أصلاً مش عارف هو فين.
  const [firstRun, setFirstRun] = useState(() => shouldAutoEnter() && !readKicked());
  const [entering, setEntering] = useState(false);

  const startOnDevice = async () => {
    setEntering(true);
    setDetail(null);
    const r = await startAnonymousSession();
    if ("userId" in r) {
      markAutoTried();
      navigate({ to: safePath(search.redirect), replace: true });
      return;
    }
    if (r.error === "offline" || isNetworkFailure(r.detail)) {
      // السيرفر واقع ≠ «سجّل بالإيميل»: صاحب المحل مالوش حساب ولا نت، والكلام ده كان بيضلّله.
      setDetail(t("السيرفر مش متاح دلوقتي — البرنامج بيشتغل على الجهاز، جرّب تاني."));
    } else if (r.error === "disabled") {
      // Not marked as tried: when the switch is turned on later, the next open enters by itself.
      setDetail(t("الدخول الفوري مش شغال دلوقتي. سجّل بالبريد الإلكتروني."));
    } else {
      setDetail(t("تعذر الدخول الفوري. سجّل بالبريد الإلكتروني."));
    }
    setEntering(false);
  };

  useEffect(() => {
    if (!kicked) return;
    setKicked(false);
  }, [kicked]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setDetail(null);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        // الجهاز ده بقى صاحب الجلسة: أي جهاز تاني كان داخل بيتطرد لما يقرأ الصف.
        await claimActiveSession();
        // الجلسة الحقيقية بقت مكان المحلية: المحلية كانت لصاحب محل لوحده، واللي دخل بحسابه هو صاحبه.
        forgetLocalSession();
        setKicked(false);
        setWasKicked(false);
        navigate({ to: safePath(search.redirect), replace: true });
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: siteOrigin() },
        });
        if (error) throw error;
        if (data.session) {
          await claimActiveSession();
          navigate({ to: "/", replace: true });
        } else setSentTo(email);
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${siteOrigin()}/reset-password`,
        });
        if (error) throw error;
        setSentTo(email);
      }
    } catch (err) {
      const failure = authFailure(err);
      toast.error(t(failure.text));
      setDetail(failure.detail ?? null);
    } finally {
      setBusy(false);
    }
  };

  if (entering) {
    return (
      <div className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center px-5 text-center">
        <img src={logo} alt="" width={72} height={72} className="rounded-2xl shadow-card" />
        <p className="mt-4 text-sm text-muted-foreground">{t("جاري تجهيز حسابك…")}</p>
      </div>
    );
  }
  if (firstRun) {
    return (
      <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 py-10 text-center">
        <div className="flex flex-col items-center">
          <img src={logo} alt="" width={72} height={72} className="size-18 rounded-2xl shadow-card" />
          <h1 className="mt-4 text-3xl font-extrabold">{t("المندوب")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("برنامج مبيعات المندوب — فواتير، مخزون، وحسابات")}
          </p>
        </div>
        <p className="mt-8 text-sm text-muted-foreground">
          {t("لسه مفيش حساب على الجهاز ده. ابدأ على طول، أو سجّل دخول لو عندك حساب فيه شغلك.")}
        </p>
        {!online && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            {t("مفيش نت دلوقتي — أول مرة على الجهاز محتاجة اتصال بالإنترنت.")}
          </div>
        )}
        <Button className="mt-6 h-11 w-full" onClick={() => void startOnDevice()}>
          {t("ابدأ على الجهاز ده")}
        </Button>
        <Button
          variant="outline"
          className="mt-2 h-11 w-full"
          onClick={() => {
            markAutoTried();
            setFirstRun(false);
            setMode("signin");
          }}
        >
          {t("عندي حساب — تسجيل الدخول")}
        </Button>
        {detail && <p className="mt-4 text-sm text-destructive-deep">{detail}</p>}
      </div>
    );
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 py-10">
      <div className="mb-8 flex flex-col items-center text-center">
        <img src={logo} alt="" width={72} height={72} className="size-18 rounded-2xl shadow-card" />
        <h1 className="mt-4 text-3xl font-extrabold">{t("المندوب")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("برنامج مبيعات المندوب — فواتير، مخزون، وحسابات")}
        </p>
      </div>

      {!online && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          {t("مفيش نت دلوقتي — أول تسجيل دخول على الجهاز ده محتاج اتصال بالإنترنت.")}
        </div>
      )}

      {search.expired && (
        <div className="mb-4 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t("انتهت الجلسة على السيرفر — سجّل الدخول تاني.")}
        </div>
      )}

      {sentTo ? (
        <div className="rounded-xl border border-border bg-card p-5 text-center shadow-card">
          <p className="font-semibold">{t("راجع بريدك الإلكتروني")}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("أرسلنا رابطاً إلى")} <span dir="ltr">{sentTo}</span>.{" "}
            {mode === "signup"
              ? t("افتحه لتأكيد حسابك ثم سجّل الدخول.")
              : t("افتحه لاختيار كلمة مرور جديدة.")}
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              setSentTo(null);
              setMode("signin");
            }}
          >
            {t("العودة لتسجيل الدخول")}
          </Button>
        </div>
      ) : (
        <form
          onSubmit={submit}
          className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card"
        >
          <h2 className="text-lg font-bold">
            {mode === "signin"
              ? t("تسجيل الدخول")
              : mode === "signup"
                ? t("حساب جديد")
                : t("نسيت كلمة المرور")}
          </h2>
          <div className="space-y-1.5">
            <Label htmlFor="email">{t("البريد الإلكتروني")}</Label>
            <Input
              id="email"
              type="email"
              dir="ltr"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11"
            />
          </div>
          {mode !== "forgot" && (
            <div className="space-y-1.5">
              <Label htmlFor="password">{t("كلمة المرور")}</Label>
              <Input
                id="password"
                type="password"
                dir="ltr"
                required
                minLength={6}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11"
              />
            </div>
          )}
          <Button type="submit" size="xl" className="w-full" disabled={busy}>
            {busy
              ? "..."
              : mode === "signin"
                ? t("دخول")
                : mode === "signup"
                  ? t("إنشاء الحساب")
                  : t("إرسال رابط الاستعادة")}
          </Button>
          {kicked && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-start text-xs leading-5 text-amber-900">
              تم تسجيل الدخول من جهاز آخر، فالجلسة على الجهاز ده اتقفلت. سجّل الدخول تاني لو عايز
              تكمّل من هنا.
            </p>
          )}
          {detail && (
            <p
              dir="ltr"
              className="break-all rounded-lg bg-muted px-3 py-2 text-start text-[11px] leading-5 text-muted-foreground"
            >
              {detail}
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            {mode === "signin" ? (
              <>
                <button type="button" className="text-primary" onClick={() => setMode("signup")}>
                  {t("إنشاء حساب جديد")}
                </button>
                <button
                  type="button"
                  className="text-muted-foreground"
                  onClick={() => setMode("forgot")}
                >
                  {t("نسيت كلمة المرور؟")}
                </button>
              </>
            ) : (
              <button type="button" className="text-primary" onClick={() => setMode("signin")}>
                {t("عندي حساب — تسجيل الدخول")}
              </button>
            )}
          </div>
        </form>
      )}

      {/* التطبيق على جوجل بلاي مش موجود: اللينك ده هو الطريق الوحيد لنسخة بتطبع على الطابعة. */}
      {!isNativeApp() && (
        <a
          href={ANDROID_APK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 block rounded-xl border border-primary/40 bg-primary/5 px-4 py-3 text-center shadow-card"
        >
          <span className="flex items-center justify-center gap-2 text-base font-bold text-primary">
            <Download className="size-4" /> {t("نزّل نسخة الأندرويد")}
          </span>
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">
            {t(
              "نسخة الموبايل بتطبع على طابعة البلوتوث مباشرة، من غير برنامج تاني.",
            )}
          </span>
          <span className="mt-1 block text-[11px] leading-5 text-muted-foreground">
            {t("نزّلها من متجر أمازون: دوس «تحميل» وبعدها «تثبيت» — خطوة واحدة.")}
          </span>
        </a>
      )}
    </div>
  );
}
