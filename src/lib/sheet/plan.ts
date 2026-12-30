import { parseNumber, round2 } from "../format";
import { importNorm, importPhoneKey } from "../import-norm";
import { cellText, labelFor, looksLikeTotals, type SheetKind, type SheetRow } from "./table";

/**
 * خطة الاستيراد: كل صف في الملف بيتحول لقرار — جديد، تحديث، أو متخطى بسببه —
 * قبل ما أي حاجة تتكتب. الشاشة بتعرض الخطة، والقاعدة بتنفذها كلها مرة واحدة.
 */

export interface PartyValues {
  name: string;
  phone?: string;
  code?: string;
  address?: string;
  opening_balance?: number;
  credit_limit?: number;
}

export interface ProductValues {
  name: string;
  code?: string;
  unit?: string;
  sale_price?: number;
  cost_price?: number;
  qty?: number;
  min_qty?: number;
  unit2_name?: string;
  unit2_factor?: number;
  unit2_price?: number;
  category?: string;
}

export type SheetValues = PartyValues | ProductValues;

export type RowAction = "create" | "update" | "skip" | "error";

export interface PlannedRow {
  rowNumber: number;
  action: RowAction;
  /** السبب في الصف اللي اتخطى أو اللي فيه مشكلة. */
  reason?: string;
  values: SheetValues | null;
  /** أسماء الحقول اللي هتتغير في صف موجود. */
  changes: string[];
  name: string;
}

export interface SheetPlan {
  kind: SheetKind;
  rows: PlannedRow[];
  stats: { total: number; create: number; update: number; skip: number; error: number };
  /** مشاكل بتمنع الاستيراد كله — فيها رقم الصف. */
  problems: string[];
  warnings: string[];
}

export interface ExistingRow {
  id: string;
  name: string;
  phone?: string | null;
  code?: string | null;
  address?: string | null;
  opening_balance?: number | null;
  credit_limit?: number | null;
  unit?: string | null;
  sale_price?: number | null;
  cost_price?: number | null;
  qty?: number | null;
  min_qty?: number | null;
  unit2_name?: string | null;
  unit2_factor?: number | null;
  unit2_price?: number | null;
  category_id?: string | null;
}

export interface PlanInput {
  kind: SheetKind;
  headers: string[];
  /** لكل عمود: مفتاح الحقل اللي بيمثله، أو null لو مش مستخدم. */
  mapping: Array<string | null>;
  rows: SheetRow[];
  existing: ExistingRow[];
  categories?: Array<{ id: string; name: string }>;
  /** المالك أو المدير: هو اللي بيحدد الرصيد الافتتاحي وحد الائتمان. */
  isAdmin: boolean;
}

/** أرقام الموبايل بتتقارن بآخر ٩ أرقام: 0101… و +20101… و 101… نفس الرقم. */
export function phoneKey(raw: string | null | undefined): string | null {
  // نفس `import_phone_key` في القاعدة بالحرف — التطبيع في مكان واحد.
  return importPhoneKey(raw);
}

const NUMERIC = /^[-+]?[\d٠-٩۰-۹\s.,٫٬]*$/;
const PHONE_OK = /^[+\d\s()\-./]{6,}$/;

interface Parsed {
  value?: number | undefined;
  bad?: string;
}

/**
 * رقم من الملف، مقرّب لعدد خانات **بيتناسب مع نوعه**.
 *
 * كان كله بيتقرّب قرشين (قاعدة الأسعار)، فالكمية ١٫٢٣٤ وحد الطلب ٠٫٠٠٥ كانوا يتحفظوا ١٫٢٣ و٠٫٠١
 * — استيراد بيغيّر أرقام الملف من غير ما يقول (١٨ ديسمبر ٢٠٢٦). الكميات ٤ خانات، والفلوس قرشين.
 */
const roundTo = (n: number, places: number) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

function num(raw: string, label: string, places = 2): Parsed {
  const text = cellText(raw);
  if (!text || text === "-" || text === "—") return { value: undefined };
  if (!NUMERIC.test(text)) return { bad: `${label} «${text}» مش رقم` };
  const v = roundTo(parseNumber(text), places);
  return { value: Number.isFinite(v) ? v : 0 };
}

