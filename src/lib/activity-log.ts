import { readOfflineEntry, writeOfflineEntryOnly } from "./offline-cache";
import { storedUserId } from "./auth-session";
import type { ActivityEntry } from "./types";

/**
 * **سجل الحركة بيتكتب على الجهاز** (٢٣ ديسمبر ٢٠٢٦، ٣٠٨).
 *
 * `activity_log` جدول على السيرفر بيتكتب بـtrigger، والبرنامج بقى محلي: مفيش سيرفر يكتب، فالسجل
 * فاضل فاضي والشاشة تقول «مفيش حركة». السجل هنا بيتكتب من **نفس مكان الحفظ** (`writeOrQueue`)،
 * فالحركة اللي اتحفظت على الجهاز بتتسجل حتى من غير شبكة.
 *
 * القاعدة: السجل **ما بيفشّلش الحفظ أبدًا** — أي خطأ في الكتابة بيتبلع، والحركة تتحفظ عادي.
 */
const KEY = "activity";
const MAX = 200;

type Action = ActivityEntry["action"];

/** اسم الجدول اللي الشاشة بتفلتر بيه، والفعل، والاسم اللي المستخدم يقدر يقراه. */
export function describeWrite(op: string, args: unknown): { entity: string; action: Action; label: string | null } | null {
  const a = (args ?? {}) as Record<string, unknown>;
  const payload = (a["payload"] ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const label = text(a["number"]) ?? text(a["name"]) ?? text(payload["number"]) ?? text(payload["name"]) ?? null;
  const table = (name: string) => ({ entity: name, action: "create" as Action, label });
  switch (op) {
    case "invoice": return table("invoices");
    case "invoice_delete": return { entity: "invoices", action: "delete", label };
    case "payment": return table("payments");
    case "payment_update": return { entity: "payments", action: "update", label };
    case "payment_delete": return { entity: "payments", action: "delete", label };
    case "expense": return table("expenses");
    case "expense_update": return { entity: "expenses", action: "update", label };
    case "expense_delete": return { entity: "expenses", action: "delete", label };
    case "product": return table("products");
    case "party": return table(a["kind"] === "suppliers" ? "suppliers" : "customers");
    case "quotation": return table("quotations");
    case "order": return table("orders");
    case "transfer": return table("stock_transfers");
    case "stock_count": return table("stock_count");
    case "warehouse": return table("warehouses");
    default: return null;
  }
}

/**
 * **السجل بيتكتب بالدور** (٢٣ ديسمبر ٢٠٢٦): حفظين ورا بعض كانوا بيقروا نفس القايمة الفاضية ويكتبوا
 * كل واحد نسخته، فسطر يضيع. السلسلة دي بتخلّي كل كتابة تستنى اللي قبلها — والترتيب هو ترتيب الحفظ.
 */
let chain: Promise<void> = Promise.resolve();

/** سطر واحد في السجل — fire-and-forget، وبيتبلع أي خطأ. */
export function logActivity(op: string, args: unknown, note?: string | null): void {
  const described = describeWrite(op, args);
  if (!described) return;
  const uid = storedUserId();
  if (!uid) return;
  chain = chain.then(async () => {
    try {
      const rows = await readOfflineEntry<ActivityEntry[]>(KEY, uid).catch(() => undefined);
      const list = Array.isArray(rows) ? rows : [];
      const entry: ActivityEntry = {
        id: Date.now(),
        actor: uid,
        action: described.action,
        entity: described.entity,
        entity_label: described.label,
        note: note ?? null,
        created_at: new Date().toISOString(),
      };
      await writeOfflineEntryOnly(uid, KEY, { data: [entry, ...list].slice(0, MAX), savedAt: Date.now(), queryKey: ["activity_log"] } as never);
    } catch {
      /* السجل ما بيفشّلش الحفظ */
    }
  });
}
