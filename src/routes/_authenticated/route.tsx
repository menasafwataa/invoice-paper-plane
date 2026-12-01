import { createFileRoute, Outlet, redirect, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BottomNav } from "@/components/app/BottomNav";
import { PinLock } from "@/components/app/PinLock";
import { settingsQuery } from "@/lib/data";
import { getLang, isLang, setLang } from "@/lib/i18n";
import { LOCK_EVENT, shouldAutoLock } from "@/lib/lock";
import { useSignOut } from "@/hooks/use-sign-out";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { user: data.user };
  },
  component: AppLayout,
});

const NO_TABS = ["/new-invoice", "/invoice/", "/statement/"];

function AppLayout() {
  const { user } = Route.useRouteContext();
  const { pathname } = useLocation();
  const { data: settings } = useQuery(settingsQuery());
  const signOut = useSignOut();
  const unlockKey = `pin-unlocked:${user.id}`;
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const lastActive = useRef(Date.now());
  const hasPin = false; // App lock disabled for now
  const timeout = settings?.lock_timeout_minutes ?? -1;

  useEffect(() => {
    setUnlocked(sessionStorage.getItem(unlockKey) === "1");
  }, [unlockKey]);

  // The account's saved language wins over the device's last choice.
  useEffect(() => {
    if (settings?.language && isLang(settings.language) && settings.language !== getLang()) void setLang(settings.language);
  }, [settings?.language]);

  useEffect(() => {
    if (!hasPin) return undefined;
    const lock = () => {
      sessionStorage.removeItem(unlockKey);
      setUnlocked(false);
    };
    const touch = () => {
      lastActive.current = Date.now();
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        touch();
        return;
      }
      if (shouldAutoLock(timeout, Date.now() - lastActive.current)) lock();
      touch();
    };
    const tick = setInterval(() => {
      if (timeout > 0 && shouldAutoLock(timeout, Date.now() - lastActive.current)) lock();
    }, 15_000);
    window.addEventListener(LOCK_EVENT, lock);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      window.removeEventListener(LOCK_EVENT, lock);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hasPin, timeout, unlockKey]);

  const showTabs = !NO_TABS.some((p) => pathname.startsWith(p));
  const locked = hasPin && unlocked === false;

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4">
      <main className={showTabs ? "pb-24" : "pb-6"}>
        <Outlet />
      </main>
      {showTabs && <BottomNav />}
      {locked && settings?.app_pin_hash && (
        <PinLock
          pinHash={settings.app_pin_hash}
          userId={user.id}
          onSignOut={signOut}
          onUnlock={() => {
            sessionStorage.setItem(unlockKey, "1");
            lastActive.current = Date.now();
            setUnlocked(true);
          }}
        />
      )}
    </div>
  );
}
