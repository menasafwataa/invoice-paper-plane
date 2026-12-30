import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, MessageCircle, ShieldCheck } from "lucide-react";
import { openWhatsapp } from "@/lib/share";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * The privacy policy Google Play asks for: a public page, no login, on the app's own domain.
 *
 * It has to describe what this app really stores, not a generic policy: the account and its
 * company, the business data typed into it, receipt photos and the shop logo, the copy kept on
 * the phone so the app works with no connection, the ads planned for the Android build, and the
 * copy the user may keep in their own Google Drive.
 */
export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "سياسة الخصوصية — المندوب" },
      { name: "description", content: "ما يجمعه تطبيق المندوب من بيانات، وكيف يستخدمها ويحميها، وكيف تحذفها." },
      { property: "og:title", content: "سياسة الخصوصية — المندوب" },
      { property: "og:description", content: "ما يجمعه تطبيق المندوب من بيانات، وكيف يستخدمها ويحميها، وكيف تحذفها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Privacy,
});

/** Technical support WhatsApp (the app owner's number), the same one the support screen uses. */
const SUPPORT_WHATSAPP = "+201227525066";
const UPDATED = "ديسمبر 2026";

type Block = { h: string; items: string[] };

const SECTIONS: Block[] = [
  {
    h: "البيانات التي نجمعها",
    items: [
      "بيانات الحساب: البريد الإلكتروني، وكلمة المرور (تُحفظ مشفّرة ولا يمكن لأحد قراءتها)، واسم الشركة، واسمك، ودورك في الفريق (صاحب الحساب أو مدير أو مندوب). إذا انضممت إلى شركة، يظهر اسم الشركة ودورك لأعضاء الفريق.",
      "بيانات عملك التي تُدخلها بنفسك: العملاء والموردون (الاسم، الهاتف، العنوان، الرصيد الافتتاحي، حد الائتمان)، والأصناف والأسعار والكميات والمخازن، والفواتير وبنودها، وسندات القبض والدفع، والمصروفات، والزيارات، وعروض الأسعار، والعروض والخصومات، والأهداف والتنبيهات، وإعدادات المتجر (اسم المتجر، الهاتف، العنوان، الشعار، العملة، رمز القفل).",
      "الصور التي تختارها أنت: صور إيصالات المصروفات وشعار المتجر. لا يصل التطبيق إلى معرض صورك ولا إلى الكاميرا إلا عندما تختار تصوير إيصال أو مسح باركود.",
      "نسخة على جهازك: لحفظ قوائمك (الفواتير والعملاء والأصناف وغيرها) ليعمل التطبيق بدون إنترنت. تبقى على جهازك وتُحذف عند تسجيل الخروج أو مسح بيانات التطبيق.",
      "بيانات تقنية محدودة: وقت آخر تعديل، ورسالة الخطأ واسم الشاشة عند حدوث خطأ، لتصحيح المشكلة. لا تتضمن بيانات عملائك.",
    ],
  },
  {
    h: "ما لا نجمعه",
    items: [
      "لا نطلب موقعك الجغرافي، ولا جهات الاتصال، ولا الرسائل، ولا صوراً من معرضك غير التي تختارها بنفسك، ولا أي بيانات صحية أو مالية عنك خارج ما تُدخله في التطبيق.",
    ],
  },
  {
    h: "أذونات الجهاز",
    items: [
      "الكاميرا: لمسح باركود الأصناف وتصوير إيصال المصروف.",
      "البلوتوث: للطباعة على طابعة الفواتير الحرارية.",
      "كل إذن بيشتغل بس وقت ما تستخدمه، وتقدر ترفضه وتكمّل باقي البرنامج.",
    ],
  },
  {
    h: "كيف نستخدم البيانات",
    items: [
      "لتشغيل التطبيق وحساباته فقط: إصدار الفواتير، وأرصدة العملاء والموردين، والمخزون، والتقارير، والطباعة، والنسخ الاحتياطي الذي تطلبه.",
      "لا نبيع بياناتك، ولا نستخدمها في تسويق لغيرك، ولا نرسلها إلى جهة أخرى إلا كما هو موضح في هذه الصفحة.",
    ],
  },
  {
    h: "من يمكنه رؤية بياناتك",
    items: [
      "أنت، وأعضاء شركتك حسب دور كل واحد منهم (المندوب يرى فواتيره هو فقط).",
      "مزودو الخدمة الذين يعمل عليهم التطبيق: قاعدة البيانات والتخزين وتسجيل الدخول، واستضافة الموقع. يقدمون الخدمة التقنية فقط ولا يستخدمون بياناتك لأنفسهم.",
      "صور الإيصالات تُحفظ في مساحة خاصة، ويُفتح لها رابط مؤقت عند العرض فقط.",
      "شعار متجرك يُحفظ في مساحة عامة ليظهر على الفواتير والملفات التي تشاركها.",
      "قد نُفصح عن البيانات إذا طُلب ذلك رسمياً بموجب القانون.",
    ],
  },
  {
    /**
     * **النسخة الاحتياطية على درايف** (٣٠ ديسمبر ٢٠٢٦). الصفحة كانت بتتكلم عن الإعلانات بس، وماكانش
     * فيها ولا كلمة عن إن التطبيق بيرفع نسخة على Drive المستخدم — ومع صلاحية `drive.file` جوجل
     * بتطلب إن سياسة الخصوصية تشرح استخدام بيانات مستخدم جوجل. النص بيقول الحقيقة بالحرف: الملف
     * بيروح Drive بتاعه هو، والصلاحية ملفات البرنامج بس.
     */
    h: "النسخة الاحتياطية على Google Drive",
    items: [
      "لو ربطت حساب جوجل من شاشة النسخة الاحتياطية، البرنامج بيكتب ملف النسخة (عملاؤك، أصنافك، فواتيرك، سنداتك) في فولدر اسمه «Almandoub» جوّه Drive بتاعك، عشان تقدر ترجّعه لو التليفون ضاع. البرنامج بيستخدم صلاحية drive.file — يعني بيشوف ويعدّل الملفات اللي هو نفسه عملها بس، ومش بيقدر يفتح أي ملف تاني في حسابك، ومش بيبعت حاجة لسيرفر بتاعنا. تقدر تفصل الحساب في أي وقت من نفس الشاشة، والنسخة ساعتها بتفضل على تليفونك.",
    ],
  },
  {
    h: "الإعلانات",
    items: [
      "نسخة التطبيق اللي بتتحمّل من متجر Amazon Appstore مفيهاش أي إعلانات. النسخة اللي بتتحمّل مباشرة من صفحة الإصدارات على GitHub بتعرض إعلانات Google AdMob. قد تجمع Google معرّف الإعلانات في جهازك وبيانات استخدام لعرض إعلانات مناسبة. يمكنك التحكم في ذلك من إعدادات جهازك (إعدادات الإعلانات). سياسة خصوصية Google: policies.google.com/privacy",
      "لا تظهر الإعلانات أثناء إنشاء الفاتورة أو طباعتها، ومش بنبعت بيانات عملائك لأي سيرفر بتاعنا. النسخة الاحتياطية بتتكتب في Drive بتاعك انت بس، لو ربطته.",
    ],
  },
  {
    h: "الأمان",
    items: [
      "كل الاتصال بين التطبيق والخادم مشفّر (HTTPS).",
      "كلمات المرور مشفّرة ولا يمكن لأحد قراءتها، ولا نحن.",
      "كل شركة معزولة عن غيرها بقواعد صلاحيات صارمة في قاعدة البيانات، فلا يستطيع حساب قراءة بيانات شركة أخرى.",
      "رمز القفل داخل التطبيق يُحفظ مشفّراً على جهازك وحده.",
    ],
  },
  {
    h: "مدة الاحتفاظ",
    items: [
      "تبقى بياناتك محفوظة طوال وجود حسابك، لأن التطبيق يحتاجها لعرض فواتيرك وتقاريرك.",
      "النسخ الاحتياطية: نحتفظ بآخر عدد محدود منها ونحذف الأقدم تلقائياً.",
    ],
  },
  {
    h: "حذف بياناتك",
    items: [
      "من داخل التطبيق: الإعدادات ← الخصوصية وبياناتك ← «حذف بياناتي» يمسح كل الفواتير والعملاء والموردين والأصناف والسندات نهائياً.",
      "«حذف حسابي نهائياً» يمسح حسابك وبياناتك كلها.",
      "وتقدر تراسلنا على واتساب بالرقم اللي تحت تطلب الحذف، وهننفذه في خلال 30 يوم.",
    ],
  },
  {
    h: "الأطفال",
    items: ["التطبيق أداة عمل موجهة للبالغين، ولا يُقصد استخدامه من هم تحت 18 عاماً، ولا نجمع بيانات أطفال عن قصد."],
  },
  {
    h: "تغييرات على هذه السياسة",
    items: [
      "إذا تغيّرت السياسة نُحدّث تاريخ آخر تحديث أعلى الصفحة، ونُبلغك بالتغيير المهم داخل التطبيق.",
    ],
  },
];

