import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "@/assets/logo.png";

import { t } from "@/lib/i18n";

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
  validateSearch: (s: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: typeof s["redirect"] === "string" ? s["redirect"] : undefined,
  }),
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "تسجيل الدخول — المندوب" },
      { name: "description", content: "سجّل الدخول إلى برنامج المندوب لإدارة الفواتير والمخزون والحسابات." },
      { property: "og:title", content: "تسجيل الدخول — المندوب" },
      { property: "og:description", content: "سجّل الدخول إلى برنامج المندوب لإدارة الفواتير والمخزون والحسابات." },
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

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        navigate({ to: safePath(search.redirect), replace: true });
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: siteOrigin() },
        });
        if (error) throw error;
        if (data.session) navigate({ to: "/", replace: true });
        else setSentTo(email);
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${siteOrigin()}/reset-password`,
        });
        if (error) throw error;
        setSentTo(email);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (/invalid login/i.test(msg)) toast.error(t("البريد أو كلمة المرور غير صحيحة"));
      else if (/not confirmed/i.test(msg)) toast.error(t("أكّد بريدك الإلكتروني أولاً من الرسالة المرسلة إليك"));
      else if (/not allowed|invalid/i.test(msg) && /email/i.test(msg)) toast.error(t("عنوان البريد غير صالح — استخدم بريداً حقيقياً"));
      else if (/already registered/i.test(msg)) toast.error(t("هذا البريد مسجل بالفعل — سجّل الدخول"));
      else if (/password/i.test(msg)) toast.error(t("كلمة المرور ضعيفة — استخدم 6 أحرف على الأقل"));
      else toast.error(t("تعذر إتمام العملية، حاول مرة أخرى"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 py-10">
      <div className="mb-8 flex flex-col items-center text-center">
        <img src={logo} alt="" width={72} height={72} className="size-18 rounded-2xl shadow-card" />
        <h1 className="mt-4 text-3xl font-extrabold">{t("المندوب")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("برنامج مبيعات المندوب — فواتير، مخزون، وحسابات")}</p>
      </div>

      {sentTo ? (
        <div className="rounded-xl border border-border bg-card p-5 text-center shadow-card">
          <p className="font-semibold">{t("راجع بريدك الإلكتروني")}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            
            {t("أرسلنا رابطاً إلى")} <span dir="ltr">{sentTo}</span>. {mode === "signup" ? t("افتحه لتأكيد حسابك ثم سجّل الدخول.") : t("افتحه لاختيار كلمة مرور جديدة.")}
          </p>
          <Button variant="outline" className="mt-4" onClick={() => { setSentTo(null); setMode("signin"); }}>
            
            {t("العودة لتسجيل الدخول")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card">
          <h2 className="text-lg font-bold">
            {mode === "signin" ? t("تسجيل الدخول") : mode === "signup" ? t("حساب جديد") : t("نسيت كلمة المرور")}
          </h2>
          <div className="space-y-1.5">
            <Label htmlFor="email">{t("البريد الإلكتروني")}</Label>
            <Input id="email" type="email" dir="ltr" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
          </div>
          {mode !== "forgot" && (
            <div className="space-y-1.5">
              <Label htmlFor="password">{t("كلمة المرور")}</Label>
              <Input id="password" type="password" dir="ltr" required minLength={6} autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} className="h-11" />
            </div>
          )}
          <Button type="submit" size="xl" className="w-full" disabled={busy}>
            {busy ? "..." : mode === "signin" ? t("دخول") : mode === "signup" ? t("إنشاء الحساب") : t("إرسال رابط الاستعادة")}
          </Button>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            {mode === "signin" ? (
              <>
                <button type="button" className="text-primary" onClick={() => setMode("signup")}>{t("إنشاء حساب جديد")}</button>
                <button type="button" className="text-muted-foreground" onClick={() => setMode("forgot")}>{t("نسيت كلمة المرور؟")}</button>
              </>
            ) : (
              <button type="button" className="text-primary" onClick={() => setMode("signin")}>{t("لدي حساب — تسجيل الدخول")}</button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
