import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { forgetStoredSession } from "@/lib/auth-session";

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    sessionStorage.clear();
    try {
      await supabase.auth.signOut();
    } catch {
      /* no connection: the copy on the device below is what ends the session */
    }
    forgetStoredSession();
    navigate({ to: "/auth", search: {}, replace: true });
  };
}
