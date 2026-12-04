import { supabase } from "@/integrations/supabase/client";
import { storedUserId } from "./auth-session";
import { lastUserId } from "./offline-cache";
import { withDeadline } from "./offline-errors";

/**
 * Who is signed in, without ever failing and without waiting on a network that is not there.
 *
 * Every save needs the user's id to keep its copy on the device. Asking the auth API for it was
 * the one call that could hang or throw with no connection, which turned an offline save into
 * "تعذر الحفظ" - the one thing the queue exists to prevent. The session is read from the device;
 * if even that cannot answer, the user the mirror was last saved for is the same person.
 */
export async function currentUserId(): Promise<string | null> {
  const onDevice = storedUserId();
  if (onDevice) return onDevice;
  try {
    const result = await withDeadline(supabase.auth.getSession(), 2500);
    const id = result?.data.session?.user.id;
    if (id) return id;
  } catch {
    /* no connection, or storage refused: fall through to the device's copy */
  }
  return lastUserId();
}
