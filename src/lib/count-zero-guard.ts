/**
 * **صفر على صنف كان فيه رصيد: اسأل قبل ما تكتب** (٢٧ ديسمبر ٢٠٢٦).
 *
 * مقيس من دامب مينا (٢٦ ديسمبر): ٣٥٣ صنف اتجردوا، و**٣ أصناف** اتكتب لهم صفر بعد جردة موجبة —
 * «غزل بنات ١٠ ج» ٥⇒٠ · «ملوخية بسمة» ٥⇒٠ · «كبده الشيف طبق» ٧⇒٠. الصفرين الأولين اتكتبوا في
 * **نفس الملّي‑ثانية** (دوسة اعتماد واحدة)، والتالت بعد الأولى بـ٥٨ ثانية (اعتماد تاني).
 *
 * الكتابة نفسها أمينة لللي في الخانة (`commit` في `inventory.tsx` بيرجع لو الخانة ما اتلمستش)،
 * فالصفر يعني إن حد كتبه — غالبًا اعتماد تاني على صنف اتعدّ خلاص. القاعدة: **رقم بيرجع لصفر
 * من غير سؤال = فلوس بتضيع في صمت**. الدالة دي بتطلع الأصناف اللي محتاجة سؤال، وبس.
 */
export interface ZeroCountWarning {
  id: string;
  name: string;
  /** الرصيد اللي كان على الجهاز قبل الجردة. */
  was: number;
}

/**
 * @param counted الأصناف اللي في الجردة (اللي رقمها اتغيّر عن المخزّن)
 * @param storedQty الرصيد المخزّن لكل صنف قبل الجردة
 */
export function zeroCountWarnings(
  counted: Array<{ id: string; name?: string | null; qty: number }>,
  storedQty: Map<string, number>,
): ZeroCountWarning[] {
  const out: ZeroCountWarning[] = [];
  for (const row of counted ?? []) {
    if (!row || !row.id) continue;
    if (Number(row.qty) !== 0) continue;
    const was = Number(storedQty.get(row.id) ?? 0);
    if (!Number.isFinite(was) || was <= 0) continue;
    out.push({ id: row.id, name: String(row.name ?? row.id), was });
  }
  return out;
}

/** نص السؤال: أسماء وأرقام، مش رسالة عامة. */
export function zeroCountQuestion(warnings: ZeroCountWarning[]): string {
  const names = warnings.slice(0, 3).map((w) => `${w.name} (كان ${w.was})`);
  const rest = warnings.length > 3 ? ` و${warnings.length - 3} صنف كمان` : "";
  return `هتكتب صفر على ${warnings.length} صنف كان فيهم رصيد: ${names.join(" · ")}${rest}. متأكد؟`;
}
