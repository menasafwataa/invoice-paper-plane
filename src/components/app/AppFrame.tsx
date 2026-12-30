/**
 * **إطار البرنامج وقت الانتظار** (٣٠ ديسمبر ٢٠٢٦).
 *
 * القياس على ٤٦٤: أول محتوى عند ١٬٠٤٤ مللي، والفراغ ٨٥١ مللي. وسببان من الثلاثة كانوا في إيدينا:
 *
 * · `PendingScreen` كانت بترجّع `null` بالتصميم (مينا طلب «صفر شاشات انتظار» بعد ما علقت عنده شاشة
 *   «لسه بنجهّز الشاشة…»). فطول `beforeLoad` المنطقة الفاضية فاضية فعلًا.
 * · `__root.tsx` كانت بترسم سبينر لوحده على خلفية فاضية لحد ما الترخيص يتقرا.
 *
 * الحل: الاتنين يرَسموا **شكل البرنامج** — هيدر، سطر بحث، صفوف رمادية — من غير أي كلمة انتظار ومن
 * غير أي زرار. ده مش «شاشة انتظار»: ده البرنامج نفسه قبل ما الأرقام توصل، وبيختفي أول ما المحتوى
 * الحقيقي يرسم. ومفيش هنا أي HTML ثابت بره React، فلو React ما ركبش مفيش حاجة بتدّعي إنها البرنامج
 * (اللي حصل في ٤٦٢ واتشال في ٤٦٣).
 */
export function AppFrame({ rows = 6 }: { rows?: number }) {
  return (
    <div className="min-h-dvh bg-background" aria-busy="true">
      <div className="mx-auto w-full max-w-lg px-4 pt-3">
        <div className="h-7 w-36 animate-pulse rounded-lg bg-muted" />
        <div className="mt-3 h-11 w-full animate-pulse rounded-xl bg-muted" />
        <div className="mt-3 space-y-2">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="h-16 w-full animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    </div>
  );
}
