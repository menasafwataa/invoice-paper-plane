import { describe, expect, it, vi } from "vitest";
import { balanceSide, inventoryHtml, inventoryPagesHtml, invoiceHtml, invoiceText, quotationHtml, statementHtml, voucherHtml, warmLogo } from "./share";
import type { AppSettings, Invoice, Payment, Quotation } from "./types";

const settings = {
  user_id: "u1",
  store_name: "شركة النور",
  phone: "01000000000",
  address: "شارع الجمهورية",
  currency: "ج.م",
  whatsapp_country_code: "20",
  pricing_mode: "global",
  app_pin_hash: null,
  invoice_footer: null,
  logo_path: "company/logo.png",
  rep_name: null,
  rep_phone: null,
  language: "ar",
  currency_code: null,
  lock_timeout_minutes: -1,
  pin_for_delete: false,
} as AppSettings;

const invoice = {
  id: "i1",
  number: "12",
  invoice_type: "cash_sale",
  party_id: "c1",
  party_name: "عميل",
  party_phone: null,
  subtotal: 50,
  discount: 0,
  total: 50,
  paid_amount: 50,
  notes: null,
  stock_applied: true,
  created_at: "2026-12-02T08:00:00Z",
  invoice_items: [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 1, price: 50, total: 50, discount: 0, unit_factor: 1 }],
} as unknown as Invoice;

const quotation = {
  id: "q1",
  number: "3",
  party_name: "عميل",
  party_phone: null,
  discount: 0,
  total: 50,
  notes: null,
  created_at: "2026-12-02T08:00:00Z",
  items: [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 1, price: 50, total: 50, discount: 0, unit_factor: 1 }],
} as unknown as Quotation;

describe("thermal branding", () => {
  it("thermal invoice carries logo, company name and details at the top", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "thermal80");
    expect(html).toContain("<img");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
    expect(html).toContain("01000000000");
    expect(html).toContain("شارع الجمهورية");
  });
  it("thermal quotation carries the same branding", () => {
    const html = quotationHtml(quotation, settings, "thermal58");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
    expect(html).toContain("01000000000");
  });
  it("A4 invoice keeps its branding", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "a4");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
  });
  it("plain-text receipt (Bluetooth) starts with company name and details", () => {
    const text = invoiceText(invoice, settings);
    expect(text.startsWith("شركة النور\n01000000000 — شارع الجمهورية\n")).toBe(true);
  });
});

describe("balance side labels", () => {
  it("positive keeps the normal direction, negative (credit) flips it", () => {
    // من ناحية المحل: العميل اللي عليه فلوس → (لنا)، والمورد اللي إحنا عليه → (علينا).
    expect(balanceSide(500, false)).toBe("(لنا)");
    expect(balanceSide(-1000, false)).toBe("(علينا)");
    expect(balanceSide(500, true)).toBe("(علينا)");
    expect(balanceSide(-1000, true)).toBe("(لنا)");
    expect(balanceSide(0, false)).toBe("");
  });
  it("the printed account block labels a credit balance as علينا for a customer", () => {
    const bal = { previous: 500, effect: 0, remaining: 0, current: -1000 };
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, bal, "a4");
    // **الكلمات بقت «لنا/علينا»** (زي «الحساب السابق (لنا)» في نفس البلوك): العميل اللي له فلوس
    // عندنا = «علينا»، واللي علينا له = «لنا». التست كان بيتوقع «لكم» واسمه نفسه بيقول «علينا».
    expect(html).toMatch(/رصيد الحساب بعد الفاتورة[^<]*\(علينا\)/);
  });
  it("the statement print carries the side label", () => {
    const html = statementHtml("كشف", "عميل", [], -1000, "ج.م", "(علينا)");
    expect(html).toContain("(علينا)");
  });
});

