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
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then((reg) => {
      /**
       * **تحديث تلقائي** (٢٣ ديسمبر ٢٠٢٦): من غير كده، اللي فاتح البرنامج بيفضل شايف النسخة القديمة
       * من الكاش ويقول «مفيش حاجة اتصلحت» — المراجع اضطر يمسح الكاش والـSW بنفسه عشان يشوف الباندل
       * الجديد. الـSW بيعمل `skipWaiting` و`clients.claim`، والناقص كان إحنا نسأله عن نسخة جديدة.
       */
      const check = () => void reg.update().catch(() => undefined);
      check();
      /**
       * **مفيش شاشة بيضا من نسخة قديمة** (٢٤ ديسمبر ٢٠٢٦، vc268): اتقاس على جهاز فيه بيانات إن
       * service worker قديم بيسلّم شل قديم فالصفحة تفضل بيضا. الحماية: لو فيه نسخة مستنية، بنقولها
       * تاخد الدور فورًا؛ ولما التحكم يتغيّر بنعمل reload **مرة واحدة** — البرنامج يفتح على الجديد
       * بدل ما المستخدم يمسح الكاش بإيده.
       */
      if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
      if (!(window as { __swReloaded?: boolean }).__swReloaded) {
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          const w = window as { __swReloaded?: boolean };
          if (w.__swReloaded) return;
          w.__swReloaded = true;
          window.location.reload();
        });
      }
      window.addEventListener("focus", check);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
    })
    .catch((e) => {
      /**
       * **الفشل بيبان** (٢٣ ديسمبر ٢٠٢٦، ٣٠٦): الـcatch الفاضي كان بياكل 404 — المسار كان `/sw.js`
       * من جذر الدومين والبرنامج تحت `/Almandoub-app/`، فالـSW عمره ما اتسجّل ومفيش أوفلاين على الويب.
       */
      console.error("service worker registration failed:", e);
    });
}
