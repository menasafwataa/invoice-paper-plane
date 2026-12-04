/**
 * "Is there a newer copy of the app?" — asked of the public releases page, never of a server of ours.
 *
 * The build stamps its own time into the bundle (VITE_BUILD_TIME, set by android-apk/build.sh). The
 * download page is one release whose APK is replaced on every build, and replacing an asset does not
 * move the release's publish date, so the release notes carry the build stamp itself
 * ("build: 2026-12-04T14:11:28Z", written by android-apk/publish-release.py). That line is what this
 * copy compares against, and a release that declares no build says nothing at all: its publish date
 * is the day the release was first made, which is not a build time.
 *
 * Publishing is the whole act: no version number to bump, no list to maintain.
 *
 * It asks on every launch, because a rep who is a version behind should be told every time until he
 * updates. "Later" silences it for that session only (sessionStorage dies with the app), so the next
 * launch asks again. The check runs after the first paint and never blocks the screen, and nothing
 * here speaks when there is no connection: an update check that fails is not news.
 */

const REPO = "menasafwataa/Almandoub-app";
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const DISMISS_KEY = "update-dismissed:session";
/** The runner's clock and GitHub's are not the same clock. A few minutes either way is not a release. */
const GRACE_MS = 10 * 60 * 1000;
const FETCH_WAIT_MS = 8000;

export interface UpdateInfo {
  tag: string;
  name: string;
  url: string;
  /**
   * The build the release declares, as an ISO instant. It is what "newer" is measured by, and what a
   * dismissal is remembered against: a release tag never changes (the download page is one release
   * forever), so remembering a dismissal by tag would silence every update after the first "later".
   */
  build: string;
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

/** The release as GitHub describes it, or null when it cannot be read. Never throws. */
async function fetchLatest(): Promise<UpdateInfo | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), FETCH_WAIT_MS);
  try {
    const res = await fetch(API, { signal: stop.signal, headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      tag_name?: string;
      name?: string;
      html_url?: string;
      published_at?: string;
      draft?: boolean;
      prerelease?: boolean;
      body?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    if (!body || body.draft || body.prerelease) return null;
    const apk = (body.assets ?? []).find((a) => (a.name ?? "").toLowerCase().endsWith(".apk"));
    const url = apk?.browser_download_url ?? body.html_url;
    if (!url) return null;
    const declared = declaredBuild(body.body);
    // A release that does not say which build it is says nothing. Its publish date is not a build
    // time: it is the day the release was first made and it does not move when the APK is replaced,
    // so reading it here is at best useless and at worst a "there is an update" for a phone that is
    // already on the newest copy.
    if (Number.isNaN(declared)) return null;
    return {
      tag: body.tag_name ?? "",
      name: body.name || body.tag_name || "",
      url,
      build: new Date(declared).toISOString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A newer release than this copy, or null. Silent by construction: no connection, no build stamp,
 * a refused request and an up-to-date app all answer the same way.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const built = buildTime();
  // A copy that cannot say when it was built cannot be told it is old.
  if (Number.isNaN(built)) return null;

  // Asked every launch, never remembered between them: a phone that is a version behind is told so
  // each time it opens until it updates.
  const latest = await fetchLatest();
  if (!latest) return null;

  const published = Date.parse(latest.build);
  if (Number.isNaN(published) || published <= built + GRACE_MS) return null;
  if (dismissedBuild() === latest.build) return null;
  return latest;
}