describe("a purchase on paper", () => {
  const buy = (paid: number) => ({ ...invoice, invoice_type: "purchase", party_name: "مورد", total: 1440, paid_amount: paid, invoice_items: [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 12, price: 120, total: 1440, discount: 0, unit_factor: 1 }] }) as unknown as Invoice;

  it("prints نقدي when it was paid in full", () => {
    expect(invoiceHtml(buy(1440), buy(1440).invoice_items ?? [], settings, undefined, "thermal80")).toContain("فاتورة شراء نقدي");
    expect(invoiceHtml(buy(1440), buy(1440).invoice_items ?? [], settings, undefined, "a4")).toContain("فاتورة شراء نقدي");
    expect(invoiceText(buy(1440), settings)).toContain("فاتورة شراء نقدي");
  });

  it("prints آجل when it was not paid", () => {
    expect(invoiceHtml(buy(0), buy(0).invoice_items ?? [], settings, undefined, "thermal80")).toContain("فاتورة شراء آجل");
  });
});

describe("paged inventory report", () => {
  const rows = Array.from({ length: 401 }, (_, i) => ({ name: `صنف ${i + 1}`, unit: "علبة", qty: 2, cost: 10 }));

  it("keeps a short report as one page with no page line", () => {
    const pages = inventoryPagesHtml("شركة النور", rows.slice(0, 20), "ج.م", settings as unknown as AppSettings);
    expect(pages).toEqual([inventoryHtml("شركة النور", rows.slice(0, 20), "ج.م", settings as unknown as AppSettings)]);
  });

  it("cuts a long report into pages of 55 rows, each with its own header and page number", () => {
    const pages = inventoryPagesHtml("شركة النور", rows, "ج.م", settings as unknown as AppSettings);
    expect(pages).toHaveLength(8);
    expect(pages[0]).toContain("صفحة");
    expect(pages[0]).toContain("1 من 8");
    expect(pages[7]).toContain("8 من 8");
    expect(pages[0]).toContain("تقرير المخزون");
    expect(pages[0]).toContain("القيمة (ج.م)");
    expect(pages[0]).not.toContain("الإجمالي");
    expect(pages[7]).toContain("الإجمالي");
  });
});

describe("statement pages", () => {
  it("splits a long statement into small sheets with the balance only on the last", async () => {
    const { statementPagesHtml } = await import("./share");
    const rows = Array.from({ length: 70 }, (_, i) => ({ date: "2026-11-01T10:00:00Z", label: `فاتورة ${i}`, debit: 10, credit: 0, balance: (i + 1) * 10 }));
    const pages = statementPagesHtml("كشف حساب", "عميل", rows as never, 700, "ج.م");
    expect(pages).toHaveLength(3);
    expect(pages.filter((p) => p.includes("الرصيد الحالي"))).toHaveLength(1);
    expect(pages[2]).toContain("الرصيد الحالي");
    expect(statementPagesHtml("كشف حساب", "عميل", rows.slice(0, 5) as never, 50, "ج.م")).toHaveLength(1);
  });
});

describe("voucher paper", () => {
  const receipt = { id: "p1", party_type: "customer", party_id: "c1", party_name: "a customer", amount: 2000, notes: null, method: "cash", reference: null, created_at: "2026-12-06T00:03:00" } as Payment;

  it("prints no account pair when the balance is unknown", () => {
    const html = voucherHtml(settings, receipt, "a customer", null);
    expect(html).not.toContain("\u0627\u0644\u062d\u0633\u0627\u0628 \u0642\u0628\u0644 \u0627\u0644\u062a\u062d\u0635\u064a\u0644");
    expect(html).toContain("2,000");
  });

  it("prints the pair when the balance is known", () => {
    const html = voucherHtml(settings, receipt, "a customer", -357505);
    expect(html).toContain("-355,505");
    expect(html).toContain("-357,505");
  });

  it("prints a split voucher as one total with each part on its own line", () => {
    const html = voucherHtml(settings, receipt, "a customer", null, [
      { method: "cash", amount: 2000, reference: null },
      { method: "transfer", amount: 500, reference: "TR-9" },
    ]);
    // The total is the sum of the voucher's own parts, never one part's amount.
    expect(html).toContain("2,500");
    expect(html).toContain("2,000");
    expect(html).toContain("TR-9");
  });
});

