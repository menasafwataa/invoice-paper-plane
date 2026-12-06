import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck, Copy, Lock, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import { formatDateLong } from "@/lib/format";
import { settingsQuery } from "@/lib/data";
import { myPendingRequest, sendActivationRequest, type ActivationRequest } from "@/lib/activation-requests";
import {
  activeLicense,
  clearLicense,
  daysLeft,
  deviceFingerprint,
  FEATURE_LABELS,
  saveLicense,
  verifyCode,
} from "@/lib/license";

/**
 * الميزات اللي بتتعرض في الكارت، بالترتيب. كلها متقفولة فعلًا في البرنامج — مفيش حاجة معروضة
 * ومش متنفذة. النسخة التلقائية مش في PAID_FEATURES لأن قفلها isPaid() زي باقي المدفوع.
 */
const CARD_FEATURES: Array<{ title: string; sub: string }> = [
  FEATURE_LABELS.publicOrderLink,
  FEATURE_LABELS.multiUser,
  FEATURE_LABELS.advancedReports,
  FEATURE_LABELS.cheques,
  FEATURE_LABELS.voice,
  FEATURE_LABELS.noAds,
  {
    title: "النسخة الاحتياطية التلقائية",
    sub: "نسخة كل يوم لوحدها — على الموبايل وعلى درايف",
  },
];

/**
 * النسخة اللي على الجهاز: مجاني ولا مفعّلة، وإيه اللي فيها وإيه اللي مقفول.
 *
 * الميزات المدفوعة بتتعرض بالاسم وسبب القفل — مش بتتشال من الواجهة — لأن اللي مش شايفها مش هيعرف
 * إنها موجودة أصلًا. الكارت بيعرض الميزات اللي البرنامج بيمنعها فعلًا، وبالترتيب المتفق عليه.
 * «تعدد الشركات والفروع» مش في القائمة: مفيش حاجة في البرنامج بتقفله، فبيتباع على غير حقيقة.
 * الطباعة والنسخ اليدوي والمخزون وكل حاجة تانية مفتوحة في المجاني ومش مذكورة هنا خالص.
 *
 * مفيش سعر ولا عملة ولا «اشترك الآن»: التفعيل بكود زي ما هو.
 */
