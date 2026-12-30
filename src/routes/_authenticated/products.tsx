import { unitOf, unitSuffix } from "@/lib/units";
import { ExportButton } from "@/components/app/ExportXlsx";
import { PermissionGate } from "@/components/app/NotAllowed";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { cairoDay } from "@/lib/cairo-time";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Ban, Check, CheckSquare, ChevronLeft, FileSpreadsheet, FolderPlus, MoveHorizontal, Pencil, Plus, RotateCcw, ScanLine, Trash2 } from "lucide-react";
import { DuplicateNameError, NotAllowedError, categoriesQuery, invoicesQuery, productsQuery, settingsQuery, teamQuery, upsertProduct, type ProductCategory } from "@/lib/data";
import { startCostBackfill, useCostBackfill } from "@/lib/cost-backfill";
import { dropQueuedProduct, replaceQueuedProduct, writeOrQueue } from "@/lib/write-queue";
import { unchangedProduct, type ProductPayload, type ProductRow } from "@/lib/product-form";
import { isPrimaryField } from "@/lib/product-fields";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { currentUserId } from "@/lib/session";
import { rememberRecorded } from "@/lib/stock-recorded";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { nextItemCode } from "@/lib/item-code";
import { parseNumber, round2, formatQty, moneyWithCurrency } from "@/lib/format";
import { Money } from "@/components/app/Money";
import { downloadXlsx } from "@/lib/xlsx";
import type { Product } from "@/lib/types";
import { formatStockQty, hasUnit2, isStopped, stockAlert, EMPTY_SETTINGS } from "@/lib/types";
import { stockAlertLabel } from "@/lib/stock-alert";
import { stockInSecondUnitText, unitPreviewText, unitPreviewWarning } from "@/lib/unit-preview";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { BarcodeScanner } from "@/components/app/BarcodeScanner";
import { interstitialAtBreak } from "@/lib/ads";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { nameTaken } from "@/lib/name-check";
import { isPendingProduct, pendingAsInvoices, useCategoriesWithPending, usePendingQueue, usePendingStockCounts, useProductsWithPending } from "@/lib/pending";
import { inventoryProducts } from "@/lib/stock-number";
import { documentStockMap, invoiceDeltas, readDeviceQueue } from "@/lib/stock-onhand";
import { readQueue } from "@/lib/offline-queue";
import { isLocalOnly } from "@/lib/local-only";
import { startPurchaseCostBackfill } from "@/lib/purchase-cost-backfill";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { useBranchView, useBranchStock } from "@/lib/branch-view";
import { narrowed } from "@/lib/branch-scope";
import { BranchLine, stockText } from "@/components/app/BranchScope";
import { settleWithin } from "@/lib/prefetch";
import { useAllowed, useDenied } from "@/components/app/NotAllowed";
import { ListDownloading } from "@/components/app/ListDownloading";
import { listPresence } from "@/lib/list-presence";
import { storedUserId } from "@/lib/auth-session";
import { leftUndone, needsAnyDownload, useWarmState } from "@/lib/warmup";