describe("the logo on a thermal print", () => {
  it("prints from the bytes kept on the phone, not from the network", async () => {
    // A thermal receipt is a canvas capture: an image whose bytes the canvas cannot read is simply
    // not on the paper. The logo is therefore inlined before the capture, from the kept copy.
    const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" });
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => png }));
    vi.stubGlobal("fetch", fetchMock);

    const kept = { ...settings, logo_path: "company/kept-logo.png" } as AppSettings;
    await warmLogo(kept.logo_path);

    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], kept, undefined, "thermal80");
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain("company/kept-logo.png");

    // Once the bytes are on the phone, a second print asks the network for nothing.
    await warmLogo(kept.logo_path);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("still puts the company name at the top when the logo cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) })));
    const missing = { ...settings, logo_path: "company/missing.png", store_name: "شركة النور" } as AppSettings;
    await warmLogo(missing.logo_path);
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], missing, undefined, "thermal80");
    expect(html).toContain("شركة النور");
    vi.unstubAllGlobals();
  });
});

describe("thermal invoice layout", () => {
  const credit = { ...invoice, invoice_type: "credit_sale", total: 2562, paid_amount: 2000 } as unknown as Invoice;
  it("prints the account block in Mena's order: previous, invoice, total, paid, left", () => {
    const bal = { previous: 1200, effect: 562, remaining: 562, current: 1762 };
    for (const paper of ["thermal58", "thermal80"] as const) {
      const html = invoiceHtml(credit, credit.invoice_items ?? [], settings, bal, paper);
      const at = (label: string) => html.search(new RegExp(`>${label}`));
      // **خمسة سطور** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): سابق · فاتورة · إجمالي · مدفوع · باقي.
      // الحساب جوه بلوك الحساب بس: «الإجمالي» بيظهر كمان في جدول الإجماليات فوقه.
      const block = html.slice(html.indexOf("الحساب السابق"));
      const order = [/الحساب السابق/, /[اإ]جمالي الفاتورة/, />الإجمالي/, /المدفوع/, /الباقي/].map((re) => block.search(re));
      expect(order.every((i) => i >= 0), paper).toBe(true);
      expect([...order].sort((a, b) => a - b), paper).toEqual(order);
      expect(html, paper).toContain("1,762");
      expect(html, paper).not.toContain("المتبقي");
      void at;
    }
  });
  it("every surface carries the four lines, text included, even when the balance is missing", () => {
    for (const paper of ["thermal58", "thermal80", "a4"] as const) {
      const html = invoiceHtml(credit, credit.invoice_items ?? [], settings, undefined, paper);
      for (const l of ["الحساب السابق", "جمالي الفاتورة", "الإجمالي", "المدفوع", "الباقي"]) expect(html, `${paper} ${l}`).toContain(l);
      // ٣ سطور بتحتاج رصيد: السابق والإجمالي والباقي (كانوا ٢ قبل سطر «الإجمالي»).
      // **سطرين مش تلاتة**: «الحساب السابق» و«الإجمالي». سطر رصيد الحساب (الحالي/بعد الفاتورة)
      // بيتشال خالص لما مفيش أي رصيد — ما بنطبعش «غير متاح» في سطر مالوش مصدر.
      expect(html.split("الرصيد غير متاح").length - 1, paper).toBe(2);
    }
    const text = invoiceText(credit, settings);
    const accText = text.slice(text.indexOf("الحساب السابق"));
    const at = ["الحساب السابق", "إجمالي الفاتورة", "الإجمالي", "المدفوع", "الباقي"].map((l) => accText.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("without a party account, الباقي is the unpaid part of the invoice (562), and returns have no paid line", () => {
    // بيع سريع: لا id ولا اسم — مفيش حساب خالص، فالورق بيقول «الباقي».
    const noParty = { ...credit, party_id: null, party_name: null } as unknown as Invoice;
    const html = invoiceHtml(noParty, noParty.invoice_items ?? [], settings, undefined, "thermal58");
    expect(html).toContain("الباقي");
    // والمبلغ بوحدة زي باقي الورق.
    expect(html).toMatch(/562<\/span> <span class="u">ج\.م<\/span>/);
    // The balance could not be loaded: the line says so instead of vanishing.
    expect(html).not.toContain("الرصيد غير متاح");
    const none = { ...credit, party_id: null, party_name: null } as unknown as Invoice;
    expect(invoiceHtml(none, none.invoice_items ?? [], settings, undefined, "thermal58")).not.toContain("الحساب السابق");
    // اسم مكتوب على فاتورة نقدية مش حساب (قرار مينا، ١٧ ديسمبر ٢٠٢٦): مفيش «الحساب السابق» ولا
    // «الحساب الحالي»، والورق بيقول «الباقي» — ومش بيطبع «غير متاح» ولا صفر مكان رقم.
    const typed = { ...credit, party_id: null, party_name: "عميل جديد" } as unknown as Invoice;
    const typedHtml = invoiceHtml(typed, typed.invoice_items ?? [], settings, { previous: 0, effect: 562, remaining: 562, current: 562 }, "thermal58");
    expect(typedHtml).not.toContain("الحساب السابق");
    expect(typedHtml).toContain("الباقي");
    expect(typedHtml).not.toContain("الرصيد غير متاح");
    expect(invoiceHtml(credit, credit.invoice_items ?? [], settings, undefined, "a4")).toContain("الرصيد غير متاح");
    const ret = { ...credit, invoice_type: "sale_return" } as unknown as Invoice;
    // قاعدة مينا (٢٠ ديسمبر ٢٠٢٦): المرتجع بيطبع الخمس سطور، و«المدفوع» فيه ٠.
    expect(invoiceHtml(ret, ret.invoice_items ?? [], settings, undefined, "thermal58")).toContain("المدفوع");
  });
  it("keeps the header as real lines and fixes the number columns for 58mm", () => {
    const html = invoiceHtml(credit, credit.invoice_items ?? [], settings, undefined, "thermal58");
    expect(html).toContain('class="hdr"');
    expect(html).toContain("width:48px");
    expect(html).toContain('class="num');
  });
});

describe("A4 sheet follows the old program", () => {
  it("previous account, invoice, sum, paid, account now", () => {
    const bal = { previous: 2791, effect: 2650, remaining: 2650, current: 5441 };
    // البنود بتطابق الإجمالي، عشان الورقة ما تطبعش سطر «فرق في الفاتورة» (اللي بيحتوي كلمة «الإجمالي»
    // جوه جملته ويلخبط البحث عن ترتيب السطور).
    const items = [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 1, price: 2650, total: 2650, discount: 0, unit_factor: 1 }];
    const inv = { ...invoice, total: 2650, subtotal: 2650, discount: 0, paid_amount: 0, invoice_type: "sale", invoice_items: items } as unknown as Invoice;
    const html = invoiceHtml(inv, items, settings, bal, "a4");
    // The account block, not the whole sheet: «إجمالي الفاتورة» also appears in the items table.
    const acc = html.slice(html.indexOf('class="acc"'));
    // بنقيس على عنوان السطر نفسه (`class="k">…`)، مش على أي كلمة في البلوك: قيمة سطر تاني ممكن
    // تحتوي نفس الكلمة.
    // سطر «الإجمالي» (السابق + الفاتورة) اتشال: كان بيطبع نفس رقم «الحساب الحالي» تحته بالحرف.
    /**
     * **الرقمين باسمهم** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): الورق بيطبع «الباقي من الفاتورة» و«رصيد الحساب
     * بعد الفاتورة». الرقم ما اتغيّرش — الاسم اللي كان مضلّل («الباقي» لرصيد الحساب) هو اللي اتصلح.
     */
    // **الكلمات بقت «لنا/علينا»** (٣٠ ديسمبر ٢٠٢٦): الرصيد الموجب على عميل = «لنا» عندنا.
    const at = ["الحساب السابق (لنا)", "إجمالي الفاتورة", "الإجمالي", "المدفوع", "الباقي من الفاتورة", "رصيد الحساب بعد الفاتورة (لنا)"].map(
      (l) => acc.indexOf(`class="k">${l}`),
    );
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain("5,441");
    expect(html).toContain("2,791");
  });
});

describe("no empty cell in the printed tables", () => {
  // Mena opens the PDF and reads it cell by cell: an empty الصنف or الكمية cell is a sheet that
  // looks broken even when the data is there. Every cell of an item line carries something. The
  // totals row is a spacer row by design, so it is skipped.
  const emptyCellsIn = (html: string, open: string) => {
    const start = html.indexOf(open);
    if (start < 0) return ["no table"];
    const block = html.slice(start, html.indexOf("</table>", start));
    const body = block.slice(block.indexOf("<tbody>"));
    const rows = body.split("<tr").slice(1).filter((r) => !/^\s*class="tot"/.test(r));
    const out: string[] = [];
    for (const row of rows) {
      for (const m of row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)) {
        const attrs = m[1] ?? "";
        const inner = m[2] ?? "";
        if (/class="f"/.test(attrs)) continue;
        if (inner.replace(/<[^>]*>/g, "").trim() === "") out.push(`empty cell ${attrs.trim()}`);
      }
    }
    return out;
  };
  const emptyCells = (html: string, tableClass: string) => emptyCellsIn(html, `<table class="${tableClass}"`);

  // The A4 sheet is the paper Mena sends to the customer. The thermal receipt is a narrow till
  // slip with its own layout and spacer cells, so it is checked separately when it is next touched.
  it("the A4 invoice items table has no blank cell in any line", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "a4");
    expect(emptyCells(html, "items")).toEqual([]);
  });

  it("the thermal receipt table has no blank cell in any line", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "thermal80");
    expect(emptyCellsIn(html, "<table>")).toEqual([]);
  });

  it("the thermal receipt carries the currency, the item unit and one date shape", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "thermal80");
    expect(html).toContain("02/12/2026");
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(html).toMatch(/50<\/span> <span class="u">ج\.م<\/span>/);
    // والوحدة على شمال الرقم (زي الـA4)، مش على يمينه: الرقم معزول LTR لوحده والوحدة برّاه.
    expect(html).not.toMatch(/<span style="direction:ltr;unicode-bidi:isolate">[^<]*ج\.م/);
    expect(html).toContain("قطعة");
  });

  it("the totals row says the unit once and leaves the price cell empty", () => {
    const a4 = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "a4");
    const th = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "thermal80");
    /**
     * **٣١٣** (٢٣ ديسمبر ٢٠٢٦، مينا): سطر الإجمالي كان «٣» تحت الكمية و«—» تحت السعر، والعميل
     * يقراها «٣ إيه؟». بقى الرقم **مع الوحدة** في خانة واحدة، وخانة السعر فاضية بلا شرطة.
     */
    for (const html of [a4, th]) {
      const row = /<tr class="tot">.*?<\/tr>/.exec(html)?.[0] ?? "";
      expect(row).toContain("إجمالي البنود");
      expect(row).not.toContain(">—<");
      expect(row).toMatch(/>\s*\d+\s*[^<]*</);
    }
  });

  it("no green on the A4 sheet: the account highlight is a rule and bold, and zero is grey", () => {
    const bal = { previous: 0, effect: 300, remaining: 300, current: 300 };
    const a4 = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, bal, "a4");
    // الأخضر معناه «اتسدد»، والصف اللي عليه فلوس مش مسدد.
    expect(a4).not.toContain("#a8e0c5");
    expect(a4).toContain("tr.hl td{font-weight:800;border-top:2px solid #000}");
    // الصفر محايد رمادي، مش رقم أسود عريض.
    expect(a4).toContain('<span class="z">');
  });

  it("the A4 account block is its own table, hugging the right, with no empty box beside it", () => {
    const bal = { previous: 500, effect: 200, remaining: 200, current: 700 };
    const a4 = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, bal, "a4");
    // الجدول بعرض محتواه ومحاذي لليمين: قبل كده كان ممدود على الورقة، فطلع مستطيل فاضي على شماله.
    expect(a4).toContain("table.acc{margin-top:0;width:auto;margin-inline-start:auto");
    // ومفيش خانة فاضية (td.f) في سطوره.
    const block = a4.slice(a4.indexOf('<table class="acc"'), a4.indexOf("</table>", a4.indexOf('<table class="acc"')));
    expect(block).not.toContain('class="f"');
    const cells = [...block.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => (m[1]!.match(/<td/g) ?? []).length);
    expect(cells.every((n) => n === 2)).toBe(true);
  });

  it("an item with no unit still prints its name and numbers", () => {
    const bare = { ...invoice, invoice_items: [{ product_id: "x", product_name: "صنف بلا وحدة", qty: 2, price: 10, total: 20, discount: 0 }] } as unknown as Invoice;
    const html = invoiceHtml(bare, bare.invoice_items ?? [], settings, undefined, "a4");
    expect(emptyCells(html, "items")).toEqual([]);
    expect(html).toContain("صنف بلا وحدة");
  });
});
