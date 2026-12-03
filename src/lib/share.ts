import type { AppSettings, Invoice, InvoiceItem, Payment, Quotation } from "./types";
import { INVOICE_TYPE_LABELS, invoiceExtras, isPurchaseSide } from "./types";
import { formatDate, formatDateTime, formatMoney } from "./format";
import { getDir, getLang, t } from "./i18n";
import type { InvoiceBalance, StatementRow } from "./accounting";
import { getPaper as storedPaper, pageCss, paperWidthPx, printableWidthMm, pxToMm, type Paper } from "./print-settings";

/** A document can ask for a specific paper (the invoice PDF is always A4); otherwise the device setting applies. */
let paperOverride: Paper | null = null;
const getPaper = (): Paper => paperOverride ?? storedPaper();
import { supabase } from "@/integrations/supabase/client";

/** Public URL of the company logo (the branding bucket is public). */
export function logoPublicUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const { data } = supabase.storage.from("branding").getPublicUrl(path);
  return data?.publicUrl ?? null;
}

function logoImg(settings: AppSettings | null | undefined): string {
  const url = logoPublicUrl(settings?.logo_path);
  return url ? `<img src="${escapeHtml(url)}" alt="" crossorigin="anonymous" style="max-height:64px;max-width:180px;object-fit:contain;margin-bottom:6px" />` : "";
}

export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Builds a wa.me link. Local numbers starting with 0 get the store's country code. */
export function whatsappUrl(text: string, phone?: string | null, countryCode = "20"): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = countryCode + digits.slice(1);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function openWhatsapp(text: string, phone?: string | null, countryCode?: string) {
  window.open(whatsappUrl(text, phone, countryCode), "_blank", "noopener");
}

export async function shareText(text: string): Promise<"shared" | "copied"> {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch {
      /* user cancelled or unsupported: fall back to copy */
    }
  }
  await navigator.clipboard.writeText(text);
  return "copied";
}

const promoSaved = (items: Array<{ promo_discount?: number | null }>) => items.reduce((s, it) => s + (Number(it.promo_discount) || 0), 0);

/**
 * Who a balance favors, as a print label: positive keeps the normal direction (a customer owes us
 * → عليكم, we owe a supplier → علينا) and a negative (credit) balance flips it.
 */
export function balanceSide(amount: number, purchaseSide: boolean): string {
  const credit = Number(amount) < -0.004;
  return credit !== purchaseSide ? t("(علينا)") : t("(عليكم)");
}

export function invoiceText(invoice: Invoice, settings: AppSettings | null, bal?: InvoiceBalance): string {
  const items = invoice.invoice_items ?? [];
  const lines = items.map((it, i) => `${i + 1}. ${it.product_name}${Number(it.discount) > 0 ? ` (−${Number(it.discount)}%)` : ""}${it.promo_name ? ` 🎁 ${it.promo_name}` : ""} × ${formatMoney(it.qty)} = ${formatMoney(it.total)}`);
  const party = isPurchaseSide(invoice.invoice_type) ? t("المورد") : t("العميل");
  return (
    `${settings?.store_name || t("مبيعاتي")}\n` +
    (settings?.phone || settings?.address ? `${[settings?.phone, settings?.address].filter(Boolean).join(" — ")}\n` : "") +
    `${INVOICE_TYPE_LABELS[invoice.invoice_type]} ${t("رقم:")} ${invoice.number || ""}\n` +
    `${party}: ${invoice.party_name || t("نقدي")}\n` +
    `${t("التاريخ:")} ${formatDateTime(invoice.created_at)}\n` +
    `------------------------\n` +
    lines.join("\n") +
    `\n------------------------\n` +
    `${t("الإجمالي:")} ${formatMoney(invoice.subtotal)}\n` +
    `${t("الخصم:")} ${formatMoney(invoice.discount)}\n` +
    (promoSaved(items) > 0 ? `${t("وفّرت من عروض الكميات:")} ${formatMoney(promoSaved(items))}\n` : "") +
    invoiceExtras(invoice).map((e) => `${e.name}: ${formatMoney(e.amount)}\n`).join("") +
    `${t("الصافي:")} ${formatMoney(invoice.total)} ${settings?.currency || ""}` +
    `\n${t("المدفوع:")} ${formatMoney(invoice.paid_amount)}` +
    (invoice.notes ? `\n${t("ملاحظات:")} ${invoice.notes}` : "") +
    (bal ? `\n------------------------\n${t("حساب {party}", { party })}\n${t("الرصيد السابق:")} ${formatMoney(bal.previous)}\n${t("الباقي من الفاتورة:")} ${formatMoney(bal.remaining)}\n${t("الرصيد الحالي:")} ${formatMoney(bal.current)} ${settings?.currency || ""}` : "") +
    (settings?.invoice_footer ? `\n\n${settings.invoice_footer}` : "")
  );
}

const PRINT_CSS = `
  *{box-sizing:border-box} body{font-family:"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif;margin:0;padding:16px;color:#1f2d2d;background:#fff}
  .doc{max-width:720px;margin:0 auto}
  .head{text-align:center;border-bottom:2px solid #1d7471;padding-bottom:10px;margin-bottom:10px}
  .head h2{margin:0;color:#1d7471;font-family:"Cairo",sans-serif}
  .muted{color:#5d6b6b;margin:3px 0;font-size:13px}
  table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}
  th{background:#1d7471;color:#fff;padding:6px;border:1px solid #d9dede}
  td{padding:6px;border:1px solid #d9dede;text-align:center}
  td.name{text-align:start}
  .sum p{margin:4px 0;font-size:14px}
  .foot{margin-top:20px;text-align:center;color:#6b7777;font-size:12px}
`;