function Privacy() {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      {/* **الصفحة كان ليها مدخل ومفيش خروج** (٢٣ ديسمبر ٢٠٢٦): اللي بيفتحها من لينك مش لاقي
          سهم رجوع ولا بار، والنص بيبدأ من نص الكارت. بار علوي بسهم رجوع + إنها الصفحة الرسمية. */}
      <div className="mb-3 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-1 text-sm font-bold text-primary">
          <ChevronRight className="size-4 ltr:rotate-180" /> {t("رجوع")}
        </Link>
        <span className="text-xs text-muted-foreground">{t("الصفحة الرسمية للبرنامج")}</span>
      </div>
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck className="size-5" />
          <h1 className="font-display text-xl font-extrabold">{t("سياسة الخصوصية — تطبيق المندوب")}</h1>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("آخر تحديث: {d}", { d: t(UPDATED) })}</p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {t("المندوب برنامج لإدارة مبيعات المندوبين: فواتير، وعملاء وموردون، ومخزون، ومصروفات، وتقارير. توضح هذه الصفحة ما نجمعه من بيانات، وكيف نستخدمه ونحميه، وكيف تحذفه. باستخدامك التطبيق فإنك توافق على ما هو مكتوب هنا.")}
        </p>
      </div>

      <div className="mt-4 space-y-3">
        {SECTIONS.map((s) => (
          <section key={s.h} className="rounded-xl border border-border bg-card p-4 shadow-card">
            <h2 className="font-bold text-foreground">{t(s.h)}</h2>
            {s.items.length === 1 ? (
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(s.items[0]!)}</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5">
                {s.items.map((line) => (
                  <li key={line} className="flex gap-2 text-sm leading-relaxed text-muted-foreground">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60" />
                    <span>{t(line)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <section className="rounded-xl border border-border bg-card p-4 shadow-card">
          <h2 className="font-bold text-foreground">{t("التواصل")}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {t("لأي سؤال عن الخصوصية أو لطلب حذف بياناتك، راسلنا على واتساب:")}
          </p>
          <p className="mt-1 text-sm font-bold" dir="ltr">
            {SUPPORT_WHATSAPP}
          </p>
          <Button
            variant="whatsapp"
            className="mt-3 w-full"
            onClick={() => openWhatsapp(t("مرحباً، عندي سؤال عن سياسة الخصوصية في تطبيق المندوب"), SUPPORT_WHATSAPP)}
          >
            <MessageCircle /> {t("تواصل واتساب")}
          </Button>
        </section>
      </div>

      <Link to="/" className="mt-6 block text-center text-sm font-semibold text-primary">
        {t("فتح التطبيق")}
      </Link>
    </div>
  );
}
