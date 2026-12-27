import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { enqueueStartupStep, pendingStartupSteps, resetStartupQueueForTests, STEP_BUDGET_MS } from "./startup-queue";

/**
 * **طابور شغل الخلفية بعد الفتح** (٢٧ ديسمبر ٢٠٢٦، الوالد): «اللي يتأجل ما يخنقش اللي بعده …
 * خطوة واحدة في المرة، ووقف أول ما المستخدم يلمس حاجة».
 *
 * العيب اللي الدالة دي بتصلحه: أربع خطوات كانت بتتطلق بمؤقّتات (٢٫٥ · ٣ · ٦ · ٨ ثواني) فبتتزاحم
 * على الخيط الرئيسي، ومؤقّت الـ١٥٠ مللي بتاع اللودر ما بيلاقيش فرصة يشتغل — فالشاشة تقف ١٢ ثانية.
 */
const idles: Array<() => void> = [];
const originalRic = (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;

const flushIdle = async () => {
  while (idles.length > 0) {
    const next = idles.shift()!;
    next();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  }
};

beforeEach(() => {
  resetStartupQueueForTests();
  idles.length = 0;
  (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (cb: () => void) => {
    idles.push(cb);
    return idles.length;
  };
});

afterEach(() => {
  resetStartupQueueForTests();
  if (originalRic === undefined) delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
  else (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = originalRic;
});

describe("طابور الخلفية", () => {
  it("ما بتشتغلش حاجة وقت الإضافة — الشاشة الأولى ليها الأولوية", () => {
    const ran: string[] = [];
    enqueueStartupStep({ name: "أ", run: () => void ran.push("أ") });
    enqueueStartupStep({ name: "ب", run: () => void ran.push("ب") });
    expect(ran).toEqual([]);
    expect(pendingStartupSteps()).toEqual(["أ", "ب"]);
  });

  it("بالترتيب، وخطوة واحدة في كل وقت فراغ", async () => {
    const ran: string[] = [];
    enqueueStartupStep({ name: "أ", run: () => void ran.push("أ") });
    enqueueStartupStep({ name: "ب", run: () => void ran.push("ب") });
    enqueueStartupStep({ name: "ج", run: async () => void ran.push("ج") });

    idles.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toEqual(["أ"]); // واحدة بس

    await flushIdle();
    expect(ran).toEqual(["أ", "ب", "ج"]);
    expect(pendingStartupSteps()).toEqual([]);
  });

  it("خطوة وقعت ما بتوقفش اللي بعدها", async () => {
    const ran: string[] = [];
    enqueueStartupStep({
      name: "بتقع",
      run: () => {
        throw new Error("boom");
      },
    });
    enqueueStartupStep({ name: "بعدها", run: () => void ran.push("بعدها") });
    await flushIdle();
    expect(ran).toEqual(["بعدها"]);
  });

  it("أول لمسة من المستخدم بتوقف الباقي", async () => {
    const ran: string[] = [];
    enqueueStartupStep({ name: "أ", run: () => void ran.push("أ") });
    enqueueStartupStep({ name: "ب", run: () => void ran.push("ب") });
    enqueueStartupStep({ name: "ج", run: () => void ran.push("ج") });

    idles.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toEqual(["أ"]);

    document.dispatchEvent(new Event("pointerdown"));
    expect(pendingStartupSteps()).toEqual([]);

    await flushIdle();
    expect(ran).toEqual(["أ"]);
  });

  it("مفيش خطوة بتعدّي ميزانية الخيط لوحدها من غير ما تتسجّل", () => {
    // الميزانية رقم واحد معلن، والتتبّع بيسجّل زمن كل خطوة (`?trace=open` ← `__openTrace`).
    expect(STEP_BUDGET_MS).toBe(50);
    const src = readFileSync(resolve(process.cwd(), "src/lib/startup-queue.ts"), "utf8");
    expect(src).toContain("traceSince(`خلفية: ${next.name}`");
  });
});
