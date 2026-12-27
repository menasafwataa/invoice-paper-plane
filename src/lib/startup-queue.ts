import { traceNow, traceOpen, traceSince } from "./open-trace";
import { lastNavigationAt } from "./nav-timing";
import { HEAVY_QUIET_MS } from "./warmup";

/**
 * **شغل الخلفية بعد الفتح: طابور واحد، خطوة في المرة** (٢٧ ديسمبر ٢٠٢٦، الوالد).
 *
 * العيب اللي اتقاس: أول فتح بعد التثبيت كان بيقف ١٢ ثانية على «لسه بنجهّز الشاشة». مش انتظار شبكة —
 * الخيط الرئيسي مشغول: كل خطوة من شغل الخلفية كانت بتتطلق بمؤقّت لوحدها (٢٫٥ و٣ و٦ و٨ ثواني) فكانت
 * بتتزاحم على نفس اللحظة، وأول ما واحدة تشتغل، مؤقّت الـ١٥٠ مللي بتاع اللودر ما بيقدرش يشتغل
 * والشاشة تفضل على السطر.
 *
 * القواعد هنا، وكلها من كلام الوالد:
 *  - **خطوة واحدة في المرة**: الطابور بيمشي بالتسلسل، والخطوة الجاية بتستنى وقت فراغ
 *    (`requestIdleCallback`، و`setTimeout` لو مش متاح) — مش بعدد ثواني عشوائي.
 *  - **أول ما المستخدم يلمس حاجة، الباقي بيقف**: اللمس معناه إنه مستعجل، والشغل يمشي في فتحة تانية.
 *  - **مفيش شغل وهو بيتنقّل**: نفس قاعدة `HEAVY_QUIET_MS` اللي كانت في الشاشة، بقت هنا مرة واحدة.
 *  - **كل خطوة بتتسجّل بزمنها** في تتبّع الفتح (`?trace=open` ← `__openTrace`)، والخطوة اللي تعدّي
 *    ٥٠ مللي بتتسجّل كمان باسمها — فاللي يعدّي الحد يبان بالرقم بدل ما يخنق الشاشة في السكوت.
 *
 * اللي **ما** بيتأجلش هنا: الجلسة، ورسم الرئيسية من نسخة الجهاز، وكتابة الكاش بعد أي تغيير — دي
 * الشاشة محتاجاها، ومكانها مش الطابور.
 */

/** السقف اللي الوالد حدده لخطوة واحدة على الخيط الرئيسي. */
export const STEP_BUDGET_MS = 50;

export interface StartupStep {
  /** الاسم اللي بيظهر في تتبّع الفتح. */
  name: string;
  run: () => Promise<void> | void;
}

const queue: StartupStep[] = [];
let pumping = false;
let aborted = false;
let listening = false;
let timer: ReturnType<typeof setTimeout> | undefined;

type IdleWindow = { timeRemaining?: () => number };

/** وقت فراغ: `requestIdleCallback` لو موجودة، وإلا مؤقّت قصير. */
function onIdle(fn: () => void): void {
  const ric = (globalThis as unknown as { requestIdleCallback?: (cb: (w: IdleWindow) => void, o?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === "function") {
    ric(() => fn(), { timeout: 2000 });
    return;
  }
  timer = setTimeout(fn, 16);
}

/** أول لمسة من المستخدم بتوقف الطابور: هو مش مستني، والشغل يمشي في فتحة تانية. */
function abortOnTouch(): void {
  if (aborted) return;
  aborted = true;
  if (queue.length > 0) {
    traceOpen("خلفية: وقفت — المستخدم لمس", `${queue.length} خطوة متبقية`);
  }
  queue.length = 0;
}

function listenOnce(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  for (const event of ["pointerdown", "keydown", "wheel", "touchstart"] as const) {
    document.addEventListener(event, abortOnTouch, { once: true, passive: true, capture: true });
  }
}

function pump(): void {
  if (pumping || aborted) return;
  const next = queue[0];
  if (!next) return;
  pumping = true;
  onIdle(() => {
    // اتنقل بين شاشتين؟ الشغل يستنى سكون، ما يخنقش رسم الشاشة الجديدة.
    if (Date.now() - lastNavigationAt() < HEAVY_QUIET_MS) {
      pumping = false;
      timer = setTimeout(pump, HEAVY_QUIET_MS);
      return;
    }
    if (aborted || queue[0] !== next) {
      pumping = false;
      pump();
      return;
    }
    queue.shift();
    const started = traceNow();
    void Promise.resolve()
      .then(() => next.run())
      .catch(() => undefined)
      .finally(() => {
        traceSince(`خلفية: ${next.name}`, started);
        pumping = false;
        pump();
      });
  });
}

/** ضيف خطوة لطابور الخلفية. ما بتشتغلش هنا: بتشتغل في وقت فراغ، واحدة في المرة. */
export function enqueueStartupStep(step: StartupStep): void {
  if (aborted) return;
  queue.push(step);
  listenOnce();
  pump();
}

/** أسماء الخطوات اللي لسه ما اشتغلتش (للقياس والتستات). */
export function pendingStartupSteps(): string[] {
  return queue.map((step) => step.name);
}

/** للاختبارات: ترجّع الطابور لحالته الأولى. */
export function resetStartupQueueForTests(): void {
  queue.length = 0;
  pumping = false;
  aborted = false;
  if (timer) clearTimeout(timer);
  timer = undefined;
}
