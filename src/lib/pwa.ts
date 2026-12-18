/**
 * Registers the offline service worker (production builds only; dev keeps no SW).
 *
 * It registers immediately rather than on the "load" event. The load event fires after the entry
 * script has finished, and this runs from an effect that React flushes after that — so a listener
 * added here for "load" is added to an event that has already happened, and never runs. That is how
 * the app came to have no worker at all on a real browser: no worker, no shell in the cache, and
 * nothing to open with when the phone has no connection.
 */
export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {
    /* offline shell unavailable; the app still works online */
  });
}