export function SubscriptionCard() {
  const [license, setLicense] = useState(() => activeLicense());
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const [request, setRequest] = useState<ActivationRequest | null>(null);
  const [sending, setSending] = useState(false);
  const { data: settings } = useQuery(settingsQuery());

  const activate = async () => {
    setBusy(true);
    setError(null);
    const result = await verifyCode(code);
    setBusy(false);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    saveLicense(result.license);
    setLicense(result.license);
    setOpen(false);
    setCode("");
    toast.success(
      t("اتفعّلت النسخة المدفوعة لحد {d}", { d: formatDateLong(result.license.expires) }),
    );
  };

  // البصمة بتتحسب أول ما الشاشة تفتح — سواء فتحت من زر «تفعيل» أو «تجديد».
  useEffect(() => {
    if (!open) return;
    void deviceFingerprint()
      .then(setDevice)
      .catch(() => setDevice(null));
    void myPendingRequest()
      .then(setRequest)
      .catch(() => setRequest(null));
  }, [open]);

  // «اطلب التفعيل»: بيبعت الشركة والموبايل والبصمة والوقت، والداتابيز بترجّع كود قصير بيتقري بالتليفون.
  const askForActivation = async () => {
    setSending(true);
    try {
      const sent = await sendActivationRequest({
        companyName: settings?.store_name || "",
        phone: settings?.phone || "",
      });
      setRequest(sent);
      toast.success(t("الطلب اتبعت — كود الطلب {c}", { c: sent.request_code }));
    } catch (e) {
      toast.error((e as Error)?.message || t("ماحصلش إرسال الطلب. اتأكد من النت وجرب تاني."));
    } finally {
      setSending(false);
    }
  };

  const left = license ? daysLeft(license) : 0;

  return (
    <>
      <div
        className={`rounded-xl border p-3 ${license ? "border-success/40 bg-success/5" : "border-border bg-card"}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-bold">
              {license ? (
                <BadgeCheck className="size-4 text-success" />
              ) : (
                <Sparkles className="size-4 text-primary" />
              )}
              {license ? t("النسخة المدفوعة") : t("النسخة المجانية")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {license
                ? t("مفعّلة لحد {d} — فاضل {n} يوم", {
                    d: formatDateLong(license.expires),
                    n: Math.max(0, left),
                  })
                : t(
                    "كل أساسيات الشغل مفتوحة: الفواتير والمرتجعات والمخزون والطباعة ونسخة احتياطية بضغطة وقوايم الأسعار.",
                  )}
            </p>
          </div>
          <Button size="sm" variant={license ? "outline" : "default"} onClick={() => setOpen(true)}>
            {license ? t("تجديد") : t("تفعيل")}
          </Button>
        </div>

        <div className="mt-3 space-y-1.5">
          {CARD_FEATURES.map((f) => (
            <div key={f.title} className="flex items-start gap-2 text-xs">
              <span
                className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full ${license ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}
              >
                {license ? <BadgeCheck className="size-3" /> : <Lock className="size-2.5" />}
              </span>
              <span className="min-w-0">
                <span className={license ? "font-semibold" : "font-semibold text-muted-foreground"}>
                  {t(f.title)}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {t(f.sub)}
                </span>
              </span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {license
            ? t("الإعلانات متشالة طالما التفعيل ساري.")
            : t("الميزات دي بتتفتح بكود تفعيل بعد الدفع، وباقي البرنامج شغال كامل.")}
        </p>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("تفعيل النسخة المدفوعة")}</DialogTitle>
            <DialogDescription>
              {t(
                "حوّل المبلغ (فودافون كاش أو إنستاباي) وابعتلنا رقم موبايلك، وهنبعتلك كود التفعيل. الكود بيشتغل على الجهاز ده أوفلاين.",
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-border bg-secondary p-2">
            <p className="text-[11px] font-bold">{t("بصمة الجهاز")}</p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <b dir="ltr" className="select-all font-mono text-sm">
                {device ?? "…"}
              </b>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("نسخ البصمة")}
                disabled={!device}
                onClick={() => {
                  if (!device) return;
                  void navigator.clipboard?.writeText(device);
                  toast.success(t("اتنسخت البصمة"));
                }}
              >
                <Copy className="size-4" />
              </Button>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {t(
                "ابعت البصمة دي مع رقم موبايلك عشان نطلعلك الكود. الكود بيشتغل على الجهاز ده بس، ولو عملت فورمات أو غيّرت الموبايل هتحتاج كود جديد.",
              )}
            </p>
          </div>

          <div className="rounded-lg border border-border p-2">
            <p className="text-[11px] font-bold">{t("اطلب التفعيل من هنا")}</p>
            {request ? (
              <>
                <div className="mt-1 flex items-center justify-between gap-2 rounded-md bg-secondary p-2">
                  <span className="text-[11px]">{t("كود الطلب")}</span>
                  <b dir="ltr" className="select-all font-mono text-base tracking-widest">
                    {request.request_code}
                  </b>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("نسخ كود الطلب")}
                    onClick={() => {
                      void navigator.clipboard?.writeText(request.request_code);
                      toast.success(t("اتنسخ كود الطلب"));
                    }}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {t(
                    "الطلب وصل. حوّل المبلغ وابعت كود الطلب ده مع اسم الشركة، وهنبعتلك كود التفعيل على نفس الرقم.",
                  )}
                </p>
              </>
            ) : (
              <>
                <Button size="sm" className="mt-1 w-full" disabled={sending} onClick={() => void askForActivation()}>
                  <Send className="size-4" />
                  {sending ? t("بيبعت…") : t("اطلب التفعيل")}
                </Button>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {t(
                    "الطلب بيبعت اسم الشركة ورقم موبايلك وبصمة الجهاز والوقت، وبيطلعلك كود قصير تقدر تقراه في التليفون.",
                  )}
                </p>
              </>
            )}
          </div>

          <div>
            <Label htmlFor="license-code" className="text-xs font-bold">
              {t("كود التفعيل")}
            </Label>
            <Input
              id="license-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="2010XXXXXXX.2027-01-01.XXXXXXXXXXXX"
              dir="ltr"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("الكود بيبدأ برقم موبايلك، وبعده تاريخ الانتهاء، وبعده حروف التوقيع.")}
            </p>
          </div>

          {error && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
              {error}
            </p>
          )}

          <Button disabled={busy} onClick={() => void activate()}>
            {busy ? t("بيتحقق…") : t("تفعيل")}
          </Button>

          {license && (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() => {
                clearLicense();
                setLicense(null);
                setOpen(false);
                toast.success(t("اتلغى التفعيل على الجهاز ده"));
              }}
            >
              {t("إلغاء التفعيل على الجهاز ده")}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
