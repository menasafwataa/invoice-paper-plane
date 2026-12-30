import { unitOf, unitSuffix } from "@/lib/units";
import { showsQueueWords } from "@/lib/local-only";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, Fragment } from "react";
import { toast } from "sonner";
import { CalendarDays, Check, MessageCircle, MoreVertical, PackageSearch, Plus, ShoppingCart, Trash2, Truck, X } from "lucide-react";
import { ordersQuery, partiesQuery, partyInvoicesQuery, priceListPricesForQuery, priceListsQuery, productsQuery, settingsQuery } from "@/lib/data";
import { Money } from "@/components/app/Money";
import { replaceQueuedOrder, writeOrQueue } from "@/lib/write-queue";
import { lastPartyPrices, liveLineCost, priceVsCost } from "@/lib/accounting";
import { nameKey } from "@/lib/name-match";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { dropPendingOrder, useOrdersWithPending, usePendingOrderIds, usePendingOrders, useProductsWithPending } from "@/lib/pending";
import { currentUserId } from "@/lib/session";
import { invoiceNo, round2, formatQty, formatDate, isRealDay, moneyWithCurrency } from "@/lib/format";
import { openWhatsapp, orderWhatsappText, shareText } from "@/lib/share";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { OrderLinkCard } from "@/components/app/OrderLinkCard";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { useOrdersSeen } from "@/lib/orders-seen";
import { orderAmount, orderState, sortOrders, type OrderSort } from "@/lib/orders-sort";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { hasUnit2, isStopped, type InvoiceItem, type Order, type Product, type AppSettings } from "@/lib/types";
import { unitSwitchLine } from "@/lib/unit-switch";
import { orderCanBeDeleted } from "@/lib/order-rules";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { orderPrice } from "@/lib/pricing";
import { askConfirm } from "@/components/app/ask-confirm";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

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
    settleWithin([qc.ensureQueryData(ordersQuery()), qc.ensureQueryData(productsQuery()), qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(settingsQuery())]),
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
  { key: "purchase", label: "محتاج شراء" },
] as const;

type OrderFilter = (typeof ORDER_FILTERS)[number]["key"];

/** How the orders list is ordered — the same ideas the other lists use: newest, biggest, by name. */
const ORDER_SORTS: Array<[OrderSort, string]> = [
  ["newest", "الأحدث"],
  ["oldest", "الأقدم"],
  ["amountDesc", "المبلغ الأكثر"],
  ["amountAsc", "المبلغ الأقل"],
  ["name", "أبجدي"],
];

/**
 * Which warehouse item a line is. A line typed by hand has no product id yet, so it is found by its
 * name - the same loose match the rest of the app uses, so «باميه بسمه» and «بامية بسمة» are one item.
 */
/** «١» and «1» are the same digit to him, so they are the same item here too. */
const stockKey = (name: string) =>
  nameKey(name.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 0xf)));

function productForLine(it: InvoiceItem, byId: Map<string, Product>, byName: Map<string, Product>): Product | undefined {
  return (it.product_id ? byId.get(it.product_id) : undefined) ?? byName.get(stockKey(it.product_name));
}

/** Still waiting on stock: the item is not in the warehouse, or the warehouse cannot cover the line. */
export function waitingOnStock(it: InvoiceItem, byId: Map<string, Product>, byName: Map<string, Product>): boolean {
  const p = productForLine(it, byId, byName);
  if (!p) return true;
  return (Number(p.qty) || 0) < (Number(it.qty) || 0);
}

