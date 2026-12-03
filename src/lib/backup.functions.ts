import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DRIVE = "https://connector-gateway.lovable.dev/google_drive";
const TABLES = ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses"] as const;

function driveHeaders(extra?: Record<string, string>): Record<string, string> {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const driveKey = process.env["GOOGLE_DRIVE_API_KEY"];
  if (!lovableKey) throw new Error("LOVABLE_API_KEY is not configured");
  if (!driveKey) throw new Error("Google Drive is not connected");
  return { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": driveKey, ...extra };
}

async function driveFail(res: Response, what: string): Promise<never> {
  const body = await res.text();
  console.error(`Google Drive ${what} failed [${res.status}]: ${body}`);
  throw new Error(`Google Drive ${what} failed [${res.status}]: ${body.slice(0, 300)}`);
}

export const uploadBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const backup: Record<string, unknown> = {};
    for (const t of TABLES) {
      const rows: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from(t).select("*").order("id").range(from, from + 999);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        if ((data ?? []).length < 1000) break;
      }
      backup[t] = rows;
    }
    const { data: settings, error: sErr } = await supabase
      .from("app_settings")
      .select("store_name, phone, address, currency, whatsapp_country_code, pricing_mode, invoice_footer, rep_name, rep_phone")
      .maybeSingle();
    if (sErr) throw new Error(sErr.message);
    backup["app_settings"] = settings ? [settings] : [];
    backup["_meta"] = { exported_at: new Date().toISOString(), version: 2 };

    const json = JSON.stringify(backup);
    const fileName = `sales-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    const boundary = "backupBoundary" + Date.now();
    const metadata = JSON.stringify({
      name: fileName,
      parents: ["appDataFolder"],
      mimeType: "application/json",
      appProperties: { owner: userId },
    });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;

    const res = await fetch(`${DRIVE}/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime`, {
      method: "POST",
      headers: driveHeaders({ "Content-Type": `multipart/related; boundary=${boundary}` }),
      body,
    });
    if (!res.ok) await driveFail(res, "upload");
    const file = (await res.json()) as { id: string; name: string; size?: string; createdTime?: string };
    return { id: file.id, name: file.name, size: Number(file.size ?? json.length), createdTime: file.createdTime ?? new Date().toISOString() };
  });

export const listBackups = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const q = `appProperties has { key='owner' and value='${context.userId}' } and trashed = false`;
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      q,
      fields: "files(id,name,createdTime,size)",
      orderBy: "createdTime desc",
      pageSize: "30",
    });
    const res = await fetch(`${DRIVE}/drive/v3/files?${params}`, { headers: driveHeaders() });
    if (!res.ok) await driveFail(res, "list");
    const json = (await res.json()) as { files?: Array<{ id: string; name: string; createdTime: string; size?: string }> };
    return (json.files ?? []).map((f) => ({ id: f.id, name: f.name, createdTime: f.createdTime, size: Number(f.size ?? 0) }));
  });

async function loadBackupFile(fileId: string, userId: string): Promise<object> {
  // Only files this account uploaded can be restored
  const metaRes = await fetch(`${DRIVE}/drive/v3/files/${fileId}?fields=id,appProperties`, { headers: driveHeaders() });
  if (!metaRes.ok) await driveFail(metaRes, "lookup");
  const meta = (await metaRes.json()) as { appProperties?: Record<string, string> };
  if (meta.appProperties?.["owner"] !== userId) throw new Error("This backup belongs to another account");

  const res = await fetch(`${DRIVE}/drive/v3/files/${fileId}?alt=media`, { headers: driveHeaders() });
  if (!res.ok) await driveFail(res, "download");
  const parsed = (await res.json()) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid backup file");
  return parsed as object;
}

const fileIdInput = (input: unknown) => z.object({ fileId: z.string().regex(/^[\w-]{5,200}$/) }).parse(input);

/** Step one of a restore: what the backup holds against what is there now. Changes nothing. */
export const previewRestore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(fileIdInput)
  .handler(async ({ data, context }) => {
    const parsed = await loadBackupFile(data.fileId, context.userId);
    const rpc = context.supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
    const { data: preview, error } = await rpc("restore_backup_preview", { p_data: parsed });
    if (error) throw new Error(error.message ?? "preview failed");
    return preview as { incoming: Record<string, number>; current: Record<string, number> };
  });

/** Step two: the actual restore, run only after the preview was shown and confirmed. */
export const restoreBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(fileIdInput)
  .handler(async ({ data, context }) => {
    const parsed = await loadBackupFile(data.fileId, context.userId);
    const { data: restored, error } = await context.supabase.rpc("restore_backup", { p_data: parsed as never });
    if (error) throw new Error(error.message);
    return { restored: Number(restored ?? 0) };
  });
