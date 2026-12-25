import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";

/**
 * **المعرّف المحلي بيتغيّر والبيانات بتفضل** (٢٥ ديسمبر ٢٠٢٦، P0 من المراجعة: بعد الريلود القايمة
 * والرئيسية والعهدة كلهم صفر، والمخزن فيه ٣٠ فاتورة).
 *
 * الجهاز كان فيه ٣ معرّفات محلية: `last` واحد، والفواتير تحت واحد قديم، وفواتير تانية تحت تالت.
 * المفتاح جواه المعرّف (`ocache-v2:u:<id>:<company>|<name>`)، والقراءة كانت بتجرّب سكوبات **معرّف
 * واحد** بس. الصفوف تحت المعرّف القديم ما كانتش بتتقرا من أي مسار.
 */
const OLD = "local-my2zcoea-k0wf94";
const NOW = "local-my365yvi-8vw1th";
const SERVER_USER = "9f1c2b7e-0000-4000-8000-000000000000";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ocache-v2:last", NOW);
  resetOfflineCacheForTests();
});

describe("قراءة قايمة مكتوبة تحت معرّف محلي قديم", () => {
  it("بتلاقيها بالمعرّف الحالي بدل ما ترجّع فاضي", async () => {
    localStorage.setItem(
      `ocache-v2:u:${OLD}:none`,
      JSON.stringify({ invoices: { data: [{ id: "a" }, { id: "b" }], savedAt: Date.now() } }),
    );
    const rows = await readOfflineEntry<{ id: string }[]>("invoices", NOW);
    expect(rows?.length).toBe(2);
  });

  it("والصف المستني مش بيتأثر: القايمة الفاضية تحت المعرّف الحالي ما بتمنعش القراءة", async () => {
    localStorage.setItem(`ocache-v2:u:${NOW}:none`, JSON.stringify({}));
    localStorage.setItem(
      `ocache-v2:u:${OLD}:none`,
      JSON.stringify({ payments: { data: [{ id: "p1", amount: 100 }], savedAt: Date.now() } }),
    );
    const rows = await readOfflineEntry<{ id: string }[]>("payments", NOW);
    expect(rows?.[0]?.id).toBe("p1");
  });
});

describe("حساب سيرفر ما بيقراش ملف محلي", () => {
  it("بيرجّع فاضي بدل ما يخلط بيانات ملف تاني", async () => {
    localStorage.setItem(
      `ocache-v2:u:${OLD}:none`,
      JSON.stringify({ invoices: { data: [{ id: "a" }], savedAt: Date.now() } }),
    );
    const rows = await readOfflineEntry<{ id: string }[]>("invoices", SERVER_USER);
    expect(rows).toBeUndefined();
  });
});

describe("صف فاضي تحت المعرّف الحالي", () => {
  it("ما بيحجبش صف فيه صفوف تحت معرّف محلي قديم", async () => {
    localStorage.setItem(`ocache-v2:u:${NOW}:none`, JSON.stringify({ invoices: { data: [], savedAt: Date.now() } }));
    localStorage.setItem(
      `ocache-v2:u:${OLD}:none`,
      JSON.stringify({ invoices: { data: [{ id: "a" }, { id: "b" }, { id: "c" }], savedAt: Date.now() } }),
    );
    const rows = await readOfflineEntry<{ id: string }[]>("invoices", NOW);
    expect(rows?.length).toBe(3);
  });

  it("ولو كل المعرّفات فاضية، الفاضي هو الإجابة", async () => {
    localStorage.setItem(`ocache-v2:u:${NOW}:none`, JSON.stringify({ invoices: { data: [], savedAt: Date.now() } }));
    localStorage.setItem(`ocache-v2:u:${OLD}:none`, JSON.stringify({ invoices: { data: [], savedAt: Date.now() } }));
    const rows = await readOfflineEntry<{ id: string }[]>("invoices", NOW);
    expect(rows).toEqual([]);
  });
});
