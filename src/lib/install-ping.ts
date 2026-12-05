import { supabase } from "@/integrations/supabase/client";

const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/**
 * A silent count of how many phones have the app on them, and which version each one opened.
 * Nothing about the shop, the customers or the invoices goes out: a random id made once on this
 * phone, the platform, and the app version. It never shows a message, never blocks a screen, and a
 * failure is ignored — nobody sees it.
 */
const KEY = "install-device-id";

function deviceId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved;
    const made = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(KEY, made);
    return made;
  } catch {
    return "";
  }
}

function platform(): string {
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  try {
    return cap?.getPlatform?.() ?? "web";
  } catch {
    return "web";
  }
}

/** The version this copy of the app was built from, never empty (the counter needs a real value). */
export function appVersion(): string {
  const fromBuild = String((import.meta.env["VITE_COMMIT"] as string | undefined) ?? "").trim();
  return fromBuild || "غير معروف";
}

/**
 * One row per phone per version: updating the app adds the new version beside the old one, so the
 * owner sees every version that actually ran, not just the last one.
 *
 * The request has to wait for the stored session first. Fired before it is restored, the insert goes
 * out with no signed-in user, `my_company_id()` comes back empty and the database refuses it — which
 * is exactly why the counter stayed at zero on the first build.
 */
export async function pingInstall(): Promise<boolean> {
  const id = deviceId();
  if (!id) return false;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return false;
    const { error } = await fromAny("install_pings").upsert(
      { device_id: id, platform: platform(), app_version: appVersion(), last_seen_at: new Date().toISOString() },
      { onConflict: "company_id,device_id,app_version" },
    );
    if (error) throw error;
    return true;
  } catch {
    // Silent on purpose: no toast, no console noise, no retry storm here (the caller retries).
    return false;
  }
}
