import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Only the old Google Drive copies live here: the Drive keys exist on the hosted site alone.
 * Backup and restore themselves run in the app (src/lib/backup.ts).
 */
const DRIVE = "https://connector-gateway.lovable.dev/google_drive";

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

/** This user's copies made before backups moved into the app's own storage. */
export const listLegacyBackups = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const params = new URLSearchParams({
        spaces: "appDataFolder",
        q: `appProperties has { key='owner' and value='${context.userId}' } and trashed = false`,
        fields: "files(id,name,createdTime,size)",
        orderBy: "createdTime desc",
        pageSize: "30",
      });
      const res = await fetch(`${DRIVE}/drive/v3/files?${params}`, { headers: driveHeaders() });
      if (!res.ok) return [];
      const json = (await res.json()) as { files?: Array<{ id: string; name: string; createdTime: string; size?: string }> };
      return (json.files ?? []).map((f) => ({ id: `drive:${f.id}`, name: f.name, createdTime: f.createdTime, size: Number(f.size ?? 0) }));
    } catch {
      return [];
    }
  });

export const loadLegacyBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ fileId: z.string().regex(/^drive:[\w-]{5,200}$/) }).parse(input))
  .handler(async ({ data, context }) => {
    const fileId = data.fileId.slice(6);
    // Only files this account uploaded can be restored.
    const metaRes = await fetch(`${DRIVE}/drive/v3/files/${fileId}?fields=id,appProperties`, { headers: driveHeaders() });
    if (!metaRes.ok) await driveFail(metaRes, "lookup");
    const meta = (await metaRes.json()) as { appProperties?: Record<string, string> };
    if (meta.appProperties?.["owner"] !== context.userId) throw new Error("This backup belongs to another account");

    const res = await fetch(`${DRIVE}/drive/v3/files/${fileId}?alt=media`, { headers: driveHeaders() });
    if (!res.ok) await driveFail(res, "download");
    const parsed = (await res.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid backup file");
    // Sent as text: the server-function wire format only carries plain serialisable values.
    return JSON.stringify(parsed);
  });
