import type { AppSettings, Invoice, InvoiceItem } from "./types";
import { INVOICE_TYPE_LABELS, isPurchaseSide } from "./types";
import { formatDateTime, formatMoney } from "./format";
import type { StatementRow } from "./accounting";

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

export function invoiceText(invoice: Invoice, settings: AppSettings | null): string {
  const items = invoice.invoice_items ?? [];
  const lines = items.map((it, i) => `${i + 1}. ${it.product_name} × ${formatMoney(it.qty)} = ${formatMoney(it.total)}`);
  return (
    `${settings?.store_name || "مبيعاتي"}\n` +
    `${INVOICE_TYPE_LABELS[invoice.invoice_type]} رقم: ${invoice.number || ""}\n` +
    `${isPurchaseSide(invoice.invoice_type) ? "المورد" : "العميل"}: ${invoice.party_name || "نقدي"}\n` +
    `التاريخ: ${formatDateTime(invoice.created_at)}\n` +
    `------------------------\n` +
    lines.join("\n") +
    `\n------------------------\n` +
    `الإجمالي: ${formatMoney(invoice.subtotal)}\n` +
    `الخصم: ${formatMoney(invoice.discount)}\n` +
    `الصافي: ${formatMoney(invoice.total)} ${settings?.currency || ""}` +
    (Number(invoice.paid_amount) ? `\nالمدفوع: ${formatMoney(invoice.paid_amount)}` : "") +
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
  td.name{text-align:right}
  .sum p{margin:4px 0;font-size:14px}
  .foot{margin-top:20px;text-align:center;color:#6b7777;font-size:12px}
  @page{margin:10mm}
`;

export function invoiceHtml(invoice: Invoice, items: InvoiceItem[], settings: AppSettings | null): string {
  const cur = escapeHtml(settings?.currency);
  const rows = items
    .map(
      (it, i) => `<tr><td>${i + 1}</td><td class="name">${escapeHtml(it.product_name)}</td><td>${formatMoney(it.qty)} ${escapeHtml(it.unit)}</td><td>${formatMoney(it.price)}</td><td>${formatMoney(it.total)}</td></tr>`,
    )
    .join("");
  return `<div class="doc" dir="rtl">
    <div class="head">
      <h2>${escapeHtml(settings?.store_name || "مبيعاتي")}</h2>
      ${settings?.phone || settings?.address ? `<p class="muted">${escapeHtml([settings?.phone, settings?.address].filter(Boolean).join(" — "))}</p>` : ""}
      <p class="muted">${INVOICE_TYPE_LABELS[invoice.invoice_type]} — رقم: ${escapeHtml(invoice.number)}</p>
      <p class="muted">${formatDateTime(invoice.created_at)}</p>
    </div>
    <p><b>${isPurchaseSide(invoice.invoice_type) ? "المورد" : "العميل"}:</b> ${escapeHtml(invoice.party_name || "—")} ${invoice.party_phone ? "— " + escapeHtml(invoice.party_phone) : ""}</p>
    <table><thead><tr><th>م</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5">لا توجد بنود</td></tr>'}</tbody></table>
    <div class="sum">
      <p><b>الإجمالي الفرعي:</b> ${formatMoney(invoice.subtotal)} ${cur}</p>
      <p><b>الخصم:</b> ${formatMoney(invoice.discount)} ${cur}</p>
      <p><b>الصافي:</b> ${formatMoney(invoice.total)} ${cur}</p>
      ${Number(invoice.paid_amount) ? `<p><b>المدفوع:</b> ${formatMoney(invoice.paid_amount)} ${cur}</p>` : ""}
      ${invoice.notes ? `<p><b>ملاحظات:</b> ${escapeHtml(invoice.notes)}</p>` : ""}
    </div>
    ${settings?.rep_name ? `<p class="muted">المندوب: ${escapeHtml(settings.rep_name)}${settings.rep_phone ? " — " + escapeHtml(settings.rep_phone) : ""}</p>` : ""}
    <p class="foot">${escapeHtml(settings?.invoice_footer || "شكراً لتعاملكم معنا")}</p>
  </div>`;
}

export function statementHtml(title: string, partyName: string, rows: StatementRow[], finalBalance: number, currency: string): string {
  const body = rows
    .map(
      (r) => `<tr><td>${r.date ? new Date(r.date).toLocaleDateString("ar-EG") : ""}</td><td class="name">${escapeHtml(r.label)}</td><td>${r.debit ? formatMoney(r.debit) : "—"}</td><td>${r.credit ? formatMoney(r.credit) : "—"}</td><td>${formatMoney(r.balance)}</td></tr>`,
    )
    .join("");
  return `<div class="doc" dir="rtl">
    <div class="head"><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(partyName)}</p></div>
    <table><thead><tr><th>التاريخ</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
    <tbody>${body || '<tr><td colspan="5">لا توجد حركات</td></tr>'}</tbody></table>
    <div class="sum"><p><b>الرصيد النهائي:</b> ${formatMoney(finalBalance)} ${escapeHtml(currency)}</p></div>
  </div>`;
}

export function inventoryHtml(storeName: string, rows: Array<{ name: string; unit: string; qty: number; cost: number }>, currency: string): string {
  const total = rows.reduce((s, r) => s + r.qty * r.cost, 0);
  const body = rows
    .map((r, i) => `<tr><td>${i + 1}</td><td class="name">${escapeHtml(r.name)}</td><td>${formatMoney(r.qty)} ${escapeHtml(r.unit)}</td><td>${formatMoney(r.cost)}</td><td>${formatMoney(r.qty * r.cost)}</td></tr>`)
    .join("");
  return `<div class="doc" dir="rtl">
    <div class="head"><h2>${escapeHtml(storeName)}</h2><p class="muted">تقرير المخزون — ${new Date().toLocaleDateString("ar-EG")}</p></div>
    <table><thead><tr><th>م</th><th>الصنف</th><th>الكمية</th><th>التكلفة</th><th>القيمة</th></tr></thead><tbody>${body}</tbody></table>
    <div class="sum"><p><b>إجمالي قيمة المخزون:</b> ${formatMoney(total)} ${escapeHtml(currency)}</p></div>
  </div>`;
}

function fullDoc(inner: string): string {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>طباعة</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@700&family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap">
  <style>${PRINT_CSS}</style></head><body>${inner}</body></html>`;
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
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 60_000);
  };
  // give fonts a moment to load
  setTimeout(go, 600);
}