/** It was not there when he took the order and the purchase has landed since: the line is covered. */
function arrivedSinceTyped(it: InvoiceItem, byId: Map<string, Product>, byName: Map<string, Product>): boolean {
  if (it.product_id) return false;
  const p = byName.get(stockKey(it.product_name));
  return !!p && (Number(p.qty) || 0) >= (Number(it.qty) || 0);
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الطلبات: صلاحية «الطلبات».
 */
function Orders() {
  const denied = useDenied("orders", "الطلبات");
  if (denied) return denied;
  return <OrdersBody />;
}

function OrdersBody() {
  // Including the ones still on the device: an order taken with no signal is in this list at once.
  const orders = useOrdersWithPending();
  const pendingOrders = usePendingOrders();
  /**
   * **«لسه ما اتبعتتش» مش معناها «مش موجودة»** (٢٥ ديسمبر ٢٠٢٦): الطلبية المحوّلة بقت جزء من
   * القايمة (عشان تظهر في «تمت»)، بس ما تتعدّش شغل مستني — الفاتورة اتحفظت وهي المستند.
   */
  const pendingIds = useMemo(
    () => new Set(pendingOrders.filter((o) => !o.invoice_id && o.status !== "done").map((o) => o.id)),
    [pendingOrders],
  );
  // Orders that arrived since he last opened this screen. Opening it clears the badge; the rows
  // stay marked for this visit so he can see which ones they were.
  const { unseen, markSeen } = useOrdersSeen(orders);
  const [marked, setMarked] = useState<string[]>([]);
  const unseenKey = unseen.map((o) => o.id).join(",");
  useEffect(() => {
    if (!unseenKey) return;
    const ids = unseenKey.split(",");
    setMarked((cur) => [...new Set([...cur, ...ids])]);
    markSeen(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unseenKey]);
  const markedIds = new Set(marked);
  const { data: settings } = useSuspenseQuery(settingsQuery());
  /**
   * **الصنف اللي لسه في الطابور مش «مش موجود»** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع: طلبية ٢ قطعة
   * وصنف متوفر ٢٠ وبرضه «محتاج شراء»): القايمة كانت بتتقرا من المرآة بس، والصنف الجديد بيتكتب في
   * `owrites-v1`. `useProductsWithPending` بتضم اللي في الطابور، فالسطر بيتقارن بالمخزون الحقيقي.
   */
  const products = useProductsWithPending();
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const notLoaded = useNotLoaded("orders");
  // **قايمة الأصناف مش على الجهاز ≠ كل طلبية محتاجة شراء**: `waitingOnStock` بترجع `true`
  // لأي سطر مالقاش صنفه، فكل الطلبيات كانت بتطلع «محتاج شراء» وقايمة المشتريات مليانة بنود
  // وهمية (١٨ ديسمبر ٢٠٢٦).
  const productsMissing = useNotLoaded("products");
  // A sale invoiced with no signal is already invoiced: its order waits for the queue, not for him.
  const pendingOrderIds = usePendingOrderIds();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Order | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<OrderFilter>("all");
  const [sort, setSort] = useState<OrderSort>("newest");
  // The WhatsApp message for one order, open in a box he can edit or copy before it is sent.
  const [waOrder, setWaOrder] = useState<Order | null>(null);
  const [waText, setWaText] = useState("");

  const s = search.trim().toLowerCase();
  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productsByName = useMemo(() => {
    // Two spellings of one name are two rows. A line typed by hand has no id, so the name has to
    // answer for it: the emptiest row wins, so «متوفر» is only said when every match has the stock.
    const m = new Map<string, Product>();
    for (const p of products) {
      const key = stockKey(p.name);
      const seen = m.get(key);
      if (!seen || (Number(p.qty) || 0) < (Number(seen.qty) || 0)) m.set(key, p);
    }
    return m;
  }, [products]);
  /** One order still owes stock when any of its lines is waiting on it. */
  const owesStock = (o: Order) =>
    !productsMissing && (o.items ?? []).some((it) => waitingOnStock(it, productsById, productsByName));

  const counts = { all: orders.length, open: 0, done: 0, canceled: 0, purchase: 0 };
  for (const o of orders) {
    counts[orderState(o)] += 1;
    if (orderState(o) === "open" && owesStock(o)) counts.purchase += 1;
  }
  // البحث بالعربي بيتوحّد زي كل شاشة تانية: «احمد» بيلاقي «أحمد» (كان `.toLowerCase().includes`
  // بس، فطلبية باسم فيه همزة ما كانتش بتطلع في البحث — ١٩ ديسمبر ٢٠٢٦).
  const ns = normalizeArabicName(s);
  const list = orders.filter((o) => {
    if (filter === "purchase") return false;
    if (filter !== "all" && orderState(o) !== filter) return false;
    return !s || normalizeArabicName(`${invoiceNo(o.number)} ${o.customer_name ?? ""}`).includes(ns);
  });

  const shown = sortOrders(list, sort);

  // What still has to be bought, gathered from every open order and grouped by item: one list to
  // take to the supplier, with who asked for it and how much.
  const shopping = useMemo(() => {
    if (productsMissing) return [];
    const byItem = new Map<string, { name: string; unit: string | null; qty: number; people: Array<{ name: string; qty: number }> }>();
    for (const o of orders) {
      if (orderState(o) !== "open") continue;
      for (const it of o.items ?? []) {
        if (!waitingOnStock(it, productsById, productsByName)) continue;
        const key = stockKey(it.product_name);
        const row = byItem.get(key) ?? { name: it.product_name, unit: it.unit ?? null, qty: 0, people: [] };
        row.qty += Number(it.qty) || 0;
        row.people.push({ name: o.customer_name || t("بدون عميل"), qty: Number(it.qty) || 0 });
        byItem.set(key, row);
      }
    }
    return [...byItem.values()]
      .filter((r) => !s || normalizeArabicName(`${r.name} ${r.people.map((x) => x.name).join(" ")}`).includes(ns))
      // ترتيب الأسماء بالعربي زي شاشة الأصناف والعملاء: `localeCompare` من غير لغة بتحط الهمزات
      // (أ/إ/آ) كلها فوق بعض، فقايمة «محتاج شراء» بتترتب غير كل قايمة تانية في البرنامج.
      .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [orders, productsById, productsByName, s, productsMissing]);

  /** The number the order is sent to: the one saved with the order, else the customer's own. */
  const phoneFor = (o: Order) => o.customer_phone || customers.find((c) => c.id === o.customer_id)?.phone || null;

  const askWhatsapp = (o: Order) => {
    if (!phoneFor(o)) {
      toast.error(t("مفيش رقم موبايل للعميل — ضيفه من «تعديل» الأول"));
      return;
    }
    setWaOrder(o);
    setWaText(orderWhatsappText(o, settings));
  };

  const convert = async (o: Order) => {
    if (o.invoice_id) {
      // **رسالة تقول رقم الفاتورة** (٢٥ ديسمبر ٢٠٢٦، vc284): «اتعملت قبل كده» مش كفاية — لازم
      // يعرف هي بقت أنهي فاتورة، وإلا يدوّر عليها بنفسه.
      toast.error(t("الطلبية دي اتحوّلت بالفعل لفاتورة — مش هتتحوّل تاني"));
      return;
    }
    if (pendingOrderIds.has(o.id)) {
      toast.error(t("فاتورة الطلبية دي لسه على الموبايل — هتترفع أول ما النت يرجع، وما ينفعش تتحوّل تاني"));
      return;
    }
    // The invoice screen is where the sale becomes an invoice: the whole invoice in front of him, and
    // نقدي/آجل picked there in «دفع». Saving it marks the order done.
    navigate({ to: "/new-invoice", search: { type: "sale", order: o.id } });
  };

  const cancel = async (o: Order) => {
    if (!(await askConfirm({ message: t("إلغاء الطلبية {n}؟", { n: invoiceNo(o.number) }), confirmLabel: t("الغي"), cancelLabel: t("رجوع"), danger: true }))) return;
    setBusy(o.id);
    try {
      // Still on the device: the cancel goes into the order that has not been sent yet, so the
      // server never receives an order that was already cancelled here.
      const uid = await currentUserId();
      const edited =
        pendingIds.has(o.id) && uid
          ? replaceQueuedOrder(uid, o.id, {
              customer_id: o.customer_id,
              customer_name: o.customer_name,
              customer_phone: o.customer_phone,
              items: o.items,
              delivery_date: o.delivery_date,
              notes: o.notes,
              status: "canceled",
            })
          : false;
      if (edited) {
        toast.success(t("اتلغت على الموبايل"));
      } else {
        const how = await writeOrQueue({ op: "order_cancel", args: { id: o.id } });
        toast.success(how === "queued" ? (showsQueueWords() ? t("اتلغت على الموبايل — هتتبعت لوحدها") : t("اتلغت الطلبية")) : t("اتلغت الطلبية"));
      }
      await qc.invalidateQueries({ queryKey: ["orders"] });
    } catch {
      toast.error(t("تعذر الإلغاء — جرّب تاني"));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (o: Order) => {
    /**
     * **طلبية بقت فاتورة ما بتتمسحش** (٢٢ ديسمبر ٢٠٢٦، مراجعة المدفوعات #١٦): الحذف كان بيمشي على
     * أي طلبية، فطلبية اتحوّلت لفاتورة بتتمسح من قايمة الطلبيات وسجل الفاتورة يفضل معلّق على
     * `invoice_id` مش موجود. الفاتورة نفسها ما بتتمسحش من هنا — دي شاشة الطلبيات.
     */
    if (!orderCanBeDeleted(o)) {
      toast.error(t("الطلبية دي بقت فاتورة — الحذف من شاشة الفواتير، مش من هنا."));
      return;
    }
    if (!(await askConfirm({ message: t("حذف الطلبية {n}؟", { n: invoiceNo(o.number) }), confirmLabel: t("امسح"), cancelLabel: t("رجوع"), danger: true }))) return;
    // An order that never reached the server is dropped from the device, not asked of the server.
    if (pendingIds.has(o.id)) {
      const uid = await currentUserId();
      if (uid && dropPendingOrder(uid, o.id)) toast.success(t("اتمسحت الطلبية من الموبايل"));
      else toast.error(t("تعذر الحذف — جرّب تاني"));
      return;
    }
    try {
      // It leaves the list now; the server hears about it in the background.
      const how = await writeOrQueue({ op: "order_delete", args: { id: o.id } });
      await qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success(how === "queued" ? t("اتمسحت من الموبايل — هتتشال من السيرفر لوحدها") : t("اتمسحت الطلبية"));
    } catch {
      toast.error(t("تعذر الحذف — جرّب تاني"));
    }
  };

  return (
    <div className="-mx-4 min-h-dvh bg-background px-4 pb-6">
      <PageHeader
        back
        title={t("طلبيات")}
        actions={
          <Button size="sm" className="gbtn gap-1" onClick={() => { void navigate({ to: "/new-order" as never }); }}>
            <Plus className="size-4" /> {t("جديدة")}
          </Button>
        }
      />
      <div className="mb-2 empty:hidden">
        <OrderLinkCard />
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {ORDER_FILTERS.map((f) => (
            <Button key={f.key} size="chip" variant={filter === f.key ? "chipActive" : "chip"} onClick={() => setFilter(f.key)}>
              {/* **«محتاج شراء» بيعدّ صفوف القايمة مش الطلبيات**: كان يقول «٢» والقايمة تحته ٤ أصناف
                  (أو صنف واحد) — رقمين لنفس الحاجة على نفس الشاشة (١٨ ديسمبر ٢٠٢٦). */}
              {t(f.label)} {f.key === "purchase" ? shopping.length : counts[f.key]}
            </Button>
          ))}
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder={filter === "purchase" ? t("بحث باسم الصنف أو العميل") : t("بحث برقم الطلبية أو الاسم")} />
        {filter !== "purchase" && (
          <div className="flex flex-wrap gap-1.5">
            {ORDER_SORTS.map(([key, label]) => (
              <Button key={key} size="chip" variant={sort === key ? "chipActive" : "chip"} onClick={() => setSort(key)}>
                {t(label)}
              </Button>
            ))}
          </div>
        )}
        {filter === "purchase" ? (
          <div className="space-y-2">
            {shopping.map((row) => (
              <div key={stockKey(row.name)} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 text-sm font-bold">{row.name}</p>
                  <span className="shrink-0 rounded-md bg-destructive-soft px-2 py-0.5 text-xs font-semibold text-destructive-deep">
                    {formatQty(row.qty)}{row.unit ? ` ${row.unit}` : ""}
                  </span>
                </div>
                <div className="mt-1.5 space-y-0.5">
                  {row.people.map((x, i) => (
                    <p key={`${x.name}-${i}`} className="flex justify-between text-xs text-muted-foreground">
                      <span>{x.name}</span>
                      <span className="tabular-nums">{formatQty(x.qty)}</span>
                    </p>
                  ))}
                </div>
              </div>
            ))}
            {shopping.length === 0 ? (
              productsMissing ? (
                <NotLoadedState what={t("الأصناف")} queryKey={["products"]} />
              ) : (
                <EmptyState>{t("مفيش حاجة محتاجة شراء — كل أصناف الطلبيات موجودة")}</EmptyState>
              )
            ) : null}
          </div>
        ) : null}
        {/**
         * **عنوان تصنيف مكتوب فوق كل مجموعة** (٢٤ ديسمبر ٢٠٢٦، مينا: «تصنيف من فوق اقصد»): الاسم
         * والعدد في سطر مميز بلون الحالة، وبيتثبت وانت بتنزل لو المجموعة طويلة. الترتيب من
         * `sortOrders`: مفتوحة ← اتحولت لفاتورة ← ملغية.
         */}
        {shown.map((o, i) => {
          const groupState = orderState(o);
          const prev = i > 0 ? shown[i - 1] : undefined;
          const prevState = prev ? orderState(prev) : null;
          const showHeader = groupState !== prevState;
          // An order that became an invoice is finished work: it stays in the list, faded, with a
          // tick on it, so he can tell at a glance what is still waiting and what already moved.
          const done = orderState(o) === "done";
          const canceled = orderState(o) === "canceled";
          return (
          <Fragment key={o.id}>
          {showHeader && (
            <p
              className={`sticky top-0 z-10 mt-2 mb-1 flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs font-bold ${
                groupState === "canceled"
                  ? "border-border bg-muted text-muted-foreground"
                  : groupState === "done"
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-warning/50 bg-warning/15 text-warning-deep"
              }`}
            >
              <span>
                {groupState === "open" ? t("مفتوحة") : groupState === "done" ? t("اتحولت لفاتورة") : t("ملغية")}
              </span>
              <span className="tabular-nums">{shown.filter((x) => orderState(x) === groupState).length}</span>
            </p>
          )}
          {/**
           * **كل حالة بلونها** (٢٤ ديسمبر ٢٠٢٦، طلب مينا: «كل صنف بلون مختلف»): لسه = كهرماني،
           * خلصت = أخضر، اتلغت = رمادي بخط متقطع. الألوان دي مش ألوان أنواع المستندات (الفاتورة
           * البرتقالي/الأخضر/الأزرق والتطبيق تركواز)، فالحالة ما تتلبسش على نوع المستند.
           * والشارة المكتوبة جنبها هي اللي بتقول الحالة بالكلام — مش اللون لوحده.
           */}
          <div
            className={`rounded-xl border border-s-4 p-3.5 shadow-card ${
              canceled
                ? "border-dashed border-border border-s-muted-foreground/40 bg-secondary/40"
                : done
                  ? "border-success/40 border-s-success bg-success/5"
                  : "border-warning/50 border-s-warning bg-warning/5"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={`text-sm font-bold ${done || canceled ? "text-muted-foreground" : ""}`}>
                  {invoiceNo(o.number)} — {o.customer_name || t("بدون عميل")}
                  {pendingIds.has(o.id) && showsQueueWords() ? (
                    <span className="ms-1.5 rounded bg-warning/15 px-1.5 py-0.5 align-middle text-xs font-bold text-warning-deep">
                      {t("على الموبايل — هتتبعت")}
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {o.delivery_date ? `${t("التسليم")} ${formatDate(o.delivery_date)}` : t("بدون ميعاد")} • {(o.items ?? []).length} {t("صنف")} • <Money value={(o.items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0)} settings={settings} />
                </p>
              </div>
              {!done && !canceled && owesStock(o) ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-destructive-soft px-2 py-0.5 text-xs font-semibold text-destructive-deep">
                  <ShoppingCart className="size-3" /> {t("محتاج شراء")}
                </span>
              ) : null}
              {done ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                  <Check className="size-3" /> {t("اتعملت فاتورة")}
                </span>
              ) : canceled ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground line-through">
                  <X className="size-3" /> {t("ملغية")}
                </span>
              ) : (
                <span className="shrink-0 rounded-md bg-warning/20 px-2 py-0.5 text-xs font-bold text-warning-deep">{statusLabel(o)}</span>
              )}
              {markedIds.has(o.id) ? (
                <span className="shrink-0 rounded-md bg-destructive-fill px-2 py-0.5 text-xs font-bold text-destructive-foreground">{t("جديد")}</span>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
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
                <Button size="icon" variant="whatsapp" className="size-8 rounded-lg" aria-label={t("اطلب على واتساب")} title={t("اطلب على واتساب")} onClick={() => askWhatsapp(o)}>
                  <MessageCircle className="size-4" />
                </Button>
              ) : null}
              {orderState(o) === "open" ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="outline" className="size-8 rounded-lg" aria-label={t("أوامر الطلبية")}>
                      <MoreVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem className="text-destructive-deep focus:text-destructive-deep" onSelect={() => void cancel(o)}>
                      <X className="size-3.5" /> {t("إلغاء الطلبية")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              {/* **الحذف بالنص مش أيقونة صامتة** (٢٥ ديسمبر ٢٠٢٦، مينا): أيقونة سلة جنب «تعديل»
                  و«حوّلها فاتورة» محدش بيلاقيها. */}
              <Button size="sm" variant="ghost" className="h-8 gap-1 text-destructive-deep" onClick={() => void remove(o)}>
                <Trash2 className="size-3.5" /> {t("حذف")}
              </Button>
            </div>
          </div>
          </Fragment>
          );
        })}
        {filter !== "purchase" && shown.length === 0 && (
          <EmptyState hint={t("من زرار + فوق: اختار العميل وضيف الأصناف اللي عايزها.")}>{t("مفيش طلبيات لسه")}</EmptyState>
        )}
      </div>
      <Dialog open={!!waOrder} onOpenChange={(v) => { if (!v) setWaOrder(null); }}>
        <DialogContent className="max-h-[88vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("اطلب على واتساب")} — {invoiceNo(waOrder?.number ?? null)}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">{t("دي الرسالة اللي هتوصل للعميل — عدّلها زي ما تحب أو انسخها قبل ما تتبعت.")}</p>
          <Textarea value={waText} onChange={(e) => setWaText(e.target.value)} className="min-h-[19rem] text-[13px] leading-6" dir="rtl" aria-label={t("نص رسالة واتساب")} />
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="whatsapp"
              className="h-11 gap-1"
              onClick={() => { if (waOrder) openWhatsapp(waText, phoneFor(waOrder), settings?.whatsapp_country_code); }}
            >
              <MessageCircle className="size-4" /> {t("ابعت على واتساب")}
            </Button>
            <Button
              variant="outline"
              className="h-11"
              onClick={() => {
                void shareText(waText).then((r) => {
                  if (r === "shared") toast.success(t("اتفتحت المشاركة"));
                  else if (r === "copied") toast.success(t("اتنسخت الرسالة — الصقها في أي تطبيق"));
                  else if (r === "failed") toast.error(t("تعذر النسخ — علّم النص وانسخه بإيدك"));
                });
              }}
            >
              {t("نسخ")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <OrderEditor
        key={editing?.id ?? "new"}
        open={open}
        order={editing}
        products={products}
        customers={customers}
        pricingMode={settings?.pricing_mode ?? "party"}
        settings={settings}
        onClose={() => setOpen(false)}
        onSaved={() => { setOpen(false); void qc.invalidateQueries({ queryKey: ["orders"] }); }}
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
  settings,
  onClose,
  onSaved,
}: {
  open: boolean;
  order: Order | null;
  products: Product[];
  customers: Array<{ id: string; name: string; phone?: string | null; price_list_id?: string | null }>;
  pricingMode: string;
  settings: AppSettings | null | undefined;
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
    ? products.filter((p) => !isStopped(p) && normalizeArabicName(`${p.name} ${p.code ?? ""}`).includes(normalizeArabicName(q))).slice(0, 6)
    : [];

  // The same two things the invoice line carries: what the item cost (so a line at or below cost is
  // marked) and what this customer paid for it last time (so the price starts where it ended).
  /**
   * **التكلفة من نفس مصدر شاشة الفاتورة** (٣٠ ديسمبر ٢٠٢٦): الخريطة كانت بتقرا `cost_price` الخام،
   * وشاشة الفاتورة (`new-invoice:815`) بتقرا `shownPurchaseCost` (آخر سعر شراء لو الكارت صفر). يعني
   * نفس الصنف: الطلب ما بيحذّرش إن سعره أقل من التكلفة، والفاتورة بتحذّر — رقمين لقرار واحد، و٢٨٢
   * صنف عند مينا كارتهم صفر وسعرهم في فواتير الشراء.
   */
  const needsInvoiceCost = useMemo(() => products.some((p) => !(Number(p.cost_price) > 0)), [products]);
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  const costByProduct = useMemo(
    () => new Map(products.map((p) => [p.id, shownPurchaseCost(p, invoiceCosts.data).value])),
    [products, invoiceCosts.data],
  );
  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productsByName = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) {
      const key = stockKey(p.name);
      const seen = m.get(key);
      if (!seen || (Number(p.qty) || 0) < (Number(seen.qty) || 0)) m.set(key, p);
    }
    return m;
  }, [products]);
  const { data: partyInvoiceRows = [] } = useQuery({ ...partyInvoicesQuery(customerId ?? ""), enabled: !!customerId });
  /**
   * **نفس سلسلة السعر اللي في «طلبية جديدة»**: قايمة سعر العميل، ثم آخر سعر دفعه، ثم سعر البيع.
   *
   * التعديل كان بيقفز لسعر الكارت في وضع `list`، فإضافة نفس الصنف من «تعديل طلبية» تتحفظ ١٠٠
   * وأول بند ٨٠ لنفس العميل (١٨ ديسمبر ٢٠٢٦). سلسلتين مختلفتين = رقمين لنفس الصنف.
   */
  const listMode = pricingMode === "list";
  const { data: priceLists = [] } = useQuery({ ...priceListsQuery(), enabled: listMode });
  const chosenList = useMemo(
    () =>
      listMode
        ? ((customers.find((c) => c.id === customerId) as { price_list_id?: string | null } | undefined)?.price_list_id ??
          priceLists.find((l) => l.is_default)?.id ??
          null)
        : null,
    [listMode, customers, customerId, priceLists],
  );
  const { data: listPrices = [] } = useQuery(priceListPricesForQuery(chosenList));
  const listPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of listPrices) if (!chosenList || row.list_id === chosenList) map.set(row.product_id, Number(row.price));
    return map;
  }, [listPrices, chosenList]);
  const lastPrices = useMemo(
    () =>
      customerId && (pricingMode === "party" || pricingMode === "list")
        ? lastPartyPrices(customerId, partyInvoiceRows, ["cash_sale", "credit_sale"])
        : new Map<string, number>(),
    [customerId, pricingMode, partyInvoiceRows],
  );
  const priceFor = (p: Product) =>
    orderPrice({
      listPrice: listPriceMap.get(p.id),
      lastPaid: lastPrices.get(p.id),
      salePrice: Number(p.sale_price) || 0,
    });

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

  /**
   * **الطلبية بالوحدة اللي العميل طلبها** (٢٩ ديسمبر ٢٠٢٦، قرار مينا): سطر الطلبية كان `unit_factor: 1`
   * دايمًا، فالعميل اللي بيطلب «٣ كراتين» من اللينك كانت بتتحول لفاتورة **٣ قطع** — رقم غلط بيتحفظ.
   * دلوقتي السطر بيحمل وحدته ومعاملها، والتحويل للفاتورة بيحافظ على الاتنين.
   * السطر القديم (بلا وحدة) بيفضل قطعة زي ما هو — تاريخه ما بيتغيّرش.
   */
  const switchLineUnit = (idx: number, second: boolean) => {
    const it = items[idx];
    if (!it?.product_id) return;
    const prod = products.find((p) => p.id === it.product_id);
    if (!prod || !hasUnit2(prod)) return;
    const fromFactor = Number(it.unit_factor) || 1;
    const toFactor = second ? Number(prod.unit2_factor) || 1 : 1;
    if (fromFactor === toFactor) return;
    const switched = unitSwitchLine({
      qty: Number(it.qty) || 0,
      price: Number(it.price) || 0,
      unitCost: 0,
      fromFactor,
      toFactor,
      isReturn: false,
      isPurchase: false,
      basePrice: priceFor(prod),
      cartonPrice: Number(prod.unit2_price) || 0,
      listPrice: Number(listPriceMap.get(prod.id)) || 0,
    });
    if (!switched.exact) {
      toast.error(t("الكمية مش بتتقسم على الوحدة دي بالظبط — السطر فاضل بوحدته"));
      return;
    }
    const price = round2(switched.price);
    const qty = switched.qty;
    setItems((list) =>
      list.map((x, i) =>
        i === idx
          ? {
              ...x,
              unit: second ? (prod.unit2_name as string) : prod.unit,
              unit_factor: toFactor,
              qty,
              price,
              total: round2(qty * price),
            }
          : x,
      ),
    );
    setRowQty(String(qty));
    setRowPrice(String(price));
  };

  const setQty = (idx: number, qty: number) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, qty, total: round2(qty * Number(it.price)) } : it)));
  const setPrice = (idx: number, price: number) =>
    // نفس قاعدة الفاتورة: السعر المقرّب خانتين هو اللي بيتخزن وبيتحسب منه السطر.
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, price: round2(price), total: round2(Number(it.qty) * round2(price)) } : it)));

  /**
   * Something the shop does not have yet. It goes on the order like any other line, flagged «مش متوفر»,
   * and saving is never blocked on it: the order is what the customer asked for, stock is solved later.
   * The line is found by name once the purchase lands.
   */
  const addMissing = () => {
    const name = pick.trim();
    if (!name) {
      toast.error(t("اكتب اسم الصنف المطلوب"));
      return;
    }
    setItems((list) => [...list, { product_id: null, product_name: name, unit: "", qty: 1, price: 0, discount: 0, unit_factor: 1, total: 0 }]);
    setPick("");
    toast.success(t("اتضاف للطلبية — مش متوفر في المخزن"));
  };

  const save = async () => {
    // **اليوم لازم يكون موجود**: `^\d{4}-\d{2}-\d{2}$` بتقبل «2026-13-45»، والطلبية بتتحفظ بتاريخ
    // مش موجود — ووقتها القايمة بتقع وهي بتطبع التاريخ (١٩ ديسمبر ٢٠٢٦).
    if (due && !isRealDay(due)) {
      toast.error(t("ميعاد التسليم يكون بالشكل 2026-12-05"));
      return;
    }
    if (items.length === 0) {
      toast.error(t("ضيف صنف واحد على الأقل"));
      return;
    }
    if (!customerName.trim() && !customerId) {
      toast.error(t("اختار العميل"));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        customer_id: customerId,
        customer_name: customerName.trim() || null,
        customer_phone: customerPhone,
        items,
        delivery_date: due || null,
        notes: notes.trim() || null,
      };
      // Editing an order that is still on the device corrects it in place: sending it as an update
      // would ask the server to change a row it has never seen.
      if (order) {
        const uid = await currentUserId();
        if (uid && replaceQueuedOrder(uid, order.id, payload)) {
          toast.success(showsQueueWords() ? t("اتعدلت الطلبية على الموبايل — هتتبعت لوحدها") : t("اتعدلت الطلبية"));
          onSaved();
          return;
        }
      }
      const how = await writeOrQueue({
        op: "order",
        args: {
          ...(order ? { id: order.id } : {}),
          payload,
        },
      });
      toast.success(
        how === "queued"
          ? showsQueueWords()
            ? t("الطلبية اتحفظت على الموبايل — هتتبعت لوحدها")
            : t("الطلبية اتحفظت على الجهاز")
          : order
            ? t("تم تعديل الطلبية")
            : t("تم حفظ الطلبية"),
      );
      onSaved();
    } catch {
      toast.error(t("تعذر الحفظ — جرّب تاني"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-h-[85vh] w-[calc(100%-2rem)] max-w-[22rem] gap-3 overflow-y-auto rounded-2xl bg-orders p-4">
        <DialogHeader className="text-start sm:text-start"><DialogTitle>{order ? t("تعديل طلبية {n}", { n: invoiceNo(order.number) }) : t("طلبية جديدة")}</DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <div className="relative">
            <p className="lbl">{t("العميل")}</p>
            <Input className="h-11" value={customerName} onChange={(e) => { setCustomerName(e.target.value); setCustomerId(null); }} placeholder={t("اسم العميل")} />
            {customerName.trim() && !customerId ? (
              <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-xl border border-border bg-popover shadow-card">
                {customers.filter((c) => normalizeArabicName(c.name).includes(normalizeArabicName(customerName.trim()))).slice(0, 5).map((c) => (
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
              className="h-11 w-36 text-center tabular-nums"
              dir="ltr"
              inputMode="numeric"
              value={due}
              onChange={(e) => setDue(maskDate(e.target.value))}
              placeholder="2026-12-05"
              aria-label={t("ميعاد التسليم")}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t("سنة-شهر-يوم")}</p>
          </div>
          </div>
          <div>
            <p className="lbl">{t("إضافة صنف")}</p>
            <Input value={pick} onChange={(e) => setPick(e.target.value)} placeholder={t("اسم أو كود الصنف")} />
            {found.length > 0 ? (
              <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border">
                {found.map((p) => (
                  <button key={p.id} type="button" className="block w-full px-3 py-1.5 text-start text-sm" onClick={() => addProduct(p)}>
                    {p.name} — <Money value={priceFor(p)} settings={settings} />
                    {lastPrices.get(p.id) != null ? <span className="ms-1 text-xs text-muted-foreground">({t("آخر سعر")})</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
            {pick.trim() ? (
              <Button size="sm" variant="outline" className="mt-1 h-8 gap-1 border-destructive/50 text-destructive-deep" onClick={addMissing}>
                <PackageSearch className="size-3.5" /> {t("مش موجود في المخزن — ضيفه للطلبية")}
              </Button>
            ) : null}
          </div>
          <div className="space-y-1">
            {items.map((it, idx) => {
              const warn = priceVsCost(Number(it.price) || 0, liveLineCost(it, costByProduct), Number(it.discount) || 0);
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
                  {last != null ? <span className="block text-xs text-muted-foreground">{t("آخر سعر")} <Money value={last} settings={settings} /></span> : null}
                  {waitingOnStock(it, productsById, productsByName) ? (
                    <span className="mt-0.5 inline-block rounded bg-destructive-soft px-1.5 py-0.5 text-xs font-semibold text-destructive-deep">{t("مش متوفر")}</span>
                  ) : arrivedSinceTyped(it, productsById, productsByName) ? (
                    <span className="mt-0.5 inline-block rounded bg-success-soft px-1.5 py-0.5 text-xs font-semibold text-success">{t("اتوفر")}</span>
                  ) : null}
                </span>
                {warn ? (
                  <span
                    className="grid size-4 shrink-0 place-items-center rounded-full bg-destructive/15 text-xs font-bold text-destructive-deep"
                    title={t("سعر بيع الصنف أقل من أو يساوي آخر سعر للشراء ({v0})", { v0: moneyWithCurrency(warn.cost, settings) })}
                  >
                    !
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground tabular-nums">{formatQty(Number(it.qty))} × <Money value={Number(it.price)} settings={settings} /></span>
                <span className="w-16 text-end text-sm font-semibold tabular-nums"><Money value={Number(it.total) || 0} settings={settings} /></span>
              </button>
              );
            })}
            {items.length === 0 ? <p className="py-2 text-center text-sm text-muted-foreground">{t("مفيش أصناف لسه")}</p> : null}
          </div>
          <div>
            <p className="lbl">{t("ملاحظات")}</p>
            <Textarea className="min-h-16" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("ملاحظة على الطلبية")} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{t("إجمالي الطلبية")}</span>
            <span className="tabular-nums"><Money value={items.reduce((sum, it) => sum + (Number(it.total) || 0), 0)} settings={settings} /></span>
          </div>
          <Dialog open={rowMenu !== null} onOpenChange={(v) => { if (!v) { setRowMenu(null); setRowEdit(false); } }}>
            <DialogContent className="w-[calc(100%-2rem)] max-w-[20rem] gap-3 rounded-xl p-4">
              {rowMenu !== null && items[rowMenu] ? (
                <>
                  <DialogTitle className="text-center text-base font-bold">{items[rowMenu].product_name}</DialogTitle>
                  <p className="text-center text-sm text-muted-foreground">
                    {formatQty(Number(items[rowMenu].qty))} {unitOf(items[rowMenu])} — <Money value={Number(items[rowMenu].total) || 0} settings={settings} />
                  </p>
                  {rowEdit && rowMenu !== null && items[rowMenu]?.product_id
                    ? (() => {
                        const it = items[rowMenu]!;
                        const prod = products.find((p) => p.id === it.product_id);
                        if (!prod || !hasUnit2(prod)) return null;
                        const onSecond = (Number(it.unit_factor) || 1) > 1;
                        return (
                          <div className="flex gap-2">
                            {[false, true].map((second) => (
                              <Button
                                key={String(second)}
                                size="sm"
                                variant={onSecond === second ? "chipActive" : "chip"}
                                className="flex-1"
                                onClick={() => switchLineUnit(rowMenu!, second)}
                              >
                                {second ? `${prod.unit2_name} (${formatQty(Number(prod.unit2_factor) || 0)})` : unitOf(prod)}
                              </Button>
                            ))}
                          </div>
                        );
                      })()
                    : null}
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
                            const warn = it ? priceVsCost(price, liveLineCost(it, costByProduct), Number(it.discount) || 0) : null;
                            if (warn) {
                              toast.warning(
                                t("سعر بيع الصنف أقل من أو يساوي آخر سعر للشراء ({v0})", { v0: moneyWithCurrency(warn.cost, settings) }),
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
                          className="h-11 flex-1 border-destructive text-destructive-deep"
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
          <div className="sticky bottom-0 grid grid-cols-2 gap-2 bg-orders pt-2">
            <Button className="gbtn h-11" disabled={busy} onClick={() => void save()}>{busy ? t("...") : t("حفظ")}</Button>
            <Button variant="outline" className="h-11 rounded-xl" onClick={onClose}>{t("إلغاء")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