/** خطة كاملة من الملف: كل صف بقراره، والمشاكل اللي بتمنع الكتابة. */
/**
 * **الموبايل اللي جاي من خلية رقمية فقد الصفر الأول**: Excel بيخزّن 01012345678 كرقم
 * 1012345678، فالرقم بيتحفظ من غير صفر ويبقى مش رقمه — المطابقة شغالة لكن الرقم المعروض
 * واللي بيتبعت عليه واتساب غلط (١٨ ديسمبر ٢٠٢٦). رقم محلي ١٠ خانات بيبدأ بـ1 يترجّعله صفره.
 */
export function keepLeadingZero(phone: string): string {
  const digits = String(phone ?? "").replace(/[^0-9]/g, "");
  return /^1\d{9}$/.test(digits) ? `0${digits}` : phone;
}

export function buildSheetPlan(input: PlanInput): SheetPlan {
  const { kind, headers, mapping, rows, existing, isAdmin } = input;
  const warnings: string[] = [];
  const problems: string[] = [];
  const planned: PlannedRow[] = [];

  const label = (key: string) => labelFor(kind, key);
  const has = (key: string) => mapping.includes(key);
  const columnOf = (key: string) => mapping.indexOf(key);
  const cellOf = (row: SheetRow, key: string) => {
    const idx = columnOf(key);
    return idx < 0 ? "" : cellText(row.cells[idx] ?? "");
  };

  if (!has("name")) problems.push("لازم تحدد عمود الاسم قبل الاستيراد.");
  if (!isAdmin && (has("opening_balance") || has("credit_limit"))) {
    warnings.push(
      "الرصيد الافتتاحي وحد الائتمان بيتسجلوا للمالك أو المدير بس — انت مش مدير، فهيتسجلوا صفر.",
    );
  }

  const byPhone = new Map<string, ExistingRow>();
  const byName = new Map<string, ExistingRow>();
  const byCode = new Map<string, ExistingRow>();
  for (const row of existing) {
    byName.set(importNorm(row.name), row);
    const p = phoneKey(row.phone);
    if (p && !byPhone.has(p)) byPhone.set(p, row);
    const c = row.code ? importNorm(row.code) : "";
    if (c && !byCode.has(c)) byCode.set(c, row);
  }

  const categoryNames = new Map<string, string>();
  for (const c of input.categories ?? []) categoryNames.set(c.id, c.name);

  const seenPhones = new Map<string, number>();
  const seenNames = new Map<string, number>();

  let create = 0;
  let update = 0;
  let skip = 0;
  let error = 0;

  for (const row of rows) {
    const name = cellOf(row, "name");
    const values: Record<string, unknown> = { name };
    let changes: string[] = [];

    if (!name) {
      planned.push({
        rowNumber: row.rowNumber,
        action: "skip",
        reason: "من غير اسم",
        values: null,
        changes: [],
        name: "",
      });
      skip++;
      continue;
    }
    if (looksLikeTotals(name)) {
      planned.push({
        rowNumber: row.rowNumber,
        action: "skip",
        reason: "صف إجمالي — مش عميل ولا صنف",
        values: null,
        changes: [],
        name,
      });
      skip++;
      continue;
    }
    if (name.length > 200) {
      const why = "الاسم أطول من 200 حرف";
      planned.push({ rowNumber: row.rowNumber, action: "error", reason: why, values: null, changes: [], name: name.slice(0, 40) });
      problems.push(`صف ${row.rowNumber}: ${why}`);
      error++;
      continue;
    }

    const bad: string[] = [];
    if (kind === "products") {
      // [العمود، التصحيح، عدد الخانات] — الفلوس قرشين، والكميات ٤.
      const numericFields: Array<[string, (v: number) => number, number]> = [
        ["sale_price", (v) => Math.max(v, 0), 2],
        ["cost_price", (v) => Math.max(v, 0), 2],
        ["qty", (v) => v, 4],
        ["min_qty", (v) => Math.max(v, 0), 4],
        ["unit2_factor", (v) => v, 4],
        ["unit2_price", (v) => Math.max(v, 0), 2],
      ];
      for (const [key, fix, places] of numericFields) {
        if (!has(key)) continue;
        const p = num(cellOf(row, key), label(key), places);
        if (p.bad) bad.push(p.bad);
        // **الكمية السالبة مش كمية**: كانت بتدخل زي ما هي (qty: -5) والمخزون يقل بدل ما يزيد
        // (١٨ ديسمبر ٢٠٢٦). الصف بيتعلّم خطأ عشان يتصلح في الملف، مش يتصلّح بالسكوت.
        else if (key === "qty" && typeof p.value === "number" && p.value < 0) bad.push(`الكمية «${p.value}» سالبة — اكتبها بالموجب أو صفر`);
        else if (p.value !== undefined) values[key] = fix(p.value);
      }
      for (const key of ["code", "unit", "unit2_name", "category"]) {
        if (!has(key)) continue;
        const v = cellOf(row, key);
        if (v) values[key] = v;
      }
      const factor = values["unit2_factor"];
      if (typeof factor === "number" && factor <= 0) delete values["unit2_factor"];
    } else {
      const p = num(cellOf(row, "opening_balance"), label("opening_balance"));
      if (p.bad) bad.push(p.bad);
      else if (p.value !== undefined && isAdmin) values["opening_balance"] = p.value;

      const cl = num(cellOf(row, "credit_limit"), label("credit_limit"));
      if (cl.bad) bad.push(cl.bad);
      else if (cl.value !== undefined && isAdmin && kind === "customers") {
        values["credit_limit"] = Math.max(cl.value, 0);
      }

      for (const key of ["code", "address"]) {
        if (!has(key)) continue;
        const v = cellOf(row, key);
        if (v) values[key] = v;
      }
      const phoneCell = cellOf(row, "phone");
      if (phoneCell) {
        if (!PHONE_OK.test(phoneCell)) bad.push(`الموبايل «${phoneCell}» فيه حروف`);
        else values["phone"] = keepLeadingZero(phoneCell);
      }
    }

    if (bad.length > 0) {
      const why = bad.join(" — ");
      planned.push({ rowNumber: row.rowNumber, action: "error", reason: why, values: null, changes: [], name });
      problems.push(`صف ${row.rowNumber} (${name}): ${why}`);
      error++;
      continue;
    }

    // تكرار جوه الملف نفسه: الأول هو اللي بيتسجل.
    const phone = typeof values["phone"] === "string" ? phoneKey(values["phone"] as string) : null;
    const nameKey = importNorm(name);
    const earlier = phone ? seenPhones.get(phone) : seenNames.get(nameKey);
    if (earlier) {
      planned.push({
        rowNumber: row.rowNumber,
        action: "skip",
        reason: `مكرر مع صف ${earlier} في نفس الملف`,
        values: null,
        changes: [],
        name,
      });
      skip++;
      continue;
    }
    if (phone) seenPhones.set(phone, row.rowNumber);
    seenNames.set(nameKey, row.rowNumber);

    // **مطابقة الموجود — قواعد مينا (١٨ ديسمبر ٢٠٢٦)**:
    // • الصنف بالاسم بس. الكود ما يغيّرش اسم صنف موجود: صف اسمه «سكر ناعم» وكوده ١٠٠١ والصنف ١٠٠١
    //   اسمه «شاي العروسة» → الصف يترفض بسببه، مش يتكتب الاسم والوحدة والسعر على صنف تاني.
    // • العميل/المورد: الاسم **والموبايل** لازم يتطابقوا. اسم واحد بموبايلين = صفين منفصلين،
    //   والموبايل ما بيتغيّرش على طرف موجود أبدًا. اسم موجود بموبايل وصف من غير موبايل =
    //   «حدد الموبايل» ويتخطى.
    const codeKey = typeof values["code"] === "string" ? importNorm(values["code"] as string) : "";
    let match: ExistingRow | undefined;
    let blocked: string | null = null;
    if (kind === "products") {
      match = byName.get(nameKey);
      if (!match && codeKey) {
        const codeHit = byCode.get(codeKey);
        if (codeHit) blocked = `الكود «${String(values["code"])}» مسجل لصنف تاني («${codeHit.name}») — مش هيتغير اسم صنف موجود`;
      }
    } else {
      const byPhoneHit = phone ? byPhone.get(phone) : undefined;
      const byNameHit = byName.get(nameKey);
      if (byPhoneHit && importNorm(byPhoneHit.name) !== nameKey) {
        blocked = `الموبايل «${String(values["phone"] ?? "")}» مسجل باسم تاني («${byPhoneHit.name}»)`;
      } else if (phone) {
        // موبايل مطابق = نفس الطرف. والاسم اللي مالوش موبايل على البرنامج بيتطابق بالاسم.
        match = byPhoneHit ?? (byNameHit && !byNameHit.phone ? byNameHit : undefined);
      } else if (byNameHit?.phone) {
        blocked = `«${name}» موجود بموبايل — حدد الموبايل في الصف عشان يتعرف عليه`;
      } else {
        match = byNameHit;
      }
    }
    if (blocked) {
      planned.push({ rowNumber: row.rowNumber, action: "error", reason: blocked, values: null, changes: [], name });
      problems.push(`صف ${row.rowNumber} (${name}): ${blocked}`);
      error++;
      continue;
    }

    if (!match) {
      planned.push({ rowNumber: row.rowNumber, action: "create", values: values as unknown as SheetValues, changes: [], name });
      create++;
      continue;
    }

    /**
     * **الكمية بتتشال قبل حساب «هيتغيّر إيه»** (٣٠ ديسمبر ٢٠٢٦): الشاشة كانت بتحسب التغييرات و`s qty`
     * لسه جوه القيم، فصف الملف اللي فرقه الوحيد الكمية كان يطلع «هيتحدّث» ومكتوب فيه «الكمية» —
     * والكتابة بتشيل الكمية بعدين، فما بيتغيّرش أي حاجة. معاينة بتقول حاجة والكتابة بتعمل غيرها.
     * الرصيد بيتغيّر من الجرد أو حركة مخزون، والملف بياخده للأصناف الجديدة بس.
     */
    if (kind === "products") delete values["qty"];
    changes = [];
    for (const key of Object.keys(values)) {
      if (key === "name") continue;
      const next = values[key];
      if (next === undefined) continue;
      if (key === "phone") {
        if (phoneKey(String(next)) !== phoneKey(match.phone ?? "")) changes.push(label(key));
        continue;
      }
      if (key === "category") {
        const currentName = match.category_id ? (categoryNames.get(match.category_id) ?? "") : "";
        if (importNorm(currentName) !== importNorm(String(next))) changes.push(label(key));
        continue;
      }
      const current = match[key as keyof ExistingRow];
      if (typeof next === "number") {
        if (round2(Number(current) || 0) !== round2(next)) changes.push(label(key));
      } else if (String(current ?? "").trim() !== String(next).trim()) {
        changes.push(label(key));
      }
    }
    if (importNorm(match.name) !== nameKey) changes.unshift(label("name"));

    if (changes.length === 0) {
      planned.push({
        rowNumber: row.rowNumber,
        action: "skip",
        reason: "موجود بالفعل بنفس البيانات",
        values: null,
        changes: [],
        name,
      });
      skip++;
      continue;
    }
    // **المندوب ما يقدرش يعدّل صنف موجود** (RLS `products update` للمالك/المدير)، والسيرفر بيرفض
    // **الملف كله** لو فيه صف تعديل واحد — فالصنف الجديد كمان ما بيتسجلش. الخطة كانت تعدّه
    // «هيتحدّث» والمطابقة تقول سليمة (١٨ ديسمبر ٢٠٢٦). بقى صف خطأ برقمه وسببه.
    if (!isAdmin && kind === "products") {
      problems.push(`صف ${row.rowNumber}: «${name}» موجود بالفعل — تعديل الأصناف للمالك أو المدير بس.`);
      error++;
      continue;
    }
    planned.push({ rowNumber: row.rowNumber, action: "update", values: values as unknown as SheetValues, changes, name });
    update++;
  }

  if (kind === "products" && has("qty") && (update > 0 || skip > 0)) {
    warnings.push(
      "عمود «الكمية» ما بيتحدّثش على صنف موجود — الرصيد بيتغيّر من الجرد أو حركة مخزون. الأصناف الجديدة بس هي اللي بتاخده من الملف.",
    );
  }
  if (headers.length === 0) problems.push("الملف مفيهوش عناوين أعمدة.");
  if (rows.length === 0) problems.push("مفيش صفوف بيانات تحت العناوين.");
  if (error > 0) {
    problems.push(
      `${error} صف فيهم مشاكل — صلّحهم في الملف أو غيّر الأعمدة، ومفيش حاجة هتتسجل غير لما كل الصفوف تبقى سليمة.`,
    );
  }

  return {
    kind,
    rows: planned,
    stats: { total: rows.length, create, update, skip, error },
    problems,
    warnings,
  };
}

/** الصفوف اللي هتتبعت للقاعدة: الجديد والتحديث بس، وكل واحد برقمه. */
export function rowsToWrite(plan: SheetPlan): Array<{ row: number; values: SheetValues }> {
  return plan.rows
    .filter((r) => (r.action === "create" || r.action === "update") && r.values)
    .map((r) => ({ row: r.rowNumber, values: r.values as SheetValues }));
}
