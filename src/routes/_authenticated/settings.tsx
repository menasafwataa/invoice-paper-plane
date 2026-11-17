import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Building2, ClipboardList, Coins, Languages, Lock, LogOut, Percent, Save, ShieldCheck, UserCog } from "lucide-react";
import { saveSettings, settingsQuery } from "@/lib/data";
import { hashPin } from "@/lib/pin";
import { getLang, LANGUAGES, setLang, t, type Lang } from "@/lib/i18n";
import { CURRENCY_CODES, currencyName, defaultCurrencySymbol } from "@/lib/currencies";
import { formatMoney } from "@/lib/format";
import { lockNow } from "@/lib/lock";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useSignOut } from "@/hooks/use-sign-out";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "الإعدادات — المندوب" },
      { name: "description", content: "اللغة والعملة والحماية وبيانات الشركة والمندوب ونوع التسعير وتذييل الفاتورة." },
      { property: "og:title", content: "الإعدادات — المندوب" },
      { property: "og:description", content: "إعدادات اللغة والعملة والحماية والشركة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(settingsQuery()),
  component: SettingsPage,
});

const LOCK_TIMEOUTS = [-1, 0, 1, 5, 15, 30] as const;
const PIN_RE = /^\d{4,8}$/;

function Section({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">{icon}{title}</div>
      {hint && <p className="-mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      {children}
    </section>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function timeoutLabel(m: number) {
  if (m === -1) return t("عند إعادة فتح البرنامج فقط");
  if (m === 0) return t("فور الخروج من البرنامج");
  return t("بعد {n} دقيقة بدون استخدام", { n: formatMoney(m) });
}

function SettingsPage() {
  const { data: s } = useSuspenseQuery(settingsQuery());
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const signOut = useSignOut();
  const [storeName, setStoreName] = useState(s.store_name);
  const [phone, setPhone] = useState(s.phone ?? "");
  const [address, setAddress] = useState(s.address ?? "");
  const [currencyCode, setCurrencyCode] = useState(s.currency_code ?? "");
  const [currency, setCurrency] = useState(s.currency);
  const [countryCode, setCountryCode] = useState(s.whatsapp_country_code);
  const [footer, setFooter] = useState(s.invoice_footer ?? "");
  const [pricingMode, setPricingMode] = useState(s.pricing_mode);
  const [repName, setRepName] = useState(s.rep_name ?? "");
  const [repPhone, setRepPhone] = useState(s.rep_phone ?? "");
  const hasPin = !!s.app_pin_hash;
  const [lockOn, setLockOn] = useState(hasPin);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPin2, setNewPin2] = useState("");
  const [lockTimeout, setLockTimeout] = useState(s.lock_timeout_minutes ?? -1);
  const [pinForDelete, setPinForDelete] = useState(s.pin_for_delete ?? false);
  const [saving, setSaving] = useState(false);
  const [langBusy, setLangBusy] = useState(false);

  const changeLanguage = async (code: Lang) => {
    setLangBusy(true);
    try {
      await saveSettings({ language: code });
      qc.setQueryData(settingsQuery().queryKey, { ...s, language: code });
      await setLang(code);
    } catch {
      toast.error(t("تعذر حفظ الإعدادات"));
      setLangBusy(false);
    }
  };

  const pickCurrency = (code: string) => {
    setCurrencyCode(code);
    setCurrency(defaultCurrencySymbol(code));
  };

  const save = async () => {
    if (!storeName.trim()) return void toast.error(t("اكتب اسم الشركة"));
    const changingPin = !!newPin.trim();
    if (lockOn && !hasPin && !changingPin) return void toast.error(t("اكتب رقماً سرياً لقفل البرنامج أو أوقف القفل"));
    if (changingPin && !PIN_RE.test(newPin.trim())) return void toast.error(t("الرقم السري من 4 إلى 8 أرقام"));
    if (changingPin && newPin.trim() !== newPin2.trim()) return void toast.error(t("تأكيد الرقم السري غير مطابق"));
    // Changing or removing an existing PIN needs the current one.
    if (hasPin && (changingPin || !lockOn)) {
      if ((await hashPin(currentPin.trim(), user.id)) !== s.app_pin_hash) return void toast.error(t("الرقم السري الحالي غير صحيح"));
    }
    setSaving(true);
    try {
      const pinHash = lockOn ? (changingPin ? await hashPin(newPin.trim(), user.id) : s.app_pin_hash) : null;
      await saveSettings({
        store_name: storeName.trim(),
        phone: phone.trim() || null,
        address: address.trim() || null,
        currency: currency.trim() || (currencyCode ? defaultCurrencySymbol(currencyCode) : "ج.م"),
        currency_code: currencyCode || null,
        whatsapp_country_code: countryCode.replace(/\D/g, "") || "20",
        invoice_footer: footer.trim() || null,
        pricing_mode: pricingMode,
        rep_name: repName.trim() || null,
        rep_phone: repPhone.trim() || null,
        app_pin_hash: pinHash,
        lock_timeout_minutes: lockTimeout,
        pin_for_delete: lockOn ? pinForDelete : false,
      });
      if (changingPin) sessionStorage.setItem(`pin-unlocked:${user.id}`, "1");
      setCurrentPin("");
      setNewPin("");
      setNewPin2("");
      await qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success(t("تم حفظ الإعدادات"));
    } catch {
      toast.error(t("تعذر حفظ الإعدادات"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title={t("الإعدادات")} subtitle={<span dir="ltr">{user.email}</span>} />
      <div className="space-y-3">
        <Section icon={<Languages className="size-5 text-primary" />} title={t("اللغة")} hint={t("لغة شاشات البرنامج والفواتير المطبوعة والمشاركة")}>
          <Select value={getLang()} onValueChange={(v) => void changeLanguage(v as Lang)} disabled={langBusy}>
            <SelectTrigger aria-label={t("اللغة")}><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-80">
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  <span lang={l.code} dir={l.dir}>{l.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Section>

        <Section icon={<Coins className="size-5 text-warning" />} title={t("العملة")} hint={t("تظهر بجانب المبالغ في الشاشات والفواتير")}>
          <Field label={t("نوع العملة")}>
            <Select value={currencyCode} onValueChange={pickCurrency}>
              <SelectTrigger aria-label={t("نوع العملة")}><SelectValue placeholder={t("اختر العملة")} /></SelectTrigger>
              <SelectContent className="max-h-80">
                {CURRENCY_CODES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {currencyName(c)} <span className="text-muted-foreground" dir="ltr">({c})</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("رمز العملة")} htmlFor="cur-sym"><Input id="cur-sym" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="ج.م" /></Field>
            <Field label={t("مثال")}><p className="flex h-10 items-center rounded-md bg-secondary px-3 text-sm font-semibold">{formatMoney(1250.5)} {currency}</p></Field>
          </div>
        </Section>

        <Section icon={<Building2 className="size-5 text-primary" />} title={t("بيانات الشركة")} hint={t("تظهر في فواتير البيع والشراء عند الطباعة والمشاركة")}>
          <Field label={t("اسم الشركة *")}><Input value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder={t("مثال: شركة النور للتوزيع")} /></Field>
          <Field label={t("الهاتف")}><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" /></Field>
          <Field label={t("العنوان")}><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t("المدينة — الشارع")} /></Field>
          <Field label={t("كود دولة واتساب")}><Input value={countryCode} onChange={(e) => setCountryCode(e.target.value)} inputMode="numeric" dir="ltr" placeholder="20" /></Field>
        </Section>

        <Section icon={<UserCog className="size-5 text-info" />} title={t("بيانات المندوب")} hint={t("تظهر في أعلى الشاشة الرئيسية بجانب اسم الشركة")}>
          <Field label={t("اسم المندوب")}><Input value={repName} onChange={(e) => setRepName(e.target.value)} placeholder={t("مثال: محمد أحمد")} /></Field>
          <Field label={t("رقم هاتف المندوب")}><Input value={repPhone} onChange={(e) => setRepPhone(e.target.value)} inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" /></Field>
        </Section>

        <Section icon={<Percent className="size-5 text-info" />} title={t("نوع التسعير الافتراضي")} hint={t("يحدد أي سعر يُقترح عند البيع")}>
          <div className="grid grid-cols-2 gap-2">
            <Button variant={pricingMode === "global" ? "default" : "outline"} className="h-auto min-h-10 whitespace-normal" onClick={() => setPricingMode("global")}>{t("آخر سعر بيع عام")}</Button>
            <Button variant={pricingMode === "party" ? "info" : "outline"} className="h-auto min-h-10 whitespace-normal" onClick={() => setPricingMode("party")}>{t("آخر سعر لنفس التاجر")}</Button>
          </div>
        </Section>

        <Section icon={<ClipboardList className="size-5 text-info" />} title={t("تذييل الفاتورة")}>
          <Textarea value={footer} onChange={(e) => setFooter(e.target.value)} placeholder={t("مثال: شكراً لتعاملكم معنا — السلعة المباعة لا تُرد بعد 14 يوماً")} />
        </Section>

        <Section icon={<ShieldCheck className="size-5 text-destructive" />} title={t("الحماية")} hint={t("قفل البرنامج برقم سري لحماية بياناتك على هذا الجهاز")}>
          <div className="flex items-center justify-between">
            <Label htmlFor="lock">{lockOn ? t("القفل مفعّل") : t("القفل متوقف")}</Label>
            <Switch id="lock" checked={lockOn} onCheckedChange={setLockOn} />
          </div>
          {hasPin && (
            <Field label={lockOn ? t("الرقم السري الحالي (مطلوب لتغييره)") : t("الرقم السري الحالي (مطلوب لإيقاف القفل)")} htmlFor="pin-cur">
              <Input id="pin-cur" type="password" inputMode="numeric" value={currentPin} onChange={(e) => setCurrentPin(e.target.value)} placeholder="••••" />
            </Field>
          )}
          {lockOn && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label={hasPin ? t("رقم سري جديد") : t("الرقم السري *")} htmlFor="pin-new">
                  <Input id="pin-new" type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value)} placeholder="••••" />
                </Field>
                <Field label={t("تأكيد الرقم السري")} htmlFor="pin-new2">
                  <Input id="pin-new2" type="password" inputMode="numeric" value={newPin2} onChange={(e) => setNewPin2(e.target.value)} placeholder="••••" />
                </Field>
              </div>
              <p className="text-xs text-muted-foreground">{hasPin ? t("اتركه فارغاً للإبقاء على الرقم الحالي. ") : ""}{t("من 4 إلى 8 أرقام.")}</p>
              <Field label={t("القفل التلقائي")}>
                <Select value={String(lockTimeout)} onValueChange={(v) => setLockTimeout(Number(v))}>
                  <SelectTrigger aria-label={t("القفل التلقائي")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LOCK_TIMEOUTS.map((m) => (
                      <SelectItem key={m} value={String(m)}>{timeoutLabel(m)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="pin-del" className="leading-snug">{t("طلب الرقم السري قبل الحذف أو الاسترجاع")}</Label>
                <Switch id="pin-del" checked={pinForDelete} onCheckedChange={setPinForDelete} />
              </div>
              {hasPin && (
                <Button variant="outline" className="w-full" onClick={lockNow}>
                  <Lock /> {t("قفل البرنامج الآن")}
                </Button>
              )}
            </>
          )}
          <p className="text-xs text-muted-foreground">{t("بعد 5 محاولات خاطئة يتوقف الإدخال 30 ثانية.")}</p>
        </Section>

        <Button size="xl" className="w-full" onClick={save} disabled={saving}>
          <Save /> {saving ? t("جارٍ الحفظ...") : t("حفظ الإعدادات")}
        </Button>
        <Button variant="outline" className="w-full" onClick={signOut}>
          <LogOut /> {t("تسجيل الخروج")}
        </Button>
      </div>
    </div>
  );
}
