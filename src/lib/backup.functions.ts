import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  backupFileName,
  backupMetadata,
  buildBackupUploadBody,
  gunzipText,
  gzipText,
  isMissingFunction,
  looksGzipped,
} from "@/lib/backup-format";

const DRIVE = "https://connector-gateway.lovable.dev/google_drive";
const TABLES = [
  "products",
  "customers",
  "suppliers",
  "invoices",
  "invoice_items",
  "payments",
  "expenses",
  "quotations",
  "customer_visits",
] as const;

/**
 * The old way: page through every table inside this request. Kept as the fallback for a database
 * that has not run the SQL that creates backup_json() yet. It is what made a backup take minutes
 * and then hang: ~86 sequential requests, the whole document in memory, and one huge upload.
 */
async function collectBackupSlowly(supabase: { from: (t: string) => unknown }): Promise<Record<string, unknown>> {
  const backup: Record<string, unknown> = {};
  for (const t of TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await (supabase.from(t) as {
        select: (c: string) => { order: (c: string) => { range: (a: number, b: number) => Promise<{ data: unknown[] | null; error: { message: string } | null }> } };
      })
        .select("*")
        .order("id")
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    backup[t] = rows;
  }
  return backup;
}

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

    // One read-only call returns the whole document as JSON text (backup_json, see the migration).
    // The worker then compresses it and uploads a small file: no paging loop, no giant object.
    let json: string;
    const { data: packed, error: rpcError } = await supabase.rpc("backup_json" as never);
    if (!rpcError) {
      json = String(packed ?? "");
      if (!json) throw new Error("backup_json returned nothing");
    } else if (isMissingFunction(rpcError)) {
      const backup = await collectBackupSlowly(supabase as never);
      const { data: settings, error: sErr } = await supabase
        .from("app_settings")
        .select("store_name, phone, address, currency, whatsapp_country_code, pricing_mode, invoice_footer, rep_name, rep_phone")
        .maybeSingle();
      if (sErr) throw new Error(sErr.message);
      backup["app_settings"] = settings ? [settings] : [];
      backup["_meta"] = { exported_at: new Date().toISOString(), version: 2 };
      json = JSON.stringify(backup);
    } else {
      throw new Error(rpcError.message);
    }

    // 19 MB of JSON is ~1 MB gzipped, and the phone or the worker never has to hold a second copy.
    const gz = await gzipText(json);
    const fileName = backupFileName();
    const boundary = "backupBoundary" + Date.now();
    const body = buildBackupUploadBody(gz, boundary, backupMetadata(fileName, userId));

    const res = await fetch(`${DRIVE}/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime`, {
      method: "POST",
      headers: driveHeaders({ "Content-Type": `multipart/related; boundary=${boundary}` }),
      body,
    });
    if (!res.ok) await driveFail(res, "upload");
    const file = (await res.json()) as { id: string; name: string; size?: string; createdTime?: string };
    return { id: file.id, name: file.name, size: Number(file.size ?? gz.length), createdTime: file.createdTime ?? new Date().toISOString() };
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

export const restoreBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ fileId: z.string().regex(/^[\w-]{5,200}$/) }).parse(input))
  .handler(async ({ data, context }) => {
    // Only files this account uploaded can be restored
    const metaRes = await fetch(`${DRIVE}/drive/v3/files/${data.fileId}?fields=id,appProperties`, { headers: driveHeaders() });
    if (!metaRes.ok) await driveFail(metaRes, "lookup");
    const meta = (await metaRes.json()) as { appProperties?: Record<string, string> };
    if (meta.appProperties?.["owner"] !== context.userId) throw new Error("This backup belongs to another account");

    const res = await fetch(`${DRIVE}/drive/v3/files/${data.fileId}?alt=media`, { headers: driveHeaders() });
    if (!res.ok) await driveFail(res, "download");
    // New backups are gzipped; the older plain JSON files still restore.
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = looksGzipped(bytes) ? await gunzipText(bytes) : new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid backup file");

    const { data: restored, error } = await context.supabase.rpc("restore_backup", { p_data: parsed as never });
    if (error) throw new Error(error.message);
    return { restored: Number(restored ?? 0) };
  });
