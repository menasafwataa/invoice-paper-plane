import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NAV_CAP, navReport, navStats, pushNav, readNavList, recordNav, screenOf, type NavEntry } from "./nav-timing";

/**
 * عدّاد التنقل بين الشاشات: من لحظة الضغط لحد أول رسم للشاشة الجديدة.
 *
 * مينا (١٦ ديسمبر ٥:٣٣): «من شاشة لشاشة، تقيل» — والقياس اللي عندنا على Chrome مش على موبايله،
 * فالرقم اللي يهم هو رقمه. العدّاد بيسجل آخر ٥٠ تنقل، والشاشة بتعرض آخر/متوسط/أسوأ زمن لكل شاشة،
 * والنص بيتصدّر عشان يبعته.
 */
const entry = (to: string, ms: number, at = 1000) => ({ at, from: "/", to, ms });

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe("سجل التنقل", () => {
  it("بيحفظ آخر ٥٠ تنقل بس — الأقدم بيتشال", () => {
    let list: NavEntry[] = [];
    for (let i = 0; i < NAV_CAP + 7; i++) list = pushNav(list, entry(`/s${i}`, i, i));
    expect(list).toHaveLength(NAV_CAP);
    expect(list[0]!.to).toBe("/s7");
    expect(list[list.length - 1]!.to).toBe(`/s${NAV_CAP + 6}`);
  });

  it("الإحصاء لكل شاشة: آخر زمن، المتوسط، الأسوأ، والعدد", () => {
    const list = [entry("/invoices", 300, 1), entry("/invoices", 500, 2), entry("/invoices", 900, 3), entry("/invoice/x", 1200, 4)];
    const stats = navStats(list);
    const invoices = stats.find((s) => s.screen === "/invoices")!;
    expect(invoices.last).toBe(900);
    expect(invoices.worst).toBe(900);
    expect(invoices.avg).toBe(567);
    expect(invoices.count).toBe(3);
    expect(stats[0]!.screen).toBe("/invoice/x");
  });

  it("مسار فيه معرّف بيتحوّل لاسم شاشة ثابت", () => {
    expect(screenOf("/invoice/9f3c2a7e-1111-2222-3333-444455556666")).toBe("/invoice/:id");
    expect(screenOf("/invoice/42")).toBe("/invoice/:id");
    expect(screenOf("/invoices")).toBe("/invoices");
    expect(screenOf("/statement/customers/9f3c2a7e-1111-2222-3333-444455556666")).toBe("/statement/customers/:id");
  });

  it("النص المصدَّر فيه اسم الشاشة والأرقام", () => {
    const text = navReport([entry("/invoices", 320), entry("/invoices", 410), entry("/invoice/x", 980)]);
    expect(text).toContain("/invoices");
    expect(text).toContain("410");
    expect(text).toContain("980");
  });

  it("التسجيل بيتخزن على الجهاز وبيتقري تاني", () => {
    vi.useFakeTimers();
    recordNav("/", "/invoices", 350);
    recordNav("/invoices", "/invoice/x", 700);
    // الكتابة مؤجّلة (debounce) عشان مجموعة تنقلات تتكتب مرة واحدة — التكلفة على المسار صفر.
    vi.advanceTimersByTime(700);
    vi.useRealTimers();
    const list = readNavList();
    expect(list).toHaveLength(2);
    expect(list[1]!.to).toBe("/invoice/x");
    expect(list[1]!.ms).toBe(700);
  });

  it("التسجيل ما بيرمييش لو التخزين مقفول", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
    try {
      expect(() => recordNav("/", "/invoices", 100)).not.toThrow();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});

describe("العدّاد مركّب على الراوتر", () => {
  it("router.tsx بيبدأ المراقبة، والمراقبة بتسمع للرسم مش للتحميل", () => {
    const router = readFileSync(resolve(process.cwd(), "src/router.tsx"), "utf8");
    expect(router).toMatch(/watchNavigation\(/);
    const timing = readFileSync(resolve(process.cwd(), "src/lib/nav-timing.ts"), "utf8");
    expect(timing).toMatch(/onBeforeNavigate/);
    expect(timing).toMatch(/onRendered/);
  });
});
