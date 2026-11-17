import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Building2, ClipboardList, Lock, LogOut, Percent, Save, UserCog } from "lucide-react";
import { saveSettings, settingsQuery } from "@/lib/data";
import { hashPin } from "@/lib/pin";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useSignOut } from "@/hooks/use-sign-out";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "الإعدادات — المندوب" },
      { name: "description", content: "بيانات الشركة والمندوب ونوع التسعير وتذييل الفاتورة وقفل البرنامج." },
      { property: "og:title", content: "الإعدادات — المندوب" },
      { property: "og:description", content: "إعدادات الشركة والمندوب والقفل." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(settingsQuery()),
  component: SettingsPage,
});

function Section({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">{icon}{title}</div>
      {hint && <p className="-mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SettingsPage() {
  const { data: s } = useSuspenseQuery(settingsQuery());
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const signOut = useSignOut();
  const [storeName, setStoreName] = useState(s.store_name);
  const [phone, setPhone] = useState(s.phone ?? "");
  const [address, setAddress] = useState(s.address ?? "");
  const [currency, setCurrency] = useState(s.currency);
  const [countryCode, setCountryCode] = useState(s.whatsapp_country_code);
  const [footer, setFooter] = useState(s.invoice_footer ?? "");
  const [pricingMode, setPricingMode] = useState(s.pricing_mode);
  const [repName, setRepName] = useState(s.rep_name ?? "");
  const [repPhone, setRepPhone] = useState(s.rep_phone ?? "");
  const hasPin = !!s.app_pin_hash;
  const [lockOn, setLockOn] = useState(hasPin);
  const [newPin, setNewPin] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!storeName.trim()) {
      toast.error("اكتب اسم الشركة");
      return;
    }
    if (lockOn && !hasPin && !newPin.trim()) {
      toast.error("اكتب رقماً سرياً لقفل البرنامج أو أوقف القفل");
      return;
    }
    setSaving(true);
    try {
      const pinHash = lockOn ? (newPin.trim() ? await hashPin(newPin.trim(), user.id) : s.app_pin_hash) : null;
      await saveSettings({
        store_name: storeName.trim(),
        phone: phone.trim() || null,
        address: address.trim() || null,
        currency: currency.trim() || "ج.م",
        whatsapp_country_code: countryCode.replace(/\D/g, "") || "20",
        invoice_footer: footer.trim() || null,
        pricing_mode: pricingMode,
        rep_name: repName.trim() || null,
        rep_phone: repPhone.trim() || null,
        app_pin_hash: pinHash,
      });
      if (newPin.trim()) sessionStorage.setItem(`pin-unlocked:${user.id}`, "1");
      setNewPin("");
      await qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success("تم حفظ الإعدادات");
    } catch {
      toast.error("تعذر حفظ الإعدادات");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title="الإعدادات" subtitle={<span dir="ltr">{user.email}</span>} />
      <div className="space-y-3">
        <Section icon={<Building2 className="size-5 text-primary" />} title="بيانات الشركة" hint="تظهر في فواتير البيع والشراء عند الطباعة والمشاركة">
          <Field label="اسم الشركة *"><Input value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="مثال: شركة النور للتوزيع" /></Field>
          <Field label="الهاتف"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="01xxxxxxxxx" /></Field>
          <Field label="العنوان"><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="المدينة — الشارع" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="رمز العملة"><Input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="ج.م" /></Field>
            <Field label="كود دولة واتساب"><Input value={countryCode} onChange={(e) => setCountryCode(e.target.value)} inputMode="numeric" dir="ltr" placeholder="20" /></Field>
          </div>
        </Section>

        <Section icon={<UserCog className="size-5 text-info" />} title="بيانات المندوب" hint="تظهر في أعلى الشاشة الرئيسية بجانب اسم الشركة">
          <Field label="اسم المندوب"><Input value={repName} onChange={(e) => setRepName(e.target.value)} placeholder="مثال: محمد أحمد" /></Field>
          <Field label="رقم هاتف المندوب"><Input value={repPhone} onChange={(e) => setRepPhone(e.target.value)} inputMode="tel" placeholder="01xxxxxxxxx" /></Field>
        </Section>

        <Section icon={<Percent className="size-5 text-info" />} title="نوع التسعير الافتراضي" hint="يحدد أي سعر يُقترح عند البيع">
          <div className="grid grid-cols-2 gap-2">
            <Button variant={pricingMode === "global" ? "default" : "outline"} onClick={() => setPricingMode("global")}>آخر سعر بيع عام</Button>
            <Button variant={pricingMode === "party" ? "info" : "outline"} onClick={() => setPricingMode("party")}>آخر سعر لنفس التاجر</Button>
          </div>
        </Section>

        <Section icon={<ClipboardList className="size-5 text-info" />} title="تذييل الفاتورة">
          <Textarea value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="مثال: شكراً لتعاملكم معنا — السلعة المباعة لا تُرد بعد 14 يوماً" />
        </Section>

        <Section icon={<Lock className="size-5 text-destructive" />} title="قفل البرنامج برقم سري">
          <div className="flex items-center justify-between">
            <Label htmlFor="lock">{lockOn ? "القفل مفعّل" : "القفل متوقف"}</Label>
            <Switch id="lock" checked={lockOn} onCheckedChange={setLockOn} />
          </div>
          {lockOn && (
            <Field label={hasPin ? "رقم سري جديد (اتركه فارغاً للإبقاء على القديم)" : "الرقم السري *"}>
              <Input type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value)} placeholder="••••" />
            </Field>
          )}
          <p className="text-xs text-muted-foreground">يُطلب الرقم السري عند فتح البرنامج على هذا الجهاز.</p>
        </Section>

        <Button size="xl" className="w-full" onClick={save} disabled={saving}>
          <Save /> {saving ? "جارٍ الحفظ..." : "حفظ الإعدادات"}
        </Button>
        <Button variant="outline" className="w-full" onClick={signOut}>
          <LogOut /> تسجيل الخروج
        </Button>
      </div>
    </div>
  );
}
