// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { addBlock, takeInvoiceNumber } from "./invoice-numbers";

/**
 * **مفيش ورقة من غير رقم** (٢٣ ديسمبر ٢٠٢٦، المراجع ٢٥٧).
 *
 * على جهاز محلي بالكامل مفيش بلوك أرقام محجوز من السيرفر، فـ`takeInvoiceNumber` كانت بترجّع `null`:
 * فاتورة محفوظة ومدفوعة برقم «مسودة»، والطباعة بتسأل «تطبع من غير رقم؟». الورقة اللي بتوصل للعميل
 * من غير رقم مش هتفرّقها عن أي ورقة تانية.
 *
 * القاعدة دلوقتي: الجهاز يدّي رقم من سلسلة محلية بتزيد عليه (`L-CS-00001`)، والبادئة `L` عشان ما
 * تتلخبطش مع أرقام السيرفر لو البلوك وصل بعدين.
 */
const UID = "u-numbers";

beforeEach(() => localStorage.clear());

describe("أرقام الفواتير على الجهاز", () => {
  it("من غير بلوك محجوز: أول فاتورة بتاخد رقم محلي", () => {
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-00001");
  });

  it("العدّاد بيمشي لقدام وما بيرجعش بعد إعادة الفتح", () => {
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-00001");
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-00002");
    // نفس التخزين، قراءة جديدة (زي إعادة فتح البرنامج)
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-00003");
  });

  it("سلسلة واحدة مشتركة لكل الأنواع", () => {
    /**
     * **رقم واحد مشترك** (٢٤ ديسمبر ٢٠٢٦، ٣٣٦/٣٣٨): كل نوع كان ليه عدّاده، والشاشة بتعرض آخر الأرقام
     * بلا بادئة — ففاتورة ومرتجع وسند وعرض سعر كلهم طلعوا «00001» في نفس اليوم. العدّاد بقى واحد
     * (`invoice-numbers.ts:252-276`)، فالرقم التاني بيكمّل من الأول مهما اختلف النوع.
     */
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-00001");
    expect(takeInvoiceNumber(UID, "purchase")).toBe("L-PU-00002");
  });

  it("لما يبقى فيه بلوك من السيرفر، الرقم بييجي منه مش من المحلي", () => {
    addBlock(UID, 4200, 4202);
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("CS-04200");
    // والبلوك خلص ⇒ رجعنا للمحلي ببادئته، مش لرقم سيرفر وهمي
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("CS-04201");
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("CS-04202");
    /**
     * **بعد البلوك: البادئة `L` والأرضية محترمة** (٢٣ ديسمبر ٢٠٢٦، ٢٥٧ + `invoice-numbers.ts:150-157`):
     * الرقم المحلي ما بينزلش تحت آخر رقم اتصدر، فبعد ٤٢٠٢ بيكمّل ٤٢٠٣ ببادئة `L` — مش `00001`
     * (اللي كان هيرجع العدّاد لورا على جهاز فيه أرقام).
     */
    expect(takeInvoiceNumber(UID, "cash_sale")).toBe("L-CS-04203");
  });
});
