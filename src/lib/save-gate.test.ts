import { describe, expect, it } from "vitest";
import { createSaveGate } from "./save-gate";

/**
 * **الحفظ المؤجّل ما بيستناش نفسه** (٢٥ ديسمبر ٢٥ ديسمبر ٢٠٢٦، vc272): البوابة كانت بتتقفل، والإفكت
 * كان بينادي الحفظ الجديد **قبل** ما يفتحها — فالحفظ الجديد يستنى نفسه للأبد: الزرار بيتداس، مفيش
 * مستند، مفيش رسالة خطأ.
 */
const hang = () => new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 100));

describe("بوابة الحفظ المؤجّل", () => {
  it("الحفظ الجديد ما بيلاقيش البوابة مقفولة (مفيش انتظار لنفسه)", async () => {
    const gate = createSaveGate();
    const waiting = gate.open(); // الحفظ الأول: بيستنى
    expect(gate.pending).toBe(true);
    const release = gate.resume(); // الرندر الجديد: بيفتح البوابة قبل ما ينادي
    expect(gate.pending).toBe(false);
    // اللي نادى الحفظ الأول لسه مستني — وبيخلص لما الجديد يخلص.
    const raced = await Promise.race([waiting.then(() => "released"), hang()]);
    expect(raced).toBe("hung");
    release?.();
    expect(await Promise.race([waiting.then(() => "released"), hang()])).toBe("released");
  });

  it("حفظ تاني وهو مستني ما بيقفلش بوابة تانية", async () => {
    const gate = createSaveGate();
    const first = gate.open();
    const second = gate.open();
    expect(first).toBe(second);
    const release = gate.resume();
    release?.();
    await first;
  });

  it("settle بيسيب البوابة مفتوحة", () => {
    const gate = createSaveGate();
    void gate.open();
    gate.settle();
    expect(gate.pending).toBe(false);
  });

  /**
   * **العيب اللي وقّع الحفظ على تليفون مينا** (٢٨ ديسمبر ٢٠٢٦): «جاري الحفظ وما اتحفظش».
   *
   * الإفكت اللي بيفتح البوابة كان أول سطر فيه `if (!pendingSave.current) return;`. فلو العلم
   * اتصفّر قبل ما الإفكت يشتغل (نداء حفظ تاني، أو الحوار اترسم من جديد)، الإفكت كان بيرجع من غير
   * ما ينادي `resume()` — والوعد اللي `saveInner` مستنيه ما بيتحلّش أبدًا. القاعدة الجديدة: الإفكت
   * بيفرّج **قبل** أي شرط، فمهما كانت الحالة اللي مستني بيتفرّج.
   */
  it("إفكت جاي بعد ما العلم اتصفّر بيفرّج اللي مستني (مفيش تعليق للأبد)", async () => {
    const gate = createSaveGate();
    let pendingSave = true;
    const waiting = gate.open();
    pendingSave = false; // العلم اتصفّر قبل الإفكت
    const release = gate.resume(); // الإفكت الجديد: بيفرّج قبل أي شرط
    if (!pendingSave) release?.();
    expect(await Promise.race([waiting.then(() => "released"), hang()])).toBe("released");
  });

  it("سقف الانتظار بيفرّج المستني حتى لو مفيش حد نادى الحفظ", async () => {
    const gate = createSaveGate();
    const waiting = gate.open();
    // المؤقّت (٢ ثانية في الشاشة) بينادي resume/settle — هنا بنمثّله مباشرة.
    const releaseWaiting = gate.resume();
    releaseWaiting?.();
    expect(await Promise.race([waiting.then(() => "released"), hang()])).toBe("released");
  });
});
