import { createFileRoute, Link } from "@tanstack/react-router";
import { t } from "@/lib/i18n";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "سياسة الخصوصية — المندوب" },
      { name: "description", content: "كيف يتعامل تطبيق المندوب مع بياناتك." },
      { property: "og:title", content: "سياسة الخصوصية — المندوب" },
      { property: "og:description", content: "كيف يتعامل تطبيق المندوب مع بياناتك." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Privacy,
});

// TODO(owner): replace the contact e-mail and review the text with a lawyer before publishing on Google Play.
const CONTACT = "REPLACE-WITH-SUPPORT-EMAIL";

function Privacy() {
  const sections: Array<[string, string]> = [
    ["البيانات التي نحفظها", "بيانات حسابك (البريد الإلكتروني)، وبيانات شركتك وعملائك وموردينك وأصنافك وفواتيرك وسنداتك ومصروفاتك التي تُدخلها بنفسك. لا نطلب موقعك ولا جهات اتصالك ولا ملفاتك."],
    ["كيف نستخدمها", "لتشغيل التطبيق فقط: عرض فواتيرك وحساباتك وتقاريرك. لا نبيع بياناتك ولا نشاركها مع أحد لأغراض تسويقية."],
    ["مَن يرى بياناتك", "أنت فقط. كل حساب معزول عن غيره في قاعدة البيانات، ولا يستطيع مستخدم آخر قراءة أو تعديل بياناتك."],
    ["الإعلانات", "قد يعرض التطبيق إعلانات من Google AdMob في نسخة الأندرويد. تستخدم Google معرّف الإعلانات في جهازك لعرض إعلانات مناسبة، ويمكنك تعطيله من إعدادات هاتفك. لا تظهر الإعلانات أثناء إنشاء الفاتورة أو طباعتها."],
    ["التخزين على جهازك", "لتعمل الفواتير بدون إنترنت نحفظ نسخة من بياناتك على جهازك. تُحذف عند تسجيل الخروج ومسح بيانات التطبيق."],
    ["حذف بياناتك", "من الإعدادات > حذف بياناتي تُمسح كل فواتيرك وعملائك وأصنافك فوراً. لحذف الحساب نفسه راسلنا على البريد أدناه وسنحذفه خلال 30 يوماً."],
    ["التواصل", CONTACT],
  ];
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="font-display text-2xl font-extrabold">{t("سياسة الخصوصية")}</h1>
      <p className="mt-1 text-xs text-muted-foreground">{t("آخر تحديث: ديسمبر 2026")}</p>
      <div className="mt-5 space-y-4">
        {sections.map(([h, b]) => (
          <section key={h} className="rounded-xl border border-border bg-card p-4 shadow-card">
            <h2 className="font-bold">{t(h)}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground" dir={h === "التواصل" ? "ltr" : undefined}>{h === "التواصل" ? b : t(b)}</p>
          </section>
        ))}
      </div>
      <Link to="/" className="mt-6 block text-center text-sm font-semibold text-primary">{t("الرئيسية")}</Link>
    </div>
  );
}
