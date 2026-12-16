/**
 * A screen's first render never waits for its prefetch.
 *
 * The home route's loader awaited eleven lists before the router drew anything, and the router draws
 * `PendingScreen` («بنجيب البيانات…») while a loader runs. On a phone with a slow or dead link the
 * slowest of those eleven sets the wait — seconds of a full screen spinner over a device that
 * already has the data (Mena, 16 December 2026: «أول ما بيفتح بياخد وقت طويل في التحميل، عاوزين
 * نلغيها»). The lists are a prefetch: they fill the cache the screen reads, and the screen has the
 * device copy to draw from meanwhile. So they get a short, fixed slice of time and the screen opens.
 *
 * Nothing is cancelled: a read that outlives the slice keeps going in the background and lands in
 * the cache when it arrives.
 */
export async function settleWithin(promises: Array<Promise<unknown>>, ms = 150): Promise<void> {
  if (promises.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(promises).then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