const docOpen = () => `<div class="doc" dir="${getDir()}" lang="${getLang()}">`;

const A4_INVOICE_CSS = `<style>
  .inv2{font-size:13px;color:#000}
  .inv2 table{margin:0;font-size:13px}
  .inv2 .hd{display:grid;grid-template-columns:1fr 1fr 1fr;row-gap:10px;font-weight:700;padding:4px 2px 12px;border-bottom:1px solid #000;margin-bottom:14px}
  .inv2 .hd .c{text-align:center}.inv2 .hd .l{text-align:end}
  .inv2 .hd img{max-height:44px;max-width:140px;vertical-align:middle}
  .inv2 table.items th{background:#f1f1f1;color:#000;border:1px solid #bbb;padding:6px;font-weight:600}
  .inv2 table.items td{border:1px solid #bbb;padding:6px;text-align:center}
  .inv2 table.items td.name{text-align:start}
  .inv2 table.items tr.tot td{background:#f1f1f1;font-weight:700}
  .inv2 .note{display:block;font-size:11px;color:#555}
  .inv2 table.acc{margin-top:0;width:100%;border-top:1px solid #000}
  .inv2 table.acc td{border:0;border-bottom:1px solid #ddd;padding:7px 8px;text-align:start}
  .inv2 table.acc td.k{width:230px;text-align:start;border-inline-start:0}
  .inv2 table.acc td.v{width:120px;text-align:center;font-weight:700;border-inline-start:1px solid #bbb}
  .inv2 table.acc td.f{border-bottom:0}
  .inv2 table.acc tr.hl td.v{background:#a8e0c5;color:#0000cc}
  .inv2 .ft{border-top:1px solid #000;margin-top:0;padding:8px 8px 4px;font-size:12px;text-align:left;direction:ltr}
</style>`;

