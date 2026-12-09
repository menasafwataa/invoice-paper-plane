/**
 * "Is there a newer copy of the app?" — asked in two ways, because the app arrives in two ways.
 *
 * In the APK the newer copy is a build published on the public download page, and the answer comes
 * from GitHub, never from a server of ours. The build stamps its own time into the bundle
 * (VITE_BUILD_TIME, set by android-apk/build.sh), the release notes carry the build the release holds
 * ("build: 2026-12-04T14:11:28Z", written by android-apk/publish-release.py), and a release that
 * declares no build says nothing at all.
 *
 * In the browser there is nothing to install: a publish re-hashes every file, so the name of the
 * script that boots the app changes on every deploy. This copy knows its own script's name, asks the
 * site for the page it is serving now, and reads the name in it. A different name is a newer copy
 * already live, and a reload is the whole update.
 *
 * Neither check blocks anything, and neither speaks when there is no connection: an update check that
 * fails is not news. "Later" silences it for that session only (sessionStorage dies with the app), so
 * the next launch asks again.
 */

import { isNativeApp } from "./native-bridge";

const REPO = "menasafwataa/Almandoub-app";
const LIST_API = `https://api.github.com/repos/${REPO}/releases?per_page=20`;
const DISMISS_KEY = "update-dismissed:session";
/** The runner's clock and GitHub's are not the same clock. A few minutes either way is not a release. */
const GRACE_MS = 10 * 60 * 1000;
const FETCH_WAIT_MS = 8000;
const PAGE_WAIT_MS = 6000;

/** How the newer copy arrives: an installed file, or a reload. */
export type UpdateChannel = "app" | "web";

export interface UpdateInfo {
  tag: string;
  name: string;
  url: string;
  /**
   * What "newer" was measured by: the build instant a release declares, or the name of the script
   * that boots the newer page. It is also what a dismissal is remembered against, because a release
   * tag never changes while its build does.
   */
  build: string;
  channel: UpdateChannel;
  /** The Android version code the release tag carries (vc11-release → 11), when it carries one. */
  versionCode?: number;
}

