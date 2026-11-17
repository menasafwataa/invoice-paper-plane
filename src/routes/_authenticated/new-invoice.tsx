import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Minus, PackagePlus, Plus, ScanLine, Sparkles, Trash2 } from "lucide-react";
import { createProducts, invoicesQuery, partiesQuery, paymentsQuery, productsQuery, saveInvoice, settingsQuery } from "@/lib/data";
import { lastPartyPrices, partyBalance } from "@/lib/accounting";
import { formatMoney, parseNumber } from "@/lib/format";
import { INVOICE_TYPE_LABELS, type InvoiceItem, type InvoiceType, type Party, type Product } from "@/lib/types";
import { PageHeader } from "@/components/app/PageHeader";
import { BarcodeScanner } from "@/components/app/BarcodeScanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { t } from "@/lib/i18n";

type Kind = "sale" | "purchase" | "sale_return" | "purchase_return";
const KINDS: Kind[] = ["sale", "purchase", "sale_return", "purchase_return"];

export const Route = createFileRoute("/_authenticated/new-invoice")({
  validateSearch: (s: Record<string, unknown>): { type: Kind } => ({
    type: KINDS.includes(s["type"] as Kind) ? (s["type"] as Kind) : "sale",
  }),
  head: () => ({
    meta: [
      { title: "فاتورة جديدة — المندوب" },
      { name: "description", content: "إنشاء فاتورة بيع أو شراء أو مرتجع مع البحث عن الأصناف ومسح الباركود." },
      { property: "og:title", content: "فاتورة جديدة — المندوب" },
      { property: "og:description", content: "إنشاء فاتورة بيع أو شراء أو مرتجع." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(partiesQuery("suppliers")),
      qc.ensureQueryData(invoicesQuery()),
      qc.ensureQueryData(paymentsQuery()),
      qc.ensureQueryData(settingsQuery()),
    ]),
  component: NewInvoice,
});

const METHODS = [
  { key: "cash", label: "نقدي" },
  { key: "credit", label: "آجل" },
  { key: "instapay", label: "إنستا باي" },
  { key: "wallet", label: "محفظة إلكترونية" },
] as const;
type Method = (typeof METHODS)[number]["key"];

function NewInvoice() {
  const { type: kind } = Route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());

  const isSale = kind === "sale";
  const isPurchase = kind === "purchase" || kind === "purchase_return";
  const [saleKind, setSaleKind] = useState<"cash" | "credit">("cash");
  const [method, setMethod] = useState<Method>("cash");
  const type: InvoiceType = isSale ? (saleKind === "cash" ? "cash_sale" : "credit_sale") : kind;
  const parties = isPurchase ? suppliers : customers;
  const partyType = isPurchase ? "supplier" : "customer";
  const priceField: "sale_price" | "cost_price" = isPurchase ? "cost_price" : "sale_price";

  const [partyName, setPartyName] = useState("");
  const [partyId, setPartyId] = useState<string | null>(null);
  const [showParties, setShowParties] = useState(false);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [discount, setDiscount] = useState("");
  const [paid, setPaid] = useState("");
  const [notes, setNotes] = useState("");
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);

  const subtotal = items.reduce((s, it) => s + it.total, 0);
  const total = Math.max(subtotal - parseNumber(discount), 0);
  const selected = parties.find((p) => p.id === partyId) ?? null;
  const balance = selected ? partyBalance(selected.id, selected.opening_balance, invoices, payments, partyType) : 0;
  const paidNow = isSale && saleKind === "cash" ? total : parseNumber(paid);
  const balanceAfter = balance + (type === "sale_return" || type === "purchase_return" ? -total : Math.max(total - paidNow, 0));

  const partyPrices = useMemo(
    () => (selected && !isPurchase && settings.pricing_mode === "party" ? lastPartyPrices(selected.id, invoices) : new Map<string, number>()),
    [selected, isPurchase, settings.pricing_mode, invoices],
  );

  const q = partyName.trim().toLowerCase();
  const matched = q ? parties.filter((p) => p.name.toLowerCase().includes(q)) : parties;
  const exact = parties.find((p) => p.name.toLowerCase() === q);

  const ps = productSearch.trim().toLowerCase();
  const productMatches = ps ? products.filter((p) => `${p.name} ${p.code ?? ""}`.toLowerCase().includes(ps)).slice(0, 8) : [];
  const exactProduct = ps ? products.find((p) => p.name.trim().toLowerCase() === ps) : undefined;

  /** Adds a line for a product that does not exist yet; it is created when the invoice is saved. */
  const addNewProduct = () => {
    const name = productSearch.trim();
    if (!name) return;
    setProductSearch("");
    setItems((cur) => {
      const ex = cur.find((it) => !it.product_id && it.product_name.trim().toLowerCase() === name.toLowerCase());
      if (ex) return cur.map((it) => (it === ex ? { ...it, qty: it.qty + 1, total: (it.qty + 1) * it.price } : it));
      return [...cur, { product_id: null, product_name: name, unit: "قطعة", qty: 1, price: 0, total: 0 }];
    });
    toast.success(t("سيُضاف \"{name}\" للأصناف عند حفظ الفاتورة — اكتب السعر", { name }));
  };

  const priceFor = (p: Product) => partyPrices.get(p.id) ?? (Number(p[priceField]) || 0);

  const addProduct = useCallback(
    (p: Product) => {
      setProductSearch("");
      setItems((cur) => {
        const ex = cur.find((it) => it.product_id === p.id);
        if (ex) return cur.map((it) => (it.product_id === p.id ? { ...it, qty: it.qty + 1, total: (it.qty + 1) * it.price } : it));
        const price = priceFor(p);
        return [...cur, { product_id: p.id, product_name: p.name, unit: p.unit, qty: 1, price, total: price }];
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [partyPrices, priceField],
  );

  const handleScan = useCallback(
    (code: string) => {
      setScanning(false);
      const match = products.find((p) => (p.code ?? "").trim().toLowerCase() === code.trim().toLowerCase());
      if (match) {
        addProduct(match);
        toast.success(t("أُضيف: {name}", { name: match.name }));
      } else toast.error(t("لا يوجد صنف بهذا الباركود: {code}", { code: code }));
    },
    [products, addProduct],
  );

  const setQty = (idx: number, qty: number) =>
    setItems((cur) => cur.map((it, i) => (i === idx && qty > 0 ? { ...it, qty, total: qty * it.price } : it)));
  const setPrice = (idx: number, price: number) =>
    setItems((cur) => cur.map((it, i) => (i === idx ? { ...it, price, total: price * it.qty } : it)));
  const checkPrice = (idx: number) => {
    const it = items[idx];
    if (isPurchase || !it?.product_id || it.price <= 0) return;
    const prod = products.find((p) => p.id === it.product_id);
    if (prod && it.price <= Number(prod.cost_price))
      toast.warning(t("سعر البيع {v0} أقل من أو يساوي سعر الشراء ({v1}). ستبيع بخسارة.", { v0: formatMoney(it.price), v1: formatMoney(prod.cost_price) }));
  };

  const save = async () => {
    if (items.length === 0) {
      toast.error(t("أضف صنفاً واحداً على الأقل"));
      return;
    }
    const name = partyName.trim();
    if (!name) {
      toast.error(isPurchase ? t("اكتب اسم المورد أولاً") : t("اكتب اسم العميل أولاً"));
      return;
    }
    setSaving(true);
    try {
      const methodLabel = isSale && method !== "cash" && method !== "credit" ? t("طريقة التحصيل: {label}", { label: t(METHODS.find((m) => m.key === method)?.label ?? "") }) : "";
      // Create products typed in this invoice that are not in the list yet, so stock and prices follow them.
      const newLines = items.filter((it) => !it.product_id && it.product_name.trim());
      let finalItems = items;
      if (newLines.length) {
        const created = await createProducts(
          newLines.map((it) => ({
            name: it.product_name.trim(),
            unit: it.unit || "قطعة",
            cost_price: isPurchase ? it.price : 0,
            sale_price: isPurchase ? 0 : it.price,
          })),
        );
        const ids = new Map(created.map((c) => [c.name.trim().toLowerCase(), c.id]));
        finalItems = items.map((it) => (it.product_id ? it : { ...it, product_id: ids.get(it.product_name.trim().toLowerCase()) ?? null }));
      }
      const inv = await saveInvoice(
        {
          invoice_type: type,
          party_id: exact?.id ?? null,
          party_name: name,
          subtotal,
          discount: parseNumber(discount),
          total,
          paid_amount: type === "sale_return" || type === "purchase_return" ? 0 : paidNow,
          notes: [notes.trim(), methodLabel].filter(Boolean).join(" — ") || null,
        },
        finalItems,
      );
      await qc.invalidateQueries();
      toast.success(t("تم حفظ الفاتورة"));
      navigate({ to: "/invoice/$id", params: { id: inv.id }, replace: true });
    } catch {
      toast.error(t("تعذر حفظ الفاتورة. تأكد من الاتصال وحاول مرة أخرى."));
    } finally {
      setSaving(false);
    }
  };

  const selectParty = (p: Party) => {
    setPartyId(p.id);
    setPartyName(p.name);
    setShowParties(false);
  };

  return (
    <div className="pb-28">
      <PageHeader back title={isSale ? t("فاتورة بيع") : INVOICE_TYPE_LABELS[type]} />

      {isSale && (
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-2 shadow-card">
          <Button size="xl" variant={saleKind === "cash" ? "default" : "ghost"} onClick={() => { setSaleKind("cash"); setMethod("cash"); }}>{t("نقدي")}</Button>
          <Button size="xl" variant={saleKind === "credit" ? "info" : "ghost"} onClick={() => { setSaleKind("credit"); setMethod("credit"); }}>{t("آجل")}</Button>
        </div>
      )}

      {isSale && (
        <div className="mb-4">
          <p className="mb-1.5 text-sm font-semibold">{t("طريقة التحصيل")}</p>
          <div className="flex flex-wrap gap-1.5">
            {METHODS.map((m) => (
              <Button
                key={m.key}
                size="chip"
                variant={method === m.key ? "chipActive" : "chip"}
                onClick={() => {
                  setMethod(m.key);
                  if (m.key === "credit") setSaleKind("credit");
                  if (m.key === "cash") setSaleKind("cash");
                }}
              >
                {t(m.label)}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="relative mb-4">
        <p className="mb-1.5 text-sm font-semibold">{isPurchase ? t("المورد") : t("العميل")} *</p>
        <Input
          className="h-11 bg-card"
          value={partyName}
          placeholder={isPurchase ? t("اكتب أو ابحث عن اسم المورد...") : t("اكتب أو ابحث عن اسم العميل...")}
          onFocus={() => setShowParties(true)}
          onBlur={() => setTimeout(() => setShowParties(false), 150)}
          onChange={(e) => {
            setPartyName(e.target.value);
            setShowParties(true);
            const m = parties.find((p) => p.name.toLowerCase() === e.target.value.trim().toLowerCase());
            setPartyId(m ? m.id : null);
          }}
        />
        {showParties && matched.length > 0 && (
          <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-xl border border-border bg-popover shadow-card">
            {matched.slice(0, 8).map((p) => (
              <li key={p.id}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => selectParty(p)} className="w-full border-b border-border px-3 py-2.5 text-start last:border-0 hover:bg-secondary">
                  <p className="text-sm font-semibold">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.phone || t("بدون هاتف")}  {t("• رصيد:")} {formatMoney(partyBalance(p.id, p.opening_balance, invoices, payments, partyType))}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
        {selected && (
          <div className="mt-2 rounded-xl bg-primary-soft p-3">
            <p className="text-xs font-semibold text-primary-deep">{t("حساب")} {selected.name}</p>
            <p className={`text-sm font-bold ${balance > 0 ? (isPurchase ? "text-warning" : "text-destructive") : "text-success"}`}>{t("الرصيد الحالي:")} {formatMoney(balance)}</p>
            {items.length > 0 && <p className="text-xs text-muted-foreground">{t("الرصيد بعد هذه الفاتورة:")} {formatMoney(balanceAfter)}</p>}
          </div>
        )}
        {partyName.trim() && !exact && (
          <p className="mt-1.5 text-xs text-muted-foreground">{isPurchase ? t("سيتم إضافة \"{name}\" كمورد جديد تلقائياً", { name: partyName.trim() }) : t("سيتم إضافة \"{name}\" كعميل جديد تلقائياً", { name: partyName.trim() })}</p>
        )}
      </div>

      <div className="relative mb-3">
        <p className="mb-1.5 text-sm font-semibold">{t("إضافة صنف")}</p>
        <div className="flex gap-2">
          <Input className="h-11 flex-1 bg-card" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder={t("اكتب اسم الصنف أو الكود للبحث...")} />
          <Button size="icon" variant="info" className="size-11 rounded-xl" aria-label={t("مسح باركود")} onClick={() => setScanning(true)}>
            <ScanLine className="size-5" />
          </Button>
        </div>
        {ps && (productMatches.length > 0 || !exactProduct) && (
          <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-xl border border-border bg-popover shadow-card">
            {!exactProduct && (
              <li>
                <button type="button" onClick={addNewProduct} className="flex w-full items-center gap-2 border-b border-border bg-primary-soft px-3 py-2.5 text-start text-primary-deep hover:bg-primary-soft/70">
                  <PackagePlus className="size-4 shrink-0" />
                  <span className="text-sm font-semibold">{t("إضافة \"{name}\" كصنف جديد", { name: productSearch.trim() })}</span>
                </button>
              </li>
            )}
            {productMatches.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => addProduct(p)} className="w-full border-b border-border px-3 py-2.5 text-start last:border-0 hover:bg-secondary">
                  <p className="text-sm font-semibold">{p.name}</p>
                  <p className="text-xs text-muted-foreground">{t("متوفر:")} {formatMoney(p.qty)} {p.unit}  {t("• سعر:")} {formatMoney(priceFor(p))}</p>
                </button>
              </li>
            ))}
          </ul>
        )}

      </div>

      <div className="space-y-2">
        {items.map((it, idx) => (
          <div key={`${it.product_id}-${idx}`} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-bold">
                {it.product_name}
                {!it.product_id && (
                  <span className="ms-2 inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary-deep">
                    <Sparkles className="size-3" /> {t("صنف جديد")}
                  </span>
                )}
              </p>
              <button type="button" aria-label={t("حذف البند")} onClick={() => setItems((cur) => cur.filter((_, i) => i !== idx))} className="text-destructive">
                <Trash2 className="size-4" />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Button size="icon" variant="outline" aria-label={t("إنقاص")} onClick={() => setQty(idx, it.qty - 1)}><Minus className="text-destructive" /></Button>
              <Input className="h-9 w-16 text-center" inputMode="decimal" value={String(it.qty)} onChange={(e) => setQty(idx, parseNumber(e.target.value))} aria-label={t("الكمية")} />
              <Button size="icon" variant="outline" aria-label={t("زيادة")} onClick={() => setQty(idx, it.qty + 1)}><Plus className="text-success" /></Button>
              <Input className="h-9 flex-1" inputMode="decimal" value={String(it.price)} onChange={(e) => setPrice(idx, parseNumber(e.target.value))} onBlur={() => checkPrice(idx)} aria-label={t("السعر")} placeholder={t("السعر")} />
            </div>
            <p className="mt-2 text-xs font-semibold text-primary">{t("الإجمالي:")} {formatMoney(it.total)}</p>
          </div>
        ))}
      </div>

      {items.length > 0 && (
        <div className="mt-3 space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
          <Row label={t("الإجمالي الفرعي")}><span className="font-semibold">{formatMoney(subtotal)}</span></Row>
          <Row label={t("الخصم")}><Input className="h-9 w-32" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></Row>
          {((isSale && saleKind === "credit") || kind === "purchase") && (
            <Row label={kind === "purchase" ? t("المدفوع للمورد") : t("المدفوع الآن (اختياري)")}>
              <Input className="h-9 w-32" inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0" />
            </Row>
          )}
          <div className="flex items-center justify-between border-t border-border pt-2">
            <span className="font-bold">{t("الصافي")}</span>
            <span className="text-xl font-bold text-primary">{formatMoney(total)}</span>
          </div>
        </div>
      )}

      <div className="mt-3">
        <p className="mb-1.5 text-sm font-semibold">{t("ملاحظات")}</p>
        <Textarea className="bg-card" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("ملاحظات إضافية...")} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-3 shadow-float safe-bottom">
        <div className="mx-auto max-w-lg">
          <Button size="xl" className="w-full" onClick={save} disabled={saving}>
            {saving ? t("جارٍ الحفظ...") : t("حفظ الفاتورة — {v0}", { v0: formatMoney(total) })}
          </Button>
        </div>
      </div>

      {scanning && <BarcodeScanner onScan={handleScan} onClose={() => setScanning(false)} />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
