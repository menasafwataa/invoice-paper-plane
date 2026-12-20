import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { NeedsConnectionError } from "@/lib/offline-errors";
import { routeTree } from "./routeTree.gen";
import { ScreenDownloading } from "./components/app/ScreenDownloading";
import { watchNavigation } from "./lib/nav-timing";

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Run the query function even with no connection: it answers from the saved copy instead of waiting forever.
        networkMode: "offlineFirst",
        // A screen that answered from the device, or said it needs the connection, is not a
        // failure worth retrying: retrying it just adds seconds of spinner to every offline open.
        retry: (count, error) =>
          error instanceof NeedsConnectionError ? false : typeof navigator !== "undefined" && !navigator.onLine ? false : count < 2,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: ScreenDownloading,
    defaultPendingMs: 150,
  });

  // عدّاد التنقل: رقم مينا على موبايله هو اللي يهم، مش قياسنا على متصفح. تكلفته نداءين وقت لكل تنقل.
  watchNavigation(router);

  return router;
};
