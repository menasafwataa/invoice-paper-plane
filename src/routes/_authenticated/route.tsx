import { createFileRoute, Outlet, redirect, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BottomNav } from "@/components/app/BottomNav";
import { PinLock } from "@/components/app/PinLock";
import { settingsQuery } from "@/lib/data";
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

  useEffect(() => {
    setUnlocked(sessionStorage.getItem(unlockKey) === "1");
  }, [unlockKey]);

  const showTabs = !NO_TABS.some((p) => pathname.startsWith(p));
  const locked = !!settings?.app_pin_hash && unlocked === false;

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
            setUnlocked(true);
          }}
        />
      )}
    </div>
  );
}
