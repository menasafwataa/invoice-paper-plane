/**
 * "Is there a newer copy of the app?" — asked only in the browser, because that is the only place a
 * newer copy can be taken without downloading anything.
 *
 * **The phone updates from Amazon, and only from Amazon.** Mena's recorded decision: the store is the
 * official channel for both the download and the update, and a copy that came from a store is that
 * store's to update. So this file no longer asks GitHub for releases and no longer offers a button
 * that downloads an APK of ours: that path sent a merchant to install a build from outside the store,
 * which is the one thing the store decision rules out. Nothing here can announce an update for the
 * installed app, and a side-loaded test copy stays silent on purpose.
 *
 * In the browser there is nothing to install: a publish re-hashes every file, so the name of the
 * script that boots the app changes on every deploy. This copy knows its own script's name, asks the
 * site for the page it is serving now, and reads the name in it. A different name is a newer copy
 * already live, and a reload is the whole update.
 *
 * The check blocks nothing and never speaks when there is no connection: an update check that fails is
 * not news. "Later" silences it for that session only (sessionStorage dies with the app), so the next
 * launch asks again.
 */

import { isNativeApp } from "./native-bridge";

const DISMISS_KEY = "update-dismissed:session";
const PAGE_WAIT_MS = 6000;

/** A newer copy already live on this site. It arrives by reloading the page. */
export interface UpdateInfo {
  /**
   * What "newer" was measured by: the name of the script that boots the newer page. It is also what a
   * dismissal is remembered against, because that name changes with every publish.
   */
  build: string;
}

/** The build this session was told to skip, or null. Session storage: it ends with the app. */
function dismissedBuild(): string | null {
  try {
    return sessionStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdate(build: string): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, build);
  } catch {
    /* nothing to do: it may ask again before the app closes */
  }
}

/** The script that boots the copy on this screen, or null. Its name changes on every publish. */
export function runningEntry(
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): string | null {
  const src = doc?.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src");
  return src ? src : null;
}

/**
 * Just the hashed file name. The same file is written "/assets/index-abc.js" in one place and with the
 * whole host in front in another; comparing those two strings would announce an update on every check.
 */
function entryFile(src: string): string {
  return src.split("/").pop() ?? src;
}

/** The same script name, read out of the page a server just sent. */
export function entryInHtml(html: string): string | null {
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const src = doc.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src");
      if (src) return src;
    } catch {
      /* fall through to the plain search below */
    }
  }
  const match = /<script[^>]*\bsrc="([^"]*\/assets\/[^"]+\.js)"/i.exec(html);
  return match?.[1] ?? null;
}

/**
 * A newer build already live on this site, or null.
 *
 * The page is asked for with a marker the service worker lets straight through to the network
 * (public/sw.js): a cached copy would answer with the build that is already running, which is the one
 * answer that is always wrong here.
 */
export async function checkWebBuild(): Promise<UpdateInfo | null> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  if (isNativeApp()) return null;
  if (!navigator.onLine) return null;
  const mine = runningEntry();
  // A page that cannot say which build it is cannot be told it is old.
  if (!mine) return null;

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PAGE_WAIT_MS);
  try {
    const res = await fetch(`${window.location.origin}/?update=${Date.now()}`, {
      signal: stop.signal,
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    });
    if (!res.ok) return null;
    const served = entryInHtml(await res.text());
    if (!served || entryFile(served) === entryFile(mine)) return null;
    if (dismissedBuild() === served) return null;
    return { build: served };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
