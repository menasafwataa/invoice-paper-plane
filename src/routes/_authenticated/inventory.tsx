import { NotLoadedState } from "@/components/app/NotLoadedState";
import { PermissionGate } from "@/components/app/NotAllowed";
import { Money } from "@/components/app/Money";
import { ExportXlsx } from "@/components/app/ExportXlsx";
import type { ReactNode } from "react";
import type { AppSettings } from "@/lib/types";
import { cairoDay } from "@/lib/cairo-time";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { memo, useCallback, useMemo, useRef, useState, useEffect } from "react";
import { AlertTriangle, FileDown, MessageCircle, Printer } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { productsQuery, settingsQuery, teamQuery } from "@/lib/data";
import { useWarehousesWithPending } from "@/lib/pending";
import { settleStocktake } from "@/lib/stock-count";
import { zeroCountQuestion, zeroCountWarnings } from "@/lib/count-zero-guard";
import { rememberLocalProductQtys } from "@/lib/local-products";
import { applyCountedQuantities } from "@/lib/count-apply";
import { qtyText } from "@/lib/stocktake";
import { rememberCountsStrict } from "@/lib/stock-count-times";
import { withDeadline } from "@/lib/offline-errors";
import { storedUserId } from "@/lib/auth-session";
import { clearStocktakeDraft, readStocktakeDraft, saveStocktakeDraft } from "@/lib/stocktake-draft";
import { currentUserId } from "@/lib/session";
import { settleAppliedWrites, writeOrQueueAll } from "@/lib/write-queue";
import {
  moneyWithCurrency,
  currencyOf,
  formatQty,
  formatDate,
  formatTime,
  round2,
  arabicCount,
} from "@/lib/format";
import { inventoryHtml, inventoryPagesHtml, notesText, openWhatsapp, sharePdf } from "@/lib/share";
import { printDoc, printDocPages } from "@/lib/print-doc";
import { getPaper } from "@/lib/print-settings";
import { toast } from "sonner";
import { BranchChoiceChips, BranchLine } from "@/components/app/BranchScope";
import { useBranchView } from "@/lib/branch-view";
import { inventoryValue, useInventoryRows } from "@/lib/inventory-source";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { narrowed, viewForChoice, type BranchChoice } from "@/lib/branch-scope";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { parseNumber } from "@/lib/format";
import { formatStockQty, isLowStock, type Product } from "@/lib/types";
import {
  isNegativeStock,
  stockAlertLabel,
  stockAlertSentence,
  stockAlertTotal,
} from "@/lib/stock-alert";
import { NumberField } from "@/components/app/NumberField";
import { SearchBox } from "@/components/app/SearchBox";
import {
  baseToTyped,
  countBase,
  countLine,
  countServerBase,
  keptOnly,
  stocktakeSummary,
  stocktakeValue,
  stocktakeZeroes,
  typedToBase,
  type CountUnit,
} from "@/lib/stocktake";
import {
  flushStocktakeTrace,
  readStocktakeTrace,
  traceStocktake,
  traceStocktakeSoon,
} from "@/lib/stocktake-trace";
import { readSavedListLoose } from "@/lib/offline-cache";
import { readWrites } from "@/lib/write-queue";
import type { Invoice } from "@/lib/types";
import {
  movementsAfter,
  movementsSentence,
  readStocktakeHistory,
  recordCountedStocktake,
  restoreButtonText,
  restorePlan,
  restoreSummary,
  seedFromTrace,
  writeStocktakeHistory,
  type StocktakeRecord,
  missingStocktakes,
  seedFromQueue,
} from "@/lib/stocktake-history";
import { noteScreenCost } from "@/lib/screen-cost";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { readSavedEntryNamed } from "@/lib/offline-cache";
import { hasUnit2 } from "@/lib/types";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";
import { isLocalOnly } from "@/lib/local-only";

type StockSort = "newest" | "name" | "qtyAsc" | "qtyDesc";
// الأحدث فوق (P55): آخر صنف اتضاف (أو آخر جرد اتسجل) هو أول واحد في القايمة.
const SORTS: Array<[StockSort, string]> = [
  ["newest", "الأحدث"],
  ["name", "أبجدي"],
  ["qtyAsc", "الكمية الأصغر"],
  ["qtyDesc", "الكمية الأكبر"],
];

