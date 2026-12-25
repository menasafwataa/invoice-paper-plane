import { useState } from "react";
import { Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";
import { firstNameOk, firstPhoneOk, saveFirstOpen, skipFirstOpen } from "@/lib/first-open";

/**
 * **شاشة أول فتح** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦): الاسم ورقم التليفون، الاتنين إلزاميين.
 *
 * نفس شكل وسلوك شاشة الورشة: الزرار مقفول لحد ما الاتنين يبقوا صح، وتحته سطر بيقول **إيه الناقص**
 * بالظبط بدل زرار مقفول من غير سبب. والاتنين بيتحفظوا على الجهاز بس — السطر اللي تحت الشاشة بيقول
 * ده صريح، ومفيش أي طلب شبكة هنا.
 */
export function FirstOpen({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [failed, setFailed] = useState(false);
  const okName = firstNameOk(name);
  const okPhone = firstPhoneOk(phone);
  const ready = okName && okPhone;

  const submit = () => {
    if (!ready) return;
    const saved = saveFirstOpen(userId, name, phone);
    if (!saved) {
      setFailed(true);
      return;
    }
    setFailed(false);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center p-5">
        <div className="mb-4 text-center">
          <span className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Store className="size-7" />
          </span>
          <h1 className="text-lg font-bold">{t("أول فتح")}</h1>
          <p className="mx-auto mt-1 max-w-[22rem] text-sm text-muted-foreground">
            {t("اكتب اسمك ورقم تليفونك. بيطلعوا على الفواتير والسندات، ومش بيتكرروا كل مرة.")}
          </p>
        </div>

        <form
          className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("الاسم")}
            <Input
              autoFocus
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("اسمك أو اسم المحل")}
              // **الخانة الناقصة تتعلم** (٢٥ ديسمبر ٢٠٢٦): الرسالة كانت تقول «اكتب الاسم» من غير ما
              // تقول فين؛ بقى الخانة نفسها بإطار أحمر وبتاخد التركيز.
              aria-invalid={!okName}
              className={!okName ? "border-destructive ring-1 ring-destructive/40" : undefined}
            />
          </label>
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("رقم التليفون")}
            <Input
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="01xxxxxxxxx"
              aria-invalid={okName && !okPhone}
              className={okName && !okPhone ? "border-destructive ring-1 ring-destructive/40" : undefined}
            />
          </label>
          {/* الزرار المقفول لازم يقول السبب: بنكتب اللي ناقص تحت الخانات على طول. */}
          <p className="min-h-[18px] text-xs font-semibold text-warning" role="status">
            {!okName ? t("اكتب الاسم (حرفين على الأقل)") : !okPhone ? t("اكتب رقم تليفون صحيح — ١١ رقم بيبدأوا ٠١") : failed ? t("مش قادر أحفظ على الجهاز — جرّب تاني") : ""}
          </p>
          <Button type="submit" className="w-full" size="xl" disabled={!ready}>
            {t("حفظ ومتابعة")}
          </Button>
          {/* **مخرج دائم** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): البرنامج يفتح ويشتغل على طول. */}
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => {
              skipFirstOpen(userId);
              onDone();
            }}
          >
            {t("بعدين")}
          </Button>
          <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
            {t("الاسم والرقم بيتحفظوا على الموبايل بس، ومش بيتبعتوا لأي حاجة.")}
          </p>
        </form>
      </div>
    </div>
  );
}
