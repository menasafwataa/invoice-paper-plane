import { isLocalOnly, showsQueueWords } from "@/lib/local-only";
import { memberLabel } from "@/lib/member-name";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { activeBranchId, listCompanies } from "@/lib/scope";
import { featureUnlocked } from "@/lib/license";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Plus, Trash2, Warehouse as WarehouseIcon } from "lucide-react";
import { formatStockQty, hasUnit2, EMPTY_SETTINGS } from "@/lib/types";
import { productsQuery, settingsQuery, stockQuery, teamQuery, transfersQuery, warehousesQuery } from "@/lib/data";
import { useProductsWithPending, useStockWithPending, useTransfersWithPending, useWarehousesWithPending } from "@/lib/pending";
import { writeOrQueue } from "@/lib/write-queue";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { formatDateTime, formatQty, moneyWithCurrency, arabicCount } from "@/lib/format";
import { baseToTyped, typedToBase, type CountUnit } from "@/lib/stocktake";
import { stockAllocation, stockValue, transferAvailable, warehouseLoad } from "@/lib/warehouse-stock";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/warehouses")({
  head: () => ({
    meta: [
      { title: "المخازن والتحويلات — المندوب" },
      { name: "description", content: "المخزن الرئيسي ومخازن سيارات المندوبين، والتحويلات بينها." },
      { property: "og:title", content: "المخازن والتحويلات — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(warehousesQuery()),
      qc.ensureQueryData(stockQuery()),
      qc.ensureQueryData(transfersQuery()),
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
      qc.ensureQueryData(teamQuery()).catch(() => null),
    ]),
  component: WarehousesPage,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * المخازن: صلاحية «المخزون».
 */
function WarehousesPage() {
  const denied = useDenied("stock", "المخازن");
  if (denied) return denied;
  return <WarehousesPageBody />;
}

function WarehousesPageBody() {
  // A warehouse made with no signal is in the list, and in every picker, at once.
  const warehouses = useWarehousesWithPending();
  // Quantities with the transfers still on the device already applied: the shelf on screen is the
  // shelf the server will have once the queue lands.
  const stock = useStockWithPending();
  // The log includes the transfers still on the device, marked, because their quantities already moved.
  const transfers = useTransfersWithPending();
  const warehousesMissing = useNotLoaded("warehouses");
  const stockMissing = useNotLoaded("product_stock");
  const transfersMissing = useNotLoaded("stock_transfers");
  /**
   * **نفس رقم شاشة المخزون، مش `products.qty` الخام** (٢٩ ديسمبر ٢٠٢٦): التحويل كان بيقرا الصف المخزّن
   * وحده، والمخزون والأصناف بيقروا «المخزّن + حركة المستندات + الجرد اللي على الجهاز»
   * (`useProductsWithPending`). بعد جرد اتوافق عليه على الجهاز ولسه ما اترفعش، أو فاتورة حركتها لسه
   * ما اتكتبتش على `products.qty`، «المتاح» في التحويل رقم تاني غير اللي على الشاشة: يقدر يحوّل أكتر
   * من الموجود، أو يترفض تحويل صح.
   */
  const products = useProductsWithPending();
  // **نفس مصدر سعر الشراء** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): قيمة المخزن كانت بتقرا `cost_price` خام
  // والكارت بيقرا آخر فاتورة شراء — رقمين لنفس الصنف.
  const invoiceCosts = useInvoicePurchaseCosts(products.length > 0);
  const { data: settingsData } = useQuery(settingsQuery());
  const settings = settingsData ?? EMPTY_SETTINGS;
  const { data: team } = useQuery(teamQuery());
  const qc = useQueryClient();

  const [addOpen, setAddOpen] = useState(false);
  const [whName, setWhName] = useState("");
  const [whMember, setWhMember] = useState("");
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [trOpen, setTrOpen] = useState(false);
  const [trFrom, setTrFrom] = useState("");
  const [trTo, setTrTo] = useState("");
  const [trProduct, setTrProduct] = useState("");
  const [trQty, setTrQty] = useState(0);
  // **التحويل بيتسجّل بالوحدة الأساسية**: صنف الكرتونة ١٢ اللي بيتكتب فيه ٣ بينقل ٣ قطع، مش ٣ كراتين.
  // الخانة كانت بتسأل «الكمية» من غير وحدة، فالرقم اللي بيكتبه بيتفسّر غلط (١٩ ديسمبر ٢٠٢٦).
  const [trUnit, setTrUnit] = useState<CountUnit>("base");
  const [busy, setBusy] = useState(false);

  const me = team?.me ?? null;
  const members = team?.members ?? [];
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const myVehicle = warehouses.find((w) => w.kind === "vehicle" && w.member_id === me?.user_id) ?? null;
  const mainWarehouse = warehouses.find((w) => w.kind === "main") ?? null;
  const nameOf = (id: string) => memberLabel(members.find((m) => m.user_id === id));
  // Stock is per branch: with more than one branch a warehouse is shown with the branch it sits in,
  // so a transfer between branches reads as one. Quiet offline or on a one-branch company.
  const { data: companyList } = useQuery({ queryKey: ["my_companies"], queryFn: listCompanies, enabled: featureUnlocked("multiCompany"), retry: false });
  const branchList = companyList?.find((c) => c.company_id === team?.company?.id)?.branches ?? [];
  const label = (w: { name: string; branch_id?: string | null }) => {
    const b = branchList.length > 1 ? branchList.find((x) => x.id === w.branch_id) : undefined;
    return b ? `${w.name} — ${b.name}` : w.name;
  };
  const whNameOf = (id: string) => { const w = warehouses.find((x) => x.id === id); return w ? label(w) : "—"; };

  /** Per-warehouse stock lines (product name resolved from the catalog). */
  const stockByWarehouse = useMemo(() => {
    const map = new Map<string, Array<{ name: string; qty: number; product: (typeof products)[number] | undefined }>>();
    for (const s of stock) {
      if (!Number(s.qty)) continue;
      const product = products.find((p) => p.id === s.product_id);
      const list = map.get(s.warehouse_id) ?? [];
      list.push({ name: product?.name ?? "—", qty: Number(s.qty), product });
      map.set(s.warehouse_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name, "ar"));
    return map;
  }, [stock, products]);

  /**
   * الفرق بين صفوف المخازن والكمية الحقيقية (`products.qty`).
   *
   * الجرد بيحفظ الفرق من غير مخزن، فالمخازن كانت بتجمع ١٠٠ والمخزون يقول ٩٠ من غير أي سطر يفسّر
   * الفرق. الرقم اللي بيتعرض دلوقتي = الحقيقة، والفرق في سطر لوحده.
   */
  const allocation = useMemo(() => stockAllocation(products, stock), [products, stock]);
  const allocationLines = useMemo(
    () =>
      allocation.lines
        .map((l) => ({ ...l, product: products.find((p) => p.id === l.product_id) }))
        .sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty)),
    [allocation, products],
  );
  /**
   * **قيمة «غير مخصّص لمخزن» بنفس سعر الكروت** (٢٩ ديسمبر ٢٠٢٦): الكارت فوق بيحسب القيمة بـ
   * `shownPurchaseCost`، وسطر الفرق كان بيحسبها بـ`allocation.value` جوه `stockAllocation` اللي
   * بيقرا `cost_price` الخام. نفس الشاشة، نفس الصنف: الكارت يقول «٤٬٠٠٠ ج.م» والسطر يقول «٠٫٠٠»
   * للصنف اللي سعره من آخر فاتورة شراء.
   */
  const allocationValue = useMemo(
    () =>
      Math.round(
        allocationLines.reduce((sum, l) => sum + l.qty * (l.product ? shownPurchaseCost(l.product, invoiceCosts.data).value : 0), 0) * 100,
      ) / 100,
    [allocationLines, invoiceCosts.data],
  );

  /**
   * The transfer starts inside the branch on screen. An owner working in one branch should not have
   * to notice that the form opened on another branch's warehouse, and a rep's target must be in his
   * own branch or the database refuses the move after he has already typed the quantity.
   */
  const activeBranch = activeBranchId();
  const branchWarehouses = activeBranch ? warehouses.filter((w) => !w.branch_id || w.branch_id === activeBranch) : warehouses;
  const branchMain =
    branchWarehouses.find((w) => w.kind === "main") ?? branchWarehouses.find((w) => w.kind !== "vehicle") ?? branchWarehouses[0] ?? null;
  const openTransfer = () => {
    if (isAdmin) {
      const from = branchMain?.id ?? mainWarehouse?.id ?? "";
      setTrFrom(from);
      setTrTo(
        myVehicle?.id ??
          branchWarehouses.find((w) => w.id !== from)?.id ??
          warehouses.find((w) => w.id !== from)?.id ??
          "",
      );
    } else if (myVehicle) {
      setTrFrom(myVehicle.id);
      setTrTo(branchMain && branchMain.id !== myVehicle.id ? branchMain.id : "");
    }
    setTrProduct("");
    setTrQty(0);
    setTrUnit("base");
    setTrOpen(true);
  };

  const saveWarehouse = async () => {
    if (!whName.trim()) return void toast.error(t("اكتب اسم المخزن"));
    setBusy(true);
    try {
      const outcome = await writeOrQueue({ op: "warehouse", args: { name: whName.trim(), memberId: whMember || null } });
      void qc.invalidateQueries({ queryKey: ["warehouses"] }).catch(() => undefined);
      setAddOpen(false);
      setWhName("");
      toast.success(outcome === "queued" ? t("اتحفظ المخزن على الجهاز وبيتضاف لوحده") : t("تم إنشاء المخزن"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : userMessage(e, t("تعذر الحفظ — جرّب تاني")));
    } finally {
      setBusy(false);
    }
  };

  const transferProduct = trProduct ? products.find((p) => p.id === trProduct) ?? null : null;
  const transferHasSecond = !!transferProduct && hasUnit2(transferProduct);
  const transferUnitName = trUnit === "second" ? (transferProduct?.unit2_name ?? transferProduct?.unit ?? "") : (transferProduct?.unit ?? "");
  // Knowable on the device: the source warehouse's quantity, already net of the transfers queued
  // before this one. It is always in base units — the same units the database stores.
  // **المتاح من الحقيقة مش من صف المخزن**: صف المخزن بيفضل على رقمه القديم بعد جرد بيخفّض
  // `products.qty`، فالمندوب كان يقدر يحوّل أكتر من اللي موجود فعلًا (٢٠ ديسمبر ٢٠٢٦).
  const availableBase = transferAvailable(
    transferProduct?.qty,
    stock.find((s) => s.warehouse_id === trFrom && s.product_id === trProduct)?.qty,
    stock.reduce((sum, s) => (s.product_id === trProduct && s.warehouse_id !== trFrom ? sum + (Number(s.qty) || 0) : sum), 0),
  );
  // اللي اتكتب في الخانة → وحدة أساسية قبل أي مقارنة أو حفظ، زي الجرد بالظبط.
  /**
 * **الوضع المحلي: التحويل بين المخازن مالوش سيرفر يعمله** (٢٦ ديسمبر ٢٠٢٦).
 *
 * التحويل RPC على السيرفر، ففي وضع «الجهاز ده» هو مش متاح أصلًا. الرسالة كانت بتقول
 * «أرصدة المخازن لسه ما نزلتش على الجهاز — محتاجة نت مرة» — وده وعد بالنت مش بيعمل الحاجة،
 * لأن المشكلة مش تنزيل أرصدة: مفيش سيرفر يشغّل التحويل.
 */
const TRANSFER_NEEDS_SERVER = "التحويل بين المخازن محتاج حساب مربوط بالسيرفر — مش متاح في وضع «الجهاز ده».";
const STOCK_LOCAL_ONLY = "أرصدة المخازن مش متاحة في وضع «الجهاز ده» — التحويل محتاج حساب مربوط بالسيرفر.";

const transferBase = typedToBase(trQty, trUnit, transferProduct?.unit2_factor);

  const doTransfer = async () => {
    const v = transferBase;
    if (!trFrom || !trTo || !trProduct || v <= 0) return void toast.error(t("اختار المخزنين والصنف واكتب كمية صحيحة"));
    if (trFrom === trTo) return void toast.error(t("اختار مخزنين مختلفين"));
    // **رصيد مش معروف ≠ صفر**: من غير ما الأرصدة تبقى على الجهاز، المقارنة كانت بتقول «المتاح ٠»
    // وترفض تحويل صح. الشاشة تقول إنها مش عارفة بدل ما تخترع رقم (١٩ ديسمبر ٢٠٢٦).
    /**
     * **التحويل مش محتاج نت، محتاج سيرفر** (٢٦ ديسمبر ٢٠٢٦): في الوضع المحلي الرسالة القديمة كانت
     * بتوعد بـ«نت مرة» والتحويل RPC على السيرفر — النت مش بيعمله. بنقول الحقيقة.
     */
    if (isLocalOnly()) return void toast.error(t(TRANSFER_NEEDS_SERVER));
    if (stockMissing) return void toast.error(t("أرصدة المخازن لسه ما نزلتش على الجهاز — محتاجة نت مرة عشان أعرف المتاح."));
    if (v > availableBase) {
      const shown = transferProduct ? formatStockQty({ ...transferProduct, qty: availableBase }) : String(availableBase);
      return void toast.error(t("الكمية أكبر من المتوفر في المخزن المصدر — المتاح {n}", { n: shown }));
    }
    const moved = transferProduct ? formatStockQty({ ...transferProduct, qty: v }) : formatQty(v);
    setBusy(true);
    try {
      // On the device first: the quantities move here at once and the server is told in the
      // background. The queue entry keeps one id for its whole life, and the server answers a
      // repeated request id as done without moving anything, so a retry cannot move stock twice.
      const how = await writeOrQueue({ op: "transfer", args: { from: trFrom, to: trTo, productId: trProduct, qty: v } });
      setTrOpen(false);
      toast.success(
        how === "queued"
          ? t("اتحفظ تحويل {q} على الموبايل — هيتبعت لوحده", { q: moved })
          : t("تم تحويل {q} من {from} إلى {to}", { q: moved, from: whNameOf(trFrom), to: whNameOf(trTo) }),
      );
    } catch (e) {
      const msg = (e as Error)?.message || "";
      if (isNetworkFailure(e)) toast.error(t(NEEDS_CONNECTION));
      else if (msg.includes("not enough stock")) toast.error(t("الكمية أكبر من المتوفر في المخزن المصدر"));
      else if (msg.includes("another branch")) toast.error(t("التحويل لفرع آخر من المدير فقط"));
      else if (msg.includes("only a manager")) toast.error(t("تقدر تحوّل من عربيتك بس"));
      else toast.error(t("تعذر التحويل — راجع الرصيد وجرّب تاني"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    // **مخزن فيه بضاعة ما بيتحذفش**: القاعدة بترفضه، والشاشة كانت بتحطه في الطابور وتقول «اتحذف»
    // والمخزن يختفي من القايمة. بنرفض هنا قبل أي كتابة، وبنقول عدد الأصناف اللي فيها بضاعة.
    // **أرصدة المخازن مش على الجهاز = مفيش حكم**: كل مخزن بيقرا «فاضي»، والحذف بيتبعت للسيرفر
    // وبيرفض بعدين. الحارس ده كان موجود في التحويل وناقص في الحذف (٢٢ ديسمبر ٢٠٢٦).
    if (stockMissing) return void toast.error(t("أرصدة المخازن لسه ما نزلتش على الجهاز — محتاجة نت مرة عشان أعرف المتاح."));
    const load = warehouseLoad(stock, id);
    if (load.items > 0) {
      setToDelete(null);
      return void toast.error(t("المخزن فيه بضاعة في {n} صنف — انقلها لمخزن تاني الأول", { n: String(load.items) }));
    }
    try {
      // Off the list now; the server hears about it in the background.
      const how = await writeOrQueue({ op: "warehouse_delete", args: { id } });
      await qc.invalidateQueries({ queryKey: ["warehouses"] });
      toast.success(how === "queued" ? t("اتحذف من الموبايل — هيتشال من السيرفر لوحده") : t("تم حذف المخزن"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("مقدرناش نمسح المخزن — امسح المخازن اللي فيها بضاعة الأول"));
    }
  };

  const canTransfer = isAdmin || !!myVehicle;

  return (
    <div>
      <PageHeader
        back
        title={t("المخازن والتحويلات")}
        actions={
          <span className="flex gap-1.5">
            {isAdmin && <Button variant="outline" onClick={() => setAddOpen(true)}><Plus /> {t("مخزن سيارة")}</Button>}
            {canTransfer && <Button onClick={openTransfer}><ArrowLeftRight /> {t("تحويل")}</Button>}
          </span>
        }
      />
      {!isAdmin && !myVehicle && (
        <p className="mb-3 rounded-xl bg-secondary p-3 text-xs text-muted-foreground">{t("مفيش مخزن عربية متوصّل بيك لسه — اطلب من المدير يعمله.")}</p>
      )}
      <div className="space-y-3">
        {warehouses.map((w) => {
          const lines = stockByWarehouse.get(w.id) ?? [];
          // القيمة بالفلوس بدل مجموع كميات بوحدات مختلفة (٣ كراتين + ٥ كيلو = ٨؟).
          const money = stockValue(
            lines.map((l) => ({ qty: l.qty, cost: (l.product ? shownPurchaseCost(l.product, invoiceCosts.data).value : 0) })),
          );
          return (
            <div key={w.id} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-bold">
                  <WarehouseIcon className="size-4 text-primary" />
                  {label(w)}
                  {w.kind === "vehicle" && w.member_id && <span className="text-xs font-semibold text-muted-foreground">({nameOf(w.member_id)})</span>}
                </p>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {stockMissing
                      ? "—"
                      : `${arabicCount(lines.length, "صنف", "صنفين", "أصناف")} · ${moneyWithCurrency(money.value, settings)}`}
                    {!stockMissing && money.unpriced > 0 ? ` · ${t("{n} من غير سعر شراء", { n: String(money.unpriced) })}` : ""}
                  </span>
                  {isAdmin && w.kind === "vehicle" && (
                    <Button variant="ghost" size="icon" aria-label={t("حذف المخزن")} onClick={() => setToDelete(w.id)}><Trash2 className="size-4 text-destructive-deep" /></Button>
                  )}
                </span>
              </div>
              {lines.length > 0 ? (
                <ul className="mt-2 divide-y divide-border text-sm">
                  {lines.slice(0, 8).map((l) => (
                    <li key={l.name} className="flex items-center justify-between py-1">
                      <span>{l.name}</span>
                      <b>{l.product ? formatStockQty({ ...l.product, qty: l.qty }) : formatQty(l.qty)}</b>
                    </li>
                  ))}
                  {lines.length > 8 && <li className="py-1 text-xs text-muted-foreground">{t("و{n} صنف آخر...", { n: lines.length - 8 })}</li>}
                </ul>
              ) : (
                <p className="mt-2 text-xs font-semibold text-warning-deep">
                  {stockMissing
                    ? isLocalOnly()
                      ? t(STOCK_LOCAL_ONLY)
                      : t("أرصدة المخزن لسه مش متحمّلة على الموبايل — محتاجة نت مرة.")
                    : t("مفيش رصيد في المخزن ده")}
                </p>
              )}
            </div>
          );
        })}
        {warehouses.length === 0 && <EmptyState>{t("مفيش مخازن لسه")}</EmptyState>}
      </div>

      {!stockMissing && allocationLines.length > 0 && (
        <div className="mt-3 rounded-xl border border-dashed border-warning/60 bg-warning/5 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-bold">
              <WarehouseIcon className="size-4 text-warning-deep" />
              {allocation.over ? t("المخازن أكبر من المخزون") : t("غير مخصّص لمخزن")}
            </p>
            <span className="text-xs font-semibold text-muted-foreground">
              {moneyWithCurrency(Math.abs(allocationValue), settings)}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {allocation.over
              ? t("الجرد نزّل كمية الصنف والصفوف لسه على الرقم القديم — المجموع اللي فوق أكبر من المخزون الحقيقي بالسطر ده.")
              : t("الجرد بيتحفظ على مستوى الشركة، فالفريق مش تابع لمخزن. المجموع فوق + السطر ده = المخزون الحقيقي.")}
          </p>
          <ul className="mt-2 divide-y divide-border text-sm">
            {allocationLines.slice(0, 8).map((l) => (
              <li key={l.product_id} className="flex items-center justify-between py-1">
                <span>{l.product?.name ?? "—"}</span>
                <b>
                  {l.product ? formatStockQty({ ...l.product, qty: l.qty }) : formatQty(l.qty)}
                </b>
              </li>
            ))}
            {allocationLines.length > 8 && (
              <li className="py-1 text-xs text-muted-foreground">{t("و{n} صنف آخر...", { n: allocationLines.length - 8 })}</li>
            )}
          </ul>
        </div>
      )}

      <h2 className="mt-5 mb-2 text-sm font-bold">{t("آخر التحويلات")}</h2>
      <div className="space-y-2">
        {transfers.map((tr) => (
          <div key={tr.id} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">
                {tr.product_name || "—"} — {(() => {
                  // **الكمية بالوحدة اللي بتتقرا**: التحويل بيتخزن بالوحدة الأساسية، فصنف الكرتونة ١٢
                  // كان بيتعرض «٣٦ قطعة» بينما كل شاشة تانية بتقول «٣ كرتونة».
                  const row = tr.product_id ? products.find((p) => p.id === tr.product_id) : undefined;
                  return row ? formatStockQty({ ...row, qty: Number(tr.qty) }) : formatQty(tr.qty);
                })()}
                {tr.pending && showsQueueWords() ? (
                  <span className="ms-1.5 rounded bg-warning/15 px-1.5 py-0.5 align-middle text-[10px] font-bold text-warning-deep">
                    {t("على الموبايل — هتتبعت")}
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-muted-foreground">{whNameOf(tr.from_warehouse)} ← {whNameOf(tr.to_warehouse)}</p>
            </div>
            <p className="text-xs text-muted-foreground">{formatDateTime(tr.created_at)}</p>
          </div>
        ))}
        {transfers.length === 0 && <EmptyState>{t("مفيش تحويلات لسه")}</EmptyState>}
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("مخزن سيارة جديد")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <Input value={whName} onChange={(e) => setWhName(e.target.value)} placeholder={t("اسم المخزن (مثال: سيارة أحمد)")} />
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={whMember} onChange={(e) => setWhMember(e.target.value)} aria-label={t("المندوب")}>
              <option value="">{t("بدون مندوب محدد")}</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>)}
            </select>
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={saveWarehouse} disabled={busy}>{busy ? "..." : t("إنشاء")}</Button>
            <Button variant="outline" onClick={() => setAddOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={trOpen} onOpenChange={setTrOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("تحويل بين المخازن")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-muted-foreground">{t("من")}</label>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={trFrom} onChange={(e) => setTrFrom(e.target.value)} aria-label={t("من مخزن")} disabled={!isAdmin && !!myVehicle}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{label(w)}</option>)}
            </select>
            <label className="text-xs font-semibold text-muted-foreground">{t("إلى")}</label>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={trTo} onChange={(e) => setTrTo(e.target.value)} aria-label={t("إلى مخزن")}>
              {warehouses.filter((w) => w.id !== trFrom).map((w) => <option key={w.id} value={w.id}>{label(w)}</option>)}
            </select>
            <label className="text-xs font-semibold text-muted-foreground">{t("الصنف")}</label>
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={trProduct}
              onChange={(e) => {
                const id = e.target.value;
                setTrProduct(id);
                // صنف من غير وحدة تانية: الخانة ترجع للوحدة الأساسية بدل ما تفضل على وحدة مش موجودة.
                const row = products.find((p) => p.id === id);
                if (!row || !hasUnit2(row)) setTrUnit("base");
              }}
              aria-label={t("الصنف")}
            >
              <option value="">{t("اختار الصنف")}</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {transferProduct && (
              <p className="rounded-lg bg-secondary px-2.5 py-1.5 text-xs">
                {t("المتاح في المخزن المصدر:")} <b>{stockMissing ? "—" : formatStockQty({ ...transferProduct, qty: availableBase })}</b>
              </p>
            )}
            {stockMissing && (
              <p className="text-[11px] font-semibold text-warning-deep">
                {isLocalOnly() ? t(STOCK_LOCAL_ONLY) : t("أرصدة المخازن لسه ما نزلتش على الجهاز — محتاجة نت مرة عشان أعرف المتاح.")}
              </p>
            )}
            {transferHasSecond && (
              <div className="flex gap-1">
                {(["base", "second"] as CountUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setTrUnit(u)}
                    className={`flex-1 rounded-md border px-2 py-1 text-xs font-bold ${
                      trUnit === u ? "border-primary bg-primary-fill text-primary-foreground" : "border-border text-muted-foreground"
                    }`}
                  >
                    {u === "base" ? transferProduct?.unit : transferProduct?.unit2_name}
                  </button>
                ))}
              </div>
            )}
            <NumberField
              placeholder={transferProduct ? t("الكمية ({u})", { u: transferUnitName }) : t("الكمية")}
              value={trQty}
              onValue={setTrQty}
            />
            {transferProduct && trUnit === "second" && trQty > 0 && (
              <p className="text-[11px] font-semibold text-muted-foreground">
                {t("{n} {u} = {b} {base}", {
                  n: formatQty(trQty),
                  u: transferUnitName,
                  b: formatQty(transferBase),
                  base: transferProduct.unit,
                })}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={doTransfer} disabled={busy || stockMissing}>{busy ? "..." : t("تحويل")}</Button>
            <Button variant="outline" onClick={() => setTrOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف المخزن")} description={t("يُحذف المخزن الفاضي. لو فيه بضاعة، انقلها لمخزن تاني الأول.")} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
    </div>
  );
}
