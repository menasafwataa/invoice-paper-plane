import { useState } from "react";
import { Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";
import { firstNameOk, firstPhoneOk, saveFirstOpen, skipFirstOpen } from "@/lib/first-open";
import { saveIntake, sendIntake } from "@/lib/intake-send";
import { appVersion } from "@/lib/install-ping";

/**
 * **شاشة أول فتح** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦): الاسم ورقم التليفون، الاتنين إلزاميين.
 *
 * نفس شكل وسلوك شاشة الورشة: الزرار مقفول لحد ما الاتنين يبقوا صح، وتحته سطر بيقول **إيه الناقص**
 * بالظبط بدل زرار مقفول من غير سبب.
 *
 * **اللوكيشن والإرسال (٢٥ ديسمبر ٢٠٢٦):** الشاشة بقالها خانة لوكيشن (GPS أو عنوان مكتوب)،
 * والثلاثة بيتحفظوا على الجهاز، وبيتبعتوا لصاحب البرنامج في شيت «طلبات البرامج» —
 * الاسم والتليفون واللوكيشن واسم البرنامج ونسخته بس، ومفيش أي حاجة عن الشغل.
 */
export function FirstOpen({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [failed, setFailed] = useState(false);
  // اللوكيشن (مينا، ٢٥ ديسمبر ٢٠٢٦): من الجهاز، ولو الإذن اترفض أو الجهاز مش بيدّي مكان
  // بيكتب العنوان بإيده — واحد منهم إلزامي.
  const [address, setAddress] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lon: number; acc: number } | null>(null);
  const [locNote, setLocNote] = useState("");
  const okName = firstNameOk(name);
  const okPhone = firstPhoneOk(phone);
  const okLoc = !!coords || address.trim().length >= 3;
  const ready = okName && okPhone && okLoc;

  const askLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocNote(t("الجهاز مش بيدّي مكان. اكتب العنوان."));
      return;
    }
    setLocNote(t("بنجيب المكان…"));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy });
        setLocNote(t("تم تحديد المكان"));
      },
      () => {
        setCoords(null);
        setLocNote(t("مقدرناش نجيب المكان. اكتب العنوان."));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  };

  const submit = () => {
    if (!ready) return;
    const saved = saveFirstOpen(userId, name, phone);
    if (!saved) {
      setFailed(true);
      return;
    }
    // البيانات بتوصل لصاحب البرنامج في مكان واحد (شيت «طلبات البرامج»). بتتحفظ على الجهاز
    // الأول، فلو النت مقفول بتتبعت أول ما يرجع — والبرنامج بيفتح على طول في الحالتين.
    const payload = {
      name: String(name).trim(),
      phone: String(phone).trim(),
      lat: coords ? coords.lat : null,
      lon: coords ? coords.lon : null,
      acc: coords ? coords.acc : null,
      address: String(address).trim(),
      at: new Date().toISOString(),
    };
    if (saveIntake(payload)) void sendIntake(appVersion());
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
            />
          </label>
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("اللوكيشن")}
            <Button type="button" variant="outline" className="w-full" onClick={askLocation}>
              {t("حدد مكانك")}
            </Button>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={t("أو اكتب العنوان: الحي / المدينة")}
            />
            <span className="block min-h-[16px] text-[11px] text-muted-foreground">{locNote}</span>
          </label>
          {/* الزرار المقفول لازم يقول السبب: بنكتب اللي ناقص تحت الخانات على طول. */}
          <p className="min-h-[18px] text-xs font-semibold text-warning" role="status">
            {!okName ? t("اكتب الاسم (حرفين على الأقل)") : !okPhone ? t("اكتب رقم تليفون صحيح — ١١ رقم بيبدأوا ٠١") : !okLoc ? t("اكتب مكانك أو حدده من الزرار") : failed ? t("مش قادر أحفظ على الجهاز — جرّب تاني") : ""}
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
            {t("الاسم والتليفون واللوكيشن بيتحفظوا على الموبايل، وبيوصلوا لصاحب البرنامج في مكان واحد. مفيش أي حاجة عن شغلك بتتبعت.")}
          </p>
        </form>
      </div>
    </div>
  );
}
