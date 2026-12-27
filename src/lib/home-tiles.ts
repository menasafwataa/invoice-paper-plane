/**
 * What each tile on the home screen shows, and why.
 *
 * The four figures are built from the documents on the device - the invoices for the day and the
 * month, the parties and their balances - so they are as available with no signal as with one. The
 * screen used to dash them out whenever a summary call had not answered, and the rep opened the app
 * to four dashes and a line saying the home numbers were not on the phone, on a phone that held
 * every invoice they were made of.
 *
 * A dash is honest in one case only: the list the figure is built from is not on the device at all.
 */
import { totalSideWord } from "./accounting";

export type TileState = { value: number | "—"; /** The list behind the figure is missing here. */ missing: boolean };

/**
 * أنواع الفواتير اللي كارت «بيع اليوم/الشهر» بيتحسب منها، واللي بيفتحها الكارت كمان.
 *
 * الكارت بيحسب **صافي بعد المرتجعات** (قرار مينا ١٣ ديسمبر)، فلو الليستة اللي بيفتحها ما فيهاش
 * مرتجع البيع، الشهر اللي فيه مرتجع بيقرا رقمين: الكارت أقل من الليستة. النوعين لازم يفضلوا واحد.
 */
export const HOME_SALE_TYPES = "cash_sale,credit_sale,sale_return";

/**
 * كارت الرصيد: الرقم موجب ومعاه كلمة الاتجاه، مش رقم بالسالب.
 *
 * «مستحقات العملاء −42,738.21» بيتقري كأنه مستحقات بالسالب؛ شاشة العملاء بتقول نفس الرقم
 * «علينا 42,738.21». رقم واحد في مكانين لازم يتقري بنفس الطريقة، فالكلمة هي اللي بتقول الاتجاه
 * والرقم بيفضل موجب. الصفر من غير كلمة، والناقص «—» من غير كلمة.
 */
export const COMPUTING_TEXT = "لسه بيتحسب";

/**
 * **«لسه بيتحسب» مش صفر** (٢٧ ديسمبر ٢٠٢٦، قياس البوابة: أول فتح بعد الاسترجاع، مستحقات العملاء
 * بتظهر **٠** لحد ما قاعدة الجهاز تتبني، وبعدها ٧٤٬٢١٠٫٠١). الصفر رقم كاذب: المستخدم يقراه رصيد
 * حقيقي. `computing` بتتقال لما الأرقام لسه ما اتحسبتش (مش ناقصة من الجهاز) — والتست بيفشل لو
 * كارت طبع ٠ في الحالة دي.
 */
export function balanceTileSide(
  net: number,
  missing: boolean,
  kind: "customer" | "supplier",
  computing = false,
): { value: number | "—" | typeof COMPUTING_TEXT; after: string } {
  if (computing) return { value: COMPUTING_TEXT, after: "" };
  if (missing) return { value: "—", after: "" };
  const v = Number(net) || 0;
  return { value: Math.abs(v), after: totalSideWord(v, kind) };
}

/**
 * هل قوايم الفواتير على الجهاز ناقصة؟
 *
 * قايمة فاضية مش صفر: أول ما يفتح البرنامج على جهاز جديد، الفواتير لسه ما نزلتش، فالمجموع بيطلع
 * صفر وده مش رقم حقيقي. الفرق بيتعرف من خطوة التنزيل: لو خطوة «كل الفواتير» خلصت والقايمة فاضية،
 * الشركة فعلاً مفيهاش فواتير والصفر صح. لو ما خلصتش والقايمة فاضية، الرقم «غير متاح».
 */
export function invoicesUnknown(input: { missing: boolean; count: number; stepDone: boolean; localOnly?: boolean }): boolean {
  /**
   * **صفر معلوم مش «مش عارف»** (٢٣ ديسمبر ٢٠٢٦، المراجع: «بيع اليوم» بيطلع «—» على جهاز جديد).
   *
   * في الوضع المحلي الجهاز هو المصدر: مفيش فاتورة على الجهاز يعني صفر، مش رقم ناقص. «—» كانت
   * بتظهر لمستخدم جديد بدل «٠ ج.م»، وهو بيقراها «البرنامج مش عارف» في حين إنه عارف.
   */
  if (input.localOnly) return false;
  if (input.missing) return true;
  return input.count === 0 && !input.stepDone;
}

export function salesTile(amount: number, invoicesMissing: boolean, computing = false): TileState {
  // **لسه بيتحسب مش صفر** (٢٧ ديسمبر ٢٠٢٦): قبل كده كانت الشرطة، والشرطة بتتقري صفر.
  if (computing) return { value: COMPUTING_TEXT as never, missing: false };
  return invoicesMissing ? { value: "—", missing: true } : { value: amount, missing: false };
}

export function balanceTile(net: number, partiesMissing: boolean): TileState {
  return partiesMissing ? { value: "—", missing: true } : { value: net, missing: false };
}

/** Whether anything on the home screen is missing from the device, and so worth a line. */
/**
 * **أرصدة الأطراف «مش معروفة» ولا صفر؟** (٢٥ ديسمبر ٢٥٢٦، مراجع vc311: شاشة العملاء ٠ والرئيسية «—»).
 *
 * الرئيسية كانت بتعتبر خريطة الأرصدة الناقصة (`balMap === null`) «مش معروفة» ودايمًا — والخريطة
 * بتبدأ `null` لحد ما تتولد. في الوضع المحلي الجهاز هو المصدر: مفيش أرصدة محسوبة يعني صفر، مش «—».
 * شاشة العملاء بقت ٠، والرئيسية لازم تقرا نفس الحكم.
 */
export function partiesUnknown(input: {
  customersMissing: boolean;
  suppliersMissing: boolean;
  balanceMapReady: boolean;
  localOnly?: boolean;
}): boolean {
  if (input.customersMissing || input.suppliersMissing) return true;
  if (input.balanceMapReady) return false;
  return !input.localOnly;
}

export function homeMissing(input: { invoicesMissing: boolean; partiesMissing: boolean }): boolean {
  return input.invoicesMissing || input.partiesMissing;
}
