/**
 * "Is there a newer copy of the app?" — asked of the public releases page, never of a server of ours.
 *
 * The build stamps its own time into the bundle (VITE_BUILD_TIME, set by android-apk/build.sh). A
 * release on GitHub carries the time it was published. If a release was published after this copy
 * was built, there is something newer to install, and publishing the Release is the whole act: no
 * version number to bump, no list to maintain.
 *
 * Nothing here ever blocks the app, and nothing here speaks when there is no connection: an update
 * check that fails is not news, and a rep in the street must never see an error about it.
 */

const REPO = "menasafwataa/Almandoub-app";
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const CACHE_KEY = "update-check:v1";
const DISMISS_KEY = "update-dismissed:v1";
/** Six hours: often enough to reach a phone the same day, rare enough for a shared IP's limit. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** The runner's clock and GitHub's are not the same clock. A few minutes either way is not a release. */
const GRACE_MS = 10 * 60 * 1000;
const FETCH_WAIT_MS = 8000;

export interface UpdateInfo {
  tag: string;
  name: string;
  url: string;
  publishedAt: string;
}

interface Cached {
  checkedAt: number;
  latest: { tag: string; name: string; url: string; publishedAt: string } | null;
}

/** When this copy of the app was built, or NaN for a build that did not say. */
export function buildTime(): number {
  const stamp = import.meta.env["VITE_BUILD_TIME"] as string | undefined;
  return stamp ? Date.parse(stamp) : NaN;
}

function readCache(): Cached | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as Cached) : null;
  } catch {
    return null;
  }
}

function writeCache(c: Cached): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* a phone that cannot remember the answer just asks again next time */
  }
}

function dismissedTag(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdate(tag: string): void {
  try {
    localStorage.setItem(DISMISS_KEY, tag);
  } catch {
    /* nothing to do: it may ask again next launch */
  }
}

/** The release as GitHub describes it, or null when it cannot be read. Never throws. */
async function fetchLatest(): Promise<Cached["latest"]> {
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
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    if (!body || body.draft || body.prerelease) return null;
    const apk = (body.assets ?? []).find((a) => (a.name ?? "").toLowerCase().endsWith(".apk"));
    const url = apk?.browser_download_url ?? body.html_url;
    if (!url || !body.published_at) return null;
    return {
      tag: body.tag_name ?? "",
      name: body.name || body.tag_name || "",
      url,
      publishedAt: body.published_at,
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

  const cached = readCache();
  let latest = cached && Date.now() - cached.checkedAt < CHECK_EVERY_MS ? cached.latest : undefined;
  if (latest === undefined) {
    latest = await fetchLatest();
    // Only a real answer is remembered: a failed check must not silence the next one for six hours.
    if (latest) writeCache({ checkedAt: Date.now(), latest });
  }
  if (!latest) return null;

  const published = Date.parse(latest.publishedAt);
  if (Number.isNaN(published) || published <= built + GRACE_MS) return null;
  if (dismissedTag() === latest.tag) return null;
  return latest;
}
