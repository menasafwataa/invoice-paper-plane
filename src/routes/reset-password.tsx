import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "كلمة مرور جديدة — المندوب" },
      { name: "description", content: "اختار كلمة مرور جديدة لحسابك في برنامج المندوب." },
      { property: "og:title", content: "كلمة مرور جديدة — المندوب" },
      { property: "og:description", content: "اختار كلمة مرور جديدة لحسابك في برنامج المندوب." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

/**
 * سبب فشل تغيير كلمة المرور، كل سبب بجملته.
 *
 * رسالة واحدة — «استخدم 6 أحرف على الأقل» — كانت بتطلع لكل الحالات، فحد فاتح الصفحة من غير رابط
 * أو برابط منتهي كان بيحاول يطوّل كلمة المرور وهو مش عارف إن المشكلة في الرابط (٢٣ ديسمبر ٢٠٢٦).
 */
function passwordError(error: { code?: string | null; message?: string | null } | null): string {
  const m = `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase();
  if (/weak_password|at least 6|password should be|too short/.test(m)) return t("كلمة المرور قصيرة — 6 أحرف على الأقل");
  if (/same_password|should be different|different from the old/.test(m)) return t("كلمة المرور الجديدة لازم تكون مختلفة عن القديمة");
  if (/session|jwt|flow_state|expired|invalid token|not authenticated|missing/.test(m))
    return t("الرابط انتهت صلاحيته أو مش مفتوح من الإيميل — اطلب رابط جديد من «نسيت كلمة المرور»");
  return t("تعذر تغيير كلمة المرور — جرّب تاني");
}

function ResetPassword() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    supabase.auth.getSession().then(({ data: s }) => s.session && setReady(true));
    return () => data.subscription.unsubscribe();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: failed } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (failed) {
      const why = passwordError({ code: failed.code ?? null, message: failed.message ?? null });
      setError(why);
      toast.error(why);
      return;
    }
    // **تغيير كلمة المرور بيقطع الأجهزة التانية**: كان التوكن المسروق يفضل شغال بعد التغيير
    // (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦). الجهاز ده بيفضل داخل.
    await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
    toast.success(t("تم تغيير كلمة المرور"));
    navigate({ to: "/", replace: true });
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5">
      <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card">
        <h1 className="text-xl font-bold">{t("كلمة مرور جديدة")}</h1>
        {!ready && <p className="text-sm text-muted-foreground">{t("افتح هذه الصفحة من الرابط المرسل إلى بريدك.")}</p>}
        <div className="space-y-1.5">
          <Label htmlFor="np">{t("كلمة المرور الجديدة")}</Label>
          <div className="relative">
            <Input
              id="np"
              type={show ? "text" : "password"}
              dir="ltr"
              minLength={6}
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 pe-11"
            />
            {/* إظهار/إخفاء: خانة كلمة المرور من غير زرار عين بتتكتب بالغلط على موبايل. */}
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? t("إخفاء كلمة المرور") : t("إظهار كلمة المرور")}
              className="absolute inset-y-0 end-1 my-auto flex size-9 items-center justify-center rounded-md text-muted-foreground"
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("6 أحرف على الأقل — وأحسن لو فيها رقم وحرف.")}</p>
        </div>
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive-deep">
            {error}
          </p>
        )}
        <Button type="submit" size="xl" className="w-full" disabled={!ready || busy}>
          {busy ? "..." : t("حفظ")}
        </Button>
        <Link to="/auth" className="block text-center text-sm font-bold text-primary underline-offset-4 hover:underline">
          {t("رجوع لتسجيل الدخول")}
        </Link>
      </form>
    </div>
  );
}