/** A4 layout: header row, bordered items table with a totals row, then the account block. */
function invoiceHtmlA4(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null, balIn?: InvoiceBalance): string {
  // The account block shows for every invoice with a customer/supplier, cash ones too.
  const bal = invoice.party_id ? balIn : undefined;
  // Latin digits on the A4 print, whatever the app language.
  const money = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  const rows = items
    .map(
      (it, i) =>
        `<tr><td>${i + 1}</td><td class="name">${escapeHtml(it.product_name)}${Number(it.discount) > 0 ? ` <span class="note">(−${Number(it.discount)}%)</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}</td><td>${money(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ""}</td><td>${money(it.price)}</td><td>${money(it.total)}</td></tr>`,
    )
    .join("");
  const qtyTotal = items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
  const itemsTotal = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
  const row = (k: string, v: string, hl = false) => `<tr${hl ? ' class="hl"' : ""}><td class="k">${k}</td><td class="v">${v}</td><td class="f"></td></tr>`;
  const extras = invoiceExtras(invoice);
  const promo = promoSaved(items);
  const previous = bal?.previous ?? 0;
  const invoiceEffect = isReturn ? -Number(invoice.total) : Number(invoice.total);
  const day = new Date(invoice.created_at);
  const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const acc = [
    bal ? row(`${t("الحساب السابق")} ${balanceSide(previous, purchaseSide)}`, money(previous), true) : "",
    Number(invoice.discount) > 0 || extras.length > 0 ? row(t("إجمالي البنود"), money(invoice.subtotal)) : "",
    Number(invoice.discount) > 0 ? row(t("الخصم"), money(invoice.discount)) : "",
    promo > 0 ? row(t("وفّرت من عروض الكميات"), money(promo)) : "",
    ...extras.map((e) => row(escapeHtml(e.name), money(e.amount))),
    row(t("إجمالي الفاتورة"), money(invoice.total)),
    bal ? row(t("الإجمالي"), money(previous + invoiceEffect)) : "",
    isReturn ? "" : row(t("المدفوع"), money(invoice.paid_amount)),
    bal ? row(`${t("الحساب الحالي")} ${balanceSide(bal.current, purchaseSide)}`, money(bal.current), true) : "",
  ].join("");
  return `${A4_INVOICE_CSS}<div class="doc inv2" dir="${getDir()}" lang="${getLang()}">
    <div class="hd">
      <div>${purchaseSide ? t("المورد") : t("العميل")}: ${escapeHtml(invoice.party_name || t("نقدي"))}</div>
      <div class="c">${INVOICE_TYPE_LABELS[invoice.invoice_type]}</div>
      <div class="l">${logoImg(settings) ? `<img src="${escapeHtml(logoPublicUrl(settings?.logo_path) ?? "")}" alt="" crossorigin="anonymous" /> ` : ""}${escapeHtml(settings?.store_name || t("مبيعاتي"))}</div>
      <div>${t("الرقم:")} ${escapeHtml(invoice.number)}</div>
      <div class="c">${iso}</div>
      <div class="l">${escapeHtml(settings?.invoice_footer || t("البضاعة المباعة لا تستره ولا تستبدل"))}</div>
    </div>
    <table class="items"><thead><tr><th style="width:36px">${t("م")}</th><th>${t("الصنف")}</th><th style="width:90px">${t("الكمية")}</th><th style="width:90px">${t("السعر")}</th><th style="width:100px">${t("الإجمالي")}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
    <tr class="tot"><td></td><td></td><td>${money(qtyTotal)}</td><td></td><td>${money(itemsTotal)}</td></tr></tbody></table>
    <table class="acc"><tbody>${acc}</tbody></table>
    <div class="ft">${settings?.rep_phone ? `<div>${escapeHtml(settings.rep_phone)}</div>` : ""}${settings?.rep_name ? `<div>${escapeHtml(settings.rep_name)}</div>` : ""}${invoice.notes ? `<div>${t("ملاحظات:")} ${escapeHtml(invoice.notes)}</div>` : ""}<div style="font-size:11px;color:#444;margin-top:4px">${stamp(new Date())}</div></div>
  </div>`;
}

const THERMAL_INVOICE_CSS = `<style>
  /* Designed at 72mm (272 CSS px): two lines per item, so nothing has to fight for five columns. */
  .rc{font-size:14px;line-height:1.32;color:#000;padding:0;margin:0}
  .rc .top{text-align:center;padding:0 3px}
  .rc .top img{max-height:52px;max-width:52mm;margin-bottom:2px}
  .rc .store{font-size:20px;font-weight:800;line-height:1.2}
  .rc .sub{font-size:11px;margin-top:1px}
  .rc .meta{display:flex;justify-content:space-between;gap:4px;margin-top:5px;padding:4px 3px 0;border-top:2px solid #000;font-size:12px}
  .rc .party{margin:7px 0 3px;padding:0 3px;font-size:14px;font-weight:700}
  .rc .items{margin-top:4px}
  .rc .it{padding:3px 3px;border-bottom:1px dotted #000}
  .rc .nm{font-size:15px;font-weight:700;line-height:1.25}
  .rc .idx{direction:ltr;unicode-bidi:isolate;font-weight:800;margin-inline-end:2px}
  .rc .calc{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;margin-top:2px}
  .rc .calc .tot{font-size:15px;font-weight:800}
  .rc .note{display:block;font-size:11px}
  .rc .empty{font-size:13px;padding:4px 0}
  .rc .sum{margin-top:5px}
  .rc .row{display:flex;justify-content:space-between;gap:6px;font-size:13px;padding:1.5px 3px}
  .rc .row .v{font-weight:700;white-space:nowrap}
  .rc .row.big{font-size:17px;font-weight:800;border-top:1px solid #000;margin-top:3px;padding-top:4px}
  .rc .row.last{border-top:3px double #000;font-size:18px;font-weight:800;margin-top:2px;padding-top:4px}
  .rc .ft{margin-top:8px;padding:5px 3px 0;border-top:1px solid #000;text-align:center;font-size:11px}
</style>`;

/**
 * Thermal receipt, drawn for the roll rather than squeezed into it.
 *
 * An 80mm roll gives 72mm of printing, which is 272 CSS pixels at 96dpi. Five columns do not fit
 * there in any readable way, so each item takes two lines: the name at the largest body size, and
 * quantity × price with the line total beneath it. Separators are dotted rules, not a grid, and the
 * money block ends with the running balance at double size, so the eye lands on what he is owed.
 * Latin digits like the A4; the account block shows only for an invoice with a customer or supplier.
 */
function invoiceHtmlThermal(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null, balIn?: InvoiceBalance): string {
  const bal = invoice.party_id ? balIn : undefined;
  const money = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";

  const lines = items
    .map((it, i) => {
      const notes = [
        Number(it.discount) > 0 ? `<span class="note">خصم ${Number(it.discount)}%</span>` : "",
        it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : "",
      ].join("");
      return `<div class="it">
        <div class="nm"><span class="idx">${i + 1}.</span> ${escapeHtml(it.product_name)}${notes}</div>
        <div class="calc"><span>${money(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ""} × ${money(it.price)}</span><span class="tot">${money(it.total)}</span></div>
      </div>`;
    })
    .join("");

  const extras = invoiceExtras(invoice);
  const promo = promoSaved(items);
  const previous = bal?.previous ?? 0;
  const invoiceEffect = isReturn ? -Number(invoice.total) : Number(invoice.total);
  const day = new Date(invoice.created_at);
  const iso = `${day.getFullYear()}-${p2(day.getMonth() + 1)}-${p2(day.getDate())} ${p2(day.getHours())}:${p2(day.getMinutes())}`;

  const row = (k: string, v: string, cls = "") => `<div class="row${cls ? " " + cls : ""}"><span>${k}</span><span class="v">${v}</span></div>`;
  const sum = [
    bal ? row(`${t("الحساب السابق")} ${balanceSide(previous, purchaseSide)}`, money(previous)) : "",
    Number(invoice.discount) > 0 || extras.length > 0 ? row(t("إجمالي البنود"), money(invoice.subtotal)) : "",
    Number(invoice.discount) > 0 ? row(t("الخصم"), `− ${money(invoice.discount)}`) : "",
    promo > 0 ? row(t("وفّرت من عروض الكميات"), money(promo)) : "",
    ...extras.map((e) => row(escapeHtml(e.name), money(e.amount))),
    row(t("إجمالي الفاتورة"), money(invoice.total), "big"),
    bal ? row(t("الإجمالي"), money(previous + invoiceEffect)) : "",
    isReturn ? "" : row(t("المدفوع"), money(invoice.paid_amount)),
    bal ? row(`${t("الحساب الحالي")} ${balanceSide(bal.current, purchaseSide)}`, money(bal.current), "last") : "",
  ].join("");

  return `${THERMAL_INVOICE_CSS}<div class="doc rc" dir="${getDir()}" lang="${getLang()}">
    <div class="top">
      ${logoImg(settings)}
      <div class="store">${escapeHtml(settings?.store_name || t("مبيعاتي"))}</div>
      ${settings?.phone || settings?.address ? `<div class="sub">${escapeHtml([settings?.phone, settings?.address].filter(Boolean).join(" — "))}</div>` : ""}
    </div>
    <div class="meta"><span>${INVOICE_TYPE_LABELS[invoice.invoice_type]} — ${t("رقم:")} ${escapeHtml(invoice.number)}</span><span style="direction:ltr;unicode-bidi:isolate">${iso}</span></div>
    ${invoice.party_id || invoice.party_name ? `<div class="party">${purchaseSide ? t("المورد") : t("العميل")}: ${escapeHtml(invoice.party_name || "—")}${invoice.party_phone ? " — " + escapeHtml(invoice.party_phone) : ""}</div>` : ""}
    <div class="items">${lines || `<div class="empty">${t("لا توجد بنود")}</div>`}</div>
    <div class="sum">${sum}</div>
    <div class="ft">${settings?.rep_name ? `<div>${t("المندوب:")} ${escapeHtml(settings.rep_name)}${settings.rep_phone ? " — " + escapeHtml(settings.rep_phone) : ""}</div>` : ""}${invoice.notes ? `<div>${t("ملاحظات:")} ${escapeHtml(invoice.notes)}</div>` : ""}<div>${escapeHtml(settings?.invoice_footer || t("شكراً لتعاملكم معنا"))}</div><div><span style="direction:ltr;unicode-bidi:isolate">${stamp(new Date())}</span></div></div>
  </div>`;
}

export function invoiceHtml(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null, bal?: InvoiceBalance, paper: Paper = getPaper()): string {
  if (paper === "a4") return invoiceHtmlA4(invoice, items, settings, bal);
  return invoiceHtmlThermal(invoice, items, settings, bal);
}

export function statementHtml(title: string, partyName: string, rows: StatementRow[], finalBalance: number, currency: string, sideLabel = ""): string {
  const body = rows
    .map(
      (r) => `<tr><td>${r.date ? formatDate(r.date) : ""}</td><td class="name">${escapeHtml(r.label)}</td><td>${r.debit ? formatMoney(r.debit) : "—"}</td><td>${r.credit ? formatMoney(r.credit) : "—"}</td><td>${formatMoney(r.balance)}</td></tr>`,
    )
    .join("");
  return `${docOpen()}
    <div class="head"><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(partyName)}</p></div>
    <table><thead><tr><th>${t("التاريخ")}</th><th>${t("البيان")}</th><th>${t("مدين")}</th><th>${t("دائن")}</th><th>${t("الرصيد")}</th></tr></thead>
    <tbody>${body || `<tr><td colspan="5">${t("لا توجد حركات")}</td></tr>`}</tbody></table>
    <div class="sum"><p><b>${t("الرصيد النهائي:")}</b> ${formatMoney(finalBalance)} ${escapeHtml(currency)}${sideLabel ? ` ${escapeHtml(sideLabel)}` : ""}</p></div>
  </div>`;
}

export function inventoryHtml(storeName: string, rows: Array<{ name: string; unit: string; qty: number; cost: number }>, currency: string): string {
  const total = rows.reduce((s, r) => s + r.qty * r.cost, 0);
  const body = rows
    .map((r, i) => `<tr><td>${i + 1}</td><td class="name">${escapeHtml(r.name)}</td><td>${formatMoney(r.qty)} ${escapeHtml(r.unit)}</td><td>${formatMoney(r.cost)}</td><td>${formatMoney(r.qty * r.cost)}</td></tr>`)
    .join("");
  return `${docOpen()}
    <div class="head"><h2>${escapeHtml(storeName)}</h2><p class="muted">${t("تقرير المخزون")} — ${formatDate(new Date().toISOString())}</p></div>
    <table><thead><tr><th>${t("م")}</th><th>${t("الصنف")}</th><th>${t("الكمية")}</th><th>${t("التكلفة")}</th><th>${t("القيمة")}</th></tr></thead><tbody>${body}</tbody></table>
    <div class="sum"><p><b>${t("إجمالي قيمة المخزون:")}</b> ${formatMoney(total)} ${escapeHtml(currency)}</p></div>
  </div>`;
}

/** A receipt/payment voucher (سند قبض / سند صرف), sized to the active paper. */
export function voucherHtml(settings: AppSettings | null, payment: Payment, partyName: string, balanceAfter: number): string {
  const cur = escapeHtml(settings?.currency);
  const isReceipt = payment.party_type === "customer";
  return `${docOpen()}
    <div class="head">
      <h2>${escapeHtml(settings?.store_name || t("مبيعاتي"))}</h2>
      <p class="muted">${isReceipt ? t("سند قبض") : t("سند صرف")} — ${formatDateTime(payment.created_at)}</p>
    </div>
    <table><tbody>
      <tr><td class="name"><b>${isReceipt ? t("استلمنا من") : t("دفعنا إلى")}</b></td><td>${escapeHtml(partyName)}</td></tr>
      <tr><td class="name"><b>${t("المبلغ")}</b></td><td><b>${formatMoney(payment.amount)} ${cur}</b></td></tr>
      ${payment.notes ? `<tr><td class="name"><b>${t("ملاحظات")}</b></td><td>${escapeHtml(payment.notes)}</td></tr>` : ""}
      <tr><td class="name"><b>${isReceipt ? t("الرصيد المستحق بعد القبض") : t("الرصيد المستحق بعد الصرف")}</b></td><td>${formatMoney(balanceAfter)} ${cur}</td></tr>
    </tbody></table>
    ${settings?.rep_name ? `<p class="muted">${t("المندوب:")} ${escapeHtml(settings.rep_name)}</p>` : ""}
    <p class="foot">${escapeHtml(settings?.invoice_footer || t("شكراً لتعاملكم معنا"))}</p>
  </div>`;
}

export interface AccountsSection {
  title: string;
  /** Label of the balance column, e.g. "المستحق على العميل". */
  balanceLabel: string;
  rows: Array<{ name: string; phone?: string | null; balance: number }>;
}

/** Names and balances of customers and/or suppliers, with a total per section (A4 or thermal). */
export function accountsSummaryHtml(storeName: string, sections: AccountsSection[], currency: string): string {
  const cur = escapeHtml(currency);
  const body = sections
    .map((s) => {
      const total = s.rows.reduce((sum, r) => sum + r.balance, 0);
      const rows = s.rows
        .map((r, i) => `<tr><td>${i + 1}</td><td class="name">${escapeHtml(r.name)}${r.phone ? `<br><span class="muted">${escapeHtml(r.phone)}</span>` : ""}</td><td>${formatMoney(r.balance)}</td></tr>`)
        .join("");
      return `<h3 style="margin:14px 0 0;color:#1d7471">${escapeHtml(s.title)}</h3>
      <table><thead><tr><th>${t("م")}</th><th>${t("الاسم")}</th><th>${escapeHtml(s.balanceLabel)}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="3">${t("لا توجد بيانات")}</td></tr>`}</tbody></table>
      <div class="sum"><p><b>${t("الإجمالي:")}</b> ${formatMoney(total)} ${cur}</p></div>`;
    })
    .join("");
  return `${docOpen()}
    <div class="head"><h2>${escapeHtml(storeName)}</h2><p class="muted">${t("كشف الحسابات")} — ${formatDateTime(new Date().toISOString())}</p></div>
    ${body}
  </div>`;
}

export function accountsSummaryText(storeName: string, sections: AccountsSection[], currency: string): string {
  return (
    `${storeName}\n${t("كشف الحسابات")}\n` +
    sections
      .map((s) => {
        const total = s.rows.reduce((sum, r) => sum + r.balance, 0);
        return `------------------------\n${s.title}\n` + s.rows.map((r, i) => `${i + 1}. ${r.name}: ${formatMoney(r.balance)}`).join("\n") + `\n${t("الإجمالي:")} ${formatMoney(total)} ${currency}`;
      })
      .join("\n")
  );
}

/** Collections / debt aging printout (التحصيل): who owes, how much, and since when. */
export function collectionsHtml(
  storeName: string,
  title: string,
  rows: Array<{ name: string; owed: number; oldestDays: number; d0_30: number; d31_60: number; d61_90: number; over90: number }>,
  currency: string,
): string {
  const total = rows.reduce((s, r) => s + r.owed, 0);
  const body = rows
    .map((r, i) => `<tr><td>${i + 1}</td><td class="name">${escapeHtml(r.name)}<br><span class="muted">${t("أقدم مستحق منذ {n} يوم", { n: r.oldestDays })}</span></td><td>${formatMoney(r.d0_30)}</td><td>${formatMoney(r.d31_60)}</td><td>${formatMoney(r.d61_90)}</td><td>${formatMoney(r.over90)}</td><td><b>${formatMoney(r.owed)}</b></td></tr>`)
    .join("");
  return `${docOpen()}
    <div class="head"><h2>${escapeHtml(storeName)}</h2><p class="muted">${escapeHtml(title)} — ${formatDateTime(new Date().toISOString())}</p></div>
    <table><thead><tr><th>${t("م")}</th><th>${t("الاسم")}</th><th>${t("حتى 30 يوم")}</th><th>31–60</th><th>61–90</th><th>+90</th><th>${t("المستحق")}</th></tr></thead>
    <tbody>${body || `<tr><td colspan="7">${t("لا توجد بيانات")}</td></tr>`}</tbody></table>
    <div class="sum"><p><b>${t("الإجمالي:")}</b> ${formatMoney(total)} ${escapeHtml(currency)}</p></div>
  </div>`;
}

/** A price quotation (عرض سعر), A4 or thermal. */
export function quotationHtml(q: Quotation, settings: AppSettings | null, paper: Paper = getPaper()): string {
  // Latin digits on the printed quotation, like the invoice.
  const money = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const p2 = (n: number) => String(n).padStart(2, "0");
  const stamp = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const day = new Date(q.created_at);
  const iso = `${day.getFullYear()}-${p2(day.getMonth() + 1)}-${p2(day.getDate())}`;
  const rows = (q.items ?? [])
    .map(
      (it, i) =>
        `<tr><td>${i + 1}</td><td class="name">${escapeHtml(it.product_name)}${Number(it.discount) > 0 ? ` <span class="note">(−${Number(it.discount)}%)</span>` : ""}${it.promo_name ? `<span class="note">🎁 ${escapeHtml(it.promo_name)}</span>` : ""}</td><td>${money(it.qty)}${it.unit ? ` ${escapeHtml(it.unit)}` : ""}</td><td>${money(it.price)}</td><td>${money(it.total)}</td></tr>`,
    )
    .join("");
  const qtyTotal = (q.items ?? []).reduce((s, it) => s + (Number(it.qty) || 0), 0);
  const subtotal = (q.items ?? []).reduce((s, it) => s + Number(it.total), 0);
  const extras = q.extra_charges ?? [];
  const row = (k: string, v: string, hl = false) => `<tr${hl ? ' class="hl"' : ""}><td class="k">${k}</td><td class="v">${v}</td><td class="f"></td></tr>`;
  const trow = (k: string, v: string, hl = false) => `<tr${hl ? ' class="hl"' : ""}><td>${k}</td><td class="v">${v}</td></tr>`;
  const accRows = [
    Number(q.discount) > 0 || extras.length > 0 ? [t("إجمالي البنود"), money(subtotal), false] as const : null,
    Number(q.discount) > 0 ? [t("الخصم"), money(q.discount), false] as const : null,
    ...extras.map((e) => [escapeHtml(e.name), money(e.amount), false] as const),
    [t("إجمالي العرض"), money(q.total), true] as const,
  ].filter((r): r is readonly [string, string, boolean] => r !== null);
  const foot = `${q.notes ? `<div>${t("ملاحظات:")} ${escapeHtml(q.notes)}</div>` : ""}<div>${escapeHtml(settings?.invoice_footer || t("هذا العرض ساري لمدة 7 أيام من تاريخه"))}</div><div><span style="direction:ltr;unicode-bidi:isolate">${stamp(new Date())}</span></div>`;
  if (paper === "a4") {
    return `${A4_INVOICE_CSS}<div class="doc inv2" dir="${getDir()}" lang="${getLang()}">
    <div class="hd">
      <div>${t("العميل")}: ${escapeHtml(q.party_name || t("نقدي"))}</div>
      <div class="c">${t("عرض سعر")}</div>
      <div class="l">${logoImg(settings) ? `<img src="${escapeHtml(logoPublicUrl(settings?.logo_path) ?? "")}" alt="" crossorigin="anonymous" /> ` : ""}${escapeHtml(settings?.store_name || t("مبيعاتي"))}</div>
      <div>${t("الرقم:")} ${escapeHtml(q.number || "")}</div>
      <div class="c"><span style="direction:ltr;unicode-bidi:isolate">${iso}</span></div>
      <div class="l">${escapeHtml(settings?.phone || "")}</div>
    </div>
    <table class="items"><thead><tr><th style="width:36px">${t("م")}</th><th>${t("الصنف")}</th><th style="width:90px">${t("الكمية")}</th><th style="width:90px">${t("السعر")}</th><th style="width:100px">${t("الإجمالي")}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
    <tr class="tot"><td></td><td></td><td>${money(qtyTotal)}</td><td></td><td>${money(subtotal)}</td></tr></tbody></table>
    <table class="acc"><tbody>${accRows.map((r) => row(r[0], r[1], r[2])).join("")}</tbody></table>
    <div class="ft">${foot}</div>
  </div>`;
  }
  return `${THERMAL_INVOICE_CSS}<div class="doc inv2t" dir="${getDir()}" lang="${getLang()}">
    <div class="hd">
      ${logoImg(settings)}
      <h2>${escapeHtml(settings?.store_name || t("مبيعاتي"))}</h2>
      ${settings?.phone || settings?.address ? `<p>${escapeHtml([settings?.phone, settings?.address].filter(Boolean).join(" — "))}</p>` : ""}
      <p>${t("عرض سعر")}${q.number ? ` — ${t("رقم:")} ${escapeHtml(q.number)}` : ""}</p>
      <p><span style="direction:ltr;unicode-bidi:isolate">${iso}</span></p>
    </div>
    ${q.party_name ? `<p class="party">${t("العميل")}: ${escapeHtml(q.party_name)}${q.party_phone ? " — " + escapeHtml(q.party_phone) : ""}</p>` : ""}
    <table class="items"><thead><tr><th style="width:16px">${t("م")}</th><th>${t("الصنف")}</th><th style="width:56px">${t("الكمية")}</th><th style="width:42px">${t("السعر")}</th><th style="width:50px">${t("الإجمالي")}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${t("لا توجد بنود")}</td></tr>`}
    <tr class="tot"><td></td><td></td><td>${money(qtyTotal)}</td><td></td><td>${money(subtotal)}</td></tr></tbody></table>
    <table class="acc"><tbody>${accRows.map((r) => trow(r[0], r[1], r[2])).join("")}</tbody></table>
    <div class="ft">${foot}</div>
  </div>`;
}

export function quotationText(q: Quotation, settings: AppSettings | null): string {
  const lines = (q.items ?? []).map((it, i) => `${i + 1}. ${it.product_name} × ${formatMoney(it.qty)} = ${formatMoney(it.total)}`);
  return (
    `${settings?.store_name || t("مبيعاتي")}\n${t("عرض سعر")} ${q.number || ""}\n${t("العميل")}: ${q.party_name || ""}\n${formatDateTime(q.created_at)}\n------------------------\n` +
    lines.join("\n") +
    `\n------------------------\n${t("الخصم:")} ${formatMoney(q.discount)}\n${t("الصافي:")} ${formatMoney(q.total)} ${settings?.currency || ""}` +
    (q.notes ? `\n${t("ملاحظات:")} ${q.notes}` : "")
  );
}

/** A printable version of the reports page. */
export function reportHtml(storeName: string, period: string, rows: Array<[string, string]>, currency: string, logoUrl?: string | null): string {
  const body = rows.map(([k, v]) => `<tr><td class="name">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join("");
  return `${docOpen()}
    <div class="head">${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="" style="max-height:64px;max-width:180px;object-fit:contain;margin-bottom:6px" />` : ""}<h2>${escapeHtml(storeName)}</h2><p class="muted">${t("تقرير")} — ${escapeHtml(period)} — ${formatDateTime(new Date().toISOString())}</p></div>
    <table><tbody>${body}</tbody></table>
    <p class="foot">${escapeHtml(currency)}</p>
  </div>`;
}

function fullDoc(inner: string, paper: Paper = getPaper()): string {
  // No @page here: the page size needs the height of the receipt, which is only known once it is laid out.
  const width = printableWidthMm(paper);
  return `<!doctype html><html lang="${getLang()}" dir="${getDir()}"><head><meta charset="utf-8"><title>${t("طباعة")}</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@700&family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap">
  <style>${PRINT_CSS}${paper === "a4" ? "" : `.doc{width:${width}mm;max-width:${width}mm}`}</style></head><body>${inner}</body></html>`;
}

/**
 * A receipt is as tall as its content, and `@page{size:72mm auto}` is not valid CSS (browsers drop
 * it, which is why a receipt used to land tiny at the top of an A4 sheet). So the height is measured
 * here and written into the page rule: one page, exactly one receipt.
 */
function pageStyleFor(doc: Document, paper: Paper): string {
  if (paper === "a4") return pageCss("a4");
  const el = doc.querySelector(".doc") as HTMLElement | null;
  const height = el ? pxToMm(el.getBoundingClientRect().height) : 297;
  return pageCss(paper, Math.ceil(height + 2));
}

/** Opens the phone/computer print dialog (paired Bluetooth or Wi-Fi printers appear there). */
export function printHtml(inner: string) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, { position: "fixed", width: "0", height: "0", border: "0", left: "0", bottom: "0" });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(fullDoc(inner));
  doc.close();
  const go = () => {
    // measure at the width it will print at, after fonts and images, then set the page size
    const style = doc.createElement("style");
    style.textContent = pageStyleFor(doc, getPaper());
    doc.head.appendChild(style);
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 60_000);
  };
  // give fonts a moment to load, then wait for the logo and any other images before printing
  setTimeout(() => void waitForImages(doc).then(go), 600);
}

/**
 * Replaces every image with a copy of its own bytes before a canvas capture.
 *
 * A logo lives on the storage host, and a canvas cannot draw a cross-origin image it was not
 * allowed to read: the capture either drops it or leaves a black box where the shop's logo should
 * be. Reading the bytes once and inlining them removes the question. An image that still cannot be
 * read is removed, because a receipt with no logo reads better than one with a dark rectangle on it.
 */
async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:")) return;
      try {
        const response = await fetch(src, { mode: "cors", credentials: "omit" });
        if (!response.ok) throw new Error(`status ${response.status}`);
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        img.src = dataUrl;
        await img.decode?.().catch(() => undefined);
      } catch {
        img.remove();
      }
    }),
  );
}

/** Resolves when every image under root has loaded or failed (capped), so the logo is not missing from prints and PDF renders. */
function waitForImages(root: ParentNode, capMs = 5000): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img"));
  if (imgs.length === 0) return Promise.resolve();
  const each = imgs.map(
    (img) =>
      new Promise<void>((res) => {
        if (img.complete) return res();
        img.addEventListener("load", () => res(), { once: true });
        img.addEventListener("error", () => res(), { once: true });
      }),
  );
  return Promise.race([Promise.all(each).then(() => undefined), new Promise<void>((r) => setTimeout(r, capMs))]);
}

/**
 * Renders the document to a PNG data URL. The off-screen position lives on an outer
 * wrapper only; the captured node sits at 0,0 so the snapshot is not blank.
 */
export async function renderDocImage(inner: string): Promise<{ dataUrl: string; width: number; height: number }> {
  const { toJpeg } = await import("html-to-image");
  const wrapper = document.createElement("div");
  Object.assign(wrapper.style, { position: "fixed", left: "-10000px", top: "0", width: `${paperWidthPx(getPaper())}px`, pointerEvents: "none" });
  const page = document.createElement("div");
  Object.assign(page.style, { width: `${paperWidthPx(getPaper())}px`, padding: "16px", background: "#ffffff", color: "#1f2d2d", fontFamily: '"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif' });
  page.setAttribute("dir", getDir());
  page.innerHTML = `<style>${PRINT_CSS}${pageCss(getPaper()).replace(/@page\{[^}]*\}/, "")}</style>${inner}`;
  page.className = "__pdf";
  wrapper.appendChild(page);
  document.body.appendChild(wrapper);
  try {
    await document.fonts?.ready;
    await waitForImages(page);
    const opts = { pixelRatio: 2, backgroundColor: "#ffffff", quality: 0.92, width: paperWidthPx(getPaper()), height: page.scrollHeight };
    // first pass warms up fonts/images (Safari often returns an empty first frame)
    await toJpeg(page, opts).catch(() => undefined);
    const dataUrl = await toJpeg(page, opts);
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return { dataUrl, width: img.width, height: img.height };
  } finally {
    wrapper.remove();
  }
}

/**
 * Renders the document to a canvas exactly `widthPx` wide: the bitmap a thermal printer takes.
 *
 * The layout is drawn at `cssWidthPx` — the same 96dpi width the print dialog uses for this paper —
 * and then captured at a pixel ratio that lands on the printer's own dot count (576 dots for the
 * 72mm head of an 80mm roll, 384 for the 48mm head of a 58mm roll). So the receipt that goes to the
 * printer is the same drawing he already approved on paper, at printer resolution, edge to edge of
 * the print head.
 */
export async function renderDocCanvas(inner: string, widthPx: number, cssWidthPx: number): Promise<HTMLCanvasElement> {
  const { toCanvas } = await import("html-to-image");
  const ratio = widthPx / Math.max(1, cssWidthPx);
  const wrapper = document.createElement("div");
  Object.assign(wrapper.style, { position: "fixed", left: "-10000px", top: "0", width: `${cssWidthPx}px`, pointerEvents: "none" });
  const page = document.createElement("div");
  Object.assign(page.style, { width: `${cssWidthPx}px`, background: "#ffffff", color: "#000000", fontFamily: '"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif' });
  page.setAttribute("dir", getDir());
  page.className = "__pdf";
  // No side padding anywhere: the receipt runs to the edge of the print head, and the only white
  // left on the paper is the printer's own margin, which is narrower than the roll.
  page.innerHTML = `<style>${PRINT_CSS.replace(/body\{/, ".__pdf{")}.__pdf{padding:0;margin:0}.doc{width:100%;max-width:100%}</style>${inner}`;
  wrapper.appendChild(page);
  document.body.appendChild(wrapper);
  try {
    await inlineImages(page);
    await document.fonts?.ready;
    await waitForImages(page);
    const opts = { pixelRatio: ratio, backgroundColor: "#ffffff", width: cssWidthPx, height: page.scrollHeight };
    // first pass warms up fonts/images (Safari often returns an empty first frame)
    await toCanvas(page, opts).catch(() => undefined);
    const raw = await toCanvas(page, opts);
    const out = document.createElement("canvas");
    out.width = widthPx;
    out.height = Math.max(1, Math.round((raw.height / Math.max(1, raw.width)) * widthPx));
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(raw, 0, 0, out.width, out.height);
    return out;
  } finally {
    wrapper.remove();
  }
}

export type ShareResult = "shared" | "downloaded" | "cancelled" | "needs-tap";

/** Builds an A4 PDF file from the document (JPEG pages keep it small enough for WhatsApp). */
export async function buildPdfFile(inner: string, fileName: string): Promise<File> {
  const [{ dataUrl, width, height }, { jsPDF }] = await Promise.all([renderDocImage(inner), import("jspdf")]);
  const paper = getPaper();
  if (paper !== "a4") {
    // Receipt paper: one page as wide as the roll and as tall as the receipt.
    const w = paper === "thermal80" ? 204 : 136; // 72mm / 48mm printable, in points
    const h = Math.max((height * w) / width, 100);
    const roll = new jsPDF({ unit: "pt", format: [w, h], compress: true });
    roll.addImage(dataUrl, "JPEG", 0, 0, w, (height * w) / width);
    return new File([roll.output("blob")], fileName, { type: "application/pdf" });
  }
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgH = (height * pageW) / width;
  let y = 0;
  pdf.addImage(dataUrl, "JPEG", 0, y, pageW, imgH);
  while (imgH + y > pageH + 1) {
    y -= pageH;
    pdf.addPage();
    pdf.addImage(dataUrl, "JPEG", 0, y, pageW, imgH);
  }
  return new File([pdf.output("blob")], fileName, { type: "application/pdf" });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens the phone share sheet for the file, or downloads it where sharing files is unsupported.
 * "needs-tap": the browser wants a fresh tap (building the file took too long) — call again from a click.
 */
export async function shareOrDownloadFile(file: File): Promise<ShareResult> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return "shared";
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (name === "AbortError") return "cancelled";
      if (name === "NotAllowedError") return "needs-tap";
      /* other failures: fall through to download */
    }
  }
  downloadFile(file);
  return "downloaded";
}

/** Renders the document to a PDF and shares it (phone share sheet) or downloads it. */
export async function sharePdf(inner: string, fileName: string, paper?: Paper): Promise<{ result: ShareResult; file: File }> {
  paperOverride = paper ?? null;
  let file: File;
  try {
    file = await buildPdfFile(inner, fileName);
  } finally {
    paperOverride = null;
  }
  return { result: await shareOrDownloadFile(file), file };
}
