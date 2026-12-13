import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Calculator as CalculatorIcon,
  Copy,
  FileDown,
  FileInput,
  Mic,
  MoreVertical,
  Printer,
  ScanLine,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import {
  invoiceQuery,
  partiesQuery,
  partyInvoicesQuery,
  priceListPricesForQuery,
  priceListsQuery,
  productsQuery,
  settingsQuery,
} from "@/lib/data";
import { writeOrQueue } from "@/lib/write-queue";
import { lastPartyPrices } from "@/lib/accounting";
import { orderPrice } from "@/lib/pricing";
import { formatMoney, parseNumber } from "@/lib/format";
import { dayKey } from "@/lib/accounting";
import { NumberField } from "@/components/app/NumberField";
import { printDoc } from "@/lib/print-doc";
import { orderHtml, shareOrDownloadFile, sharePdf } from "@/lib/share";
import { useInvoicesWithPending } from "@/lib/pending";
import { Calculator } from "@/components/app/Calculator";
import { DateField } from "@/components/app/DateField";
import { BarcodeScanner } from "@/components/app/BarcodeScanner";
import { VoiceOrderDialog } from "@/components/app/VoiceOrderDialog";
import { ImportInvoiceList } from "@/components/app/ImportInvoiceList";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isStopped, type Invoice, type InvoiceItem, type Product } from "@/lib/types";
import type { VoiceOrder } from "@/lib/voice-order";

import { t } from "@/lib/i18n";

/**
 * طلبية جديدة — شاشة كاملة بنفس شكل شاشة الفاتورة الكلاسيكية: هيدر أخضر فيه اسم العميل وكوده،
 * صف العميل والتاريخ، الصنف، الكمية/السعر/اضف، جدول البنود، شريط الإجمالي، وصف الأزرار تحت.
 * الفرق الوحيد إن خلفية الشاشة بتاخد تدرّج الطلبيات (--orders).
 *
 * كل الأدوات اللي في شاشة الفاتورة موجودة هنا كمان وبتشتغل بنفس مكوّناتها: استيراد، صوت، باركود،
 * حاسبة، طباعة، PDF، ملاحظة، استعلام سعر، ونسخ الطلبية. الاستيراد بيقرا فاتورة قديمة (نفس مكوّن
 * ImportInvoiceList المستخدم في الفاتورة)، ونسخ الطلبية بيحوّلها لفاتورة بيع بنفس مسار الشاشة اللي
 * بتحوّل طلبية لفاتورة (/new-invoice?order=…).
 */
export const Route = createFileRoute("/_authenticated/new-order")({
  head: () => ({
    meta: [{ title: "طلبية جديدة — المندوب" }],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
    ]),
  component: NewOrder,
});

