import { supabase } from "@/integrations/supabase/client";

const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/**
 * A silent count of how many phones have the app on them. Nothing about the shop, the customers or
 * the invoices goes out: a random id made once on this phone, the platform, and the app version.
 * It never shows a message, never blocks a screen, and a failure is ignored - nobody sees it.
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

export async function pingInstall(): Promise<void> {
  const id = deviceId();
  if (!id) return;
  try {
    const { error } = await fromAny("install_pings").upsert(
      { device_id: id, platform: platform(), app_version: (import.meta.env["VITE_COMMIT"] as string | undefined) ?? "", last_seen_at: new Date().toISOString() },
      { onConflict: "company_id,device_id" },
    );
    if (error) throw error;
  } catch {
    // Silent on purpose: no toast, no console noise, no retry storm.
  }
}
