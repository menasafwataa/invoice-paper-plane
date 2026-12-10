import { useEffect, useRef, useState } from "react";

/**
 * A notice that says its piece and then gets out of the way.
 *
 * Every staleness notice in this app used to sit on the screen for as long as its condition held,
 * and on a phone that works offline all day those conditions hold all day: «لا يوجد اتصال»,
 * «آخر تحديث من السيرفر», «الأرقام دي من نسخة محفوظة» were permanent furniture on every screen.
 *
 * So a notice now shows for two seconds when its condition becomes true, fades out in a quarter of
 * a second, and comes back the next time the condition becomes true again after being false. A
 * condition that stays true does not re-show it: one notice per change, not a loop.
 *
 * The caller decides where it lives, but it has to be somewhere that does not take up room in the
 * page, otherwise the content below jumps when the notice goes. That is why these render into an
 * overlay rather than into the flow.
 *
 * `hold()` keeps the current notice up with no timer running, for a control inside it that is being
 * tapped or focused; `release()` starts the clock again with a short grace so it does not vanish
 * under the finger that just touched it.
 */
export const NOTICE_HOLD_MS = 2000;
export const NOTICE_FADE_MS = 250;
export const NOTICE_RELEASE_GRACE_MS = 800;

export function useTransientNotice(active: boolean, holdMs = NOTICE_HOLD_MS, fadeMs = NOTICE_FADE_MS) {
  const [shown, setShown] = useState(false);
  const [fading, setFading] = useState(false);
  const wasActive = useRef(false);
  const holdTimer = useRef<number | null>(null);
  const fadeTimer = useRef<number | null>(null);
  const held = useRef(false);

  const clearTimers = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (fadeTimer.current !== null) {
      window.clearTimeout(fadeTimer.current);
      fadeTimer.current = null;
    }
  };

  const startFade = () => {
    setFading(true);
    fadeTimer.current = window.setTimeout(() => {
      fadeTimer.current = null;
      setShown(false);
      setFading(false);
    }, fadeMs);
  };

  const start = () => {
    clearTimers();
    setShown(true);
    setFading(false);
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      if (!held.current) startFade();
    }, holdMs);
  };

  useEffect(() => {
    if (active && !wasActive.current) {
      start();
    } else if (!active && wasActive.current) {
      clearTimers();
      setShown(false);
      setFading(false);
    }
    wasActive.current = active;
    // start/clearTimers only touch refs and state setters; re-running on them would restart the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, holdMs, fadeMs]);

  useEffect(() => clearTimers, []);

  const hold = () => {
    held.current = true;
    clearTimers();
  };

  const release = (graceMs = NOTICE_RELEASE_GRACE_MS) => {
    held.current = false;
    clearTimers();
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      startFade();
    }, graceMs);
  };

  return { shown, fading, hold, release };
}

/** The classes that make a notice fade rather than cut. Used by everything that shows one. */
export function noticeFadeClass(fading: boolean) {
  return `transition-opacity duration-[250ms] ${fading ? "opacity-0" : "opacity-100"}`;
}