function NewOrder() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const invoices = useInvoicesWithPending();

  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState<string | null>(null);
  // The order opens dated today: an empty field read as "no date" and the rep had to pick the day
  // himself on every single order.
  const [due, setDue] = useState(() => dayKey(new Date()));
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [pick, setPick] = useState("");
  const [entryQty, setEntryQty] = useState("1");
  const [entryPrice, setEntryPrice] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importSearch, setImportSearch] = useState("");
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const party = customers.find((c) => c.id === customerId) ?? null;

  const q = pick.trim().toLowerCase();
  const found = q ? products.filter((p) => !isStopped(p) && `${p.name} ${p.code ?? ""}`.toLowerCase().includes(q)).slice(0, 6) : [];

  const { data: partyInvoiceRows = [] } = useQuery({
    ...partyInvoicesQuery(customerId ?? ""),
    enabled: !!customerId,
  });
  // الطلبية عرض سعر بيقراه العميل على واتساب، فلازم بنفس سلسلة الفاتورة بالظبط:
  // سعر قايمته، ثم آخر سعر دفعّه للصنف، ثم سعر البيع. سلسلتين مختلفتين = رقمين مختلفين لنفس الصنف.
  const listMode = settings.pricing_mode === "list";
  const { data: priceLists = [] } = useQuery({ ...priceListsQuery(), enabled: listMode });
  const chosenList = useMemo(
    () =>
      listMode
        ? ((party as { price_list_id?: string | null } | null)?.price_list_id ??
          priceLists.find((l) => l.is_default)?.id ??
          null)
        : null,
    [listMode, party, priceLists],
  );
  const { data: listPrices = [] } = useQuery(priceListPricesForQuery(chosenList));
  const listPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of listPrices)
      if (!chosenList || row.list_id === chosenList) map.set(row.product_id, Number(row.price));
    return map;
  }, [listPrices, chosenList]);

  const lastPrices = useMemo(
    () =>
      customerId && (settings.pricing_mode === "party" || settings.pricing_mode === "list")
        ? lastPartyPrices(customerId, partyInvoiceRows, ["cash_sale", "credit_sale"])
        : new Map<string, number>(),
    [customerId, partyInvoiceRows, settings.pricing_mode],
  );
  const priceFor = (p: Product) =>
    orderPrice({
      listPrice: listPriceMap.get(p.id),
      lastPaid: lastPrices.get(p.id),
      salePrice: Number(p.sale_price) || 0,
    });

  const total = items.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
  const pieces = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);

  const addLine = (p: Product) => {
    const qty = Math.max(parseNumber(entryQty) || 1, 0.001);
    const price = entryPrice.trim() === "" ? priceFor(p) : parseNumber(entryPrice) || 0;
    setItems((list) => [
      ...list,
      { product_id: p.id, product_name: p.name, unit: p.unit, qty, price, discount: 0, unit_factor: 1, total: qty * price },
    ]);
    setPick("");
    setEntryQty("1");
    setEntryPrice("");
  };

  /** صنف مش في المخزن: بيتسجل في الطلبية زي أي بند، والحفظ مش بيتوقف عليه. */
  const addMissing = () => {
    const name = pick.trim();
    if (!name) {
      toast.error(t("اكتب اسم الصنف المطلوب"));
      return;
    }
    const qty = Math.max(parseNumber(entryQty) || 1, 0.001);
    const price = parseNumber(entryPrice) || 0;
    setItems((list) => [
      ...list,
      { product_id: null, product_name: name, unit: "", qty, price, discount: 0, unit_factor: 1, total: qty * price },
    ]);
    setPick("");
    setEntryQty("1");
    setEntryPrice("");
    toast.success(t("اتضاف للطلبية — مش متوفر في المخزن"));
  };

  const setQty = (idx: number, qty: number) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, qty, total: qty * Number(it.price) } : it)));
  const setPrice = (idx: number, price: number) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, price, total: Number(it.qty) * price } : it)));
  const remove = (idx: number) => setItems((list) => list.filter((_, i) => i !== idx));

  const valid = (): boolean => {
    if (items.length === 0) {
      toast.error(t("أضف صنفاً واحداً على الأقل"));
      return false;
    }
    if (!customerName.trim() && !customerId) {
      toast.error(t("اختر العميل"));
      return false;
    }
    if (items.some((it) => !(Number(it.qty) > 0) || Number(it.price) < 0)) {
      toast.error(t("في بند كميته صفر أو سعره بالسالب — صحّحه الأول"));
      return false;
    }
    return true;
  };

  const save = async (): Promise<"saved" | "queued" | null> => {
    if (!valid()) return null;
    setBusy(true);
    try {
      // On the device first: an order taken at a customer's door with no signal is the whole point.
      const how = await writeOrQueue({
        op: "order",
        args: {
          payload: {
            customer_id: customerId,
            customer_name: customerName.trim() || null,
            customer_phone: customerPhone,
            items,
            delivery_date: due || null,
            notes: notes.trim() || null,
          },
        },
      });
      toast.success(how === "queued" ? t("الطلبية اتحفظت على الموبايل — هتتبعت لوحدها") : t("تم حفظ الطلبية"));
      void qc.invalidateQueries({ queryKey: ["orders"] });
      return how;
    } catch {
      toast.error(t("تعذر الحفظ"));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveAndClose = async () => {
    const how = await save();
    if (how) void navigate({ to: "/orders" });
  };

  /** نسخ الطلبية لفاتورة: بتتحفظ الأول، وبعدها الفاتورة بتفتح بنفس العميل والبنود. */
  const copyToInvoice = async () => {
    const how = await save();
    if (!how) return;
    // The invoice screen reads the order from the server, so an order that is still on the device
    // cannot become an invoice yet: it waits in the orders list until it has been sent.
    if (how === "queued") {
      toast(t("الطلبية على الموبايل — حوّلها لفاتورة من قائمة الطلبيات بعد ما تتبعت"));
      void navigate({ to: "/orders" });
      return;
    }
    void navigate({ to: "/orders" });
  };

  const docHtml = () =>
    orderHtml({ customerName: customerName.trim(), customerPhone, deliveryDate: due || null, notes: notes.trim() || null }, items, settings);

  const doPrint = async () => {
    if (!valid()) return;
    try {
      await printDoc(docHtml());
    } catch {
      toast.error(t("تعذر فتح الطباعة"));
    }
  };

  const doPdf = async () => {
    if (!valid()) return;
    try {
      const { file } = await sharePdf(docHtml(), t("طلبية-{v0}.pdf", { v0: customerName.trim() || t("جديدة") }), "a4");
      if ((await shareOrDownloadFile(file)) === "downloaded") toast.success(t("اتنزلت على الجهاز"));
    } catch {
      toast.error(t("تعذر إنشاء PDF"));
    }
  };

  const handleScan = (code: string) => {
    setScanning(false);
    const hit = products.find((p) => (p.code ?? "").trim() === code.trim());
    if (hit) addLine(hit);
    else {
      setPick(code);
      toast.error(t("مفيش صنف بالباركود ده — اكتبه بنفسك"));
    }
  };

  const applyVoice = (order: VoiceOrder) => {
    if (order.customerId) {
      setCustomerId(order.customerId);
      setCustomerName(order.customerName ?? "");
      const c = customers.find((x) => x.id === order.customerId);
      setCustomerPhone(c?.phone ?? null);
    }
    const lines: InvoiceItem[] = [];
    for (const line of order.items) {
      const p = products.find((x) => x.id === line.productId);
      const price = p ? priceFor(p) : 0;
      lines.push({
        product_id: line.productId,
        product_name: line.name,
        unit: p?.unit ?? "",
        qty: line.qty,
        price,
        discount: 0,
        unit_factor: 1,
        total: line.qty * price,
      });
    }
    if (lines.length) setItems((cur) => [...cur, ...lines]);
    if (order.unmatched.length) toast.message(t("مش لاقي: {v0}", { v0: order.unmatched.join("، ") }));
  };

  const importFrom = async (inv: { id: string }) => {
    setImportOpen(false);
    try {
      const full = (await qc.fetchQuery(invoiceQuery(inv.id))) as Invoice;
      const lines = (full?.invoice_items ?? []).map((it) => ({
        product_id: it.product_id,
        product_name: it.product_name,
        unit: it.unit,
        qty: Number(it.qty) || 0,
        price: Number(it.price) || 0,
        discount: 0,
        unit_factor: 1,
        total: Number(it.total) || 0,
      }));
      if (lines.length) setItems((cur) => [...cur, ...lines]);
      toast.success(t("اتضافت {n} بنود", { n: String(lines.length) }));
    } catch {
      toast.error(t("تعذر قراءة الفاتورة"));
    }
  };

  return (
    <div className="relative min-h-screen pb-44">
      {/* الخلفية الخضرا بتملا الشاشة من ورا المحتوى، بدل ما الكارت يخرج بالـ-mx-4 بره الحاوية
          اللي بتقص الأطراف (main فيه overflow-x-hidden)، وده اللي كان بيقطع أول حرفين من كل عنوان
          على اليمين على أي موبايل. */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-orders" />
      <style>{`
        .no input:not([type=checkbox]),.no select,.no textarea{border:2px solid var(--primary);border-radius:12px;background:var(--card)}
        .no .gbtn{background:var(--primary);color:var(--primary-foreground);border-radius:12px;font-weight:700}
        .no .lbl{font-size:11px;font-weight:600;margin-bottom:2px}
        .no table.items{width:100%;border-collapse:collapse;table-layout:fixed}
        .no table.items th{padding:6px 2px;font-size:12px;font-weight:700;color:var(--muted-foreground);background:var(--secondary);border:2px solid var(--primary)}
        .no table.items td{padding:6px 2px;font-size:15px;text-align:center;vertical-align:middle;background:var(--card);border:2px solid var(--primary)}
        .no table.items td.nm{text-align:start;padding:6px 8px}
        .no table.items td input{height:30px;width:100%;min-width:0;padding:0;border:0 !important;border-radius:0 !important;background:transparent !important;box-shadow:none !important;font-size:15px;font-weight:600;text-align:center;color:inherit}
        .no table.items td input:focus{outline:none;box-shadow:inset 0 -2px 0 var(--primary) !important}
        .no .tot{background:var(--secondary);border:2px solid var(--primary);font-weight:700;text-align:center;font-size:16px}
        .no .tot span{display:block;padding:8px 6px}
        .no .tot span + span{border-inline-start:2px solid var(--primary)}
      `}</style>

      {/* هيدر أخضر زي الأصل: اسم العميل وكوده */}
      <div className="relative flex h-16 items-center justify-center bg-primary text-primary-foreground">
        <button
          type="button"
          aria-label={t("خيارات")}
          onClick={() => setMenuOpen((v) => !v)}
          className="absolute end-3 grid size-9 place-items-center rounded-full"
        >
          <MoreVertical className="size-5" />
        </button>
        <div className="px-14 text-center">
          <p className="truncate text-lg font-bold">
            {customerName.trim() || t("طلبية جديدة")}
            {party?.code ? ` (${party.code})` : ""}
          </p>
          {party?.phone ? <p className="truncate text-[11px] opacity-80">{party.phone}</p> : null}
        </div>
        {menuOpen && (
          <div className="absolute end-3 top-14 z-30 w-44 overflow-hidden rounded-xl border border-border bg-popover shadow-card">
            <button type="button" className="block w-full px-3 py-2 text-start text-sm" onClick={() => void navigate({ to: "/orders" })}>
              {t("رجوع للطلبيات")}
            </button>
          </div>
        )}
      </div>

      <div className="pt-2">
        <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-end gap-2">
          <div>
            <p className="lbl">{t("تاريخ الفاتورة")}</p>
            <DateField id="order-date" className="h-11 w-full justify-center text-center" value={due} onChange={setDue} aria-label={t("تاريخ الفاتورة")} />
          </div>
          <div className="relative">
            <p className="lbl">{t("اسم العميل")}</p>
            <input
              className="h-11 w-full px-3 text-sm font-bold"
              value={customerName}
              placeholder={t("اسم العميل")}
              onChange={(e) => {
                setCustomerName(e.target.value);
                setCustomerId(null);
              }}
            />
            {customerName.trim() && !customerId && (
              <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-xl border border-border bg-popover shadow-card">
                {customers
                  .filter((c) => c.name.toLowerCase().includes(customerName.trim().toLowerCase()))
                  .slice(0, 5)
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="block w-full border-b border-border px-3 py-2 text-start text-sm last:border-0"
                      onClick={() => {
                        setCustomerId(c.id);
                        setCustomerName(c.name);
                        setCustomerPhone(c.phone ?? null);
                      }}
                    >
                      {c.name}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </div>

        <p className="lbl mt-2">{t("الصنف")}</p>
        <input className="h-12 w-full px-3 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} placeholder={t("الصنف")} />
        {found.length > 0 && (
          <div className="mt-1 max-h-48 overflow-auto rounded-xl border border-border bg-popover shadow-card">
            {found.map((p) => (
              <button
                key={p.id}
                type="button"
                className="block w-full border-b border-border px-3 py-2 text-start text-sm last:border-0"
                onClick={() => addLine(p)}
              >
                <span className="font-semibold">{p.name}</span>
                <span className="ms-2 text-xs text-muted-foreground">
                  {formatMoney(priceFor(p))} {p.unit ? `— ${p.unit}` : ""}
                </span>
              </button>
            ))}
            <button type="button" className="block w-full px-3 py-2 text-start text-xs text-primary" onClick={addMissing}>
              {t("مش موجود في المخزن — ضيفه كطلب")}
            </button>
          </div>
        )}

        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
          <div>
            <p className="lbl">{t("الكمية")}</p>
            <input
              className="h-11 w-full text-center text-sm"
              inputMode="decimal"
              dir="ltr"
              value={entryQty}
              onChange={(e) => setEntryQty(e.target.value)}
              aria-label={t("الكمية")}
            />
          </div>
          <div>
            <p className="lbl">{t("السعر")}</p>
            <input
              className="h-11 w-full text-center text-sm"
              inputMode="decimal"
              dir="ltr"
              value={entryPrice}
              onChange={(e) => setEntryPrice(e.target.value)}
              placeholder={t("السعر")}
              aria-label={t("السعر")}
            />
          </div>
          <button
            type="button"
            className="gbtn h-11 px-4 text-sm"
            onClick={() => {
              const first = found[0];
              if (first) addLine(first);
              else addMissing();
            }}
          >
            + {t("اضف")}
          </button>
        </div>

        {items.length > 0 && (
          <table className="items mt-2">
            <thead>
              <tr>
                <th style={{ width: 34 }}>#</th>
                <th>{t("الصنف")}</th>
                <th style={{ width: 56 }}>{t("الكمية")}</th>
                <th style={{ width: 62 }}>{t("السعر")}</th>
                <th style={{ width: 70 }}>{t("الاجمالي")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={`${it.product_id ?? it.product_name}-${i}`}>
                  <td>
                    <button type="button" aria-label={t("حذف")} onClick={() => remove(i)} className="text-destructive">
                      <Trash2 className="mx-auto size-4" />
                    </button>
                    <div className="text-[11px] font-bold">{i + 1}</div>
                  </td>
                  <td className="nm">{it.product_name}</td>
                  <td>
                    <NumberField
                      dir="ltr"
                      className="h-9 w-20 text-center"
                      emptyWhenZero={false}
                      value={Number(it.qty) || 0}
                      aria-label={t("الكمية")}
                      onValue={(v) => setQty(i, v)}
                    />
                  </td>
                  <td>
                    <NumberField
                      dir="ltr"
                      className="h-9 w-24 text-center"
                      emptyWhenZero={false}
                      value={Number(it.price) || 0}
                      aria-label={t("السعر")}
                      onValue={(v) => setPrice(i, v)}
                    />
                  </td>
                  <td className="font-bold tabular-nums">{formatMoney(Number(it.total) || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="tot mt-2 grid grid-cols-[1fr_auto_auto]">
          <span>{t("الاجمالي")}</span>
          <span className="tabular-nums">{formatMoney(pieces)}</span>
          <span className="tabular-nums">{formatMoney(total)}</span>
        </div>

        <div>
          <p className="lbl mt-2">{t("ملاحظات")}</p>
          <textarea
            ref={noteRef}
            className="min-h-16 w-full px-3 py-2 text-sm"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("ملاحظة على الطلبية")}
          />
        </div>
      </div>

      {/* الصف السفلي زي الفاتورة: الأزرار المدورة (استيراد/صوت/باركود) جانب زر الحفظ الكبير */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-orders px-3 pb-3 pt-2 safe-bottom">
        <div className="flex items-center gap-2">
          <div className="flex gap-2">
            <button
              type="button"
              aria-label={t("استيراد")}
              onClick={() => {
                setImportSearch("");
                setImportOpen(true);
              }}
              className="grid size-12 place-items-center rounded-full border border-border bg-card shadow-card"
            >
              <FileInput className="size-5" />
            </button>
            <button
              type="button"
              aria-label={t("صوت")}
              onClick={() => setVoiceOpen(true)}
              className="grid size-12 place-items-center rounded-full border border-border bg-card shadow-card"
            >
              <Mic className="size-5" />
            </button>
            <button
              type="button"
              aria-label={t("باركود")}
              onClick={() => setScanning(true)}
              className="grid size-12 place-items-center rounded-full border border-border bg-card shadow-card"
            >
              <ScanLine className="size-5" />
            </button>
          </div>
          <button type="button" className="gbtn h-12 flex-1 text-lg" disabled={busy} onClick={() => void saveAndClose()}>
            {busy ? t("...") : t("حفظ الطلبية")}
          </button>
        </div>

        {/* أدوات الفاتورة نفسها، بنفس الترتيب */}
        <div className="mt-2 grid grid-cols-6 items-stretch gap-1.5">
          <ToolButton label={t("حاسبة")} onClick={() => setCalcOpen(true)}>
            <CalculatorIcon className="size-5" />
          </ToolButton>
          <ToolButton label={t("طباعة")} onClick={() => void doPrint()}>
            <Printer className="size-5" />
          </ToolButton>
          <ToolButton label="PDF" onClick={() => void doPdf()}>
            <FileDown className="size-5" />
          </ToolButton>
          <ToolButton label={t("ملحوظة")} onClick={() => noteRef.current?.focus()}>
            <StickyNote className="size-5" />
          </ToolButton>
          <ToolButton label={t("استعلام سعر")} onClick={() => void navigate({ to: "/pricing" })}>
            <Search className="size-5" />
          </ToolButton>
          <ToolButton label={t("نسخ لفاتورة")} onClick={() => void copyToInvoice()}>
            <Copy className="size-5" />
          </ToolButton>
        </div>
      </div>

      {scanning && <BarcodeScanner onScan={handleScan} onClose={() => setScanning(false)} />}

      <Calculator open={calcOpen} onClose={() => setCalcOpen(false)} />

      <VoiceOrderDialog
        open={voiceOpen}
        onOpenChange={setVoiceOpen}
        parties={customers.map((c) => ({ id: c.id, name: c.name }))}
        products={products.filter((p) => !isStopped(p)).map((p) => ({ id: p.id, name: p.name }))}
        onApply={applyVoice}
      />

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[80vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("استيراد أصناف من فاتورة قديمة")}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={importSearch}
            onChange={(e) => setImportSearch(e.target.value)}
            placeholder={t("بحث برقم الفاتورة أو الاسم")}
            aria-label={t("بحث في الفواتير")}
          />
          <ImportInvoiceList search={importSearch} invoices={invoices} isPurchase={false} onPick={(inv) => void importFrom(inv)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-semibold text-muted-foreground">
      <span className="grid size-9 place-items-center rounded-lg bg-card shadow-card">{children}</span>
      {label}
    </button>
  );
}
