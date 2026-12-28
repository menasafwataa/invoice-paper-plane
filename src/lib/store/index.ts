/**
 * واجهة المخزن الواحد — الشاشات بتستورد من هنا وبس.
 *
 * `put`/`remove` صف واحد. `all`/`idsOf`/`count` للقراءة. `importRows` للاستيراد بمفتاح.
 * مفيش «اكتب القايمة» عن قصد.
 */
export { put, patch, get, remove, all, idsOf, count } from "./records";
export { importRows, importCapability } from "./bulk";
export type { ImportCapability, ImportReport } from "./bulk";
export { migrateOnce } from "./migrate";
export { mirrorEntry, mirrorRemove, entityOfEntry } from "./mirror";
export { parityReport } from "./parity";
export { readEntity, readEntityIds, readEntryFromStore, readDual } from "./read";
export type { ParityRow } from "./parity";
export type { MigrateReport } from "./migrate";
export type { StoredRecord } from "./records";
