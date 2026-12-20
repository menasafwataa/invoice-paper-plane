import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { listPresence } from "./list-presence";
import { applyQueuedPartyWrites } from "./pending";
import type { QueuedWrite } from "./write-queue";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس عيب «معروض ٠ من ٠» (مراجعة ٢٠ ديسمبر ٢٠٢٦).
 *
 * اللي بيحصل لأي حد بينزّل البرنامج جديد: يسجّل أول عميل، الحفظ ينجح («اتحفظ على الجهاز وبيتبعت
 * لوحده»)، والقايمة تقول «معروض ٠ من ٠ — لا توجد بيانات — أضف أول عميل»، وفوقها في الفوتر
 * «ما نزلش: الخطوة ٤ من ٣٠ — العملاء». يعني الشاشة بتقول له إن اللي حفظه ضاع، وده أول انطباع.
 *
 * الحارس بيغطي القرار اللي على الشاشة (listPresence) والدمج اللي بيجيب صف الطابور فوق قايمة فاضية.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const queuedParty = {
  qid: "q1",
  clientId: "c1",
  createdAt: Date.now(),
  attempts: 0,
  op: "party",
  args: { kind: "customers", id: null, payload: { name: "عميل جديد", phone: "0100" } },
} as unknown as QueuedWrite;

describe("قايمة لسه بتنزّل: الصفوف اللي على الجهاز بتتعرض، والكلام عن «مفيش» بيستنى", () => {
  it("قايمة مش موجودة خالص + صف في الطابور ⇒ الصف ظاهر، والحالة «بتنزّل» مش «أضف أول عميل»", () => {
    // القايمة على الجهاز فاضية تمامًا (مفيش نسخة نزلت).
    const server: never[] = [];
    const rows = applyQueuedPartyWrites(server, [queuedParty], "customers");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("عميل جديد");

    const p = listPresence({ rows: rows.length, busy: true, downloading: true });
    expect(p.rows).toBe(true);
    expect(p.count).toBe(true); // الصف بيتعرض، فالسطر بيقول «معروض ١ من ١»
    expect(p.empty).toBe(false); // ومفيش «أضف أول عميل»
    expect(p.downloading).toBe(false); // مفيش «بتنزّل» وهي فيها صف
  });

  it("قايمة فاضية والتنزيل لسه شغال ⇒ «بتنزّل» بس، مش «٠ من ٠» ومش «أضف أول عميل»", () => {
    const p = listPresence({ rows: 0, busy: true, downloading: true });
    expect(p.downloading).toBe(true);
    expect(p.count).toBe(false);
    expect(p.empty).toBe(false);
    expect(p.rows).toBe(false);
  });

  it("التنزيل خلّف خطوة ما نزلتش (مش شغال دلوقتي) ⇒ برضه «بتنزّل» مش «مفيش بيانات»", () => {
    const p = listPresence({ rows: 0, busy: false, downloading: true });
    expect(p.downloading).toBe(true);
    expect(p.empty).toBe(false);
  });

  it("قايمة نزلت فعلًا وفاضية ⇒ ساعتها بس «لا توجد بيانات»", () => {
    const p = listPresence({ rows: 0, busy: false, downloading: false });
    expect(p.empty).toBe(true);
    expect(p.downloading).toBe(false);
  });

  it("قايمة نزلت جزئيًا ⇒ مفيش «معروض ١ من ٠»: السطر بيتشال والبانر بيقول جزئي", () => {
    // القايمة الرسمية فاضية، والمعروض طرف واحد مستخرج من فاتورة على الجهاز.
    const p = listPresence({ rows: 1, busy: false, downloading: false, partial: true });
    expect(p.rows).toBe(true);
    expect(p.count).toBe(false); // مستحيل يبقى «١ من ٠»
    expect(p.empty).toBe(false);
    const parties = read("src/routes/_authenticated/parties.tsx");
    // الإجمالي في السطر من نفس صفوف الشاشة، مش من القايمة الرسمية (اللي كانت بتطلع ٠).
    expect(parties).toContain('b: String(rows.length)');
    expect(stripComments(parties)).not.toContain('b: String(parties.length)');
    expect(parties).toContain("partial: showingPartial");
  });

  it("والشاشتين بيقروا من القرار ده، مش بيكتبوا الشرط بنفسهم", () => {
    for (const screen of ["src/routes/_authenticated/parties.tsx", "src/routes/_authenticated/products.tsx"]) {
      const src = read(screen);
      expect(src).toContain("listPresence(");
      expect(src).toContain("presence.downloading");
      expect(src).toContain("ListDownloading");
    }
    // «أضف أول عميل/صنف» ما بقتش تظهر لمجرد إن القايمة فاضية.
    expect(read("src/routes/_authenticated/parties.tsx")).not.toContain('{list.length === 0 && !listBusy');
  });
});