/**
 * Renders the document to a PNG data URL. The off-screen position lives on an outer
 * wrapper only; the captured node sits at 0,0 so the snapshot is not blank.
 */
export async function renderDocImage(inner: string): Promise<{ dataUrl: string; width: number; height: number }> {
  const { toJpeg } = await import("html-to-image");
  const wrapper = document.createElement("div");
  Object.assign(wrapper.style, { position: "fixed", left: "-10000px", top: "0", width: "720px", pointerEvents: "none" });
  const page = document.createElement("div");
  Object.assign(page.style, { width: "720px", padding: "16px", background: "#ffffff", color: "#1f2d2d", fontFamily: '"IBM Plex Sans Arabic","Cairo",Tahoma,sans-serif' });
  page.setAttribute("dir", "rtl");
  page.innerHTML = `<style>${PRINT_CSS.replace(/body\{/, ".__pdf{")}</style>${inner}`;
  page.className = "__pdf";
  wrapper.appendChild(page);
  document.body.appendChild(wrapper);
  try {
    await document.fonts?.ready;
    const opts = { pixelRatio: 2, backgroundColor: "#ffffff", quality: 0.92, width: 720, height: page.scrollHeight };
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

export type ShareResult = "shared" | "downloaded" | "cancelled" | "needs-tap";

/** Builds an A4 PDF file from the document (JPEG pages keep it small enough for WhatsApp). */
export async function buildPdfFile(inner: string, fileName: string): Promise<File> {
  const [{ dataUrl, width, height }, { jsPDF }] = await Promise.all([renderDocImage(inner), import("jspdf")]);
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
export async function sharePdf(inner: string, fileName: string): Promise<{ result: ShareResult; file: File }> {
  const file = await buildPdfFile(inner, fileName);
  return { result: await shareOrDownloadFile(file), file };
}