export const Route = createFileRoute("/_authenticated/inventory")({
  // The router turns ?low=1 into the number 1, so accept the number as well as the string.
  validateSearch: (s: Record<string, unknown>): { low?: boolean | undefined } => ({
    low: s["low"] === true || s["low"] === 1 || s["low"] === "1" || s["low"] === "true",
  }),
  head: () => ({
    meta: [
      { title: "المخزون — المندوب" },
      { name: "description", content: "كميات الأصناف وقيمة المخزون والأصناف التي وصلت حد الطلب." },
      { property: "og:title", content: "المخزون — المندوب" },
      { property: "og:description", content: "كميات الأصناف وقيمة المخزون." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
      qc.ensureQueryData(teamQuery()).catch(() => null),
    ]),
  // بوابة الصلاحية: «المخزون» مفتاح في شاشة الصلاحيات.
  component: () => (
    <PermissionGate permission="stock">
      <Inventory />
    </PermissionGate>
  ),
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * المخزون: صلاحية «المخزون».
 */
function Inventory() {
  const denied = useDenied("stock", "المخزون");
  if (denied) return denied;
  return <InventoryBody />;
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;

function InventoryBody() {
  const branchView = useBranchView();
  // The active branch by default, or another one, or all of them. The stock figure here is a number
  // about shelves, and shelves belong to a branch: the whole company's quantity shown under one
  // branch's name is the worst thing this screen can do.
  const [branchChoice, setBranchChoice] = useState<BranchChoice>("active");
  const shownView = viewForChoice(branchView, branchChoice);
  /**
   * **القايمة والعدّادات من مصدر واحد** (٢٦ ديسمبر ٢٠٢٦، بند ٢٧): `useInventoryRows` بتبني نفس
   * القايمة اللي الرئيسية بتقراها (الأصناف + الجرد اللي لسه على الجهاز + أرصدة الفرع المختار)،
   * والعدّادات كلها بتتحسب منها — فمستحيل الشاشتين يقولوا رقمين.
   */
  const {
    products,
    stored,
    rows: shownProducts,
    counts: stockCounts,
    productsMissing,
    stockUnknown,
  } = useInventoryRows(shownView);
  /**
   * **الرصيد المخزّن بلا الجردة اللي على الجهاز** (٣٠ ديسمبر ٢٠٢٦): ده الأساس اللي بيتكتب في أمر
   * الجرد، لأن السيرفر بيطبّق فرق على رصيده هو. رقم الشاشة (اللي فيه الجردة المعلّقة) بيفضل في سطر
   * الحركة اللي بيشرح للمستخدم اللي شافه.
   */
  const storedQtyOnly = useMemo(
    () => new Map(stored.map((p) => [p.id, Number(p.qty)] as const)),
    [stored],
  );
  /**
   * مخزن الجرد. شركة عندها مخزن واحد: الجرد فيه، والفرق بيتحمّل عليه — زي ما كان. أكثر من مخزن:
   * الشاشة بتعدّ كمية الشركة كلها (والجرد بيسجّل كمية الشركة)، فالفرق **ما يتحمّلش على مخزن
   * بعينه** — بيروح دلو «من غير مخزن» ويظهر `unplaced`، بدل ما يتحمّل على الرئيسي ويبقى رقم فرع
   * حد غلط.
   */
  const warehouses = useWarehousesWithPending();
  const countWarehouse = warehouses.length === 1 ? warehouses[0]!.id : null;
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const qc = useQueryClient();
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  // **البحث بيتأخر ٢٥٠ مللي** (٢٢ ديسمبر ٢٠٢٦، مينا: القايمة بتتجمد وهو بيكتب «بداي»). كل حرف كان
  // بيفلتر ٣٩٠ صنف ويرسمهم من الأول. الخانة بتتكتب فورًا، والفلترة بتتنفّذ بعد ما يبطّل كتابة.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  const [sort, setSort] = useState<StockSort>("newest");
  const [visible, setVisible] = useState(LIST_PAGE);
  const { low: lowParam } = Route.useSearch();
  // Arriving from the «أصناف منخفضة» tile: show only what reached its order limit.
  const [lowOnly, setLowOnly] = useState(!!lowParam);
  const [stocktake, setStocktake] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // الوحدة اللي بيعد بيها كل صنف. الرقم المخزّن في `counts` دايماً بالوحدة الأساسية، والتحويل
  // بيحصل لحظة الكتابة — فالحفظ والطابور ما اتغيروش.
  const [units, setUnits] = useState<Record<string, CountUnit>>({});
  // The quantity each item had on the screen when its count was first typed: the count is applied as
  // a difference against it, so a sale that lands before the count reaches the server is kept.
  const [bases, setBases] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const countIds = useRef<Map<string, string>>(new Map());
  // مسودة الجرد بتترجع لما الشاشة تفتح تاني: اللي كتبه ما يضيعش لو خرج يجيب حاجة ورجع.
  const [draftUser, setDraftUser] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void currentUserId().then((id) => {
      if (!alive || !id) return;
      setDraftUser(id);
      const d = readStocktakeDraft(id);
      if (d && Object.keys(d.counts).length > 0) {
        setCounts(d.counts);
        setBases(d.bases);
        setUnits(d.units ?? {});
        setStocktake(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!draftUser || !stocktake) return;
    // **الكتابة مؤجّلة** (٢١ ديسمبر ٢٠٢٦): كانت بتتكتب مع كل خانة جرد، ومع ٥٠٠ صنف ده `JSON.stringify`
    // كبير + كتابة متزامنة على كل ضغطة. الكتابة بتحصل بعد هدوء قصير، وبتتكتب فورًا عند الاعتماد.
    const t = setTimeout(() => saveStocktakeDraft(draftUser, counts, bases, units), 800);
    return () => clearTimeout(t);
  }, [draftUser, stocktake, counts, bases, units]);
  useEffect(() => {
    if (!stocktake) return;
    if (narrowed(shownView)) setBranchChoice("all");
  }, [stocktake, shownView.filtering, shownView.scoped, shownView.branchId]);
  /** الرصيد المخزّن لكل صنف — المقارنة عليه، مش على الصف المعروض (٢٤ ديسمبر ٢٠٢٦، ٣٤٤). */
  const storedQty = useMemo(
    () => new Map(products.map((p) => [p.id, Number(p.qty)] as const)),
    [products],
  );
  /**
   * **رقم الشاشة لكل صنف** (٢٩ ديسمبر ٢٠٢٦): الجرد بيتقاس عليه، مش على المخزّن — الشرح في
   * `countBase` في `stocktake.ts`.
   */
  const shownQty = useMemo(
    () => new Map(shownProducts.map((p) => [p.id, Number(p.qty)] as const)),
    [shownProducts],
  );
  /** الأصناف اللي رقمها اتغيّر عن المخزّن: هي بس اللي بتتكتب في الجردة. */
  const changes = useMemo(
    () =>
      products.filter(
        (p) =>
          counts[p.id] !== undefined &&
          Math.abs(Number(counts[p.id]) - (storedQty.get(p.id) ?? Number(p.qty))) > 0.0001,
      ),
    [products, counts, storedQty],
  );

  /**
   * **صفر على صنف كان فيه رصيد: سؤال واحد قبل الكتابة** (٢٧ ديسمبر ٢٠٢٦، مقيس من دامب مينا:
   * ٣ أصناف رجعت لصفر باعتماد تاني، منهم اتنين في نفس الملّي‑ثانية). السؤال بيظهر **بس** في
   * الحالة دي — الاعتماد العادي يفضل دوسة واحدة.
   */
  const applyStocktake = async () => {
    const pending = zeroCountWarnings(
      changes.map((p) => ({ id: p.id, name: String(p.name), qty: Number(counts[p.id]) })),
      storedQty,
    );
    if (pending.length > 0) {
      const ok = typeof window === "undefined" ? true : window.confirm(zeroCountQuestion(pending));
      traceStocktake(
        "counts",
        t("صفر على {n} صنف كان فيهم رصيد — {state}", {
          n: String(pending.length),
          state: ok ? t("اتأكد") : t("اتلغى"),
        }),
      );
      if (!ok) return;
    }
    await applyStocktakeNow();
  };

  const applyStocktakeNow = async () => {
    flushStocktakeTrace();
    if (draftUser) saveStocktakeDraft(draftUser, counts, bases, units);
    /**
     * **المقارنة على الرقم اللي على الشاشة** (٢٣ ديسمبر ٢٠٢٦، ٣١٨): كانت بتتقارن بالرقم المشتق من
     * المستندات، فالعدّ اللي بيساوي اللي شايفه المستخدم كان يطلع «صفر فروق» — والزرار يقفل الشاشة
     * في صمت ويبان بايظ. المقارنة بقت على الصف المعروض (`shownProducts`)، والرسالة بتقول الحقيقة.
     */
    /**
     * **المقارنة على الرصيد المخزّن، مش على الصف المعروض** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): `shownProducts`
     * بتحطّ العدّ فوق الرصيد (`counted`)، فالعدّ بيبقى دايمًا «مطابق للنظام» — جرد ١٨ على صنف ٢٠
     * قال «مفيش فروق» وقفل الشاشة. المقارنة بقت على `products` (الرصيد المخزّن).
     */

    /**
     * **«مفيش فروق» ما يعنيش «مفيش جردة»** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): المراجع عدّ ١٦ على صنف ١٨ واعتمد،
     * وما اتكتبش ولا صف — لا في الجردات ولا في الطابور — والرسالة قالت «مطابق». العدّ نفسه مستند:
     * بيتسجّل في السجل والجردات حتى لو الفرق صفر، والرسالة بتقول الرقمين بدل كلمة مطمّنة.
     */
    if (changes.length === 0) {
      const countedIds = Object.keys(counts).filter((id) => counts[id] !== undefined);
      traceStocktake(
        "counts",
        `مفيش فروق · معدود ${countedIds.length} · ${countedIds
          .slice(0, 3)
          .map((id) => `${id}: ${Number(counts[id])}`)
          .join(" · ")}`,
      );
      toast.success(
        countedIds.length === 0
          ? t("مفيش كمية متعدّدة — اكتب العدّ الأول")
          : t("العدّ مطابق للنظام — مفيش فروق ({n} صنف)", { n: String(countedIds.length) }),
      );
      setStocktake(false);
      if (draftUser) clearStocktakeDraft(draftUser);
      countIds.current = new Map();
      return;
    }
    if (changes.some((p) => !(Number(counts[p.id]) >= 0))) {
      toast.error(t("في كمية بالسالب في الجرد — صحّحها الأول"));
      return;
    }
    traceStocktake(
      "counts",
      `مدخلات ${Object.keys(counts).length} · تغييرات ${changes.length} · ${changes
        .slice(0, 3)
        .map((p) => `${p.name}: ${Number(p.qty)}→${counts[p.id]}`)
        .join(" · ")}`,
    );
    /**
     * **مفيش عدّ بلا مالك** (٢٦ ديسمبر ٢٠٢٦، vc386): وقت العدّ بيتخزن بمفتاح المستخدم
     * (`stock-count-at:v1:<user>`). لو المستخدم مش معروف، الكمية هتتحفظ والوقت لأ — وبعد الريلود
     * الصنف يقع في مسار «مفيش عدّ» والرصيد يرجع للقديم. فالحفظ يرفض بصوت عالي بدل ما يعدّي نص عدّ.
     */
    const countUser = storedUserId();
    if (!countUser) {
      traceStocktake("counts", "مفيش مستخدم على الجهاز — الجرد مرفوض");
      toast.error(
        t("مش قادر أعرّف المستخدم على الجهاز — الجرد مش هيتحفظ. اقفل البرنامج وافتحه تاني وجرّب."),
      );
      return;
    }
    setSaving(true);
    // The counted number shows at once: a stocktake is done in a shop, and the shop is where the
    // signal is missing. It goes to the queue when it cannot reach the server, never back at him.
    const before = new Map(changes.map((p) => [p.id, Number(p.qty)] as const));
    qc.setQueryData<Product[]>(productsQuery().queryKey, (old) =>
      old ? old.map((p) => (counts[p.id] !== undefined ? { ...p, qty: counts[p.id]! } : p)) : old,
    );
    const failedIds = new Set<string>();
    let queued = 0;
    try {
      /**
       * **معرّف ثابت للجردة ولحركتها** (٢٧ ديسمبر ٢٠٢٦): صف الجردة كان معرّفه ثابت لكل صنف
       * (`countIds.current`)، وصف الحركة كان بياخد `newId()` كل دوسة — فإعادة الاعتماد (دوسة
       * تانية، أو إعادة بعد فشل جزئي) كانت بتكتب **حركة تانية** لنفس العدّ. دلوقتي الاتنين من نفس
       * المعرّف الثابت، فالدوسة التانية بتتعرّف على الصف الموجود ومش بتكتبه تاني.
       */
      const stableIds = new Map(
        changes.map((p) => [p.id, countIds.current.get(p.id) ?? newId()] as const),
      );
      const batch = changes.map((p) => {
        const stableId = stableIds.get(p.id)!;
        countIds.current.set(p.id, stableId);
        traceStocktake("write", `${p.name} · مطلوب ${counts[p.id] ?? 0} · النظام ${Number(p.qty)}`);
        /**
         * **رجوع لسلوك ٢٢٤** (٢٢ ديسمبر ٢٠٢٦): محاولة «الجرد رقم مطلق» اللي في ٢٢٥ كانت غلط —
         * `base = qty` بيخلّي المعادلة على السيرفر (`qty + (now − base)`) ترجّع رقم السيرفر نفسه،
         * فالكمية المعدودة ما كانتش هتتطبق خالص. الإصلاح الصح إن السيرفر يقرا الكمية بنفسه، وده
         * شغل ٢٢٧. لحد ساعتها السلوك زي ٢٢٤ بالحرف.
         */
        /**
         * **`base` هنا = الرصيد المخزّن بالحرف، مش رقم الشاشة** (٣٠ ديسمبر ٢٠٢٦): السيرفر بيطبّق
         * الجرد **كفرق**: `v_target = p_qty + (v_now − p_base)` (`apply_stock_count.sql:80`)، و`v_now`
         * هو `products.qty`. فلو `p_base` اتبعت رقم تاني — رقم فرع (شاشة مندوب في شركة بفروع)، أو
         * رقم المستندات — السيرفر بيكتب كمية غلط: شاشة ١٠ ومخزّن ٣ وعدّ ١٢ ⇒ ١٢ + (٣ − ١٠) = **٥**.
         * رقم الشاشة مكانه سطر الحركة (`qty_before` تحت)، مش الأمر اللي بيكتب الرصيد.
         */
        return {
          op: "stock_count" as const,
          clientId: stableId,
          args: {
            id: p.id,
            qty: counts[p.id] ?? 0,
            // المخزّن مش رقم الشاشة: السيرفر بيطبّق `v_target = p_qty + (v_now − p_base)` على رصيده.
            base: countServerBase(storedQtyOnly.get(p.id), Number(p.qty)),
            warehouseId: countWarehouse,
          },
        };
      });
      try {
        /**
         * **الكتابة على الجهاز ليها سقف كمان** (٢٢ ديسمبر ٢٠٢٦): مينا شاف «جارٍ الحفظ...» واقف على
         * شاشة مفيهاش فروق أصلًا — يعني الحفظ كان مستني كتابة على التخزين ما رجعتش. السقف هنا مش
         * لرفض الحفظ: اللي اتكتب بيتكتب، واللي ما خلصش بيتقال للمستخدم صريح بدل زرار واقف للأبد.
         */
        /**
         * **الجرد كتابة مستقلة** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): الجردة كانت بتتحفظ كـ`stock_count` بس، ولو
         * الصنف في طابور الكتابة الصف بيتدمج/يضيع، والسجل يفضل فاضي والافتتاحي يتلفّق. بقى معاها
         * **سطر حركة «جرد» مستقل** لكل صنف — بيفضل في السجل حتى لو الأمر الأساسي اتعالج بطريقة تانية.
         */
        const logRows = changes.map((p) => {
          const before = countBase({
            drafted: bases[p.id],
            shown: shownQty.get(p.id),
            stored: Number(p.qty),
          });
          const after = Number(counts[p.id]) || 0;
          return {
            op: "stock_movement" as const,
            // نفس المعرّف الثابت بتاع صف الجردة، ببادئة تميّزه: إعادة الاعتماد ما بتكتبش حركة تانية.
            clientId: `log-${stableIds.get(p.id)}`,
            args: {
              product_id: p.id,
              warehouse_id: countWarehouse,
              qty_before: before,
              qty_after: after,
              delta: Math.round((after - before) * 1000) / 1000,
              kind: "count" as const,
              note: null,
              reference: null,
            },
          };
        });
        const done = await withDeadline(writeOrQueueAll([...batch, ...logRows]), 8_000).catch(
          () => null,
        );
        if (done) queued += done.queued;
        else for (const p of changes) failedIds.add(p.id);
      } catch {
        for (const p of changes) failedIds.add(p.id);
      }
      const uid = countUser;
      const applied = (await withDeadline(
        applyCountedQuantities(
          uid ?? "",
          new Map(changes.map((p) => [p.id, Number(counts[p.id])] as const)),
          new Map(changes.map((p) => [p.id, String(p.name)] as const)),
        ),
        8_000,
      ).catch(() => null)) ?? {
        saved: [],
        failed: changes.map((p) => ({
          id: p.id,
          name: String(p.name),
          reason: "timeout" as const,
        })),
        timedOut: true,
      };
      for (const bad of applied.failed) failedIds.add(bad.id);
      if (applied.failed.length > 0) {
        const names = applied.failed.map((f) => f.name);
        const why = applied.timedOut
          ? "الحفظ خد وقت أطول من المسموح"
          : applied.failed.some((f) => f.reason === "missing")
            ? "الصنف مش في قائمة الجهاز"
            : "الكمية مرفوضة";
        traceStocktake("after", `فشل ${names.length}: ${names.slice(0, 5).join(" · ")} — ${why}`);
        toast.error(
          t("تعذر تحديث {n} صنف: {names} — {why}", {
            n: String(names.length),
            names: names.slice(0, 3).join(" · "),
            why,
          }),
        );
      }
      /**
       * **العدّ ما يبقاش قاعدة إلا لو اتسجل فعلًا** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): كان بيتسجل لكل الأصناف
       * حتى اللي فشلت، فالرصيد المعروض يبقى رقم العدّ (١٨) بينما مفيش حاجة اتكتبت — وشاشة تقول
       * «اتلغى الجرد ومفيش حاجة اتسجلت» والرصيد لسه ١٨.
       */
      const savedIds = new Set(
        (applied.saved ?? [])
          .map((x) => (typeof x === "string" ? x : ((x as { id?: string })?.id ?? "")))
          .filter(Boolean),
      );
      /**
       * **وقت العدّ يتسجل مع الحفظ، ويتأكد إنه اتسجل** (٢٦ ديسمبر ٢٠٢٦، vc386).
       *
       * كان: `if (uid && savedIds.size > 0) rememberCounts(...)` — لو `uid` فاضي أو التخزين رفض،
       * الكمية بتتحفظ ووقت العدّ ما بيتسجلش، فبعد الريلود الصنف يقع في مسار «مفيش عدّ» في
       * `applySavedStockAfterCounts` والحركة تتحسب كلها تاني (شكوى «رجع على الجرد القديم»).
       * دلوقتي: القراءة بعد الكتابة، واللي ما اتسجلش بيتقال للمستخدم بالاسم.
       */
      /**
       * **الجردة اللي اتطبّقت على الجهاز بتتعلّم `applied` مرة واحدة** (٢٧ ديسمبر ٢٠٢٦).
       *
       * `applyCountedQuantities` كتبت الكمية على مخزن الجهاز خلاص، فصف الجردة وصف حركته بقوا
       * متطبّقين: الشاشات بتحسبهم، وما ينفعش يتبعتوا لو الشركة بقى فيها مندوب تاني (`clearLocalFlags`)
       * — ساعتها الحركة تتكرر والرصيد يتضاعف. وبيبقوا كمان قابلين للتنضيف من الطابور.
       */
      const settledIds = changes
        .filter((p) => savedIds.has(p.id))
        .flatMap((p) => {
          const id = stableIds.get(p.id);
          return id ? [id, `log-${id}`] : [];
        });
      if (settledIds.length > 0) settleAppliedWrites(countUser, settledIds);
      const countedSavedIds = changes.filter((p) => savedIds.has(p.id)).map((p) => p.id);
      const countTimesMissed = countedSavedIds.length
        ? rememberCountsStrict(uid, countedSavedIds)
        : [];
      if (countTimesMissed.length > 0) {
        for (const id of countTimesMissed) failedIds.add(id);
        traceStocktake("after", `وقت العدّ ما اتسجلش لـ${countTimesMissed.length} صنف`);
        toast.error(
          t(
            "العدّ اتحفظ بس وقته ما اتسجلش لـ{n} صنف — الرصيد ممكن يرجع للقديم بعد الريلود. اضغط اعتماد الجرد تاني.",
            {
              n: String(countTimesMissed.length),
            },
          ),
        );
      }
      const written = applied.saved.length;
      const after = await withDeadline(
        readSavedEntryNamed<Product[]>(uid ?? "", "products").catch(() => undefined),
        3_000,
      ).catch(() => undefined);
      const afterRows = Array.isArray(after?.data) ? after!.data : [];
      // **ممنوع `NaN` في السجل** (٢١ ديسمبر ٢٠٢٦): لو القراءة الراجعة ناقصة، السطر بيقول «—» مش
      // `NaN` — الرقم اللي بيقراه مينا في السجل لازم يكون رقم أو شرطة.
      traceStocktake(
        "after",
        `اتكتب ${written ?? "فشل"} · ${changes
          .slice(0, 3)
          .map((p) => `${p.name}: ${qtyText(afterRows.find((x) => x.id === p.id)?.qty)}`)
          .join(" · ")}`,
      );
    } finally {
      setSaving(false);
    }
    // **اللي ما اتسجلش بيرجع لرقمه ويفضل على الشاشة**: قبل كده كل الكميات كانت بتتمسح، فصنف واحد
    // رفضه السيرفر كان بيخلّي الجرد كله يتكتب تاني من الأول (١٩ ديسمبر ٢٠٢٦).
    if (failedIds.size > 0) {
      qc.setQueryData<Product[]>(productsQuery().queryKey, (old) =>
        old
          ? old.map((p) =>
              failedIds.has(p.id) ? { ...p, qty: before.get(p.id) ?? Number(p.qty) } : p,
            )
          : old,
      );
    }
    // Online: refetch. Offline: write the list to the device - invalidating there left the products
    // screen on the quantity from before the count while the stock screen already showed the new one.
    await withDeadline(settleStocktake(qc, await currentUserId()), 4_000).catch(() => undefined);
    /**
     * **الجردة بتتسجل مهما حصل** (٢١ ديسمبر ٢٠٢٦، مينا): التسجيل كان بعد `return` بتاع الفشل، فأي صنف
     * ما اتكتبش كان بيمنع تسجيل الجردة كلها — يعني جردة كاملة تضيع من السجل. الكميات كلها في الطابور
     * أصلاً، فالسجل بيتكتب هنا لكل الأصناف، والفاشل بيتعلّم.
     */
    recordCountedStocktake(
      changes.map((p) => ({
        id: p.id,
        name: String(p.name),
        qty: Number(counts[p.id] ?? 0),
        systemQty: Number(p.qty),
      })),
      failedIds,
    );
    if (failedIds.size > 0) {
      // اللي فشل بس هو اللي بيفضل معدود؛ الباقي اتسجل وبيتمسح.
      setCounts((c) => keptOnly(c, failedIds));
      setBases((b) => keptOnly(b, failedIds));
      setUnits((u) => keptOnly(u, failedIds));
      setStocktake(true);
      toast.error(
        t("تعذر تحديث {n} — الكميات لسه على الشاشة، اعتمد تاني", {
          n: arabicCount(failedIds.size, "صنف", "صنفين", "أصناف"),
        }),
      );
      return;
    }
    setCounts({});
    setBases({});
    setUnits({});
    setStocktake(false);
    if (draftUser) clearStocktakeDraft(draftUser);
    countIds.current = new Map();
    if (queued)
      toast.success(
        t("اتحفظ الجرد على الجهاز ({n}) وبيتحدّث لوحده", {
          n: arabicCount(changes.length, "صنف", "صنفين", "أصناف"),
        }),
      );
    else
      toast.success(
        t("تم اعتماد الجرد ({n})", { n: arabicCount(changes.length, "صنف", "صنفين", "أصناف") }),
      );
  };
  const s = search.trim().toLowerCase();
  // البحث بالعربي بيتوحّد زي شاشة الأصناف: «شاى» بيلاقي «شاي»، «باميه» بيلاقي «بامية».
  const ns = normalizeArabicName(s);
  /**
   * A count is written as the item's company quantity, so it is only taken with the whole company on
   * screen. In a branch view it switches the screen to «كل الفروع» and says why, instead of letting a
   * count of one branch's shelf overwrite the company's total.
   */
  const startOrApplyStocktake = () => {
    // الأرصدة نفسها مش على الجهاز: جرد على أرقام صفر = فروق مخترعة بتتحمّل على المخزن.
    if (stockUnknown) {
      toast.error(t("أرصدة الفروع لسه ما نزلتش على الجهاز — الجرد محتاج الأرقام الحقيقية."));
      return;
    }
    if (stocktake) return void applyStocktake();
    if (narrowed(shownView)) {
      setBranchChoice("all");
      toast.info(t("الجرد بيسجّل كمية الشركة كلها، فالشاشة بقت على كل الفروع."));
      return;
    }
    // الفرق مش هيتحمّل على مخزن بعينه: بيتحفظ «من غير مخزن» ويظهر جنب رقم الفرع.
    if (!countWarehouse && warehouses.length > 1) {
      toast.info(
        t("الجرد على مستوى الشركة — الفرق بيتحفظ «من غير مخزن» ومش بيتحمّل على مخزن بعينه."),
      );
    }
    setStocktake(true);
  };
  /**
   * **الخروج من وضع الجرد** (٢٣ ديسمبر ٢٠٢٦): الزرار الوحيد كان «اعتماد الجرد»، فالمستخدم اللي دخل
   * الجرد بالغلط أو غيّر رأيه مكنش قدامه غير إنه يعتمد أرقام نصّها. الإلغاء بيسيب الأرصدة زي ما هي
   * وبيمسح اللي اتعدّ على الشاشة بس.
   */
  const cancelStocktake = () => {
    setStocktake(false);
    setCounts({});
    setBases({});
    setUnits({});
    /**
     * **الإلغاء بيرجّع الأرصدة فعلًا** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): الاعتماد الفاشل كان بيسيب الكميات
     * المعدودة في كاش الأصناف، فالإلغاء بيقول «مفيش حاجة اتسجلت» والرصيد لسه رقم العدّ (١٨ بدل ٢٠).
     * القراءة من المخزن من الأول هي اللي بترجّع الرصيد الحقيقي.
     */
    void qc.invalidateQueries({ queryKey: productsQuery().queryKey });
    toast.info(t("اتلغى الجرد — الأرصدة زي ما هي، ومفيش حاجة اتسجلت."));
  };
  /**
   * **الدالة دي ثابتة عمدًا** (٢١ ديسمبر ٢٠٢٦، «تجميد أثناء الجرد»). كانت معتمدة على `products`
   * و`units`، والـ`products` مصفوفة جديدة كل رسم — فالدالة كانت بتتغيّر كل رسم، و`memo` بتاع الصفوف
   * ما كانش بيفيد: **الخمسين صف بيترسموا من أول وجديد عند كل اعتماد خانة**. القياس قبل: ٣٣ مللي
   * للخانة على السيرفر (٥-١٠ أضعاف على الموبايل). القيم المتغيّرة بتتقرا من `ref` وقت النداء.
   */
  const productsRef = useRef(products);
  productsRef.current = products;
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const onRowCount = useCallback((id: string, systemQty: number, typed: number) => {
    setBases((b) => (b[id] === undefined ? { ...b, [id]: systemQty } : b));
    const product = productsRef.current.find((p) => p.id === id);
    const factor = product?.unit2_factor;
    const unitNow = unitsRef.current[id] ?? "base";
    const base = typedToBase(typed, unitNow, factor);
    traceStocktakeSoon(
      "input",
      `${product?.name ?? id} · مكتوب ${typed} · وحدة ${unitNow} · معامل ${factor ?? 1} · أساسي ${base} · النظام ${systemQty}`,
    );
    setCounts((c) => ({ ...c, [id]: base }));
  }, []);
  const onRowUnit = useCallback((id: string, u: CountUnit) => {
    setUnits((m) => ({ ...m, [id]: u }));
  }, []);
  const sorted = (rows: Product[]) => {
    const byName = (a: Product, b: Product) => a.name.localeCompare(b.name, "ar");
    // The day the item was added, then the id, so two items added in the same second keep one order.
    if (sort === "newest")
      return [...rows].sort((a, b) => {
        const at = String(a.created_at ?? "");
        const bt = String(b.created_at ?? "");
        if (at !== bt) return at < bt ? 1 : -1;
        return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
      });
    if (sort === "qtyAsc")
      return [...rows].sort((a, b) => (Number(a.qty) || 0) - (Number(b.qty) || 0) || byName(a, b));
    if (sort === "qtyDesc")
      return [...rows].sort((a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0) || byName(a, b));
    return [...rows].sort(byName);
  };
  const renderCount = useRef(0);
  renderCount.current += 1;
  const filtered = useMemo(() => {
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const rows = sorted(
      shownProducts.filter(
        (p) =>
          (!lowOnly || isLowStock(p)) &&
          (!s || normalizeArabicName(`${p.name} ${p.code ?? ""}`).includes(ns)),
      ),
    );
    const took =
      Math.round(
        ((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt) * 10,
      ) / 10;
    noteScreenCost(
      "inventory",
      `أصناف ${shownProducts.length} · معروض ${rows.length} · بناء القايمة ${took}ms · رسم ${renderCount.current} · وضع ${narrowed(shownView) ? "فرع" : "كل الفروع"} · بحث ${s ? "نعم" : "لا"}`,
    );
    return rows;
  }, [shownProducts, lowOnly, s, ns, sort]);
  useEffect(() => {
    setVisible(LIST_PAGE);
  }, [s, sort, lowOnly, shownView.branchId, shownView.scoped, shownView.filtering]);
  const low = useMemo(
    () => (stockUnknown ? [] : shownProducts.filter(isLowStock)),
    [shownProducts, stockUnknown],
  );
  // قيمة المخزون = مجموع قيم الصفوف زي ما بتتعرض (كل صف بيتقرّب لقرشين). الجمع الخام كان
  // بيدي إجمالي مختلف عن مجموع الصفوف: صفوف 3.34 × 3 = 10.02 وإجمالي 10. نفس قاعدة إجمالي الأرباح.
  /**
   * **سعر الشراء من مصدر واحد** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): القيمة والكارت بيقراوا نفس الدالة.
   * الصنف اللي سعره على الكارت صفر بس ليه فاتورة شراء بيتقيّم بسعر آخر فاتورة — فالقيمة ما تنقصش
   * برقم الكارت ما بيعرفهوش، و«مش معروفة بالكامل» تفضل للحالة اللي فعلاً مفيهاش سعر في أي مصدر.
   */
  /**
   * **القراءة بتحصل بس لو فيه صنف فعلًا من غير سعر** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: التبديل على
   * تبويب المخزون **٢٬٤٨٨ مللي** وكل التبويبات التانية ٣٧–٥١١).
   *
   * الشرط كان `shownProducts.length > 0` — يعني دايمًا صحيح — فكل فتحة للمخزون كانت بتقرا **كل بنود
   * فواتير الشراء على الجهاز** (من ضمن ٦٧ ألف سطر) عشان تلاقي سعر شراء لصنف سعره على الكارت صفر.
   * لو كل الأصناف المعروضة عندها سعر، مفيش حاجة تتقري: نفس الشرط اللي شاشة الأصناف بتستخدمه.
   */
  const needsInvoiceCost = shownProducts.some((p) => !(Number(p.cost_price) > 0));
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  const costsPending = needsInvoiceCost && invoiceCosts.isPending;
  const totals = useMemo(
    () => inventoryValue(shownProducts, invoiceCosts.data),
    [shownProducts, invoiceCosts.data],
  );
  const value = totals.cost;
  /**
   * **إجمالي البيع** (٢٥ ديسمبر ٢٠٢٦، طلب مينا: «المخزون خليه بسعرين — التكلفة وسعر البيع»).
   *
   * نفس الكمية بالحرف اللي بتتحسب بيها التكلفة (`p.qty` اللي الشاشة بتعرضه) — مش رقم مخزّن تاني —
   * فضربها في `sale_price` بيدي القيمة بسعر البيع. الرقمين جنب بعض بيقولوا للمحل نفس الكمية
   * بتساوي كام لو بعتها وكام لو كلفتك.
   */
  const saleValue = totals.sale;
  // An item with quantity and no purchase price adds nothing to that total, so the figure would read
  // as "this stock is worth less" when the truth is "nobody priced it". It is named instead.
  /**
   * **«قيمته مش محسوبة» بس لو مفيش سعر في أي مصدر** (٢٩ ديسمبر ٢٠٢٦): العدّاد كان بيقرا `cost_price`
   * الخام، والإجمالي فوقه بيقرا `shownPurchaseCost` (آخر فاتورة شراء بديل). فالصنف اللي سعره على
   * الكارت صفر وليه فاتورة شراء قيمته **محسوبة** في الإجمالي، وفي نفس الوقت الشاشة تقول عنه «قيمته
   * مش محسوبة» — رقم وحكاية متناقضين على نفس الشاشة، والورق يطبع 0.00 لصنف سعره معروف.
   */
  const uncostedStock = useMemo(
    () =>
      shownProducts.filter(
        (p) => Number(p.qty) > 0 && !(shownPurchaseCost(p, invoiceCosts.data).value > 0),
      ),
    [shownProducts, invoiceCosts.data],
  );

  // **الطباعة بتطبع اللي على الشاشة**: كانت بتطبع `shownProducts` كلها، فورقة «محتاج إعادة طلب»
  // تطلع فيها كل الأصناف (سكر وشاي، إجمالي ٧٠٠) والقايمة تحتها صنف واحد (١٠٠) — نفس الفلتر،
  // رقمين (١٨ ديسمبر ٢٠٢٦). `filtered` هي القايمة اللي بعد البحث والترتيب والفلتر.
  // **الورق بيطبع نفس سعر الشاشة** (٢٩ ديسمبر ٢٠٢٦): كان بيطبع `cost_price` الخام، فصنف سعره من آخر
  // فاتورة شراء يطلع في الورقة 0.00 وإجمالي الورقة يحسبه — واللي بياخد الورقة يشوف رقمين.
  const reportRows = () =>
    filtered.map((p) => ({
      name: p.name,
      unit: p.unit,
      qty: Number(p.qty),
      cost: shownPurchaseCost(p, invoiceCosts.data).value,
    }));
  // **الورق بياخد تحذيرات الشاشة**: الشاشة بتقول «{n} صنف بكمية من غير سعر شراء — قيمتهم مش محسوبة»،
  // والورق/PDF/الواتساب كانوا بيطبعوا «قيمة المخزون ٤٠٬٠٠٠» وسطورهم «0.00» بلا حرف بيقول كده.
  // ورقة مخزون بتتبعت للمحاسب برقم ناقص = غلطة بيتحاسب عليها.
  const uncostedShown = useMemo(
    () =>
      filtered.filter(
        (p) => Number(p.qty) > 0 && !(shownPurchaseCost(p, invoiceCosts.data).value > 0),
      ),
    [filtered, invoiceCosts.data],
  );
  /**
   * **الورق بياخد الرقمين** (٢٦ ديسمبر ٢٠٢٦، بند ٤٠): مينا طلب كل صنف بسعرين، وفوقهم إجمالي
   * التكلفة وإجمالي البيع. الشاشة كان فيها الرقمين، والورق/PDF/الواتساب بيطبعوا التكلفة بس —
   * فاللي بياخد الورقة يشوف نص الحقيقة. القيمة السالبة سطر لوحده (مش مدفونة في الصافي).
   */
  const paperTotals = useMemo(
    () => inventoryValue(filtered, invoiceCosts.data),
    [filtered, invoiceCosts.data],
  );
  const totalsLines = (v: ReturnType<typeof inventoryValue>) =>
    [
      `${t("قيمة المخزون بسعر البيع")}: ${moneyWithCurrency(v.sale, settings)}`,
      `${t("الفرق (بيع − تكلفة)")}: ${moneyWithCurrency(v.diff, settings)}`,
      v.negativeCost < 0
        ? `${t("قيمة الأصناف السالبة (على جنب)")}: ${moneyWithCurrency(v.negativeCost, settings)}`
        : "",
    ].filter(Boolean) as string[];
  const paperNotes = [
    productsMissing && !isLocalOnly()
      ? t("قايمة الأصناف لسه ما نزلتش على الجهاز — الرقم ناقص، مش صفر")
      : "",
    stockUnknown && !isLocalOnly()
      ? t("أرصدة الفروع لسه ما نزلتش على الجهاز — الرقم ناقص، مش صفر")
      : "",
    uncostedShown.length > 0
      ? t("{n} بكمية من غير سعر شراء — قيمتها مش محسوبة في الرقم ده", {
          n: arabicCount(uncostedShown.length, "صنف", "صنفين", "أصناف"),
        })
      : "",
    ...totalsLines(paperTotals),
  ].filter(Boolean) as string[];
  // A4 ورقة واحدة سايب المتصفح يقسّمها؛ التقسيم ٥٥ صف للحراري بس.
  const print = () =>
    void (getPaper() === "a4"
      ? printDoc(
          inventoryHtml(
            settings.store_name,
            reportRows(),
            currencyOf(settings),
            settings,
            paperNotes,
          ),
        )
      : printDocPages(
          inventoryPagesHtml(
            settings.store_name,
            reportRows(),
            currencyOf(settings),
            settings,
            undefined,
            paperNotes,
          ),
        ));
  const whatsapp = () => {
    /**
     * **قيمة المخزون في الواتساب من نفس دالة الشاشة والورق** (٢٨ ديسمبر ٢٠٢٦).
     *
     * السطر كان بيجمع `qty × cost_price` الخام، والشاشة والورق بياخدوا `inventoryValue` اللي
     * بيقيّم الصنف بسعر آخر فاتورة شراء لما الكارت سعره صفر. صنف اتشرى وسعره في فاتورة بس مش على
     * الكارت: داخل في رقم الشاشة وغايب من رقم الواتساب — والرسالة دي بتتبعت للمحاسب.
     */
    const total = paperTotals.cost;
    openWhatsapp(
      // اسم المحل + التاريخ + الوقت: اللي بيستلم الرسالة على واتساب مش عارف هي عن أنهي محل ولا إمتى
      // (٢٣ ديسمبر ٢٠٢٦). والساعة بتوقيت القاهرة زي باقي البرنامج.
      `${t("تقرير المخزون")} — ${settings.store_name}\n${t("التاريخ")}: ${formatDate(new Date().toISOString())} · ${formatTime(new Date().toISOString())}\n------------------------\n` +
        filtered.map((p) => `${p.name}: ${formatQty(Number(p.qty))} ${p.unit}`).join("\n") +
        `\n------------------------\n${t("عدد الأصناف")}: ${filtered.length}\n${t("قيمة المخزون")}: ${moneyWithCurrency(total, settings)}\n` +
        totalsLines(paperTotals).join("\n") +
        notesText(paperNotes),
    );
  };
  const pdf = async () => {
    try {
      const { result } = await sharePdf(
        inventoryHtml(
          settings.store_name,
          reportRows(),
          currencyOf(settings),
          settings,
          paperNotes,
        ),
        `${t("تقرير المخزون")}-${cairoDay(new Date())}.pdf`,
      );
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  return (
    <div>
      <PageHeader title={t("المخزون")} />
      <BranchLine view={shownView} />
      <BranchChoiceChips view={branchView} value={branchChoice} onChange={setBranchChoice} />
      {/*
        **التلاتة على سطر واحد بنفس الارتفاع** (٢٣ ديسمبر ٢٠٢٦): التحذير اللي كان جوّه كارت
        «قيمة المخزون» كان بيطوّل الكارت، والصف كله بيتمدد معاه — والكارت التالت (زرار) بيوسّط
        محتواه رأسياً، فنزل ٣٢px عن التانيين. التحذير نزل تحت الشبكة، والشبكة `items-start`.
      */}
      <div className="grid grid-cols-2 items-start gap-2 sm:grid-cols-4">
        <Link to="/products" className="block">
          <Stat label={t("عدد الأصناف")} value={productsMissing ? "—" : String(products.length)} />
        </Link>
        <Link to="/products" className="block">
          {/*
            **قيمة المخزون: «مش معروفة بالكامل» مش رقم قاطع** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): صنف
            عليه رصيد ومفيهوش سعر شراء بيقيّم بصفر، فالرقم يطلع أقل من الحقيقة بلا ما حد يعرف.
            الرقم الجزئي مفيد، بس لازم يتقال إنه ناقص — ومعاه اللي ناقص بالاسم والعدد.
          */}
          <Stat
            label={t("إجمالي التكلفة")}
            value={
              productsMissing || stockUnknown || costsPending ? (
                "—"
              ) : totals.uncosted > 0 ? (
                <span className="text-sm font-bold text-warning-deep">
                  {t("مش معروفة بالكامل")}
                  <span className="mt-0.5 block text-xs font-semibold text-muted-foreground">
                    {t("{n} صنف بلا تكلفة ({q} وحدة) — مش داخلين في الحساب", {
                      n: arabicCount(totals.uncosted, "صنف", "صنفين", "أصناف"),
                      q: formatQty(totals.uncostedQty),
                    })}
                  </span>
                </span>
              ) : (
                <Money value={value} settings={settings} />
              )
            }
          />
        </Link>
        <Link to="/products" className="block">
          <Stat
            label={t("إجمالي البيع")}
            value={
              productsMissing || stockUnknown ? (
                "—"
              ) : (
                <Money value={saleValue} settings={settings} />
              )
            }
          />
        </Link>
        <button
          type="button"
          className="block text-start"
          onClick={() => setLowOnly((v) => !v)}
          aria-pressed={lowOnly}
        >
          {/* **قايمة الأصناف مش على الجهاز ≠ صفر أصناف منخفضة**: البلاطة كانت بتقرا «٠» والتنبيه
              ما بيظهرش، بينما العدد الحقيقي مش معروف (١٩ ديسمبر ٢٠٢٦). */}
          <Stat
            label={t("أصناف منخفضة")}
            value={
              productsMissing || stockUnknown || !stockCounts ? "—" : String(stockCounts.attention)
            }
            danger={!productsMissing && !stockUnknown && !!stockCounts && stockCounts.attention > 0}
          />
        </button>
      </div>
      {!productsMissing && !stockUnknown && (
        <p className="mt-1.5 text-xs leading-snug text-muted-foreground">
          {t("الفرق (بيع − تكلفة):")} <Money value={totals.diff} settings={settings} />
          {totals.negativeCost < 0 ? (
            <>
              {" · "}
              {t("قيمة الأصناف السالبة (على جنب):")}{" "}
              <Money value={totals.negativeCost} settings={settings} />
            </>
          ) : null}
          {uncostedStock.length > 0 ? (
            <>
              {" · "}
              {t(
                "{n} عليها رصيد وسعرها صفر — قيمتها مش محسوبة في الرقم ده. سجّل سعر الشراء من شاشة الأصناف.",
                {
                  n: arabicCount(uncostedStock.length, "صنف", "صنفين", "أصناف"),
                },
              )}
            </>
          ) : null}
        </p>
      )}
      {isAdmin && stocktake && (
        <div className="mt-3 rounded-xl border border-primary bg-primary-soft p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-primary">{t("وضع الجرد")}</p>
            <button
              type="button"
              onClick={cancelStocktake}
              className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-bold"
            >
              {t("إلغاء الجرد")}
            </button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "اكتب الكمية اللي عدّيتها في «العدّ». اللي تسيبه فاضي ما بيتغيّرش. الرقم اللي في «بالنظام» هو اللي على الجهاز دلوقتي.",
            )}
          </p>
        </div>
      )}
      {isAdmin &&
        stocktake &&
        (() => {
          // ملخص قبل الاعتماد: الأصناف اللي هتتغير بس، بالفرق، ولو حصلت حركة على صنف أثناء الجرد بتتقال.
          const lines = products
            .filter((p) => counts[p.id] !== undefined)
            .map((p) => ({
              name: p.name,
              result: countLine({
                baseUnit: p.unit,
                secondName: p.unit2_name,
                factor: p.unit2_factor,
                // **قيمة فرق الجرد بنفس مصدر سعر الشراء** (٢٩ ديسمبر ٢٠٢٦): كان بيقرا `cost_price` الخام،
                // فصنف سعره من آخر فاتورة شراء بيقول «قيمته مش معروفة» والملخص يعدّه في «مش معروف قيمتهم».
                costPrice: shownPurchaseCost(p, invoiceCosts.data).value,
                systemQty: Number(p.qty),
                /**
                 * **الأساس هنا مش أساس أمر الجرد** (٣٠ ديسمبر ٢٠٢٦): `base` اللي بيتبعت للسيرفر هو
                 * `products.qty` (السيرفر بيحسب `v_target = p_qty + (v_now − p_base)`)، لكن `baseQty`
                 * هنا مش بيتكتب في أي حاجة — وظيفته الوحيدة إن `countLine` تعرف **الرقم اللي كان على
                 * الشاشة أول ما بدأ يكتب**، فتقول «فيه حركة على الصنف أثناء الجرد».
                 *
                 * خلطهم (`baseQty: Number(p.qty)`) بيخلّي `startedAt == systemQty` دايمًا، فالسطر ده
                 * **مستحيل يظهر** — والملخص يبقى ساكت على بيع أو شراء وقع في نص الجرد.
                 */
                baseQty: bases[p.id] ?? Number(p.qty),
                typed: baseToTyped(counts[p.id] ?? 0, units[p.id] ?? "base", p.unit2_factor),
                unit: units[p.id] ?? "base",
              }),
            }));
          if (lines.length === 0) return null;
          const money = stocktakeValue(lines);
          /**
           * **الصنف اللي هيبقى صفر لازم يتقال بالاسم والفلوس** (٣٠ ديسمبر ٢٠٢٦): الملخص كان بيقول
           * «N صنف هيتغير» وبس، والصنف اللي اعدّ صفر كان بيمرّ كسطر «−N» وسط الفروق. ده اللي بيتقرا
           * قبل الدوس، فلازم يقول كام صنف هيخرج من المخزن وبكام.
           */
          const zeroes = stocktakeZeroes(lines);
          return (
            <div className="mt-3 rounded-xl border border-border bg-muted/40 p-2.5">
              <p className="text-xs font-bold">{stocktakeSummary(lines)}</p>
              {zeroes.count > 0 && (
                <p className="mt-0.5 text-xs font-bold text-destructive-deep">
                  {`${t("{n} هيبقى صفر بعد الاعتماد", { n: arabicCount(zeroes.count, "صنف", "صنفين", "أصناف") })}${
                    zeroes.count - zeroes.unpriced > 0
                      ? t(" — اللي هيخرج من المخزن {v}", {
                          v: moneyWithCurrency(Math.abs(zeroes.value), settings),
                        })
                      : ""
                  }${zeroes.unpriced > 0 ? ` · ${t("{n} من غير سعر شراء", { n: arabicCount(zeroes.unpriced, "صنف", "صنفين", "أصناف") })}` : ""}`}
                </p>
              )}
              {/* **الفرق بالفلوس**: «٦ قطع زيادة» مش بتقول إنهم ٦٠ ج.م على الرف. */}
              {money.priced > 0 && (
                /* **قيمة الفرق بلون اتجاهها** (٣٠ ديسمبر ٢٠٢٦): كانت `text-primary` دايمًا، ففرق سالب
                 ‎-٢٤٠ ج.م كان بيطلع فيروزي مطمّن. السالب تحذيري، والموجب أخضر، والصفر رمادي. */
                <p
                  className={`mt-0.5 text-xs font-bold ${money.total < -0.005 ? "text-destructive-deep" : money.total > 0.005 ? "text-success" : "text-muted-foreground"}`}
                >
                  {t("قيمة الفرق: {v}", { v: moneyWithCurrency(money.total, settings) })}
                </p>
              )}
              {money.unpriced > 0 && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("{n} من غير سعر شراء — قيمتها مش محسوبة في الرقم ده", {
                    n: arabicCount(money.unpriced, "صنف", "صنفين", "أصناف"),
                  })}
                </p>
              )}
              <div className="mt-1 space-y-0.5">
                {lines
                  .filter((l) => Math.abs(l.result.diffBase) > 0.0005)
                  .slice(0, 12)
                  .map((l) => (
                    <p key={l.name} className="text-xs text-muted-foreground">
                      {l.name}: {l.result.text}
                    </p>
                  ))}
              </div>
            </div>
          );
        })()}
      {isAdmin && stocktake && (
        /**
         * **الزرار بيقول إنه الخطوة النهائية** (٢٧ ديسمبر ٢٠٢٦): «اعتماد الجرد» كان اسمه ما بيقولش
         * إنه بيثبّت، ومستخدم ممكن يدوس مرة ويحسب الجرد خلص. السطر ده بيقول اللي هيحصل بالظبط.
         */
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {t(
            "الضغط على «تأكيد الجرد نهائي» بيسجّل الفرق حركة مخزون ويقفل الجرد. مفيش خطوة تانية بعدها.",
          )}
        </p>
      )}
      {isAdmin && (
        <Button
          className={`mt-3 w-full ${stocktake ? "sticky bottom-2 z-10 shadow-lg" : ""}`}
          variant={stocktake ? "default" : "outline"}
          onClick={startOrApplyStocktake}
          disabled={saving}
        >
          {saving ? t("جارٍ الحفظ...") : stocktake ? t("تأكيد الجرد نهائي") : t("بدء جرد المخزون")}
        </Button>
      )}
      {isAdmin && <StocktakeHistoryPanel products={products} />}
      <Button
        className="mt-3 w-full"
        variant="info"
        onClick={print}
        disabled={products.length === 0}
      >
        <Printer /> {t("طباعة تقرير المخزون")}
      </Button>
      <Button
        className="mt-2 w-full"
        variant="outline"
        onClick={() => void pdf()}
        disabled={products.length === 0}
      >
        <FileDown /> {t("مشاركة PDF")}
      </Button>
      <ExportXlsx
        filename={`${t("تقرير المخزون")}-${cairoDay(new Date())}`}
        sheetName={t("المخزون")}
        label={t("تصدير إكسل")}
        size="default"
        variant="outline"
        rows={() => [
          [t("الصنف"), t("الوحدة"), t("الكمية"), t("سعر الشراء"), t("قيمة المخزون")],
          // نفس اللي معروض بعد البحث والفلتر والترتيب
          // **الإكسل بنفس سعر الشاشة** (٢٩ ديسمبر ٢٠٢٦): كان بيصدّر `cost_price` الخام، والإجمالي فوقه
          // محسوب بـ`shownPurchaseCost` (آخر سعر شراء من الفواتير). فملف المخزون يطلع فيه ٠٫٠٠ لصنف
          // قيمته محسوبة على الشاشة، واللي ياخده يظن إن بضاعته مالهاش قيمة.
          ...filtered.map((p) => {
            const unitCost = shownPurchaseCost(p, invoiceCosts.data).value;
            return [
              p.name,
              p.unit,
              Number(p.qty),
              unitCost,
              Math.round(Number(p.qty) * unitCost * 100) / 100,
            ];
          }),
        ]}
      />
      <Button
        className="mt-2 w-full"
        variant="whatsapp"
        onClick={whatsapp}
        disabled={products.length === 0}
      >
        <MessageCircle /> {t("إرسال واتساب")}
      </Button>
      {lowOnly && !productsMissing && !stockUnknown && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive-soft p-2.5 text-xs font-semibold text-destructive-deep">
          <span>
            {t("بتشوف الأصناف اللي خلصت أو وصلت حد الطلب بس — {n}", {
              n: arabicCount(low.length, "صنف", "صنفين", "أصناف"),
            })}
          </span>
          <button type="button" className="shrink-0 underline" onClick={() => setLowOnly(false)}>
            {t("عرض الكل")}
          </button>
        </div>
      )}
      <div className="mt-3">
        <SearchBox value={searchInput} onChange={setSearchInput} placeholder={t("بحث عن صنف...")} />
      </div>
      <div className="mt-2">
        <p className="mb-1 text-xs text-muted-foreground">
          {t("الترتيب")}:{" "}
          <b className="text-primary">{t(SORTS.find(([k]) => k === sort)?.[1] ?? "الأحدث")}</b>
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {SORTS.map(([k, l]) => (
            <Button
              key={k}
              size="chip"
              variant={sort === k ? "chipActive" : "chip"}
              className="w-full"
              onClick={() => setSort(k)}
            >
              {t(l)}
            </Button>
          ))}
        </div>
      </div>
      {stockCounts && stockAlertTotal(stockCounts) > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-destructive-soft p-3 text-sm font-semibold text-destructive-deep">
          <AlertTriangle className="size-4" /> {t("تنبيه:")} {stockAlertSentence(stockCounts, t)}
        </div>
      )}
      <div className="mt-3 space-y-2">
        {windowOf(filtered, visible).map((p) => (
          <StockRow
            key={p.id}
            p={p}
            settings={settings}
            stocktake={stocktake}
            stockUnknown={stockUnknown}
            count={counts[p.id]}
            unit={units[p.id]}
            base={bases[p.id]}
            onCount={onRowCount}
            onUnit={onRowUnit}
            purchaseCost={shownPurchaseCost(p, invoiceCosts.data).value}
          />
        ))}
        {hasMore(filtered.length, visible) && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setVisible((n) => nextWindow(n, filtered.length))}
          >
            {t("اعرض {n} كمان", { n: String(Math.min(LIST_PAGE, filtered.length - visible)) })}
          </Button>
        )}
        {filtered.length === 0 &&
          (productsMissing || stockUnknown ? (
            <NotLoadedState
              what={stockUnknown ? t("أرصدة الفروع") : t("الأصناف")}
              queryKey={stockUnknown ? ["product_stock"] : ["products"]}
            />
          ) : (
            <EmptyState>
              {lowOnly
                ? t("مفيش أصناف خلصت أو وصلت حد الطلب")
                : t("مفيش أصناف — ضيفها من شاشة الأصناف")}
            </EmptyState>
          ))}
      </div>
    </div>
  );
}

export const StockRow = memo(function StockRow({
  p,
  settings,
  stocktake,
  stockUnknown,
  count,
  unit,
  base,
  onCount,
  onUnit,
  purchaseCost,
}: {
  p: Product;
  /** سعر الشراء المعروض (آخر فاتورة شراء) — محسوب في الأب لأن الكارت ميمو ومفيهوش هوك. */
  purchaseCost: number;
  settings: AppSettings;
  stocktake: boolean;
  stockUnknown: boolean;
  count: number | undefined;
  unit: CountUnit | undefined;
  base: number | undefined;
  onCount: (id: string, systemQty: number, typed: number) => void;
  onUnit: (id: string, unit: CountUnit) => void;
}) {
  const isLow = isLowStock(p);
  const [draft, setDraft] = useState<number | null>(null);
  const commit = () => {
    if (draft === null) return;
    onCount(p.id, Number(p.qty), draft);
    setDraft(null);
  };
  return (
    /**
     * **الصف مش لينك** (٢١ ديسمبر ٢٠٢٦، مينا: «كل مربع بيدخلني على حركة الصنف»): الحركة
     * بتتفتح من **اسم الصنف** بس. خانة الكمية أو الوحدة أو أي حاجة تانية ما بتوديش على حاجة —
     * قبل كده الصف كله كان `<Link>`، فأي دوسة جوه خانة الجرد كانت بتطلع من الشاشة.
     */
    <div
      key={p.id}
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold">
          {/*
                    **وقت الجرد الاسم نفسه ما يوديش على حركة الصنف** (٢٧ ديسمبر ٢٠٢٦، بند ٣ عند مينا:
                    «الجرد بيدخلني على حركة الصنف»). الصف بقى مش لينك من ٢١ ديسمبر، لكن الاسم فضل لينك
                    كبير جوه خانة العدّ — والدوسة عليه وسط الجرد بتطلع من الشاشة وتضيّع العدّ. أثناء
                    الجرد الاسم نصّ عادي؛ حركة الصنف تتفتح من الشاشة العادية.
                  */}
          {stocktake ? (
            <span>{p.name}</span>
          ) : (
            <Link
              to="/product-movement"
              search={{ id: p.id }}
              className="underline-offset-4 hover:underline"
            >
              {p.name}
            </Link>
          )}
          {isNegativeStock(p) && (
            <span className="ms-1.5 rounded-md bg-destructive-soft px-1.5 py-0.5 text-xs font-bold text-destructive-deep">
              {t("مخزون سالب")}
            </span>
          )}
        </p>
        {/* **السعرين مع بعض** (٢٥ ديسمبر ٢٠٢٦، طلب مينا): التكلفة والبيع جنب بعض في الكارت،
                    كل واحد بيتعدل لوحده من صفحة الصنف. */}
        <p className="text-xs text-muted-foreground">
          {/* **التكلفة على الكارت بنفس سعر الإجمالي فوقه** (٢٩ ديسمبر ٢٠٢٦): كان بيعرض
                      `cost_price` الخام، فالصنف اللي سعره من آخر فاتورة شراء يقول «التكلفة: ٠» والإجمالي
                      فوقه محسبه بسعر الفاتورة — رقمين لنفس الصنف على نفس الشاشة. */}
          {p.unit} {t("• التكلفة:")} <Money value={purchaseCost} settings={settings} />{" "}
          {t("• بيع:")} <Money value={p.sale_price} settings={settings} />
        </p>
      </div>
      {stocktake ? (
        <div className="flex flex-col items-end gap-1">
          {hasUnit2(p) && (
            <div className="flex gap-1">
              {(["base", "second"] as CountUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    onUnit(p.id, u);
                  }}
                  className={`rounded-md border px-1.5 py-0.5 text-xs font-bold ${
                    (unit ?? "base") === u
                      ? "border-primary bg-primary-fill text-primary-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {u === "base" ? p.unit : p.unit2_name}
                </button>
              ))}
            </div>
          )}
          {/* **الكمية المسجّلة ما تبقاش placeholder** (٢٣ ديسمبر ٢٠٢٦): الخانة كانت فاضية
                      ومكتوب فيها رقم النظام رمادي، فأول ما المستخدم يكتب الرقم يختفي ويبقى مش عارف
                      هو بيعدّ ولا بيقرا. دلوقتي فيه عمودين: «بالنظام» رقم ظاهر، و«العدّ» خانة
                      فاضية المستخدم بيكتب فيها. */}
          <div className="flex flex-col items-center gap-0.5">
            <span className="whitespace-nowrap text-xs font-semibold text-muted-foreground">
              {t("بالنظام")} {formatQty(baseToTyped(Number(p.qty), unit ?? "base", p.unit2_factor))}
            </span>
            <NumberField
              className="h-9 w-24 text-center"
              placeholder={t("العدّ")}
              value={draft ?? baseToTyped(count ?? 0, unit ?? "base", p.unit2_factor)}
              emptyWhenZero={count === undefined && draft === null}
              onValue={setDraft}
              onBlur={commit}
              /**
               * **الخانة لازم تاخد تركيز** (٢٨ ديسمبر ٢٠٢٦، بوابة على `87fc728c`: «الجرد ما
               * بينفعش يتكتب خالص» — الكتابة بتروح على الفاضي و`activeElement` بيفضل DIV،
               * والتطبيق سجّل «معدود ٠»).
               *
               * كان `e.preventDefault()` على الضغطة، وده بيمنع الـfocus نفسه فالخانة ما
               * بتستقبلش كيبورد. المقصود الأصلي كان منع الضغطة من إنها توصل لحاجة تانية في
               * الصف — وده اللي بيعمله `stopPropagation`، من غير ما يمنع التركيز.
               */
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          {hasUnit2(p) && (
            <p className="text-xs text-muted-foreground">
              1 {p.unit2_name} = {formatQty(Number(p.unit2_factor))} {p.unit}
            </p>
          )}
          {count !== undefined &&
            (() => {
              /**
               * **لون الفرق بيقول الفرق** (٣٠ ديسمبر ٢٠٢٦): اللون كان بيتحدد من
               * `الأساس − الرصيد الحالي`، يعني «النظام اتحرك أثناء الجرد» — مش من إشارة الفرق
               * نفسه. النتيجة إن العدّ اللي طالع عجز كان يطلع **أخضر** لما يكون فيه بيع وقع في
               * نص الجرد، والعدّ العادي (من غير حركة) رمادي دايمًا. اللون بقى على إشارة الفرق:
               * زيادة أخضر · عجز أحمر · مطابق رمادي. والحساب بقى مرة واحدة بدل مرتين.
               */
              const line = countLine({
                baseUnit: p.unit,
                secondName: p.unit2_name,
                factor: p.unit2_factor,
                // **قيمة فرق الجرد بنفس مصدر سعر الشراء** (٢٩ ديسمبر ٢٠٢٦): كان بيقرا `cost_price` الخام،
                // فصنف سعره من آخر فاتورة شراء بيقول «قيمته مش معروفة» والملخص يعدّه في «مش معروف قيمتهم».
                costPrice: purchaseCost,
                systemQty: Number(p.qty),
                baseQty: base ?? Number(p.qty),
                typed: baseToTyped(count ?? 0, unit ?? "base", p.unit2_factor),
                unit: unit ?? "base",
              });
              const tone =
                line.diffBase > 0.0005
                  ? "text-success"
                  : line.diffBase < -0.0005
                    ? "text-destructive-deep"
                    : "text-muted-foreground";
              return (
                <>
                  <p className={`w-full text-end text-xs font-bold ${tone}`}>{line.text}</p>
                  {Math.abs(line.diffBase) > 0.0005 && (
                    <p className="max-w-[13rem] text-end text-xs text-muted-foreground">
                      {line.diffValue === null
                        ? t("قيمة الفرق مش معروفة — الصنف من غير سعر شراء")
                        : t("قيمة الفرق: {v}", { v: moneyWithCurrency(line.diffValue, settings) })}
                    </p>
                  )}
                </>
              );
            })()}
        </div>
      ) : (
        <span
          className={`whitespace-nowrap text-lg font-bold ${isLow ? "text-destructive-deep" : "text-primary"}`}
        >
          {/* **نفس الوحدة اللي شاشة الأصناف والمخازن بتعرض بيها**: صنف ٤٦ قطعة معامله ١٢
                      كان بيتقرا هنا «٤٦ قطعة» وهناك «٣ كرتونة و ١٠ قطعة» (١٩ ديسمبر ٢٠٢٦). */}
          {stockUnknown ? "—" : formatStockQty(p)}
        </span>
      )}
    </div>
  );
});

function Stat({ label, value, danger }: { label: string; value: ReactNode; danger?: boolean }) {
  return (
    <div
      className={`rounded-xl border bg-card p-3 text-center shadow-card ${danger ? "border-destructive" : "border-border"}`}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 min-w-0 text-base font-bold ${danger ? "text-destructive-deep" : ""}`}>
        {value}
      </p>
    </div>
  );
}

/**
 * **الجردات السابقة** (٢١ ديسمبر ٢٠٢٦، مينا): كل جردة اتعملت محفوظة بالوقت وأصنافها والأرقام
 * اللي اتكتبت فيها، وتقدر ترجّعها بضغطة. الاسترجاع بيكتب جرد عادي على الجهاز وبيدخل الطابور،
 * وبيوري الأول إيه اللي هيتغيّر من كام لكام قبل ما يوافق.
 */
function StocktakeHistoryPanel({ products }: { products: Product[] }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<StocktakeRecord[]>([]);
  const [picked, setPicked] = useState<StocktakeRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    let list = readStocktakeHistory();
    // **دمج مش استبدال** (٢١ ديسمبر ٢٠٢٦): الجردات اللي في سجل الأخطاء بتتضاف للسجل الجديد حتى لو
    // فيه جردات مسجّلة بالفعل، عشان جردة قديمة ما تضيعش لما الـ٣٠٠ سطر يطردوها.
    const seeded = seedFromTrace(readStocktakeTrace());
    /**
     * **جردة واحدة = سطر واحد** (٢٤ ديسمبر ٢٠٢٦): السجل المرمّم من التتبع بيدخل بمعرّف مختلف عن
     * الجردة المسجّلة، فجرْدتين كانوا بيطلعوا **٣ سطور**. المطابقة بقت بالوقت كمان (أي سطرين
     * فرقهم أقل من ٥ ثواني هو نفس الجردة).
     */
    const missing = missingStocktakes(list, seeded);
    if (missing.length) {
      list = [...list, ...missing];
      writeStocktakeHistory(list);
    }
    /**
     * **الجردات اللي في الطابور** (٢٧ ديسمبر ٢٠٢٦، مينا: «فين الجردات القديمه دي»): العدّ بيفضل في
     * الطابور لوحده لو السجل ما اتكتبش (تخزين اتملأ، أو اعتماد قبل وجود السجل). بتتعرض من الطابور
     * **قراءة بس** — ما بتتكتبش في السجل، وما بتمسّش أي رقم، وبتفضل مكانها لو المستخدم رجّعها.
     */
    const queueUser = storedUserId();
    if (queueUser) {
      const fromQueue = missingStocktakes(list, seedFromQueue(readWrites(queueUser), products));
      if (fromQueue.length) list = [...list, ...fromQueue];
    }
    setRows([...list].sort((a, b) => b.at - a.at));
  }, []);

  const plan = picked ? restorePlan(picked, products) : [];
  const [moves, setMoves] = useState<ReturnType<typeof movementsAfter> | null>(null);
  const [accepted, setAccepted] = useState(false);

  const restore = async () => {
    if (!picked || plan.length === 0) return;
    /**
     * **الاسترجاع بلا مالك ما بيكتبش** (٢٧ ديسمبر ٢٠٢٦): كان بيمشي بـ`storedUserId() ?? ""`،
     * فالكميات تتكتب تحت مفتاح فاضي والجردة ترجع لرقمها القديم. نفس قاعدة الاعتماد: مفيش مستخدم ⇒
     * مفيش كتابة، والسبب بيتقال.
     */
    const restoreUid = storedUserId();
    if (!restoreUid) {
      toast.error(
        t(
          "مش قادر أعرّف المستخدم على الجهاز — الاسترجاع مش هيتحفظ. اقفل البرنامج وافتحه تاني وجرّب.",
        ),
      );
      return;
    }
    setBusy(true);
    try {
      const batch = plan.map((r) => ({
        op: "stock_count" as const,
        clientId: `rc-${Date.now().toString(36)}-${r.id.slice(0, 6)}`,
        args: { id: r.id, qty: r.to, base: r.from, warehouseId: null },
      }));
      await writeOrQueueAll(batch);
      await rememberLocalProductQtys(restoreUid, new Map(plan.map((r) => [r.id, r.to] as const)));
      qc.setQueryData<Product[]>(productsQuery().queryKey, (old) =>
        old
          ? old.map((p) => {
              const hit = plan.find((r) => r.id === p.id);
              return hit ? { ...p, qty: hit.to } : p;
            })
          : old,
      );
      toast.success(
        t("اترجّع الجرد ({n})", { n: arabicCount(plan.length, "صنف", "صنفين", "أصناف") }),
      );
      setPicked(null);
      load();
    } catch {
      toast.error(t("تعذر استرجاع الجرد — الكميات ما اتغيّرتش"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2">
      <Button
        variant="ghost"
        size="sm"
        className="w-full"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) load();
        }}
      >
        {t("الجردات السابقة")}
      </Button>
      {open && (
        <div className="mt-1 rounded-xl border border-border bg-muted/30 p-2.5 text-xs">
          {rows.length === 0 ? (
            <p className="text-muted-foreground">{t("مفيش جردات محفوظة على الجهاز")}</p>
          ) : (
            <div className="space-y-1">
              {rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-start ${picked?.id === r.id ? "bg-primary/10" : ""}`}
                  onClick={() => {
                    const next = picked?.id === r.id ? null : r;
                    setPicked(next);
                    setAccepted(false);
                    setMoves(null);
                    if (next) {
                      void (async () => {
                        const invoices =
                          (await readSavedListLoose<Invoice>("invoices").catch(() => undefined)) ??
                          [];
                        // **قراءة الطابور بالمالك الحقيقي** (٢٧ ديسمبر ٢٠٢٦): `?? ""` كان بيقرا مفتاح
                        // فاضي، فالحركات اللي بعد الجردة ما كانتش تتحسب. من غير مستخدم ⇒ طابور فاضي
                        // (زي الأول)، بس مفيش مفتاح فاضي بيتقرا كأنه طابور.
                        const moveUid = storedUserId();
                        setMoves(
                          movementsAfter(next, invoices, moveUid ? readWrites(moveUid) : []),
                        );
                      })();
                    }
                  }}
                >
                  <span dir="ltr">
                    {new Date(r.at).toLocaleString("en-GB", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </span>
                  <span className="font-semibold">
                    {t("{n}", { n: arabicCount(r.items.length, "صنف", "صنفين", "أصناف") })}
                  </span>
                </button>
              ))}
            </div>
          )}
          {picked && (
            <div className="mt-2 rounded-lg border border-border bg-background p-2">
              <p className="font-bold">{restoreSummary(plan)}</p>
              <div className="mt-1 max-h-40 space-y-0.5 overflow-auto">
                {plan.slice(0, 50).map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 text-muted-foreground"
                  >
                    <span>{r.name}</span>
                    <span className="tabular-nums" dir="ltr">
                      {r.from} → {r.to}
                    </span>
                  </div>
                ))}
              </div>
              {moves && (
                <p
                  className={`mt-1 text-xs font-bold ${moves.total > 0 ? "text-destructive-deep" : "text-muted-foreground"}`}
                >
                  {movementsSentence(moves)}
                  {moves.items.length > 0 ? ` — ${moves.items.slice(0, 5).join(" · ")}` : ""}
                </p>
              )}
              {moves && moves.total > 0 && (
                <label className="mt-2 flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={accepted}
                    onChange={(e) => setAccepted(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>{t("فاهم إن الحركات دي هتتأثر — كمّل الاسترجاع")}</span>
                </label>
              )}
              <Button
                className="mt-2 w-full"
                size="sm"
                onClick={() => void restore()}
                disabled={busy || plan.length === 0 || (!!moves && moves.total > 0 && !accepted)}
              >
                {busy
                  ? t("جارٍ الاسترجاع...")
                  : restoreButtonText(plan, picked?.items.length ?? 0).kind === "nothing"
                    ? t("مفيش حاجة تترجع — الأرقام زي ما هي")
                    : t("رجّع الجرد ده ({n})", {
                        n: arabicCount(plan.length, "صنف", "صنفين", "أصناف"),
                      })}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
