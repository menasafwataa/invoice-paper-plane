import { readSavedEntryNamed, writeOfflineEntryOnly } from "../offline-cache";
import { importNorm, importPhoneKey } from "../import-norm";
import type { SheetKind } from "./table";
import type { SheetValues } from "./plan";
import type { ImportOutcome } from "./run";

type LocalRow = Record<string, unknown> & { id: string };

const newLocalId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;

const phoneOf = (row: LocalRow) => importPhoneKey(typeof row["phone"] === "string" ? (row["phone"] as string) : null);
const codeOf = (row: LocalRow) => {
  const code = row["code"];
  return typeof code === "string" && code ? importNorm(code) : "";
};

export class ImportNotAppliedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportNotAppliedError";
  }
}

export async function applySheetImportLocally(
  userId: string,
  kind: SheetKind,
  rows: Array<{ row: number; values: SheetValues }>,
): Promise<ImportOutcome> {
  if (!userId) throw new ImportNotAppliedError("مفيش مستخدم مسجّل على الجهاز — الاستيراد ما اتنفذش");
  if (rows.length === 0) return { created: 0, updated: 0, rows: 0, dropped: [] };

  const entry = await readSavedEntryNamed<LocalRow[]>(userId, kind).catch(() => undefined);
  if (!entry || !Array.isArray(entry.data)) {
    throw new ImportNotAppliedError("القايمة لسه ما نزلتش على الجهاز — افتح الشاشة تاني وبعدها استورد");
  }

  const list: LocalRow[] = entry.data.map((r) => ({ ...r }));
  const byName = new Map<string, LocalRow>();
  const byPhone = new Map<string, LocalRow>();
  const byCode = new Map<string, LocalRow>();
  for (const r of list) {
    if (!r?.id) continue;
    byName.set(importNorm(String(r["name"] ?? "")), r);
    const p = phoneOf(r);
    if (p && !byPhone.has(p)) byPhone.set(p, r);
    const c = codeOf(r);
    if (c && !byCode.has(c)) byCode.set(c, r);
  }

  let created = 0;
  let updated = 0;
  const touched: string[] = [];

  for (const { values } of rows) {
    const v = values as unknown as Record<string, unknown>;
    const name = String(v["name"] ?? "").trim();
    if (!name) continue;
    const phone = importPhoneKey(typeof v["phone"] === "string" ? (v["phone"] as string) : null);
    const codeText = v["code"];
    const code = typeof codeText === "string" && codeText ? importNorm(codeText) : "";
    const match = byPhone.get(phone ?? "") ?? (code ? byCode.get(code) : undefined) ?? byName.get(importNorm(name));

    if (match) {
      for (const [key, value] of Object.entries(v)) {
        if (key === "id" || value === undefined) continue;
        match[key] = value;
      }
      match["name"] = name;
      updated++;
    } else {
      const row: LocalRow = { ...v, id: newLocalId(), name };
      list.push(row);
      byName.set(importNorm(name), row);
      if (phone) byPhone.set(phone, row);
      if (code) byCode.set(code, row);
      created++;
    }
    touched.push(importNorm(name));
  }

  await writeOfflineEntryOnly(userId, kind, {
    data: list,
    savedAt: Date.now(),
    queryKey: [kind],
  } as never);

  const after = await readSavedEntryNamed<LocalRow[]>(userId, kind).catch(() => undefined);
  const written = new Set((Array.isArray(after?.data) ? after!.data : []).map((r) => importNorm(String(r?.["name"] ?? ""))));
  const missing = touched.filter((n) => !written.has(n));
  if (missing.length > 0) {
    throw new ImportNotAppliedError(`الاستيراد ما اتطبقش: ${missing.length} صف مش موجود في القايمة بعد الكتابة`);
  }

  return { created, updated, rows: rows.length, dropped: [] };
}
