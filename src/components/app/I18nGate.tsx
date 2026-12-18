import { Fragment, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { getLang, initLangFromDevice, subscribeLang } from "@/lib/i18n";

/** Re-mounts the app when the language changes so every t() call re-runs. */
export function I18nGate({ children }: { children: ReactNode }) {
  const lang = useSyncExternalStore(subscribeLang, getLang, () => "ar");
  useEffect(() => {
    void initLangFromDevice();
  }, []);
  return <Fragment key={lang}>{children}</Fragment>;
}

export function useLang() {
  return useSyncExternalStore(subscribeLang, getLang, () => "ar" as const);
}
