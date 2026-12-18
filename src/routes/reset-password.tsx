import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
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
      { name: "description", content: "اختر كلمة مرور جديدة لحسابك في برنامج المندوب." },
      { property: "og:title", content: "كلمة مرور جديدة — المندوب" },
      { property: "og:description", content: "اختر كلمة مرور جديدة لحسابك في برنامج المندوب." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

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
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      toast.error(t("تعذر تغيير كلمة المرور — استخدم 6 أحرف على الأقل"));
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
          <Input id="np" type="password" dir="ltr" minLength={6} required value={password} onChange={(e) => setPassword(e.target.value)} className="h-11" />
        </div>
        <Button type="submit" size="xl" className="w-full" disabled={!ready || busy}>{busy ? "..." : t("حفظ")}</Button>
      </form>
    </div>
  );
}
