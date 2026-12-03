import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DRIVE = "https://connector-gateway.lovable.dev/google_drive";
const BUCKET = "backups";
/** Copies kept per user; older ones are removed after each upload. */
const KEEP = 15;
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
    const fileName = `sales-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`;
    const bytes = await gzip(json);
    // The copy lives in the user's own folder of a private bucket; the database's storage rules
    // let a user read and write only that folder, so one account can never see another's backup.
    const path = `${userId}/${fileName}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: "application/gzip", upsert: false });
    if (upErr) throw new Error(upErr.message);
    // Keep the newest copies only, so a daily auto-backup does not fill the storage.
    const { data: all } = await supabase.storage.from(BUCKET).list(userId, { limit: 200, sortBy: { column: "name", order: "desc" } });
    const old = (all ?? []).map((f) => f.name).filter((n) => n.startsWith("sales-backup-")).slice(KEEP);
    if (old.length) await supabase.storage.from(BUCKET).remove(old.map((n) => `${userId}/${n}`));
    return { id: fileName, name: fileName, size: bytes.length, createdTime: new Date().toISOString() };
  });

export const listBackups = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase.storage.from(BUCKET).list(context.userId, { limit: 200, sortBy: { column: "name", order: "desc" } });
    if (error) throw new Error(error.message);
    const own = (data ?? [])
      .filter((f) => f.name.startsWith("sales-backup-"))
      .map((f) => ({ id: f.name, name: f.name, createdTime: f.created_at ?? f.updated_at ?? new Date(0).toISOString(), size: Number((f.metadata as { size?: number } | null)?.size ?? 0) }));
    // Copies made before backups moved here are still in the shared Drive: list this user's own,
    // so an old copy can still be restored. A Drive that is not reachable simply adds nothing.
    let legacy: Array<{ id: string; name: string; createdTime: string; size: number }> = [];
    try {
      const params = new URLSearchParams({
        spaces: "appDataFolder",
        q: `appProperties has { key='owner' and value='${context.userId}' } and trashed = false`,
        fields: "files(id,name,createdTime,size)",
        orderBy: "createdTime desc",
        pageSize: "30",
      });
      const res = await fetch(`${DRIVE}/drive/v3/files?${params}`, { headers: driveHeaders() });
      if (res.ok) {
        const json = (await res.json()) as { files?: Array<{ id: string; name: string; createdTime: string; size?: string }> };
        legacy = (json.files ?? []).map((f) => ({ id: `drive:${f.id}`, name: f.name, createdTime: f.createdTime, size: Number(f.size ?? 0) }));
      }
    } catch {
      legacy = [];
    }
    return [...own, ...legacy].sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  });

async function loadBackupFile(fileId: string, userId: string, supabase: { storage: { from: (b: string) => { download: (p: string) => Promise<{ data: Blob | null; error: { message: string } | null }> } } }): Promise<object> {
  if (fileId.startsWith("drive:")) return loadDriveBackup(fileId.slice(6), userId);
  // Only a file in this user's own folder can be read (the path is built here, and the storage rules check it too).
  const { data, error } = await supabase.storage.from(BUCKET).download(`${userId}/${fileId}`);
  if (error || !data) throw new Error(error?.message ?? "Backup not found");
  const parsed = JSON.parse(await gunzip(new Uint8Array(await data.arrayBuffer()))) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid backup file");
  return parsed as object;
}

async function loadDriveBackup(fileId: string, userId: string): Promise<object> {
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

const fileIdInput = (input: unknown) => z.object({ fileId: z.string().regex(/^(drive:[\w-]{5,200}|sales-backup-[\w.-]{5,120}\.json\.gz)$/) }).parse(input);

/** Step one of a restore: what the backup holds against what is there now. Changes nothing. */
export const previewRestore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(fileIdInput)
  .handler(async ({ data, context }) => {
    const parsed = await loadBackupFile(data.fileId, context.userId, context.supabase);
    // Called as a method of the client: a detached `rpc` loses its `this` and fails unsent.
    const client = context.supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };
    const { data: preview, error } = await client.rpc("restore_backup_preview", { p_data: parsed });
    if (error) throw new Error(error.message ?? "preview failed");
    return preview as { incoming: Record<string, number>; current: Record<string, number> };
  });

/** Step two: the actual restore, run only after the preview was shown and confirmed. */
export const restoreBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(fileIdInput)
  .handler(async ({ data, context }) => {
    const parsed = await loadBackupFile(data.fileId, context.userId, context.supabase);
    const { data: restored, error } = await context.supabase.rpc("restore_backup", { p_data: parsed as never });
    if (error) throw new Error(error.message);
    return { restored: Number(restored ?? 0) };
  });

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}
