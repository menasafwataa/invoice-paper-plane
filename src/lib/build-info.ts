/**
 * "Which copy of the app is on this phone?" — the first question when an install refuses to
 * update, or when a screen misbehaves on one device and not another.
 *
 * The APK stamps its own build time and commit into the bundle: android-apk/build.sh exports
 * VITE_BUILD_TIME and VITE_COMMIT before the web build, so the two values are part of the files
 * the phone runs. Nothing here touches the network — the answer has to work in a street with no
 * signal, which is exactly where someone stands when an update will not install.
 *
 * A build that did not say is reported as unknown, never guessed: a made-up version number is
 * worse than none at all when someone is reading it to decide what to install.
 */

import { getLocale } from "./i18n";

export interface BuildInfo {
  /** The short commit hash the APK was built from, or "" when the build did not say. */
  commit: string;
  /** When the bundle was built, in ms since the epoch, or NaN when the build did not say. */
  builtAt: number;
}

export function buildInfo(): BuildInfo {
  const commit = String(import.meta.env["VITE_COMMIT"] ?? "").trim();
  const stamp = String(import.meta.env["VITE_BUILD_TIME"] ?? "").trim();
  return { commit, builtAt: stamp ? Date.parse(stamp) : NaN };
}

/** True when this copy knows when and from what it was built. */
export function hasBuildStamp(info: BuildInfo = buildInfo()): boolean {
  return Boolean(info.commit) && Number.isFinite(info.builtAt);
}

/** "٤ ديسمبر ٢٠٢٦، ٤:٠٥ م" — the build time in the app's language, or "" when unknown. */
export function buildTimeLabel(info: BuildInfo = buildInfo()): string {
  if (!Number.isFinite(info.builtAt)) return "";
  const d = new Date(info.builtAt);
  const day = d.toLocaleDateString(getLocale(), { day: "numeric", month: "long", year: "numeric" });
  const time = d.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
  return `${day}، ${time}`;
}
