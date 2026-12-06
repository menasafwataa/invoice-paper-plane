import { supabase } from "@/integrations/supabase/client";
import { t } from "@/lib/i18n";
import { deviceFingerprint } from "@/lib/license";
import { currentUserId } from "@/lib/session";

// The table is newer than the generated types (see data.ts): reach it untyped.
const fromAny = (table: string) => (supabase.from as unknown as (name: string) => any)(table);
const rpc = supabase.rpc.bind(supabase);

export type RequestStatus = "pending" | "activated" | "rejected";

export interface ActivationRequest {
  id: string;
  user_id: string;
  company_name: string;
  phone: string;
  device_fingerprint: string;
  request_code: string;
  status: RequestStatus;
  note: string | null;
  created_at: string;
  handled_at: string | null;
}

/** The request this phone already sent and that has not been answered yet, if any. */
export async function myPendingRequest(): Promise<ActivationRequest | null> {
  const { data, error } = await fromAny("activation_requests")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return ((data ?? [])[0] as ActivationRequest) ?? null;
}

/**
 * Sends the activation request: company name, the phone on the profile, this phone's fingerprint and
 * the time. The short code the buyer reads out is made by the database, so it is unique and the buyer
 * cannot choose it. Sending twice from the same phone reuses the request that is already waiting
 * instead of filling the list with copies.
 */
export async function sendActivationRequest(input: { companyName: string; phone: string }): Promise<ActivationRequest> {
  const userId = await currentUserId();
  if (!userId) throw new Error(t("محتاج تكون مسجّل دخول عشان تبعت طلب التفعيل."));
  const fingerprint = await deviceFingerprint();
  const waiting = await myPendingRequest();
  if (waiting && waiting.device_fingerprint === fingerprint) return waiting;
  const { data, error } = await fromAny("activation_requests")
    .insert({
      user_id: userId,
      company_name: (input.companyName || "").trim().slice(0, 120),
      phone: (input.phone || "").replace(/[^\d+]/g, "").slice(0, 20),
      device_fingerprint: fingerprint,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as ActivationRequest;
}

/** Owner screen: every request, newest first. RLS lets only a platform admin read other people's. */
export async function listActivationRequests(): Promise<ActivationRequest[]> {
  const { data, error } = await fromAny("activation_requests").select("*").order("created_at", { ascending: false }).limit(300);
  if (error) throw error;
  return (data ?? []) as ActivationRequest[];
}

export async function setRequestStatus(id: string, status: RequestStatus, note?: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await fromAny("activation_requests")
    .update({ status, note: note ?? null, handled_at: new Date().toISOString(), handled_by: userId })
    .eq("id", id);
  if (error) throw error;
}

/** Whether this account is one of the app owner's: the only one that may open the requests screen. */
export async function amIPlatformAdmin(): Promise<boolean> {
  try {
    const { data, error } = await rpc("is_platform_admin" as never);
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}
