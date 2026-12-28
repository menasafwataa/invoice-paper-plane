/**
 * **المرحلة ٣: القراءة من المخزن** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الملف ده **مش موصّل بأي شاشة** لحد ما `parityReport().missing` يبقى صفر على جهاز فيه بيانات حقيقية.
 * لما يتوصل، الشاشة اللي بتقرا `readOfflineEntry("invoices")` هتاخد نفس الشكل من هنا — صفوف مركّبة
 * من صف واحد لكل معرّف.
 *
 * الترتيب اللي بيتفرض: **القديم هو المصدر** لحد ما التماثل يتحقق، وبعدها بيتقلب.
 */
import { all, idsOf } from "./records";
import { entityOfEntry } from "./mirror";

/** صفوف كيان كامل من المخزن. */
export async function readEntity<T = unknown>(entity: string): Promise<T[]> {
  return all<T>(entity);
}

/** معرّفات كيان — للعدّاد اللي مش محتاج صفوف. */
export async function readEntityIds(entity: string): Promise<string[]> {
  return idsOf(entity);
}

/**
 * نفس شكل `readOfflineEntry`: الاسم القديم بيتحوّل لكيان، والصفوف بترجع بنفس ترتيب المعرّفات.
 * `undefined` لو الاسم مش من الجداول المهاجرة — وده اللي بيخلي المنادي يرجع للقديم بلا شك.
 */
export async function readEntryFromStore<T = unknown>(name: string): Promise<T[] | undefined> {
  const entity = entityOfEntry(name);
  if (!entity) return undefined;
  const rows = await all<T>(entity);
  return rows.length > 0 ? rows : undefined;
}

/**
 * **قراءة مزدوجة للمرحلة ٣**: بترجّع من المخزن لو فيه صفوف، وإلا من القديم.
 * الافتراضي في التطبيق **لسه القديم** (`readOfflineEntry`) — الدالة دي بتتنادى بس لما الحارس يتفتح.
 */
export async function readDual<T>(
  name: string,
  fromLegacy: () => Promise<T | undefined>,
  storeFirst = false,
): Promise<T | undefined> {
  if (storeFirst) {
    const fromStore = await readEntryFromStore<T>(name).catch(() => undefined);
    if (fromStore !== undefined) return fromStore as unknown as T;
  }
  return fromLegacy();
}
