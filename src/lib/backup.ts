import { supabase } from "@/integrations/supabase/client";
import { listLegacyBackups, loadLegacyBackup } from "@/lib/backup.functions";

/**
 * Backup and restore run in the app itself, on the Supabase client it already has, so the same code
 * works in the browser and inside the Android app (which has no hosted server to call). Only the
 * old Google Drive copies still need the server, because their keys live there.
 */
const BUCKET = "backups";
/** Copies kept per user; older ones are removed after each upload. */
const KEEP = 15;
const TABLES = ["products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses"] as const;

export interface BackupFile { id: string; name: string; createdTime: string; size: number }

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (error || !id) throw new Error("Not signed in");
  return id;
}

export async function uploadBackup(): Promise<BackupFile> {
  const userId = await currentUserId();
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

  const fileName = `sales-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`;
  const bytes = await gzip(JSON.stringify(backup));
  // The copy lives in the user's own folder of a private bucket; the database's storage rules let a
  // user read and write only that folder, so one account can never see another's backup.
  const { error: upErr } = await supabase.storage.from(BUCKET).upload(`${userId}/${fileName}`, bytes, { contentType: "application/gzip", upsert: false });
  if (upErr) throw new Error(upErr.message);
  // Keep the newest copies only, so a daily auto-backup does not fill the storage.
  const { data: all } = await supabase.storage.from(BUCKET).list(userId, { limit: 200, sortBy: { column: "name", order: "desc" } });
  const old = (all ?? []).map((f) => f.name).filter((n) => n.startsWith("sales-backup-")).slice(KEEP);
  if (old.length) await supabase.storage.from(BUCKET).remove(old.map((n) => `${userId}/${n}`));
  return { id: fileName, name: fileName, size: bytes.length, createdTime: new Date().toISOString() };
}

export async function listBackups(): Promise<BackupFile[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase.storage.from(BUCKET).list(userId, { limit: 200, sortBy: { column: "name", order: "desc" } });
  if (error) throw new Error(error.message);
  const own: BackupFile[] = (data ?? [])
    .filter((f) => f.name.startsWith("sales-backup-"))
    .map((f) => ({ id: f.name, name: f.name, createdTime: f.created_at ?? f.updated_at ?? new Date(0).toISOString(), size: Number((f.metadata as { size?: number } | null)?.size ?? 0) }));
  // Copies made before backups moved here are still in the shared Drive. Only the hosted site can
  // reach it; where it cannot (the Android app), this simply adds nothing.
  let legacy: BackupFile[] = [];
  try {
    const res = await listLegacyBackups();
    if (Array.isArray(res)) legacy = res;
  } catch {
    legacy = [];
  }
  return [...own, ...legacy].sort((a, b) => b.createdTime.localeCompare(a.createdTime));
}

const FILE_ID = /^(drive:[\w-]{5,200}|sales-backup-[\w.-]{5,120}\.json\.gz)$/;

async function loadBackupFile(fileId: string): Promise<object> {
  if (!FILE_ID.test(fileId)) throw new Error("Invalid backup id");
  if (fileId.startsWith("drive:")) return JSON.parse(await loadLegacyBackup({ data: { fileId } })) as object;
  const userId = await currentUserId();
  // Only a file in this user's own folder can be read (the path is built here, and the storage rules check it too).
  const { data, error } = await supabase.storage.from(BUCKET).download(`${userId}/${fileId}`);
  if (error || !data) throw new Error(error?.message ?? "Backup not found");
  const parsed = JSON.parse(await gunzip(new Uint8Array(await data.arrayBuffer()))) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid backup file");
  return parsed as object;
}

type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };

/** Step one of a restore: what the backup holds against what is there now. Changes nothing. */
export async function previewRestore({ data }: { data: { fileId: string } }) {
  const parsed = await loadBackupFile(data.fileId);
  // Called as a method of the client: a detached `rpc` loses its `this` and fails unsent.
  const { data: preview, error } = await (supabase as unknown as RpcClient).rpc("restore_backup_preview", { p_data: parsed });
  if (error) throw new Error(error.message ?? "preview failed");
  return preview as { incoming: Record<string, number>; current: Record<string, number> };
}

/** Step two: the actual restore, run only after the preview was shown and confirmed. */
export async function restoreBackup({ data }: { data: { fileId: string } }) {
  const parsed = await loadBackupFile(data.fileId);
  const { data: restored, error } = await (supabase as unknown as RpcClient).rpc("restore_backup", { p_data: parsed });
  if (error) throw new Error(error.message ?? "restore failed");
  return { restored: Number(restored ?? 0) };
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}
