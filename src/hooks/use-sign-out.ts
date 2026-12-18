import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { forgetStoredSession } from "@/lib/auth-session";
import { clearOfflineMirror } from "@/lib/offline-cache";

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    // من أنا؟ النسخة الكاملة اللي على الجهاز بتتمسح بعد الخروج، ولازم نعرف مستخدم مين.
    const uid = (await supabase.auth.getSession()).data.session?.user.id ?? null;
    await queryClient.cancelQueries();
    queryClient.clear();
    sessionStorage.clear();
    try {
      // **`scope: "local"`**: الافتراضي `global` بيبطّل توكنات **كل الأجهزة** — فجهاز بيطرد جهاز
      // تاني بيخرّجه معاه (ومندوب بيخرج من موبايله القديم بيقطع الجديد). الخروج يخصّ الجهاز ده بس
      // (١٨ ديسمبر ٢٠٢٦).
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      /* no connection: the copy on the device below is what ends the session */
    }
    // **نسخة الشركة ما تفضلش على الجهاز بعد الخروج**: فواتير وعملاء وأرصدة في IndexedDB و
    // localStorage — كان أي حد يفتح الجهاز بعد الخروج يلاقي الشركة كلها.
    if (uid) {
      try {
        clearOfflineMirror(uid);
      } catch {
        /* التخزين رفض: الخروج بيكمّل، والنسخة بتتمسح في أول فرصة */
      }
    }
    forgetStoredSession();
    navigate({ to: "/auth", search: {}, replace: true });
  };
}
