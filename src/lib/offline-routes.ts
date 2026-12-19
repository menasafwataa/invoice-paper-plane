import type { AnyRoute, AnyRouter } from "@tanstack/react-router";
import { buildInfo } from "./build-info";

/**
 * Putting the code for every screen on the phone, not only the screens he happened to open.
 *
 * Each route is its own hashed file. The service worker stores a file the first time a screen asks
 * for it, so a rep who went online once still had nothing for the screens he had not opened — and a
 * street with no signal is exactly where he opens them. This walks the route tree once, per build,
 * and asks the router to load each route's chunk, which the worker then keeps.
 *
 * Per build, because every publish re-hashes every file: the copy saved last week cannot answer for
 * this week's names. The build is identified by the entry script's own URL, which changes on every
 * publish in the browser and inside the APK alike.
 */
const KEY = "mandoob-chunks:v1";

/** Which copy of the app is running, in a form that changes whenever a publish re-hashes it. */
export function appBuildId(): string {
  if (typeof document !== "undefined") {
    const entry = document.querySelector('script[type="module"][src*="/assets/"]');
    const src = entry?.getAttribute("src");
    if (src) return src;
  }
  // The APK stamps its commit; a build that says nothing is still better than never running.
  return buildInfo().commit || "unknown";
}

/**
 * Loads every route's chunk. Answers how many routes were asked for, 0 when there was nothing to do.
 *
 * A chunk that does not come down leaves the whole thing unmarked, so the next start tries again:
 * half a screen offline is worth more than none, but it is not the same as finished.
 */
export async function preloadRouteChunks(router: AnyRouter): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
  const id = appBuildId();
  try {
    if (localStorage.getItem(`${KEY}:${id}`)) return 0;
  } catch {
    // Not being able to remember it only means it runs again next start.
  }
  // The shell the worker saved at install points at the previous build's files. Ask for this one's.
  refreshShellCache();

  let asked = 0;
  let lost = 0;
  const walk = async (route: AnyRoute): Promise<void> => {
    try {
      await router.loadRouteChunk(route);
      asked += 1;
    } catch {
      lost += 1;
    }
    for (const child of (route.children ?? []) as AnyRoute[]) await walk(child);
  };
  await walk(router.routeTree as AnyRoute);

  if (lost === 0) {
    try {
      localStorage.setItem(`${KEY}:${id}`, new Date().toISOString());
    } catch {
      // Same as above: the work is done, only the note is missing.
    }
  }
  return asked;
}

/** Asks the worker to save this build's shell and files, replacing the previous build's. */
export function refreshShellCache(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  // معرّف البناء بيمشي مع الرسالة: الـworker بيفتح كاش باسمه وينزّل فيه، والبناء القديم بيفضل
  // شغال لحد ما الجديد ينزل كامل.
  navigator.serviceWorker.controller?.postMessage({ type: "precache", build: appBuildId() });
}
