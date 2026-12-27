import { t } from "@/lib/i18n";

/**
 * قيمة «اللغة» في الإعدادات.
 *
 * كانت سطر ثابت (`{l.name}`) مش خارج على الترجمة، فلو المستخدم غيّر لغة البرنامج القسم ده يفضل
 * عربي — وهو القسم الوحيد اللي بيتكلم عن اللغة نفسها، يعني أوضح حاجة إنه يتبع اللغة الحالية
 * (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «قسم اللغة نص ثابت مش بيتغيّر مع تغيير اللغة»).
 *
 * الاسم بيتترجم بـ`t` زي أي نص تاني، وكل لغة بتتكتب بلغتها (`lang`/`dir`)، فالاسم بيفضل مقروء حتى
 * لو الترجمة ناقصة.
 */
export interface LanguageChoice {
  code: string;
  name: string;
  dir: "rtl" | "ltr";
}

export function LanguageValue({ languages }: { languages: ReadonlyArray<LanguageChoice> }) {
  if (languages.length === 0) return null;
  return (
    <p
      className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
      data-testid="settings-language-value"
    >
      {languages.map((l, i) => (
        <span key={l.code}>
          {i > 0 ? " · " : null}
          <span lang={l.code} dir={l.dir}>
            {t(l.name)}
          </span>
        </span>
      ))}
    </p>
  );
}
