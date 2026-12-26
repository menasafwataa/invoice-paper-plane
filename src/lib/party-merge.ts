/**
 * **دمج مستندات الطرف مرة واحدة** (٢٧ ديسمبر ٢٠٢٦): شاشة الفاتورة كانت بتجمع ٤ مصادر (نسخة الجهاز،
 * قراءة الطرف من السيرفر، قايمة الشركة، الطابور) وبعدها تشيل التكرار بـ`findIndex` لكل عنصر —
 * O(n²) على قايمة ممكن تبقى آلاف. الدالة دي بتشيل التكرار بخريطة مرة واحدة، وبنفس القاعدة القديمة:
 * **أول ظهور هو اللي يفضل**، فالناتج بالحرف زي الأول.
 */
export function mergeById<T extends { id?: string | null }>(...lists: Array<readonly T[] | undefined | null>): T[] {
  const out = new Map<string, T>();
  for (const list of lists) {
    for (const row of list ?? []) {
      /**
       * **الصف اللي معرّفه فاضي بيفضل** (٢٧ ديسمبر ٢٠٢٦، اختبار الوالد): القديم كان بيقارن
       * `"" === ""` فكان بيحتفظ بأول صف بلا معرّف ويرمي اللي بعده. الحارس `if (!id) continue` كان
       * بيرميهم كلهم ⇒ مستند بلا معرّف كان هيختفي من رصيد الطرف. المفتاح هنا هو نفس مفتاح المقارنة
       * القديم بالحرف، والفاضي مفتاح زي أي مفتاح.
       */
      const id = String(row?.id ?? "");
      if (!out.has(id)) out.set(id, row);
    }
  }
  return [...out.values()];
}

/** الطريقة القديمة بالحرف — بتفضل هنا عشان الاختبار يقارن بيها، ومش بتستخدمها الشاشة. */
export function mergeByIdSlow<T extends { id?: string | null }>(...lists: Array<readonly T[] | undefined | null>): T[] {
  const all = lists.flatMap((l) => (l ?? []) as T[]);
  return all.filter((x, i) => all.findIndex((y) => String(y?.id ?? "") === String(x?.id ?? "")) === i);
}