export const Route = createFileRoute("/_authenticated/products")({
  validateSearch: (s: Record<string, unknown>): { id?: string | undefined } => ({ id: typeof s["id"] === "string" ? s["id"] : undefined }),
  head: () => ({
    meta: [
      { title: "الأصناف — المندوب" },
      { name: "description", content: "إدارة الأصناف والأكواد والوحدات وأسعار البيع والشراء وحد الطلب." },
      { property: "og:title", content: "الأصناف — المندوب" },
      { property: "og:description", content: "إدارة الأصناف والأسعار." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) =>
    settleWithin([
      queryClient.ensureQueryData(productsQuery()),
      queryClient.ensureQueryData(categoriesQuery()),
    ]),
  // بوابة الصلاحية: «الأصناف» مفتاح في شاشة الصلاحيات (src/lib/permissions-device.ts).
  component: () => (
    <PermissionGate permission="products">
      <ProductsPage />
    </PermissionGate>
  ),
});

const EMPTY = { name: "", code: "", unit: "قطعة", cost_price: "", sale_price: "", qty: "", min_qty: "", unit2_name: "", unit2_factor: "", unit2_price: "", category_id: "" };

/** How the items list is ordered. The same three ideas the other lists use: name, quantity, amount. */
type ProductSort = "newest" | "name" | "qtyDesc" | "qtyAsc" | "valueDesc";
// الأحدث فوق (P55): الصنف اللي لسه اتضاف هو أول واحد في القايمة. الباقي اختيارات بيختارها بنفسه.
const PRODUCT_SORTS: Array<[ProductSort, string]> = [
  ["newest", "الأحدث"],
  ["name", "أبجدي"],
  ["qtyDesc", "الكمية الأكثر"],
  ["qtyAsc", "الكمية الأقل"],
  ["valueDesc", "القيمة الأكثر"],
];

/**
 * Stock value at the item's purchase price, which is the figure the list prints beside each item.
 * **نفس مصدر سعر الشراء اللي الكارت بيقرا بيه** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): الصنف اللي سعره صفر
 * وفيه فاتورة شراء بيتقيّم بسعر آخر فاتورة، فالترتيب «القيمة الأكثر» ما يختلفش عن الرقم المطبوع.
 */
const stockValue = (p: Product, fromInvoices?: Map<string, number> | null) =>
  (Number(p.qty) || 0) * shownPurchaseCost(p, fromInvoices).value;

function sortProducts(rows: Product[], sort: ProductSort, fromInvoices?: Map<string, number> | null): Product[] {
  const out = [...rows];
  const byName = (a: Product, b: Product) => a.name.localeCompare(b.name, "ar");
  // The day the item was added, and the id when two items were added in the same second: the newer
  // one is on top, and the order never changes between two looks.
  if (sort === "newest")
    return out.sort((a, b) => {
      const at = String(a.created_at ?? "");
      const bt = String(b.created_at ?? "");
      if (at !== bt) return at < bt ? 1 : -1;
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    });
  if (sort === "qtyDesc") return out.sort((a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0) || byName(a, b));
  if (sort === "qtyAsc") return out.sort((a, b) => (Number(a.qty) || 0) - (Number(b.qty) || 0) || byName(a, b));
  if (sort === "valueDesc") return out.sort((a, b) => stockValue(b, fromInvoices) - stockValue(a, fromInvoices) || byName(a, b));
  return out.sort(byName);
}
type Form = typeof EMPTY;
const FIELDS: Array<[keyof Form, string, boolean]> = [
  ["name", "اسم الصنف *", false],
  ["code", "الكود / الباركود", false],
  ["unit", "الوحدة", false],
  ["cost_price", "سعر الشراء", true],
  ["sale_price", "سعر البيع", true],
  ["qty", "الكمية", true],
  ["min_qty", "حد الطلب", true],
  ["unit2_name", "وحدة ثانية (مثال: كرتونة)", false],
  ["unit2_factor", "الوحدة الثانية = كم وحدة أساسية؟", true],
  ["unit2_price", "سعر بيع الوحدة الثانية", true],
];

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الأصناف: صلاحية «الأصناف».
 */
function ProductsPage() {
  const denied = useDenied("products", "الأصناف");
  if (denied) return denied;
  return <ProductsPageBody />;
}

function ProductsPageBody() {
  /**
   * «أسعار الشراء والتكلفة» صلاحية: مقفولة ⇒ الحقل والعمود مش موجودين خالص، مش معطّلين.
   * والرقم نفسه ما بينزلش على الجهاز أصلًا لما الصلاحية مقفولة (`can()` في الـRLS).
   */
  const showCost = useAllowed("purchase_cost") === true;
  /**
   * **سعر الشراء بيتقري من الفواتير لو الكارت من غير سعر** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: الكارت
   * بيقول «الشراء: من غير سعر» بعد فاتورة شراء). التفاصيل في `lib/last-purchase-cost.ts`.
   */
  const visibleFields = showCost ? FIELDS : FIELDS.filter(([key]) => key !== "cost_price");
  // The list shows stock with queued invoices applied; the edit form must write the server's own qty,
  // or saving would write the pending figure and the queue would then apply those invoices a second time.
  const productsWithPending = useProductsWithPending();
  /**
   * **الرصيد المخزّن هو المعروض** (٢٨ ديسمبر ٢٠٢٦، قرار مينا بعد قياس عشرة أصناف: «الصح رقم المخزون»).
   * الهوك (`useProductsWithPending`) بيحسب الرقم من كل المستندات كمان، بس بيحفظه في `qty_docs`
   * ويسيب `qty` = المخزّن. الحساب من المستندات لسه مش مساوي للمخزّن (الافتتاحي مالوش تاريخ والفواتير
   * قبله بتتحسب مرتين)، فلحد ما سجل الحركات يتكتب ويطابق، اللي بيتعرض هو المخزّن.
   */
  const { data: serverProducts = [] } = useQuery(productsQuery());
  const { data: savedDocs = [] } = useQuery({ ...invoicesQuery(), enabled: isLocalOnly() });
  /**
   * **الطابور بيتقرا من الجهاز على طول** (٢٣ ديسمبر ٢٠٢٦): هوك الطابور بيقرا جوه `useEffect`، فأول
   * رسم بييجي فاضي ولو الحالة اتغيّرت بعدها الرقم بيفضل على قيمته القديمة — والقايمة كانت بتفضل
   * على `products.qty` المخزّن (٥) وفيه ٣ فواتير فيها ٦ من نفس الصنف. `readQueue` متزامنة.
   */
  const queueDocs = useMemo(
    () => {
      const uid = storedUserId();
      return uid ? (readDeviceQueue(uid) as never as ReturnType<typeof readQueue>) : [];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [productsWithPending, savedDocs],
  );
  /**
   * **مصدر واحد: الهوك** (٢٣ ديسمبر ٢٠٢٦، ٣٠٩/٣١٩). الشاشة كانت **بتضيف نفس المستندات** فوق رقم
   * الهوك — فبيع ٣ ومرتجع ١ على صنف ٢٠ كان يطلع **١٦** بدل ١٨ (اتقاس على الشاشة). مفيش حساب تاني
   * هنا: اللي جاي من الهوك هو الرقم، والهوك هو اللي بيقرر مصدره (دلوقتي: المخزّن).
   */
  /**
   * **نفس رقم المخزون، بنفس الدالة** (٣٠ ديسمبر ٢٠٢٦، مقيس على «اطياب كبد وقوانص»): الكارت كان
   * بيقرا الرصيد المخزّن (١) وشاشة الجرد بتقرا المعدود اللي لسه على الجهاز (٧) — نفس الصنف، رقمين،
   * والفرق ٦ قطع بيعتها الشاشة. الرقم المعروض بقى من `inventoryProducts` زي شاشة المخزون بالحرف.
   */
  const pendingCounts = usePendingStockCounts();
  const products = useMemo(
    () => inventoryProducts(productsWithPending.map((p) => ({ ...p, qty: Number(p.qty) || 0 })), pendingCounts),
    [productsWithPending, pendingCounts],
  );
  // القراءة بتشتغل بس لو فيه صنف فعلًا من غير سعر — القراءة بتمشي على فواتير الجهاز، وما ليها لازمة
  // على جهاز كل أصنافه مسجّلة.
  const needsInvoiceCost = showCost && products.some((p) => !(Number(p.cost_price) > 0));
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  /**
   * **التصدير بيستنى سعر الشراء** (٢٩ ديسمبر ٢٠٢٦): خريطة «آخر سعر شراء» بتتقرا من بنود الجهاز
   * (٦٧ ألف سطر عند مينا)، وأول ما الشاشة تفتح بتكون لسه بتتحمّل. لو المندوب داس «تصدير» في اللحظة
   * دي، ملف الإكسل بيتكتب فيه **٠** لـ**٢٦٥ صنف** سعرهم على الكارت صفر ولهم شراء — ورق بيتبعت
   * للمحاسب بأرقام ناقصة. شاشة المخزون بتحمي نفسها (`costsPending`)، والأصناف كانت لأ.
   */
  const costsPending = needsInvoiceCost && invoiceCosts.isPending;
  const notLoaded = useNotLoaded("products");
  // Old sale lines still without a cost, filled in the background from each item's last purchase
  // invoice. Shown here because this is the screen where he entered the cost and was told to retry.
  const costFill = useCostBackfill();
  const listBusy = useIsFetching({ queryKey: ["products"] }) > 0;
  const { data: team } = useQuery(teamQuery());
  const { data: settingsData } = useQuery(settingsQuery());
  const settings = settingsData ?? EMPTY_SETTINGS;
  const branchView = useBranchView();
  const branchStock = useBranchStock(branchView);
  // Including the categories made on the device and not sent yet.
  const cats = useCategoriesWithPending();
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  const serverQty = new Map(serverProducts.map((x) => [x.id, Number(x.qty)]));
  const qc = useQueryClient();
  /**
   * الأصناف الجاية من البرنامج القديم بتوصل من غير سعر شراء، وأسعارها الحقيقية في فواتير الموردين
   * المستوردة. التصليح ده مرة واحدة (بيعلّم نفسه)، وبيشتغل على الجهاز بجلسة المستخدم، وما بيلمسش
   * صنف عنده سعر. بيوري ملخص قصير لما يخلص. تفاصيله في `lib/purchase-cost-backfill.ts`.
   */
  useEffect(() => {
    void startPurchaseCostBackfill(qc);
  }, [qc]);
  const { id: focusId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // **البحث بيتأخر ٢٥٠ مللي** (٢٢ ديسمبر ٢٠٢٦): الفلترة كانت بتتنفّذ مع كل حرف على القايمة كلها.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  const [sort, setSort] = useState<ProductSort>("newest");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  // «تفاصيل أكتر»: the item form asks for three things first. The rest is folded, never dropped -
  // and a field the form requires is never inside the fold.
  const [more, setMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  // The scanner opened from the item form fills the barcode field; the one on the list searches.
  const [formScanning, setFormScanning] = useState(false);
  const [toDelete, setToDelete] = useState<Product | null>(null);
  // صنف فيه بضاعة: الحذف مش هينفع، والشاشة بتقول الكمية والقيمة بدل ما تسيب الضغط يمسحهم بصمت.
  const [stockedDelete, setStockedDelete] = useState<Product | null>(null);
  // الأقسام: فلتر فوق، وإدارة (إضافة/تعديل/مسح)، وتعيين جماعي لكذا صنف مرة واحدة.
  const [cat, setCat] = useState("");
  const [catManager, setCatManager] = useState(false);
  const [catName, setCatName] = useState("");
  const [renaming, setRenaming] = useState<Record<string, string>>({});
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);

  const openNew = (code = "") => { setMore(false); setEditing(null); setForm({ ...EMPTY, code: code || nextItemCode(products), category_id: cat && cat !== "__none" ? cat : "" }); setOpen(true); };
  const openEdit = (p: Product) => {
    // **التعديل للمالك/المدير بس** (RLS `products` UPDATE). الزرار كان جوه `isAdmin`، لكن
    // `openEdit` كان بيتنادى كمان من نتيجة البحث بالباركود (toast «تعديل») ومن مسار تاني —
    // فالمندوب كان يفتح الشاشة، يعدّل، والشاشة تقول «اتحفظ على الجهاز وبيتبعت لوحده» والكتابة
    // تترفض على السيرفر وتفضل مرفوضة (١٨ ديسمبر ٢٠٢٦). الحارس هنا بيسدّ كل المسارات.
    if (!isAdmin) {
      toast.error(t("تعديل الأصناف للمالك أو المدير بس"));
      return;
    }
    setEditing(p);
    setMore(Boolean(p.code || p.cost_price || p.min_qty || p.unit2_name || p.category_id || (p.unit && p.unit !== "قطعة")));
    setForm({ category_id: p.category_id ?? "", name: p.name, code: p.code ?? "", unit: p.unit, cost_price: String(p.cost_price), sale_price: String(p.sale_price), qty: String(serverQty.get(p.id) ?? p.qty), min_qty: String(p.min_qty), unit2_name: p.unit2_name ?? "", unit2_factor: p.unit2_factor ? String(p.unit2_factor) : "", unit2_price: p.unit2_price ? String(p.unit2_price) : "" });
    setOpen(true);
  };

  // Arriving from a list that names one item (أصناف من غير تكلفة): open it ready for its cost.
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId || openedFrom === focusId) return;
    const p = products.find((x) => x.id === focusId);
    if (!p) return;
    setOpenedFrom(focusId);
    openEdit(p);
    void navigate({ search: {}, replace: true });
  }, [focusId, openedFrom, products, navigate]);

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("اكتب اسم الصنف"));
      return;
    }
    // Known on the device: refuse it here, before anything is written, not later from the queue.
    if (nameTaken(products, form.name, editing?.id)) {
      toast.error(t("الاسم موجود بالفعل — اختار اسم تاني"));
      return;
    }
    // A negative price or quantity is an impossible number: caught at the tap, on the device.
    if ([form.cost_price, form.sale_price, form.qty, form.min_qty, form.unit2_price, form.unit2_factor].some((v) => parseNumber(v) < 0)) {
      toast.error(t("في رقم بالسالب — صحّحه الأول"));
      return;
    }
    const payload = {
      name: form.name.trim(),
      code: form.code.trim() || null,
      unit: form.unit.trim() || "قطعة",
      /**
       * **التكلفة ما تتبعتش خالص لو مش مسموح** (٢٢ ديسمبر ٢٠٢٦): الخانة مخفية عن المندوب وعمود
       * `cost_price` مش بينزل على جهازه، فكان بيتبعت `0` — وأي تعديل اسم من مندوب كان **بيمسح
       * تكلفة الصنف** على السيرفر. مش بنبعته، فالصف بيسيب قيمته زي ما هي.
       */
      ...(showCost ? { cost_price: parseNumber(form.cost_price) } : {}),
      sale_price: parseNumber(form.sale_price),
      qty: parseNumber(form.qty),
      min_qty: parseNumber(form.min_qty),
      unit2_name: form.unit2_name.trim() || null,
      unit2_factor: form.unit2_name.trim() && parseNumber(form.unit2_factor) > 0 ? parseNumber(form.unit2_factor) : null,
      unit2_price: form.unit2_name.trim() && parseNumber(form.unit2_price) > 0 ? parseNumber(form.unit2_price) : null,
      category_id: form.category_id || null,
    } as ProductPayload;
    /**
     * **التكلفة مش موجودة لما الخانة مخفية، وده مقصود**: الصف اللي بيتبعت للسيرفر **ما فيهوش**
     * `cost_price` خالص (مش صفر)، فتكلفة الصنف بتفضل زي ما هي. الـcast هنا لأن نوع الكتابة قديم
     * وبيفترض إن الصف كامل؛ اللي بيتبعت فعليًا هو `payload` زي ما هو.
     */
    const writePayload = payload as unknown as Omit<Product, "id" | "created_at">;
    // An untouched form is not a change: nothing is queued and nothing is sent.
    if (editing && unchangedProduct(editing as unknown as ProductRow, payload)) {
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      // An item still waiting on the device is corrected where it waits: the queue keeps its id,
      // so a second edit never becomes a change to a row the server has not got yet.
      if (editing && isPendingProduct(editing)) {
        const uid = await currentUserId();
        if (uid && replaceQueuedProduct(uid, editing.id, writePayload)) {
          setOpen(false);
          toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
          // The list is read again at once: a screen opened before the queue is sent must not keep
          // showing the item's old price or its old name.
          void qc.invalidateQueries({ queryKey: ["products"] });
          interstitialAtBreak();
          return;
        }
      }
      const outcome = await writeOrQueue({ op: "product", args: { id: editing?.id ?? null, payload: writePayload, qtyBefore: editing ? Number(editing.qty) : null } });
      /**
       * **تعديل الكمية بإيد المستخدم بيسيب سطر في السجل** (٢٩ ديسمبر ٢٠٢٦): `qtyBefore` كان بيتبعت
       * «للسجل» ومفيش حاجة بتقراه، و`kind: "manual"` في `types.ts` وشارته في شاشة الحركة
       * (`product-movement.tsx:195`) ما بيوصلهم سطر أبدًا. فالصنف اللي كميته اتعدّلت من الكارت رصيده
       * بيتغيّر من غير سطر يشرحه، وشاشة الحركة تقول «ناقصه حركة في السجل» على تغيير هو عمله بنفسه.
       */
      const qtyBeforeEdit = editing ? Number(editing.qty) : null;
      const qtyAfterEdit = parseNumber(form.qty);
      if (editing && Number.isFinite(qtyBeforeEdit) && Math.abs((qtyBeforeEdit as number) - qtyAfterEdit) > 0.0005) {
        // **الرصيد بقى متسجل بإيد المستخدم** (٢٩ ديسمبر ٢٠٢٦): العلامة بتتكتب مع التغيير نفسه، من
        // غير أي قراءة لسجل الحركات في هوك الأصناف — فالعداد يعرف الصنف ده من غير ما الشاشة تبطّأ.
        // `currentUserId` غير متزامنة: العلامة تتكتب لما يوصل المعرّف، والحفظ ما بيستناهاش.
        // **المفتاح لازم يطابق القارئ** (٢٩ ديسمبر ٢٠٢٦): القارئ في `pending.ts` بيقرا بـ`storedUserId()`
        // (متزامنة من التخزين المحلي). لو كتبنا بـ`currentUserId()` لوحدها وسابت `storedUserId()` فاضية،
        // العلامة تتكتب على مفتاح تاني والحارس ما يشتغلش أبداً. الأولوية للمفتاح اللي القارئ شايفه.
        void currentUserId().then((uid) => rememberRecorded(storedUserId() || uid, [editing.id]));
        void writeOrQueue({
          op: "stock_movement",
          clientId: `log-manual-${editing.id}-${Date.now()}`,
          args: {
            product_id: editing.id,
            warehouse_id: null,
            qty_before: qtyBeforeEdit as number,
            qty_after: qtyAfterEdit,
            delta: Math.round((qtyAfterEdit - (qtyBeforeEdit as number)) * 1000) / 1000,
            kind: "manual",
            note: null,
            reference: null,
          },
        }).catch(() => undefined);
      }
      if (outcome === "queued") {
        setOpen(false);
        toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
        // A new item lives in the queue until it is sent. The lists are refreshed now, so the moment
        // the queue empties the item is already in them: an invoice opened in that window used to
        // find nothing and make a second item with the same name.
        void qc.invalidateQueries({ queryKey: ["products"] });
        interstitialAtBreak();
        return;
      }
      // The save is done the moment the row is written. Everything after it — refetching 384 items,
      // and sweeping every invoice line for a cost that was never recorded — used to be awaited
      // before the dialog closed, so a save looked slow on a slow link even though nothing on
      // screen was waiting for it. It all runs in the background now, and says so when it lands.
      const wasNew = !editing;
      const cost = parseNumber(form.cost_price);
      setOpen(false);
      toast.success(t("تم حفظ الصنف"));
      interstitialAtBreak();
      void qc.invalidateQueries({ queryKey: ["products"] });
      // A cost entered now makes the old lines that had none costed too, from the item's last
      // purchase invoice. Lines that already had a cost are never touched, and a brand-new item has
      // no old lines to fill. This runs in the background in small rounds: it cannot hold the save
      // up, it cannot fail it, and it carries on by itself until every line that can be costed is.
      if (cost > 0 && !wasNew) {
        void startCostBackfill(qc);
      }
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : e instanceof NotAllowedError
            ? t("مش مسموح بتعديل الأصناف — كلّم صاحب الحساب")
            : isNetworkFailure(e)
              ? t(NEEDS_CONNECTION)
              : t("تعذر الحفظ — جرّب تاني"),
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: Product) => {
    // الحارس الحقيقي على السيرفر (`guard_product_delete`)، والسطر ده بيمنع النداء أصلاً لو الشاشة
    // لسه فيها كمية قديمة. الكمية اللي في المخزون مش بتتشال بحذف صنف.
    if (Number(p.qty) !== 0) {
      toast.error(t("الصنف فيه {qty} {unit} — صفّر الكمية أو وقّفه بدل ما تحذفه", { qty: formatQty(Number(p.qty)), unit: p.unit }));
      return;
    }
    try {
      // An item that never reached the server is deleted by dropping its queued write.
      if (isPendingProduct(p)) {
        const uid = await currentUserId();
        if (uid) dropQueuedProduct(uid, p.id);
        // **القايمة تتحدّث فورًا** (٢٥ ديسمبر ٢٠٢٦، vc276): «تم حذف الصنف» كان بيتقال والصنف لسه
        // ظاهر لحد الريفريش — الشاشة لازم تشيله في نفس اللحظة.
        qc.setQueryData<Product[]>(["products"], (old) => (old ?? []).filter((x) => x.id !== p.id));
        toast.success(t("تم حذف الصنف"));
        return;
      }
      // Deleting an item typed by mistake happens in the street too: it waits on the device.
      const outcome = await writeOrQueue({ op: "product_delete", args: { id: p.id } });
      if (outcome === "queued") {
        qc.setQueryData<Product[]>(["products"], (old) => (old ?? []).filter((x) => x.id !== p.id));
        toast.success(t("اتحذف على الجهاز وبيتبعت لوحده"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(t("تم حذف الصنف"));
    } catch (e) {
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بحذف الأصناف — كلّم صاحب الحساب") : isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحذف — جرّب تاني"));
    }
  };

  /**
   * إيقاف صنف (إيقاف صنف) أو رجوعه للبيع. مفيش حذف: الصنف بيفضل في الأصناف وكل فاتورة قديمة
   * فيها اسمه وسعره زي ما هي، وبيختفي من صفحة الطلب ومن اختيار الأصناف في البيع.
   * لو النت قطع بيتسجّل على الجهاز، والقايمة بتوريه موقوف على طول، ويتنفّذ أول ما يرجع.
   */
  const toggleStop = async (p: Product) => {
    if (isPendingProduct(p)) {
      toast.error(t("الصنف ده لسه ما وصلش للسيرفر — استنى يتبعت الأول"));
      return;
    }
    const stopping = !isStopped(p);
    try {
      const outcome = await writeOrQueue({
        op: "product_stop",
        args: { id: p.id, stoppedAt: stopping ? new Date().toISOString() : null, name: p.name },
      });
      if (outcome === "queued") {
        toast.success(stopping ? t("اتوقف على الجهاز وبيتبعت لوحده") : t("رجع للبيع على الجهاز وبيتبعت لوحده"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(stopping ? t("اتوقف الصنف — مش هيظهر للعميل") : t("الصنف رجع للبيع"));
    } catch (e) {
      toast.error(
        e instanceof NotAllowedError
          ? t("مش مسموح بتعديل الأصناف — كلّم صاحب الحساب")
          : isNetworkFailure(e)
            ? t(NEEDS_CONNECTION)
            : t("تعذر الحفظ — جرّب تاني"),
      );
    }
  };

  const handleScan = useCallback(
    (code: string) => {
      setScanning(false);
      const match = products.find((p) => (p.code ?? "").trim().toLowerCase() === code.trim().toLowerCase());
      if (match) {
        setSearch(match.code ?? match.name);
        toast.success(t("تم العثور على: {name}", { name: match.name }), { action: { label: t("تعديل"), onClick: () => openEdit(match) } });
      } else {
        setSearch(code);
        toast(t("مفيش صنف بالباركود {code}", { code: code }), { action: { label: t("إضافة"), onClick: () => openNew(code) } });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products],
  );

  const s = search.trim().toLowerCase();
  const hasNoCat = products.some((p) => !p.category_id);
  const inCat = (p: Product) => !cat || (cat === "__none" ? !p.category_id : p.category_id === cat);
  // **البحث بالعربي بيتوحّد**: «كرتونة» و«كرتونه»، و«أحمد» و«احمد» — نفس المقارنة اللي
  // في `party-search` (همزات/تاء مربوطة/ياء/تشكيل). قبل كده `toLowerCase().includes` كان
  // بيرجّع «مفيش» على اسم مكتوب بدون همزة، والصنف يتعمل مرتين (١٨ ديسمبر ٢٠٢٦).
  const ns = normalizeArabicName(s);
  const list = products.filter(
    (p) => inCat(p) && (!ns || normalizeArabicName(`${p.name} ${p.code ?? ""}`).includes(ns)),
  );
  // The same way the other lists sort: by name, by how much is on the shelf, or by what that stock
  // is worth. The printed list keeps the order on screen, so the paper matches the phone.
  const shown = sortProducts(list, sort, invoiceCosts.data);
  // **الأصناف بتترسم ٥٠ صف وبس**، والباقي بينزل مع السحب (٢١ ديسمبر ٢٠٢٦): الشاشة كانت بترسم كل
  // الأصناف مرة واحدة، وده اللي بيتحسّ بطء أو تجميد على جهاز فيه آلاف الأصناف. نفس نمط العملاء.
  const [shownCount, setShownCount] = useState(LIST_PAGE);
  const moreRef = useRef<HTMLDivElement | null>(null);

  /**
   * الأصناف وهي لسه بتنزّل (٢٠ ديسمبر ٢٠٢٦): الشاشة كانت تقول «لا توجد أصناف — أضف أول صنف» وهي
   * لسه بتنزّل، والفوتر بيقول «ما نزلش: الخطوة ٢ — الأصناف». اللي حفظ صنف دلوقتي كان يفتكر إنه ضاع.
   */
  const warm = useWarmState();
  const downloading = warm.running || leftUndone(storedUserId() ?? "") || needsAnyDownload(storedUserId() ?? "");
  useEffect(() => {
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShownCount((n) => nextWindow(n, shown.length));
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shownCount, shown.length]);

  const presence = listPresence({ rows: list.length, busy: listBusy, downloading });

  const togglePick = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const addCat = async () => {
    const name = catName.trim();
    if (!name) return;
    // Knowable on the device: a name already in the list is refused at the tap, before it is queued.
    if (cats.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error(t("الاسم موجود بالفعل — اختار اسم تاني"));
      return;
    }
    try {
      const how = await writeOrQueue({ op: "category", args: { id: null, name } });
      setCatName("");
      toast.success(how === "queued" ? t("القسم اتحفظ على الموبايل — هيتبعت لوحده") : t("تمت إضافة القسم"));
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : isNetworkFailure(e)
            ? t(NEEDS_CONNECTION)
            : (e as Error)?.message || t("تعذر الحفظ — جرّب تاني"),
      );
    }
  };

  const renameCat = async (c: ProductCategory) => {
    const name = (renaming[c.id] ?? c.name).trim();
    // **زرار الحفظ ما يقفش ساكت** (٢٧ ديسمبر ٢٠٢٦): اسم فاضي كان بيرجع من غير أي كلمة، والزرار شكله ميت.
    if (!name) {
      toast.error(t("اكتب اسم القسم الأول"));
      return;
    }
    if (name === c.name) return;
    if (cats.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error(t("الاسم موجود بالفعل — اختار اسم تاني"));
      return;
    }
    try {
      const how = await writeOrQueue({ op: "category", args: { id: c.id, name } });
      toast.success(how === "queued" ? t("الاسم اتحفظ على الموبايل — هيتبعت لوحده") : t("اتحفظ"));
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : isNetworkFailure(e)
            ? t(NEEDS_CONNECTION)
            : (e as Error)?.message || t("تعذر الحفظ — جرّب تاني"),
      );
    }
  };

  const removeCat = async (c: ProductCategory) => {
    try {
      // The category leaves the screen now; the server hears about it in the background.
      const how = await writeOrQueue({ op: "category_delete", args: { id: c.id } });
      await qc.invalidateQueries({ queryKey: ["product_categories"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      if (cat === c.id) setCat("");
      toast.success(
        how === "queued"
          ? t("اتحذف من الموبايل — أصنافه بقت «بدون قسم» وهيتشال من السيرفر لوحده")
          : t("تم حذف القسم — أصنافه بقت «بدون قسم»"),
      );
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : e instanceof NotAllowedError
            ? t("مش مسموح بتعديل الأصناف — كلّم صاحب الحساب")
            : isNetworkFailure(e)
              ? t(NEEDS_CONNECTION)
              : t("تعذر الحذف — جرّب تاني"),
      );
    }
  };

  const assignBulk = async (catId: string | null) => {
    try {
      const how = await writeOrQueue({ op: "product_categories", args: { ids: selected, categoryId: catId } });
      setBulkOpen(false);
      setPicking(false);
      setSelected([]);
      toast.success(how === "queued" ? t("القسم اتحفظ على الموبايل — هيتبعت لوحده") : t("اتحفظ القسم"));
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : e instanceof NotAllowedError
            ? t("مش مسموح بتعديل الأصناف — كلّم صاحب الحساب")
            : isNetworkFailure(e)
              ? t(NEEDS_CONNECTION)
              : t("تعذر الحفظ — جرّب تاني"),
      );
    }
  };

  // **الإكسل يطبع كمية الفرع اللي على الشاشة**: كان بيصدّر `Number(p.qty)` (كمية الشركة كلها)
  // والشاشة بتعرض كمية الفرع — شركة بفرعين: الشاشة ٥ والإكسل ٨ (١٨ ديسمبر ٢٠٢٦).
  const qtyForExport = (p: Product) => (narrowed(branchView) && branchStock ? (branchStock.get(p.id)?.qty ?? 0) : Number(p.qty));
  const exportCsv = () =>
    // التصدير بيمشي على نفس الصلاحية: مقفولة ⇒ ملف من غير سعر الشراء وقيمة المخزون.
    downloadXlsx(`${t("الأصناف")}-${cairoDay(new Date())}.xlsx`, [
      showCost
        ? [t("الاسم"), t("الكود"), t("الوحدة"), t("سعر الشراء"), t("سعر البيع"), t("الكمية"), t("حد الطلب"), t("قيمة المخزون")]
        : [t("الاسم"), t("الكود"), t("الوحدة"), t("سعر البيع"), t("الكمية"), t("حد الطلب")],
      ...shown.map((p) => {
        const qty = qtyForExport(p);
        return showCost
          ? // **سعر الشراء من نفس مصدر الشاشة** (٢٩ ديسمبر ٢٠٢٦): كان بيصدّر `cost_price` الخام، والقايمة
            // بترتّب «القيمة الأكثر» بـ`shownPurchaseCost` والكارت بيعرضه. فصنف سعره من آخر فاتورة شراء
            // بيطلع في الإكسل ٠ وقيمته ٠، وترتيبه في الشاشة بقيمة تانية — ملف بيتسلّم للمحاسب برقم ناقص.
            [p.name, p.code ?? "", p.unit, shownPurchaseCost(p, invoiceCosts.data).value, Number(p.sale_price), qty, Number(p.min_qty), round2(qty * shownPurchaseCost(p, invoiceCosts.data).value)]
          : [p.name, p.code ?? "", p.unit, Number(p.sale_price), qty, Number(p.min_qty)];
      }),
    ]);

  return (
    <div>
      <PageHeader
        back
        title={t("الأصناف")}
        stackActions
        actions={
          <div className="flex w-full items-center gap-1.5">
            <Button onClick={() => openNew()} className="flex-1"><Plus />  {t("صنف جديد")}</Button>
            <Button
              size="icon"
              variant={picking ? "default" : "outline"}
              className="shrink-0 rounded-xl"
              aria-label={t("تحديد أصناف")}
              onClick={() => { setPicking((v) => !v); setSelected([]); }}
            >
              <CheckSquare className="size-5" />
            </Button>
            <ExportButton onExport={exportCsv} disabled={list.length === 0 || costsPending}>
              <FileSpreadsheet className="size-5" />
            </ExportButton>
          </div>
        }
      />
      <BranchLine view={branchView} extra="قيمة المخزون والترتيب بالكمية أو بالقيمة على إجمالي الشركة، مش على الفرع." />
      {/**
        * **مصدر رقم المخزون بيتقال** (٢٨ ديسمبر ٢٠٢٦، عيب ٩ في المراجعة المستقلة): الكمية المعروضة
        * محسوبة من **المستندات** (`documentStockMap`: فواتير ومرتجعات وجرد وحركات، والطابور) — مش
        * رقم مخزّن على الصنف. ده مهم لأن `stock_applied` مسجّل `false` على ١٠٬٧٣٠ فاتورة، فأي حد
        * يفترض إن الرقم جاي من `product_stock` هيقارن رقمين من مصدرين. المصدر واحد ومكتوب هنا.
        *
        * **الجملة اتصلحت ٢٩ ديسمبر ٢٠٢٦ (بند ١ في ٤.٢٢، قرار الوالد):** من ٢٨ ديسمبر الهوك بقى
        * بيرجّع **الرقم المخزّن** (`pending.ts` بيسيب `qty: stored` ويحفظ المحسوب في `qty_docs`)،
        * والجملة فضلت بتقول العكس — الشاشة كانت بتكذب على مينا في سطر مكتوب تحتها. لحد ما
        * مجموع الحركات يساوي المخزّن، اللي بيتعرض هو المخزّن، والسطر بيقول كده.
        */}
      <p className="mt-1 px-1 text-xs leading-relaxed text-muted-foreground">
        {t("الكمية دي هي الكمية المخزّنة للصنف.")}
      </p>
      {costFill.status !== "idle" && costFill.status !== "done" && (
        <div className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {costFill.status === "running"
            ? t("بنود قديمة من غير تكلفة بتتظبط في الخلفية…")
            : costFill.status === "missing"
              ? t("تصليح التكلفة لسه مش جاهز — كلّم الدعم. لحد ما يجهز، سعر الشراء اللي بتسجّله مش هيوصل للبنود القديمة")
              : costFill.status === "stuck"
                ? t("{n} أصناف قديمة من غير تكلفة — مش مسجّل عليها سعر شراء ولا ليها فاتورة شراء، سجّل سعرها وهياخدوه في التصليح اللي بعده", { n: String(costFill.remaining) })
                : t("{n} بند قديم لسه من غير تكلفة — التصليح هيكمّل لوحده أول ما النت يرجع", { n: String(costFill.remaining) })}
        </div>
      )}
      {/*
        ٢٦٨ (٢٣ ديسمبر ٢٠٢٦): شاشة «أصناف من غير تكلفة» موجودة (`/uncosted`) وليها مداخل من
        التقارير والأرباح — بس كلها مشروطة بوجود بنود من غير تكلفة، فمفيش مدخل ثابت من الشاشات
        اللي المالك بيدوّر فيها (الأصناف والمخزون). السطر ده مدخل ثابت، وبيظهر بس لما يكون فيه
        صنف مسجّل من غير سعر شراء. **من غير رقم**: رقم الشاشة نفسها محسوب من بنود البيع، ورقم
        تاني هنا لنفس الحكاية = رقمين لحاجة واحدة.
      */}
      {/**
        * **السطر بيظهر بس لو مفيش سعر في أي مصدر** (٢٩ ديسمبر ٢٠٢٦): الشرط كان بيقرا `cost_price`
        * الخام، فالصنف اللي سعره من آخر فاتورة شراء كان بيخلّي الشاشة تقول «سجّله عشان الربح يبان»
        * والبرنامج عارف سعره أصلًا — والزرار بيودّي على صفحة مالهاش حاجة تتعمل.
        */
      list.some((p) => !(shownPurchaseCost(p, invoiceCosts.data).value > 0)) && (
        <Link
          to="/uncosted"
          search={{ range: "all" }}
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep"
        >
          <span>
            {t("أصناف من غير سعر شراء — سجّله عشان الربح يبان")}
            <span className="mt-0.5 block text-xs font-normal">
              {t("ده عدّ أصناف في القايمة. البنود اللي في الفواتير ليها عدّ تاني في التقارير.")}
            </span>
          </span>
          <ChevronLeft className="size-4 shrink-0 ltr:rotate-180" />
        </Link>
      )}
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={t("بحث بالاسم أو الباركود...")}
        trailing={<button type="button" aria-label={t("مسح باركود")} onClick={() => setScanning(true)} className="tap-32 text-primary"><ScanLine className="size-5" /></button>}
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {PRODUCT_SORTS.map(([key, label]) => (
          <Button key={key} size="chip" variant={sort === key ? "chipActive" : "chip"} className="shrink-0" onClick={() => setSort(key)}>
            {t(label)}
          </Button>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
        {cats.length > 0 &&
          [{ id: "", name: t("الكل") }, ...cats, ...(hasNoCat ? [{ id: "__none", name: t("بدون قسم") }] : [])].map((c) => (
            <button
              key={c.id || "all"}
              type="button"
              onClick={() => setCat(c.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold ${cat === c.id ? "border-primary bg-primary-fill text-primary-foreground" : "border-border bg-card"}`}
            >
              {c.name}
            </button>
          ))}
        <button
          type="button"
          onClick={() => setCatManager(true)}
          className="shrink-0 rounded-full border border-dashed border-border bg-card px-3 py-1.5 text-xs font-bold text-primary"
        >
          <FolderPlus className="inline size-3.5" /> {t("قسم")}
        </button>
      </div>
      {/* **آخر كارت مش تحت شريط التنقّل** (٢٣ ديسمبر ٢٠٢٦): القايمة كانت بتخلص عند الشريط السفلي،
          فآخر صنف كان بيتقطع وما بيتضغطش. pb-24 مساحة الشريط. */}
      <div className="mt-3 space-y-2 pb-24">
        {windowOf(shown, shownCount).map((p) => {
          const alert = stockAlert(p);
          // سعر الشراء المعروض: كارت الصنف، وإلا آخر فاتورة شراء على الجهاز.
          const cost = shownPurchaseCost(p, invoiceCosts.data);
          return (
            <div
              key={p.id}
              className={`flex items-center gap-1 rounded-xl border border-border bg-card p-3.5 shadow-card ${isStopped(p) ? "opacity-70" : ""}`}
            >
              {picking && (
                <button
                  type="button"
                  aria-label={t("اختار الصنف")}
                  onClick={() => togglePick(p.id)}
                  className={`grid size-6 shrink-0 place-items-center rounded-md border ${selected.includes(p.id) ? "border-primary bg-primary-fill text-primary-foreground" : "border-border"}`}
                >
                  {selected.includes(p.id) ? <Check className="size-4" /> : null}
                </button>
              )}
              {/*
                ٢٦٩ (٢٣ ديسمبر ٢٠٢٦): الاسم كان نص عادي — الصنف في «الأصناف» مش بيفتح حاجة، ونفس
                الصنف في «المخزون» لينك بيفتح «حركة الصنف». الكارت هنا بقى هو اللينك: الاسم والسعر
                والكمية كلهم بيفتحوا حركة الصنف. أزرار الصف (حركة/إيقاف/تعديل/حذف) برّه اللينك،
                فمفيش دوسة على زرار بتطلع من الشاشة (نفس قاعدة المخزون).
              */}
              <Link
                to="/product-movement"
                search={{ id: p.id }}
                className="min-w-0 flex-1"
                aria-label={t("حركة الصنف: {name}", { name: p.name })}
                data-stockfix="b623841e"
              >
                <p className="whitespace-normal break-words leading-tight font-bold">{p.name}</p>
                {/* الشارات تحت الاسم، مش جواه: الاسم الطويل بياخد «…» وبياكل اللي بعده،
                    فالصنف الموقوف كان بيبان من غير العلامة اللي بتقول إنه موقوف. */}
                {((isPendingProduct(p) && !isLocalOnly()) || isStopped(p)) && (
                  <p className="mt-0.5 flex flex-wrap items-center gap-1">
                    {isPendingProduct(p) && !isLocalOnly() && (
                      <span className="inline-block rounded-md bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">{t("بانتظار الإرسال")}</span>
                    )}
                    {isStopped(p) && (
                      <span className="inline-block rounded-md border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive-deep">{t("موقوف — مش بيتباع")}</span>
                    )}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {/* **صفر مش سعر** (٢٣ ديسمبر ٢٠٢٦): «سعر البيع: 0 ج.م» بيتقري «مجاني»، وفيه بانر
                      فوق بيقول إن فيه أصناف من غير تكلفة — فالبرنامج عارف إنه ناقص. */}
                  {t("سعر البيع:")}{" "}
                  {Number(p.sale_price) > 0 ? <Money value={p.sale_price} settings={settings} /> : t("من غير سعر")}
                  {showCost && (
                    <>
                      {"  "}
                      {t("• الشراء:")}{" "}
                      {/* **«من غير سعر» كانت بتتقري «مجاني»** (٢٦ ديسمبر ٢٠٢٦): الصنف اللي جاله
                          فاتورة شراء من غير سعر بيفضل صفر، والكارت يقول «الشراء: من غير سعر» — واللي
                          يقراها يفتكر إنه اتشرا ببلاش. الصح: السعر مش مسجّل.
                          **والسعر بيتقري من آخر فاتورة شراء** (٢٧ ديسمبر ٢٠٢٦): صنف سعره على الكارت
                          صفر وفاتورته فيها سعر، الكارت يعرض سعر الفاتورة ويقول مصدره. */}
                      {cost.value > 0 ? (
                        <>
                          <Money value={cost.value} settings={settings} />
                          {cost.fromInvoices && (
                            <span className="text-xs text-muted-foreground"> {t("(آخر فاتورة شراء)")}</span>
                          )}
                        </>
                      ) : (
                        t("مش مسجّل")
                      )}
                    </>
                  )}
                </p>
                <p className={`text-xs ${alert ? "font-bold text-destructive-deep" : "text-muted-foreground"}`}>
                  
                  {stockText(p, branchView, branchStock)}{alert ? ` — ${stockAlertLabel(alert)}` : ""}
                  {hasUnit2(p) ? ` — ${p.unit2_name}: ${formatQty(Number(p.unit2_factor))} ${unitOf(p)}${p.unit2_price ? ` / ${moneyWithCurrency(Number(p.unit2_price), settings)}` : ""}` : ""}
                </p>
              </Link>
              {!isPendingProduct(p) && (
                <Button asChild variant="ghost" size="icon" aria-label={t("حركة الصنف")}>
                  <Link to="/product-movement" search={{ id: p.id }}><MoveHorizontal className="text-primary" /></Link>
                </Button>
              )}
              {isAdmin && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={isStopped(p) ? t("رجّع الصنف للبيع") : t("إيقاف الصنف")}
                    title={isStopped(p) ? t("رجّع الصنف للبيع") : t("إيقاف الصنف")}
                    onClick={() => void toggleStop(p)}
                  >
                    {isStopped(p) ? <RotateCcw className="text-primary" /> : <Ban className="text-muted-foreground" />}
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={t("تعديل")} onClick={() => openEdit(p)}><Pencil className="text-info" /></Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("حذف {name}", { name: p.name })}
                    title={t("حذف {name}", { name: p.name })}
                    onClick={() => (Number(p.qty) !== 0 ? setStockedDelete(p) : setToDelete(p))}
                  >
                    {/* إجراء تدميري: آخر أيقونة في الصف، وبلون هادي — الأحمر الصارخ كان بيشد
                        الضغط الغلط (٢٣ ديسمبر ٢٠٢٦). التأكيد بيفضل، وبيسمّي الصنف. */}
                    <Trash2 className="text-muted-foreground" />
                  </Button>
                </>
              )}
            </div>
          );
        })}
        {hasMore(shown.length, shownCount) && (
          <div ref={moreRef} className="py-2 text-center text-xs text-muted-foreground" data-testid="products-more">
            {t("معروض {a} من {b} — اسحب لتحميل الباقي", { a: String(Math.min(shownCount, shown.length)), b: String(shown.length) })}
          </div>
        )}
        {list.length === 0 &&
          (notLoaded ? (
            <NotLoadedState what={t("الأصناف")} queryKey={["products"]} />
          ) : presence.downloading ? (
            <ListDownloading what={t("الأصناف")} />
          ) : search.trim() ? (
            <div className="py-6 text-center">
              <p className="text-sm text-muted-foreground">{t("مفيش نتايج للبحث ده")}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                }}
              >
                {t("مسح البحث")}
              </Button>
            </div>
          ) : (
            <EmptyState
              hint={t("الصنف اللي بتكتبه هنا هو اللي هتبيعه في الفواتير.")}
              action={
                <Button className="rounded-xl bg-primary-fill px-4 py-2 text-sm font-bold text-primary-foreground" onClick={() => openNew()}>
                  {t("صنف جديد")}
                </Button>
              }
            >
              {t("مفيش أصناف — ضيف أول صنف")}
            </EmptyState>
          ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        {/*
          ٢٦٦ (٢٣ ديسمبر ٢٠٢٦): النافذة كانت `pb-24` — ٩٦px حشو تحت الفوتر، يعني ~١٠٥px مساحة
          بيضا فاضية تحت أزرار «حفظ/إلغاء» ومفيش حاجة فيها. الحشو ده كان متحطّ كـ«مساحة للشريط
          السفلي»، والشريط مش جوّه النافذة أصلًا (النافذة modal فوق كل حاجة). شيلناه، والنافذة
          بقت تاخد ارتفاع محتواها زي أي نافذة تانية.
          وكمان سطر «تفاصيل أكتر» كان ملزوق في الفوتر وحروفه متقطعة من تحت: زوّدنا له `py-1`
          و`leading-relaxed` (سطر أطول بيشيل الألف واللام الهابطة والخط اللي تحته)، وفصلناه عن
          الأزرار بحشو الفوتر.
        */}
        <DialogContent className="max-h-[90vh] max-w-sm overflow-y-auto pb-6">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{editing ? t("تعديل صنف") : t("صنف جديد")}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-2.5">
            {visibleFields.filter(([key]) => isPrimaryField(key)).map(([key, label, numeric]) => (
              <div key={key} className={key === "name" || key === "code" ? "col-span-2 space-y-1" : "space-y-1"}>
                {/**
                  * **السعر لأي وحدة؟** (٢٩ ديسمبر ٢٠٢٦): الخانة كانت «سعر الشراء» و«سعر البيع» من غير ما
                  * تقول الوحدة، والصنف ممكن يكون وحدته «قطعة» وليه «كرتونة (١٢)». اللي بيشتري بالكرتونة
                  * بيكتب سعرها في الخانة، والتكلفة تبقى ١٢ ضعف — وقيمة المخزون والربح كله يتقلب. السطر
                  * بيقول الوحدة جنب السعر، وبيفضل بيتحدّث مع تغيير الوحدة.
                  */}
                <Label className="text-xs">
                  {t(label)}
                  {(key === "cost_price" || key === "sale_price") && form.unit.trim() ? (
                    <span className="font-normal text-muted-foreground"> {t("لكل {u}", { u: form.unit.trim() })}</span>
                  ) : null}
                </Label>
                {key === "code" ? (
                  <div className="flex gap-2">
                    <Input
                      className="flex-1"
                      inputMode="text"
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t("مسح الباركود بالكاميرا")}
                      onClick={() => setFormScanning(true)}
                    >
                      <ScanLine className="size-5" />
                    </Button>
                  </div>
                ) : key === "qty" && editing ? (
                  // الرصيد ما بيتكتبش من هنا: بيتغيّر بجرد مسجّل (سطر في سجل الحركات) أو بفاتورة.
                  <div className="space-y-1">
                    <Input inputMode="decimal" value={form[key]} readOnly disabled className="bg-muted" />
                    <Link to="/inventory" className="block text-xs font-bold text-primary underline underline-offset-4">
                      {t("الرصيد بيتغيّر من الجرد — اضغط تعديل الرصيد")}
                    </Link>
                  </div>
                ) : (
                  <Input aria-label={t(label)} inputMode={numeric ? "decimal" : "text"} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            className="mt-1 w-full py-1 text-start text-xs font-bold leading-relaxed text-primary underline underline-offset-2"
            onClick={() => setMore((v) => !v)}
          >
            {more ? t("إخفاء التفاصيل") : t("تفاصيل أكتر (الكود، سعر الشراء، حد الطلب، وحدة القياس، القسم)")}
          </button>
          {more && (
          <div className="grid grid-cols-2 gap-2.5">
            {visibleFields.filter(([key]) => !isPrimaryField(key)).map(([key, label, numeric]) => (
              <div key={key} className={key === "code" || key === "unit2_name" ? "col-span-2 space-y-1" : "space-y-1"}>
                <Label className="text-xs">
                  {t(label)}
                  {key === "qty" && !editing && (
                    <span className="ms-1 font-normal text-muted-foreground">({t("بتتسجل كرصيد افتتاحي بحركة في السجل")})</span>
                  )}
                  {key === "code" && <span className="ms-1 font-normal text-muted-foreground">({t("تلقائي — تقدر تغيّره")})</span>}
                </Label>
                {key === "code" ? (
                  <div className="flex gap-2">
                    <Input className="flex-1" aria-label={t(label)} inputMode="text" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                    <Button type="button" variant="outline" size="icon" aria-label={t("مسح الباركود بالكاميرا")} onClick={() => setFormScanning(true)}>
                      <ScanLine className="size-5" />
                    </Button>
                  </div>
                ) : (
                  <Input aria-label={t(label)} inputMode={numeric ? "decimal" : "text"} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                )}
              </div>
            ))}
          </div>
          )}
          {more && (() => {
            // اللي هيتسجل بالكلام قبل الحفظ: المعامل، تحذير لو الوحدة التانية أصغر، والرصيد بوحدتها.
            const preview = { baseUnit: form.unit, secondName: form.unit2_name, factor: parseNumber(form.unit2_factor) };
            const line = unitPreviewText(preview);
            const warn = unitPreviewWarning(preview.factor);
            const stock = stockInSecondUnitText({ ...preview, qty: parseNumber(form.qty) });
            if (!line && !warn && !stock) return null;
            return (
              <div className="mt-2.5 space-y-1 rounded-lg border border-border bg-muted/40 p-2.5">
                {line && <p className="text-xs font-bold">{line}</p>}
                {stock && <p className="text-xs text-muted-foreground">{stock}</p>}
                {warn && <p className="text-xs font-bold text-warning-deep">{warn}</p>}
              </div>
            );
          })()}
          {more && (
          <div className="mt-2.5 space-y-1">
            <Label className="text-xs">{t("القسم")}</Label>
            <div className="flex gap-2">
              <select
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
              >
                <option value="">{t("بدون قسم")}</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <Button type="button" variant="outline" size="sm" onClick={() => setCatManager(true)}>
                <FolderPlus className="size-4" /> {t("قسم جديد")}
              </Button>
            </div>
          </div>
          )}
          {/* The save button rides at the bottom of the dialog: a folded form opens, and the button
              is on screen without scrolling - and it is never hidden behind the bottom bar. */}
          <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 gap-2 border-t border-border bg-card px-6 py-3 sm:justify-start">
            <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {picking && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card p-3 shadow-card">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold">{t("مختار: {n}", { n: String(selected.length) })}</span>
            <Button className="ms-auto" size="sm" disabled={!selected.length} onClick={() => setBulkOpen(true)}>{t("حط قسم")}</Button>
            <Button size="sm" variant="outline" onClick={() => { setPicking(false); setSelected([]); }}>{t("إلغاء")}</Button>
          </div>
        </div>
      )}

      <Dialog open={catManager} onOpenChange={setCatManager}>
        <DialogContent className="max-h-[85vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("الأقسام")}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            {cats.map((c) => (
              <div key={c.id} className="flex items-center gap-1.5">
                <Input value={renaming[c.id] ?? c.name} onChange={(e) => setRenaming({ ...renaming, [c.id]: e.target.value })} />
                <Button size="icon" variant="ghost" aria-label={t("حفظ الاسم")} onClick={() => renameCat(c)}><Check className="text-success" /></Button>
                <Button size="icon" variant="ghost" aria-label={t("حذف القسم")} onClick={() => removeCat(c)}><Trash2 className="text-destructive-deep" /></Button>
              </div>
            ))}
            {cats.length === 0 && <p className="text-sm text-muted-foreground">{t("مفيش أقسام لسه")}</p>}
          </div>
          <div className="mt-2 flex gap-2">
            <Input value={catName} onChange={(e) => setCatName(e.target.value)} placeholder={t("اسم قسم جديد")} />
            <Button onClick={addCat} disabled={!catName.trim()}>{t("إضافة")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("حط قسم لـ {n} صنف", { n: String(selected.length) })}</DialogTitle></DialogHeader>
          <div className="grid gap-1.5">
            {cats.map((c) => (
              <Button key={c.id} variant="outline" onClick={() => assignBulk(c.id)}>{c.name}</Button>
            ))}
            <Button variant="outline" onClick={() => assignBulk(null)}>{t("بدون قسم")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف الصنف")} description={t("حذف \"{v0}\"؟", { v0: toDelete?.name ?? "" })} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
      {/* الكمية والقيمة بالاسم والرقم، وقرارين: وقّف الصنف (يفضل في الأصناف والفواتير القديمة) أو
          صفّر الكمية الأول. مفيش زرار «حذف» هنا لأن السيرفر بيرفضه. */}
      <Dialog open={!!stockedDelete} onOpenChange={(o) => !o && setStockedDelete(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("الصنف ده فيه بضاعة — مش هينفع يتحذف")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("\"{v0}\" فيه {qty} {unit} بقيمة {value}. لو حذفته الكمية كانت هتتشال من المخزون ومن قيمة المخزون.", {
              v0: stockedDelete?.name ?? "",
              qty: formatQty(Number(stockedDelete?.qty ?? 0)),
              unit: stockedDelete?.unit ?? "",
              value: moneyWithCurrency(round2(Number(stockedDelete?.qty ?? 0) * (stockedDelete ? shownPurchaseCost(stockedDelete, invoiceCosts.data).value : 0)), settings),
            })}
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setStockedDelete(null)}>{t("تمام")}</Button>
            <Button
              onClick={() => {
                const p = stockedDelete;
                setStockedDelete(null);
                if (p) void toggleStop(p);
              }}
            >
              {t("وقّف الصنف بدل الحذف")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {scanning && <BarcodeScanner onScan={handleScan} onClose={() => setScanning(false)} />}
      {formScanning && (
        <BarcodeScanner
          onScan={(code) => {
            const read = code.trim();
            setFormScanning(false);
            setForm((f) => ({ ...f, code: read }));
            // Not a refusal: the same barcode on two items is a mistake worth saying out loud, and
            // the person may be editing the very item that already has it.
            const other = products.find(
              (p) => (p.code ?? "").trim().toLowerCase() === read.toLowerCase() && p.id !== editing?.id,
            );
            if (read && other) toast(t("الباركود ده مستخدم في صنف تاني: {v0}", { v0: other.name }));
          }}
          onClose={() => setFormScanning(false)}
        />
      )}
    </div>
  );
}