interface Release {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  body?: string;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

/** When this copy of the app was built, or NaN for a build that did not say. */
export function buildTime(): number {
  const stamp = import.meta.env["VITE_BUILD_TIME"] as string | undefined;
  return stamp ? Date.parse(stamp) : NaN;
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

const INSTALL_KEY = "update-install-started:session";

/** What was true of the installed copy when the download went to Android's installer. */
export interface InstallAttempt {
  build: string;
  /** PackageInfo.lastUpdateTime of the copy on the phone at the moment of the hand-off. */
  installedAt: number;
}

/**
 * Remembered when a download has been handed to Android's installer.
 *
 * The baseline is the installed copy's own lastUpdateTime, because that is the one fact Android will
 * give back afterwards. Nothing here is inferred from the app still running: an install that landed
 * while this process survived would otherwise be reported as a failed one.
 */
export function noteInstallStarted(build: string, installedAt: number): void {
  try {
    sessionStorage.setItem(INSTALL_KEY, JSON.stringify({ build, installedAt }));
  } catch {
    /* nothing to remember: the screen that follows is only a courtesy */
  }
}

/** The install the phone was handed and has not accounted for, or null. */
export function unfinishedInstall(): InstallAttempt | null {
  try {
    const raw = sessionStorage.getItem(INSTALL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<InstallAttempt> | null;
    if (!parsed || typeof parsed.build !== "string" || typeof parsed.installedAt !== "number") {
      return null;
    }
    return { build: parsed.build, installedAt: parsed.installedAt };
  } catch {
    return null;
  }
}

export function clearInstallStarted(): void {
  try {
    sessionStorage.removeItem(INSTALL_KEY);
  } catch {
    /* nothing to forget */
  }
}

/**
 * What the install attempt came to, from the copy Android actually has.
 *
 * A later lastUpdateTime means the copy was replaced, so the update did land, and the screen stays
 * quiet. The same value means it did not. Anything unreadable is "unknown", answered with silence: a
 * screen that tells a man with live invoices on his phone to start over must never be a guess, and it
 * must never name a cause it has not read.
 */
export function installOutcome(
  attempt: InstallAttempt | null,
  now: { lastUpdateTime?: number } | null | undefined,
): "installed" | "notinstalled" | "unknown" {
  if (!attempt) return "unknown";
  const at = now?.lastUpdateTime;
  if (typeof at !== "number") return "unknown";
  return at !== attempt.installedAt ? "installed" : "notinstalled";
}

/** What Android said about the last install, when it went through a PackageInstaller session. */
export interface InstallReport {
  status?: string;
  code?: number;
  message?: string;
}

/**
 * What the install attempt came to, using the two facts Android will give: its own status for the
 * session it ran, and the installed copy's lastUpdateTime.
 *
 * Android's status is the answer when there is one — it can name the signing refusal outright. The
 * copy's lastUpdateTime settles the rest. When neither can be read the verdict is "unknown", and the
 * screen stays silent: it must never tell a man with live invoices to start over on a guess.
 */
export function installVerdict(
  attempt: InstallAttempt | null,
  report: InstallReport | null | undefined,
  now: { lastUpdateTime?: number } | null | undefined,
): "installed" | "notinstalled" | "signature" | "unknown" {
  const status = report?.status;
  if (status === "incompatible") return "signature";
  if (status === "success") return "installed";
  const copy = installOutcome(attempt, now);
  if (copy !== "unknown") return copy;
  if (status && status !== "none" && status !== "pending") return "notinstalled";
  return "unknown";
}

/**
 * What an install answer from the app means for the screen.
 *
 * "signature" is Android's one absolute refusal: the download is signed with a key that cannot
 * replace the copy on the phone, and no permission or retry changes it. The only way past is one
 * uninstall and a fresh install, so the screen has to say that rather than fail quietly.
 */
export function installRefusal(
  answer: { signingMismatch?: boolean; [key: string]: unknown } | null | undefined,
): "signature" | null {
  return answer?.signingMismatch ? "signature" : null;
}

/**
 * The build stamp a release declares in its notes, as ms since the epoch, or NaN when it declares
 * none. A release published by hand carries only a publish date, which is a worse answer but still
 * an answer.
 */
export function declaredBuild(notes: string | undefined | null): number {
  const match = /^\s*build:\s*(\S+)\s*$/im.exec(notes ?? "");
  const stamp = match?.[1];
  return stamp ? Date.parse(stamp) : NaN;
}

/** The version code a release tag carries (`vc11-release` → 11), or -1 for a tag that carries none. */
export function versionCodeOf(tag: string | undefined): number {
  const match = /^vc(\d+)/i.exec(tag ?? "");
  return match?.[1] ? Number(match[1]) : -1;
}

/**
 * The one file this app installs: the release-signed APK published as `app-release.apk`.
 *
 * The download page can carry more than one APK — the build workflow publishes its debug-signed
 * build beside the release-signed one — and Android refuses an install signed with a key other than
 * the installed app's. Taking "the first .apk on the release", or the release page when it carries
 * no file, hands phones a download that cannot install: they get a notice, tap it, and end up at
 * «التحديث ما اتركبش». So the name is the contract, and a release without it says nothing about
 * updates rather than pointing at something Android will refuse.
 */
const UPDATER_ASSET = "app-release.apk";

function apkUrl(release: Release): string | null {
  const apk = (release.assets ?? []).find(
    (asset) => (asset.name ?? "").toLowerCase() === UPDATER_ASSET,
  );
  return apk?.browser_download_url ?? null;
}

/**
 * The newest release that can answer the question, or null.
 *
 * Newest by the build the release declares, because that is the question being asked: is there a copy
 * newer than the one running here. The version code is only a tie-break, and the order GitHub returns
 * them is no guide at all — every release on the download page was created in the same second (one
 * script made them all), so "the latest release" is decided by a tie-break nobody promises to keep,
 * and a release whose APK was replaced is not the newest release even though its build is the newest
 * build. A release that does not say which build it holds cannot answer at all, and is skipped rather
 * than guessed at.
 */
export function newestRelease(list: Release[]): Release | null {
  const usable = list.filter(
    (release) =>
      release &&
      !release.draft &&
      !release.prerelease &&
      !Number.isNaN(declaredBuild(release.body)) &&
      Boolean(apkUrl(release)),
  );
  if (usable.length === 0) return null;
  const built = (release: Release) => declaredBuild(release.body);
  const newest = usable.sort(
    (a, b) => built(b) - built(a) || versionCodeOf(b.tag_name) - versionCodeOf(a.tag_name),
  )[0];
  return newest ?? null;
}

/** The newest release on the download page as an answer, or null when it cannot be read. Never throws. */
async function fetchNewest(): Promise<UpdateInfo | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), FETCH_WAIT_MS);
  try {
    const res = await fetch(LIST_API, {
      signal: stop.signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Release | Release[];
    const release = newestRelease(Array.isArray(body) ? body : [body]);
    if (!release) return null;
    const url = apkUrl(release);
    const declared = declaredBuild(release.body);
    if (!url || Number.isNaN(declared)) return null;
    const versionCode = versionCodeOf(release.tag_name);
    return {
      tag: release.tag_name ?? "",
      name: release.name || release.tag_name || "",
      url,
      build: new Date(declared).toISOString(),
      channel: "app",
      ...(versionCode >= 0 ? { versionCode } : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A newer build on the download page than this copy, or null. Silent by construction: no connection,
 * no build stamp, a refused request and an up-to-date app all answer the same way.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const built = buildTime();
  // A copy that cannot say when it was built cannot be told it is old.
  if (Number.isNaN(built)) return null;

  // Asked every launch, never remembered between them: a phone that is a version behind is told so
  // each time it opens until it updates.
  const latest = await fetchNewest();
  if (!latest) return null;

  const published = Date.parse(latest.build);
  if (Number.isNaN(published) || published <= built + GRACE_MS) return null;
  if (dismissedBuild() === latest.build) return null;
  return latest;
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
    return { tag: "", name: "", url: window.location.href, build: served, channel: "web" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
