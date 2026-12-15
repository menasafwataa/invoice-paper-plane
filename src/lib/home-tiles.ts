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
export type TileState = { value: number | "—"; /** The list behind the figure is missing here. */ missing: boolean };

/**
 * هل قوايم الفواتير على الجهاز ناقصة؟
 *
 * قايمة فاضية مش صفر: أول ما يفتح البرنامج على جهاز جديد، الفواتير لسه ما نزلتش، فالمجموع بيطلع
 * صفر وده مش رقم حقيقي. الفرق بيتعرف من خطوة التنزيل: لو خطوة «كل الفواتير» خلصت والقايمة فاضية،
 * الشركة فعلاً مفيهاش فواتير والصفر صح. لو ما خلصتش والقايمة فاضية، الرقم «غير متاح».
 */
export function invoicesUnknown(input: { missing: boolean; count: number; stepDone: boolean }): boolean {
  if (input.missing) return true;
  return input.count === 0 && !input.stepDone;
}

export function salesTile(amount: number, invoicesMissing: boolean): TileState {
  return invoicesMissing ? { value: "—", missing: true } : { value: amount, missing: false };
}

export function balanceTile(net: number, partiesMissing: boolean): TileState {
  return partiesMissing ? { value: "—", missing: true } : { value: net, missing: false };
}

/** Whether anything on the home screen is missing from the device, and so worth a line. */
export function homeMissing(input: { invoicesMissing: boolean; partiesMissing: boolean }): boolean {
  return input.invoicesMissing || input.partiesMissing;
}
