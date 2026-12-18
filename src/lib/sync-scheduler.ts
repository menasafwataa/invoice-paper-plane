/**
 * P56: the background sync, kept out of the way of the person using the app.
 *
 * Every queued change used to start a whole cycle the moment it was made — a warm-up, a number
 * reservation and a pass over both queues, then a blanket `invalidateQueries()` that pulled every
 * list back. With the network up, saving one receipt put a download of the whole invoice history
 * behind it, and the screen he was standing on froze (Mena, 18 December 2026: «مع النت بيبقى تقيل»).
 *
 * One scheduler owns the cycle now:
 *
 * - a burst of changes becomes **one** cycle: requests are collected for a quiet window, with a
 *   ceiling so a burst that never stops still starts one;
 * - a second cycle never runs beside the first: whatever arrives while one runs is done by one
 *   more cycle after it, after a short gap;
 * - a cycle starts in an **idle slot**, never inside the frame he is drawing, and never while the
 *   app is in the background — it runs when he comes back;
 * - with no connection nothing is started at all, so nothing sits waiting on a timeout that will
 *   not come.
 *
 * The device's own copy is what the screens read. This decides **when** the sync runs, never what
 * any number is.
 */

/** How long a burst of changes is collected before a cycle starts. */
export const SYNC_QUIET_MS = 600;
/** A burst that goes on longer than this starts a cycle anyway. */
export const SYNC_MAX_WAIT_MS = 3_000;
/** The gap between one cycle and the next one it queued up. */
export const SYNC_GAP_MS = 250;

export interface SyncSchedulerOptions {
  /** One cycle. It must finish (or give up) so the next one can start. */
  run: () => Promise<void>;
  quietMs?: number;
  maxWaitMs?: number;
  gapMs?: number;
  isOnline?: () => boolean;
  /** True when the app is in the background: nothing is started then. */
  isHidden?: () => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  /** Runs `fn` when the phone is not busy drawing: an idle slot, or the next task if there is none. */
  whenIdle?: (fn: () => void) => void;
}

export interface SyncScheduler {
  /** Something changed: run a cycle, soon. `urgent` skips the quiet window (the link just came back). */
  request: (opts?: { urgent?: boolean }) => void;
  /** The app came back to the front: a cycle that was held for the background starts now. */
  onVisible: () => void;
  stop: () => void;
  isRunning: () => boolean;
  isWaiting: () => boolean;
}

/**
 * Hands the thread back so the next frame can paint between two documents of one pass.
 *
 * `scheduler.yield()` where the platform has it, a message channel everywhere else: a message is a
 * task of its own, so the frame in between really is drawn — and unlike a `setTimeout` it is not
 * frozen by a test that fakes the clock.
 */
export function yieldToUi(): Promise<void> {
  const scheduler = (globalThis as unknown as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.yield === "function") {
    return scheduler.yield().then(
      () => undefined,
      () => undefined,
    );
  }
  if (typeof MessageChannel === "function") {
    return new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function createSyncScheduler(opts: SyncSchedulerOptions): SyncScheduler {
  const quietMs = opts.quietMs ?? SYNC_QUIET_MS;
  const maxWaitMs = opts.maxWaitMs ?? SYNC_MAX_WAIT_MS;
  const gapMs = opts.gapMs ?? SYNC_GAP_MS;
  const online = opts.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const hidden = opts.isHidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden");
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown as number);
  const clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));
  const whenIdle =
    opts.whenIdle ??
    ((fn) => {
      const idle = (globalThis as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
        .requestIdleCallback;
      // The timeout is the guarantee: a phone that never goes idle still syncs, a second later.
      if (typeof idle === "function") idle(fn, { timeout: 1_500 });
      else setTimeout(fn, 0);
    });

  let timer: number | null = null;
  let wanted = false;
  let running = false;
  let firstAskedAt = 0;

  const disarm = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const arm = (delay: number) => {
    disarm();
    timer = setTimer(() => {
      timer = null;
      fire();
    }, Math.max(0, delay));
  };

  const fire = () => {
    if (!wanted) return;
    // No connection: nothing starts, and nothing waits on a timeout that will not come. The
    // `online` listener asks again the moment the link is back.
    if (!online()) {
      wanted = false;
      firstAskedAt = 0;
      return;
    }
    // In the background: the cycle is held, not run twice. `onVisible` starts it when he returns.
    if (hidden()) return;
    if (running) return;
    wanted = false;
    firstAskedAt = 0;
    running = true;
    whenIdle(() => {
      void (async () => {
        try {
          await opts.run();
        } catch {
          // One cycle failing is not the scheduler's business: the queue keeps its own record and
          // its own retries, and a failed pass must never stop the next one from being asked for.
        } finally {
          running = false;
          if (wanted) arm(gapMs);
        }
      })();
    });
  };

  const request = (o: { urgent?: boolean } = {}) => {
    if (!online()) return;
    wanted = true;
    // A cycle is already running: the `finally` above starts the next one. No timer, no churn.
    if (running) return;
    const asked = now();
    if (firstAskedAt === 0) firstAskedAt = asked;
    const waited = asked - firstAskedAt;
    const delay = o.urgent ? 0 : Math.max(0, Math.min(quietMs, maxWaitMs - waited));
    arm(delay);
  };

  const onVisible = () => {
    if (!wanted) return;
    arm(0);
  };

  const stop = () => {
    disarm();
    wanted = false;
    firstAskedAt = 0;
  };

  return {
    request,
    onVisible,
    stop,
    isRunning: () => running,
    isWaiting: () => timer !== null || running,
  };
}
