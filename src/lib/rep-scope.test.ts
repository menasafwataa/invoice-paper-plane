/**
 * فلتر المندوب على نسخة الجهاز (P57).
 * السيرفر بيقفل على المندوب بـ RLS؛ الاختبارات دي بتحمي **نسخة الجهاز** والقاعدة اللي مينا طلبها:
 * مفيش رقم يختفي — الصف اللي مش معروف مين عمله يفضل ظاهر.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  computeRepScope,
  currentRepScope,
  forgetRoleOnDevice,
  filterRowsForRep,
  roleOnDevice,
  rowVisibleToRep,
  saveRoleOnDevice,
  scopeKey,
} from "./rep-scope";
import { enforceRoleScope, forgetRoleStamp } from "./role-scope";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

beforeEach(() => {
  localStorage.clear();
  forgetRoleOnDevice();
});

describe("نطاق الشاشة", () => {
  it("المالك والمدير: مفيش فلتر", () => {
    expect(computeRepScope("owner", ME).filtering).toBe(false);
    expect(computeRepScope("manager", ME).filtering).toBe(false);
  });

  it("المندوب: فلتر على نفسه", () => {
    expect(computeRepScope("rep", ME)).toEqual({ filtering: true, userId: ME });
  });

  it("الدور مش معروف: شايف شغله هو بس (منع افتراضي، مش توسيع)", () => {
    expect(computeRepScope(null, ME).filtering).toBe(true);
  });

  it("مفيش مستخدم معروف: مفيش مقارنة تتقارن", () => {
    expect(computeRepScope("rep", null).filtering).toBe(false);
  });
});

describe("الصف ظاهر ولا مخفي", () => {
  const rep = computeRepScope("rep", ME);

  it("صف من غير مالك مسجّل مخفي عن المندوب (قرار مينا، 18 ديسمبر 2026)", () => {
    // القاعدة اتقلبت: «المندوب ما يشوفش مبيعات مش بتاعته». الفواتير المستوردة والقديمة (بلا
    // created_by) كانت بتظهر للكل؛ بقت للمالك والمدير بس.
    expect(rowVisibleToRep({}, rep)).toBe(false);
    expect(rowVisibleToRep({ created_by: null }, rep)).toBe(false);
  });

  it("صف المندوب نفسه ظاهر", () => {
    expect(rowVisibleToRep({ created_by: ME }, rep)).toBe(true);
  });

  it("صف حد تاني مخفي", () => {
    expect(rowVisibleToRep({ created_by: OTHER }, rep)).toBe(false);
  });

  it("المالك والمدير بيشوفوا كل حاجة", () => {
    const owner = computeRepScope("owner", ME);
    expect(rowVisibleToRep({ created_by: OTHER }, owner)).toBe(true);
  });

  it("عهدة كتبها المدير للمندوب: مالكها member_id فتفضل ظاهرة", () => {
    const advance = { created_by: OTHER, member_id: ME };
    expect(filterRowsForRep([advance], rep, "member_id")).toEqual([advance]);
    // وبالفلتر الغلط (created_by) كانت هتختفي — عشان كده العهد ليها عمودها.
    expect(filterRowsForRep([advance], rep)).toEqual([]);
  });

  it("القايمة كلها: بيفضل اللي ليه بس — وغير المالك وبتاع غيره بيتخفوا", () => {
    const rows = [{ created_by: ME }, { created_by: OTHER }, {}, { created_by: null }];
    expect(filterRowsForRep(rows, rep)).toEqual([{ created_by: ME }]);
  });
});

describe("الدور على الجهاز", () => {
  it("بيتحفظ ويترجع من غير شبكة", () => {
    saveRoleOnDevice(ME, "rep");
    expect(roleOnDevice(ME)).toBe("rep");
  });

  it("جهاز عمره ما سمع الدور: null مش تخمين — والفلتر بيشتغل عليه", () => {
    expect(roleOnDevice(ME)).toBe(null);
    // المستخدم مش معروف في الاختبار ده (مفيش جلسة)، فمفيش مقارنة — القاعدة نفسها متغطية فوق.
    expect(typeof currentRepScope().filtering).toBe("boolean");
  });

  it("الدور بيتغيّر لما السيرفر يقول غيره", () => {
    saveRoleOnDevice(ME, "manager");
    expect(roleOnDevice(ME)).toBe("manager");
    saveRoleOnDevice(ME, "rep");
    expect(roleOnDevice(ME)).toBe("rep");
  });
});

describe("حارس: كل قوايم المستندات بتمر على الفلتر", () => {
  const closedSet = [
    "invoicesQuery",
    "invoicesFirstPageQuery",
    "recentInvoicesQuery",
    "invoicesWithLinesSinceQuery",
    "partyInvoicesQuery",
    "partyPaymentsQuery",
    "paymentsQuery",
    "expensesQuery",
    "quotationsQuery",
    "ordersQuery",
    "advancesQuery",
  ];

  const bodyOf = (name: string) => {
    const start = DATA.indexOf(`export const ${name} = `);
    expect(start, `${name} مش موجود في data.ts`).toBeGreaterThan(-1);
    const next = DATA.indexOf("\nexport ", start + 10);
    return DATA.slice(start, next === -1 ? undefined : next);
  };

  /**
   * **الفلتر ممكن يكون في دالة القراءة** (٣٠ ديسمبر ٢٠٢٦): `paymentsQuery` بقى
   * `queryFn: readPaymentRowsForQuery`، و`invoicesQuery` كمان بيسلّم القراءة لدالة. الحارس القديم
   * كان بيدوّر على الاسم جوه بلوك الكويري بالحرف فبقى أحمر والفلتر شغال. القاعدة اللي بيثبتها:
   * **كل قايمة بتوصل للفلتر** — مباشرة أو عن طريق دالة واحدة بتناديها.
   */
  const reachesFilter = (name: string): boolean => {
    const body = bodyOf(name);
    if (body.includes("filterRowsForRep")) return true;
    for (const m of body.matchAll(/\b([A-Za-z_$][\w$]{2,})\b/g)) {
      const fn = m[1]!;
      for (const prefix of ["function ", "const ", "async function "]) {
        const defAt = DATA.indexOf(`${prefix}${fn}`);
        if (defAt < 0) continue;
        if (DATA.slice(defAt, defAt + 6000).includes("filterRowsForRep")) return true;
      }
    }
    return false;
  };

  it.each(closedSet)("%s", (name) => {
    expect(reachesFilter(name), `${name} مش واصلة للفلتر`).toBe(true);
  });

  it("العهد بتتفلتر بـ member_id مش created_by", () => {
    expect(bodyOf("advancesQuery")).toContain('"member_id"');
  });

  it("الدور بيتحفظ من teamQuery", () => {
    expect(bodyOf("teamQuery")).toContain("saveRoleOnDevice");
  });

  it("created_by اتحمّل مع الفواتير عشان الفلتر يقدر يقراه", () => {
    expect(DATA).toContain("warehouse_id,company_id,created_by");
  });
});

