import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, Check, PackageSearch, Plus, Trash2, Truck, X } from "lucide-react";
import { addWantedItem, cancelOrder, deleteOrder, orderToInvoice, ordersQuery, partiesQuery, partyInvoicesQuery, productsQuery, saveOrder, settingsQuery } from "@/lib/data";
import { lastPartyPrices, lineCost, priceVsCost } from "@/lib/accounting";
import { formatMoney, invoiceNo } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { InvoiceItem, Order, Product } from "@/lib/types";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/orders")({
  head: () => ({
    meta: [
      { title: "طلبيات — المندوب" },
      { description: "طلبيات العملاء بمواعيد التسليم، وتتحول فاتورة لما تتسلم." },
      { property: "og:title", content: "طلبيات — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([qc.ensureQueryData(ordersQuery()), qc.ensureQueryData(productsQuery()), qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(settingsQuery())]),
  component: Orders,
});

/** A date typed the way every other date in the app is written: 2026-12-05, Latin digits, no widget. */
function maskDate(text: string): string {
  const d = text.replace(/[^\d]/g, "").slice(0, 8);
  if (d.length <= 4) return d;
  if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
}

const statusLabel = (o: Order) => (o.status === "done" ? t("اتعملت فاتورة") : o.status === "canceled" ? t("ملغية") : t("مفتوحة"));

/** The four states he asked to see, in the order he thinks about them. */
const ORDER_FILTERS = [
  { key: "all", label: "الكل" },
  { key: "open", label: "لسه" },
  { key: "done", label: "تمت" },
  { key: "canceled", label: "ملغية" },
] as const;

type OrderFilter = (typeof ORDER_FILTERS)[number]["key"];

/** Done is what conversion produces; cancelled is its own state, never counted as still waiting. */
const orderState = (o: Order): "open" | "done" | "canceled" =>
  o.status === "canceled" ? "canceled" : o.invoice_id || o.status === "done" ? "done" : "open";

function Orders() {
  const { data: orders } = useSuspenseQuery(ordersQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const notLoaded = useNotLoaded("orders");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Order | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<OrderFilter>("all");

  const s = search.trim().toLowerCase();
  const counts = { all: orders.length, open: 0, done: 0, canceled: 0 };
  for (const o of orders) counts[orderState(o)] += 1;
  const list = orders.filter((o) => {
    if (filter !== "all" && orderState(o) !== filter) return false;
    return !s || `${invoiceNo(o.number)} ${o.customer_name ?? ""}`.toLowerCase().includes(s);
  });

  const convert = async (o: Order) => {
    if (o.invoice_id) {
      toast.error(t("الطلبية دي اتعملت فاتورة قبل كده"));
      return;
    }
    setBusy(o.id);
    try {
      const inv = await orderToInvoice(o);
      await qc.invalidateQueries({ queryKey: ["orders"] });
      await qc.invalidateQueries();
      toast.success(t("اتعملت فاتورة {n}", { n: invoiceNo(inv.number) }));
      // Opens like any other invoice, and the payment is recorded there with «دفع».
      navigate({ to: "/invoice/$id", params: { id: inv.id }, resetScroll: true });
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t("تعذر تحويل الطلبية"));
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (o: Order) => {
    if (!window.confirm(t("إلغاء الطلبية {n}؟", { n: invoiceNo(o.number) }))) return;
    setBusy(o.id);
    try {
      await cancelOrder(o.id);
      await qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success(t("اتلغت الطلبية"));
    } catch {
      toast.error(t("تعذر الإلغاء"));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (o: Order) => {
    if (!window.confirm(t("حذف الطلبية {n}؟", { n: invoiceNo(o.number) }))) return;
    try {
      await deleteOrder(o.id);
      await qc.invalidateQueries({ queryKey: ["orders"] });
    } catch {
      toast.error(t("تعذر الحذف"));
    }
  };

  return (
    <div className="-mx-4 min-h-screen bg-orders px-4 pb-6">
      <PageHeader
        back
        title={t("طلبيات")}
        actions={
          <Button size="sm" className="gbtn gap-1" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="size-4" /> {t("جديدة")}
          </Button>
        }
      />
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {ORDER_FILTERS.map((f) => (
            <Button key={f.key} size="chip" variant={filter === f.key ? "chipActive" : "chip"} onClick={() => setFilter(f.key)}>
              {t(f.label)} {counts[f.key]}
            </Button>
          ))}
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث برقم الطلبية أو الاسم")} />
        {list.map((o) => {
          // An order that became an invoice is finished work: it stays in the list, faded, with a
          // tick on it, so he can tell at a glance what is still waiting and what already moved.
          const done = orderState(o) === "done";
          const canceled = orderState(o) === "canceled";
          return (
          <div key={o.id} className={`rounded-xl border p-3.5 shadow-card ${done || canceled ? "border-dashed border-border bg-secondary/40" : "border-border bg-card"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={`text-sm font-bold ${done || canceled ? "text-muted-foreground" : ""}`}>{invoiceNo(o.number)} — {o.customer_name || t("بدون عميل")}</p>
                <p className="text-xs text-muted-foreground">
                  {o.delivery_date ? `${t("التسليم")} ${o.delivery_date}` : t("بدون ميعاد")} • {(o.items ?? []).length} {t("صنف")} • {formatMoney((o.items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0))}
                </p>
              </div>
              {done ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  <Check className="size-3" /> {t("اتعملت فاتورة")}
                </span>
              ) : canceled ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-destructive/80">
                  <X className="size-3" /> {t("ملغية")}
                </span>
              ) : (
                <span className="shrink-0 rounded-md bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary">{statusLabel(o)}</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => { setEditing(o); setOpen(true); }}>
                <CalendarDays className="size-3.5" /> {t("تعديل")}
              </Button>
              {orderState(o) === "open" ? (
                <Button size="sm" className="gbtn h-8 gap-1" disabled={busy === o.id} onClick={() => void convert(o)}>
                  <Truck className="size-3.5" /> {busy === o.id ? t("...") : t("حوّلها فاتورة")}
                </Button>
              ) : o.invoice_id ? (
                <Link to="/invoice/$id" params={{ id: o.invoice_id }} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs font-semibold text-primary">
                  <Check className="size-3.5" /> {t("الفاتورة")}
                </Link>
              ) : null}
              {orderState(o) === "open" ? (
                <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy === o.id} onClick={() => void cancel(o)}>
                  <X className="size-3.5" /> {t("إلغاء الطلبية")}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" className="h-8 gap-1 text-destructive" onClick={() => void remove(o)}>
                <Trash2 className="size-3.5" /> {t("حذف")}
              </Button>
            </div>
          </div>
          );
        })}
        {list.length === 0 && (notLoaded ? <NotLoadedState what={t("الطلبيات")} queryKey={["orders"]} /> : <EmptyState>{t("لا توجد طلبيات بعد")}</EmptyState>)}
      </div>
      <OrderEditor
        key={editing?.id ?? "new"}
        open={open}
        order={editing}
        products={products}
        customers={customers}
        pricingMode={settings?.pricing_mode ?? "party"}
        onClose={() => setOpen(false)}
        onSaved={() => { setOpen(false); void qc.invalidateQueries({ queryKey: ["orders"] }); void qc.invalidateQueries({ queryKey: ["wanted"] }); }}
      />
    </div>
  );
}

function OrderEditor({
  open,
  order,
  products,
  customers,
  pricingMode,
  onClose,
  onSaved,
}: {
  open: boolean;
  order: Order | null;
  products: Product[];
  customers: Array<{ id: string; name: string; phone?: string | null }>;
  pricingMode: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [customerId, setCustomerId] = useState<string | null>(order?.customer_id ?? null);
  const [customerName, setCustomerName] = useState(order?.customer_name ?? "");
  const [customerPhone, setCustomerPhone] = useState(order?.customer_phone ?? null);
  const [items, setItems] = useState<InvoiceItem[]>(order?.items ?? []);
  const [due, setDue] = useState(order?.delivery_date ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  const q = pick.trim().toLowerCase();
  const found = q
    ? products.filter((p) => `${p.name} ${p.code ?? ""}`.toLowerCase().includes(q)).slice(0, 6)
    : [];

  // The same two things the invoice line carries: what the item cost (so a line at or below cost is
  // marked) and what this customer paid for it last time (so the price starts where it ended).
  const costByProduct = useMemo(() => new Map(products.map((p) => [p.id, Number(p.cost_price) || 0])), [products]);
  const { data: partyInvoiceRows = [] } = useQuery({ ...partyInvoicesQuery(customerId ?? ""), enabled: !!customerId });
  const lastPrices = useMemo(
    () => (customerId && pricingMode === "party" ? lastPartyPrices(customerId, partyInvoiceRows, ["cash_sale", "credit_sale"]) : new Map<string, number>()),
    [customerId, pricingMode, partyInvoiceRows],
  );
  const priceFor = (p: Product) => lastPrices.get(p.id) ?? (Number(p.sale_price) || 0);

  const addProduct = (p: Product) => {
    const price = priceFor(p);
    setItems((list) => [...list, { product_id: p.id, product_name: p.name, unit: p.unit, qty: 1, price, discount: 0, unit_factor: 1, total: price }]);
    setPick("");
  };

  // The same gesture as the invoice: tap the line, then تعديل/حذف, and the price is his to change.
  const [rowMenu, setRowMenu] = useState<number | null>(null);
  const [rowEdit, setRowEdit] = useState(false);
  const [rowQty, setRowQty] = useState("");
  const [rowPrice, setRowPrice] = useState("");

  const setQty = (idx: number, qty: number) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, qty, total: qty * Number(it.price) } : it)));
  const setPrice = (idx: number, price: number) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, price, total: Number(it.qty) * price } : it)));

  /** The customer asked for something the shop does not have: it goes to the wanted list. */
  const markMissing = async () => {
    const name = pick.trim();
    if (!name) {
      toast.error(t("اكتب اسم الصنف المطلوب"));
      return;
    }
    try {
      await addWantedItem({ customer_id: customerId, customer_name: customerName || null, product_id: null, product_name: name, unit: null, qty: 1, order_id: order?.id ?? null });
      toast.success(t("اتضاف لقائمة مطلوب من العملاء"));
      setPick("");
    } catch {
      toast.error(t("تعذر التسجيل"));
    }
  };

  const save = async () => {
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      toast.error(t("ميعاد التسليم يكون بالشكل 2026-12-05"));
      return;
    }
    if (items.length === 0) {
      toast.error(t("أضف صنفاً واحداً على الأقل"));
      return;
    }
    if (!customerName.trim() && !customerId) {
      toast.error(t("اختر العميل"));
      return;
    }
    setBusy(true);
    try {
      await saveOrder({
        ...(order ? { id: order.id } : {}),
        customer_id: customerId,
        customer_name: customerName.trim() || null,
        customer_phone: customerPhone,
        items,
        delivery_date: due || null,
        notes: notes.trim() || null,
      });
      toast.success(order ? t("تم تعديل الطلبية") : t("تم حفظ الطلبية"));
      onSaved();
    } catch {
      toast.error(t("تعذر الحفظ"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-sm overflow-y-auto bg-orders">
        <DialogHeader className="text-start sm:text-start"><DialogTitle>{order ? t("تعديل طلبية {n}", { n: invoiceNo(order.number) }) : t("طلبية جديدة")}</DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <div>
            <p className="lbl">{t("العميل")}</p>
            <Input value={customerName} onChange={(e) => { setCustomerName(e.target.value); setCustomerId(null); }} placeholder={t("اسم العميل")} />
            {customerName.trim() && !customerId ? (
              <div className="mt-1 max-h-32 overflow-y-auto rounded-lg border border-border">
                {customers.filter((c) => c.name.toLowerCase().includes(customerName.trim().toLowerCase())).slice(0, 5).map((c) => (
                  <button key={c.id} type="button" className="block w-full px-3 py-1.5 text-start text-sm" onClick={() => { setCustomerId(c.id); setCustomerName(c.name); setCustomerPhone(c.phone ?? null); }}>
                    {c.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <p className="lbl">{t("ميعاد التسليم")}</p>
            <Input
              className="h-11 text-center tabular-nums"
              dir="ltr"
              inputMode="numeric"
              value={due}
              onChange={(e) => setDue(maskDate(e.target.value))}
              placeholder="2026-12-05"
              aria-label={t("ميعاد التسليم")}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t("سنة-شهر-يوم، زي باقي التواريخ في البرنامج")}</p>
          </div>
          <div>
            <p className="lbl">{t("إضافة صنف")}</p>
            <Input value={pick} onChange={(e) => setPick(e.target.value)} placeholder={t("اسم أو كود الصنف")} />
            {found.length > 0 ? (
              <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border">
                {found.map((p) => (
                  <button key={p.id} type="button" className="block w-full px-3 py-1.5 text-start text-sm" onClick={() => addProduct(p)}>
                    {p.name} — {formatMoney(priceFor(p))}
                    {lastPrices.get(p.id) != null ? <span className="ms-1 text-[10px] text-muted-foreground">({t("آخر سعر")})</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
            {pick.trim() ? (
              <Button size="sm" variant="outline" className="mt-1 h-8 gap-1" onClick={() => void markMissing()}>
                <PackageSearch className="size-3.5" /> {t("مش موجود — سجّله في مطلوب من العملاء")}
              </Button>
            ) : null}
          </div>
          <div className="space-y-1">
            {items.map((it, idx) => {
              const warn = priceVsCost(Number(it.price) || 0, lineCost(it, costByProduct), Number(it.discount) || 0);
              const last = it.product_id ? lastPrices.get(it.product_id) : undefined;
              return (
              <button
                key={`${it.product_id ?? it.product_name}-${idx}`}
                type="button"
                className="flex w-full items-center gap-2 rounded-lg border border-border px-2 py-2 text-start"
                onClick={() => { setRowMenu(idx); setRowEdit(false); }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{it.product_name}</span>
                  {last != null ? <span className="block text-[10px] text-muted-foreground">{t("آخر سعر")} {formatMoney(last)}</span> : null}
                </span>
                {warn ? (
                  <span
                    className="grid size-4 shrink-0 place-items-center rounded-full bg-destructive/15 text-[10px] font-bold text-destructive"
                    title={t("سعر بيع الصنف أقل من أو يساوي آخر سعر للشراء ({v0})", { v0: formatMoney(warn.cost) })}
                  >
                    !
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground tabular-nums">{formatMoney(Number(it.qty))} × {formatMoney(Number(it.price))}</span>
                <span className="w-16 text-end text-sm font-semibold tabular-nums">{formatMoney(Number(it.total) || 0)}</span>
              </button>
              );
            })}
            {items.length === 0 ? <p className="py-2 text-center text-sm text-muted-foreground">{t("مفيش أصناف لسه")}</p> : null}
          </div>
          <div>
            <p className="lbl">{t("ملاحظة")}</p>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("ملاحظة على الطلبية")} />
          </div>
          <div className="flex items-center justify-between rounded-lg bg-secondary/50 px-3 py-2 text-sm font-bold">
            <span>{t("إجمالي الطلبية")}</span>
            <span className="tabular-nums">{formatMoney(items.reduce((sum, it) => sum + (Number(it.total) || 0), 0))}</span>
          </div>
          <Dialog open={rowMenu !== null} onOpenChange={(v) => { if (!v) { setRowMenu(null); setRowEdit(false); } }}>
            <DialogContent className="w-[calc(100%-2rem)] max-w-[20rem] gap-3 rounded-xl p-4">
              {rowMenu !== null && items[rowMenu] ? (
                <>
                  <DialogTitle className="text-center text-base font-bold">{items[rowMenu].product_name}</DialogTitle>
                  <p className="text-center text-sm text-muted-foreground">
                    {formatMoney(Number(items[rowMenu].qty))} {items[rowMenu].unit} — {formatMoney(Number(items[rowMenu].total) || 0)}
                  </p>
                  {rowEdit ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="lbl">{t("الكمية")}</p>
                        <Input className="h-11 text-center tabular-nums" inputMode="decimal" dir="ltr" value={rowQty} onChange={(e) => setRowQty(e.target.value)} aria-label={t("الكمية")} />
                      </div>
                      <div>
                        <p className="lbl">{t("السعر")}</p>
                        <Input className="h-11 text-center tabular-nums" inputMode="decimal" dir="ltr" value={rowPrice} onChange={(e) => setRowPrice(e.target.value)} aria-label={t("السعر")} />
                      </div>
                    </div>
                  ) : null}
                  <div className="flex items-center gap-2">
                    {rowEdit ? (
                      <>
                        <Button
                          className="gbtn h-11 flex-1"
                          onClick={() => {
                            const idx = rowMenu;
                            if (idx === null) return;
                            setQty(idx, Number(rowQty.replace(/[^\d.]/g, "")) || 0);
                            const price = Number(rowPrice.replace(/[^\d.]/g, "")) || 0;
                            setPrice(idx, price);
                            const it = items[idx];
                            const warn = it ? priceVsCost(price, lineCost(it, costByProduct), Number(it.discount) || 0) : null;
                            if (warn) {
                              toast.warning(
                                t("سعر بيع الصنف أقل من أو يساوي آخر سعر للشراء ({v0})", { v0: formatMoney(warn.cost) }),
                                { id: "price-below-cost", duration: 2000 },
                              );
                            }
                            setRowEdit(false);
                            setRowMenu(null);
                          }}
                        >
                          {t("حفظ")}
                        </Button>
                        <Button variant="outline" className="h-11 flex-1" onClick={() => setRowEdit(false)}>{t("إلغاء")}</Button>
                      </>
                    ) : (
                      <>
                        <Button
                          className="gbtn h-11 flex-1"
                          onClick={() => {
                            const it = rowMenu === null ? null : items[rowMenu];
                            setRowQty(String(it?.qty ?? 0));
                            setRowPrice(String(it?.price ?? 0));
                            setRowEdit(true);
                          }}
                        >
                          {t("تعديل")}
                        </Button>
                        <Button
                          variant="outline"
                          className="h-11 flex-1 border-destructive text-destructive"
                          onClick={() => {
                            const idx = rowMenu;
                            if (idx !== null) setItems((l) => l.filter((_, i) => i !== idx));
                            setRowMenu(null);
                            setRowEdit(false);
                          }}
                        >
                          {t("حذف")}
                        </Button>
                        <Button variant="ghost" className="h-11 flex-1" onClick={() => setRowMenu(null)}>{t("إلغاء")}</Button>
                      </>
                    )}
                  </div>
                </>
              ) : null}
            </DialogContent>
          </Dialog>
          <div className="grid grid-cols-2 gap-2">
            <Button className="gbtn h-11" disabled={busy} onClick={() => void save()}>{busy ? t("...") : t("حفظ")}</Button>
            <Button variant="outline" className="h-11 rounded-xl" onClick={onClose}>{t("الغاء")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