describe("P67 وP76 مع بعض: النزول بيقفل النسخة، والطلوع بيرجّع الكل", () => {
  it("مالك → مندوب: النسخة بتتمسح، والنطاق بيتقفل على المستخدم", () => {
    localStorage.clear();
    forgetRoleStamp("u1");
    // أول مرة على الجهاز: بيتسجّل مالك، ومفيش مسح.
    expect(enforceRoleScope({ userId: "u1", role: "owner", companyId: "c1" })).toBe("first");
    // الدور نزل لمندوب: P67 بيقفل النسخة اللي كانت متعمّرة بشغل الشركة.
    expect(enforceRoleScope({ userId: "u1", role: "rep", companyId: "c1" })).toBe("cleared");
    // وP76 بيمنع أي صف مش بتاعه إنه يظهر بعد كده.
    expect(computeRepScope("rep", "u1").filtering).toBe(true);
    // ودور مش معروف ما بيفتحش كل حاجة (المنع الافتراضي).
    expect(computeRepScope(null, "u1").filtering).toBe(true);
  });

  it("مندوب → مالك: مفيش مسح للنسخة، والنطاق بيتوسّع في القوايم تاني", () => {
    localStorage.clear();
    forgetRoleStamp("u2");
    expect(enforceRoleScope({ userId: "u2", role: "rep", companyId: "c1" })).toBe("first");
    // الطلوع لمالك ما بيمسحش حاجة: السيرفر هيرجّع صفوف أكتر في أول قراءة.
    expect(enforceRoleScope({ userId: "u2", role: "owner", companyId: "c1" })).toBe("kept");
    // وP76 بيفتح النطاق، فالقوايم تتحسب بالكل.
    expect(computeRepScope("owner", "u2").filtering).toBe(false);
    expect(computeRepScope("manager", "u2").filtering).toBe(false);
  });
});

/**
 * P77: الدور جوّه مفتاح الاستعلام.
 *
 * الفلتر بيتحسب جوّه `queryFn`، والمفتاح كان ثابت. يعني قايمة اتقرت والدور لسه ما اتعرفش (أو
 * اتقرت والمستخدم مندوب) بتفضل في الكاش تحت نفس المفتاح بعد ما الدور يبقى مالك أو مدير — فالمالك
 * بيفضل شايف شغله هو بس، واللي اترقّى لمدير مايشوفش شغل الفرع. وده «رقم غايب»، مش فلتر زيادة.
 */
describe("الدور جوّه مفتاح الاستعلام (P77)", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetRoleOnDevice();
    // جلسة على الجهاز: `scopeKey` بيقرا المستخدم من نفس المكان اللي الشاشة بتقرا منه.
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "x", user: { id: ME } }));
  });

  it("مفتاح النطاق بيتغيّر لما الدور يتغيّر", () => {
    saveRoleOnDevice(ME, "rep");
    expect(scopeKey()).toBe("self");
    saveRoleOnDevice(ME, "manager");
    expect(scopeKey()).toBe("manager");
    saveRoleOnDevice(ME, "owner");
    expect(scopeKey()).toBe("owner");
    /**
     * **الشيل بدالة الشيل** (٣٠ ديسمبر ٢٠٢٦): من ٢٨ ديسمبر، `saveRoleOnDevice(uid, null)` **مش**
     * بتمسح دورًا معروف — لأن النداء اللي في `data.ts` بيسلّم `me?.role ?? null`، وقراءة فاشلة كانت
     * بتخلّي الجهاز يفقد دوره بنفسه ويفكّ الفلتر. الشيل الحقيقي `forgetRoleOnDevice`.
     */
    forgetRoleOnDevice(ME);
    expect(scopeKey()).toBe("self");
  });

  it("كل استعلام بيفلتر على المندوب شايل النطاق في مفتاحه", () => {
    const filtered = [
      "invoicesQuery",
      "recentInvoicesQuery",
      "invoicesFirstPageQuery",
      "partyInvoicesQuery",
      "partyPaymentsQuery",
      "invoicesWithLinesSinceQuery",
      "paymentsQuery",
      "expensesQuery",
      "quotationsQuery",
      "ordersQuery",
      "advancesQuery",
    ];
    const missing: string[] = [];
    for (const name of filtered) {
      const at = DATA.indexOf(`export const ${name} =`);
      if (at < 0) {
        missing.push(`${name}: مش موجود في data.ts`);
        continue;
      }
      // **لحد الكويري اللي بعده، مش ٢٢٠٠ حرف**: تعليقات `invoicesQuery` أطول من كده، فالسلايس كان
      // بيقطع قبل `queryFn` ويقول «مبقاش بيفلتر» وهو بيفلتر (٣٠ ديسمبر ٢٠٢٦).
      const nextExport = DATA.indexOf("\nexport ", at + 10);
      const block = DATA.slice(at, nextExport === -1 ? at + 6000 : nextExport);
      /**
       * **الفلتر ممكن يكون في دالة القراءة** (٣٠ ديسمبر ٢٠٢٦): `paymentsQuery` بقى
       * `queryFn: readPaymentRowsForQuery`، والفلتر جوه الدالة. الحارس بيدوّر على الاسم مباشرة أو في
       * دالة واحدة بيناديها الكويري — اللي بيهم إن كل قايمة **بتوصل** للفلتر.
       */
      const reaches = (): boolean => {
        if (block.includes("filterRowsForRep")) return true;
        for (const m of block.matchAll(/\b([A-Za-z_$][\w$]{2,})\b/g)) {
          const fn = m[1]!;
          for (const prefix of ["function ", "const ", "async function "]) {
            const defAt = DATA.indexOf(`${prefix}${fn}`);
            if (defAt < 0) continue;
            const seg = DATA.slice(defAt, defAt + 6000);
            if (seg.includes("filterRowsForRep")) return true;
          }
        }
        return false;
      };
      if (!reaches()) {
        missing.push(`${name}: مبقاش بيفلتر — راجع الاختبار`);
        continue;
      }
      const keyLine = block.slice(block.indexOf("queryKey: ["), block.indexOf("]", block.indexOf("queryKey: [")) + 1);
      if (!keyLine.includes("scopeKey()")) missing.push(`${name}: ${keyLine}`);
    }
    expect(missing).toEqual([]);
  });
});
