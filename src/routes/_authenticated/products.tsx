import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FileSpreadsheet, MoveHorizontal, Pencil, Plus, ScanLine, Trash2 } from "lucide-react";
import { DuplicateNameError, NotAllowedError, fillMissingLineCosts, productsQuery, teamQuery, upsertProduct } from "@/lib/data";
import { dropQueuedProduct, replaceQueuedProduct, writeOrQueue } from "@/lib/write-queue";
import { currentUserId } from "@/lib/session";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { nextItemCode } from "@/lib/item-code";
import { formatMoney, parseNumber, round2 } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import type { Product } from "@/lib/types";
import { formatStockQty, hasUnit2, isLowStock } from "@/lib/types";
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

import { isPendingProduct, useProductsWithPending } from "@/lib/pending";
import { t } from "@/lib/i18n";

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
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(productsQuery()),
  component: ProductsPage,
});

const EMPTY = { name: "", code: "", unit: "قطعة", cost_price: "", sale_price: "", qty: "", min_qty: "", unit2_name: "", unit2_factor: "", unit2_price: "" };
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

function ProductsPage() {
  // The list shows stock with queued invoices applied; the edit form must write the server's own qty,
  // or saving would write the pending figure and the queue would then apply those invoices a second time.
  const products = useProductsWithPending();
  const { data: serverProducts } = useSuspenseQuery(productsQuery());
  const notLoaded = useNotLoaded("products");
  const { data: team } = useSuspenseQuery(teamQuery());
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  const serverQty = new Map(serverProducts.map((x) => [x.id, Number(x.qty)]));
  const qc = useQueryClient();
  const { id: focusId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  // The scanner opened from the item form fills the barcode field; the one on the list searches.
  const [formScanning, setFormScanning] = useState(false);
  const [toDelete, setToDelete] = useState<Product | null>(null);

  const openNew = (code = "") => { setEditing(null); setForm({ ...EMPTY, code: code || nextItemCode(products) }); setOpen(true); };
  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({ name: p.name, code: p.code ?? "", unit: p.unit, cost_price: String(p.cost_price), sale_price: String(p.sale_price), qty: String(serverQty.get(p.id) ?? p.qty), min_qty: String(p.min_qty), unit2_name: p.unit2_name ?? "", unit2_factor: p.unit2_factor ? String(p.unit2_factor) : "", unit2_price: p.unit2_price ? String(p.unit2_price) : "" });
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
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      code: form.code.trim() || null,
      unit: form.unit.trim() || "قطعة",
      cost_price: parseNumber(form.cost_price),
      sale_price: parseNumber(form.sale_price),
      qty: parseNumber(form.qty),
      min_qty: parseNumber(form.min_qty),
      unit2_name: form.unit2_name.trim() || null,
      unit2_factor: form.unit2_name.trim() && parseNumber(form.unit2_factor) > 0 ? parseNumber(form.unit2_factor) : null,
      unit2_price: form.unit2_name.trim() && parseNumber(form.unit2_price) > 0 ? parseNumber(form.unit2_price) : null,
    };
    try {
      // An item still waiting on the device is corrected where it waits: the queue keeps its id,
      // so a second edit never becomes a change to a row the server has not got yet.
      if (editing && isPendingProduct(editing)) {
        const uid = await currentUserId();
        if (uid && replaceQueuedProduct(uid, editing.id, payload)) {
          setOpen(false);
          toast.success(t("اتحفظ على الجهاز — هيتبعت لوحده أول ما النت يرجع"));
          interstitialAtBreak();
          return;
        }
      }
      const outcome = await writeOrQueue({ op: "product", args: { id: editing?.id ?? null, payload } });
      if (outcome === "queued") {
        setOpen(false);
        toast.success(t("اتحفظ على الجهاز — هيتبعت لوحده أول ما النت يرجع"));
        interstitialAtBreak();
        return;
      }
      await qc.invalidateQueries({ queryKey: ["products"] });
      // A cost entered now makes the old lines that had none costed too, from the item's last
      // purchase invoice. Lines that already had a cost are never touched.
      const cost = parseNumber(form.cost_price);
      if (cost > 0) {
        const fixed = await fillMissingLineCosts().catch(() => 0);
        if (fixed > 0) {
          await qc.invalidateQueries({ queryKey: ["invoices"] });
          await qc.invalidateQueries({ queryKey: ["profits"] });
          toast.success(t("اتصلح {n} بند قديم كان من غير تكلفة", { n: String(fixed) }));
        }
      }
      setOpen(false);
      toast.success(t("تم حفظ الصنف"));
      interstitialAtBreak();
    } catch (e) {
      toast.error(
        e instanceof DuplicateNameError
          ? t("الاسم موجود بالفعل — اختار اسم تاني")
          : e instanceof NotAllowedError
            ? t("مش مسموح بتعديل الأصناف — كلّم صاحب الحساب")
            : isNetworkFailure(e)
              ? t(NEEDS_CONNECTION)
              : t("تعذر الحفظ"),
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: Product) => {
    try {
      // An item that never reached the server is deleted by dropping its queued write.
      if (isPendingProduct(p)) {
        const uid = await currentUserId();
        if (uid) dropQueuedProduct(uid, p.id);
        toast.success(t("تم حذف الصنف"));
        return;
      }
      // Deleting an item typed by mistake happens in the street too: it waits on the device.
      const outcome = await writeOrQueue({ op: "product_delete", args: { id: p.id } });
      if (outcome === "queued") {
        qc.setQueryData<Product[]>(["products"], (old) => (old ?? []).filter((x) => x.id !== p.id));
        toast.success(t("هيتحذف أول ما النت يرجع"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(t("تم حذف الصنف"));
    } catch (e) {
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بحذف الأصناف — كلّم صاحب الحساب") : isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحذف"));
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
        toast(t("لا يوجد صنف بالباركود {code}", { code: code }), { action: { label: t("إضافة"), onClick: () => openNew(code) } });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products],
  );

  const s = search.trim().toLowerCase();
  const list = products.filter((p) => !s || `${p.name} ${p.code ?? ""}`.toLowerCase().includes(s));

  const exportCsv = () =>
    downloadCsv(`${t("الأصناف")}-${new Date().toISOString().slice(0, 10)}.csv`, [
      [t("الاسم"), t("الكود"), t("الوحدة"), t("سعر الشراء"), t("سعر البيع"), t("الكمية"), t("حد الطلب"), t("قيمة المخزون")],
      ...list.map((p) => [p.name, p.code ?? "", p.unit, Number(p.cost_price), Number(p.sale_price), Number(p.qty), Number(p.min_qty), round2(Number(p.qty) * Number(p.cost_price))]),
    ]);

  return (
    <div>
      <PageHeader
        back
        title={t("الأصناف")}
        actions={
          <div className="flex items-center gap-1.5">
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("تصدير CSV")} onClick={exportCsv} disabled={list.length === 0}>
              <FileSpreadsheet className="size-5" />
            </Button>
            <Button onClick={() => openNew()}><Plus />  {t("صنف جديد")}</Button>
          </div>
        }
      />
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={t("بحث بالاسم أو الباركود...")}
        trailing={<button type="button" aria-label={t("مسح باركود")} onClick={() => setScanning(true)} className="text-primary"><ScanLine className="size-5" /></button>}
      />
      <div className="mt-3 space-y-2">
        {list.map((p) => {
          const low = isLowStock(p);
          return (
            <div key={p.id} className="flex items-center gap-1 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">
                  {p.name}{" "}
                  {isPendingProduct(p) && (
                    <span className="inline-block rounded-md bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white">{t("بانتظار الإرسال")}</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">{t("سعر البيع:")} {formatMoney(p.sale_price)}  {t("• الشراء:")} {formatMoney(p.cost_price)}</p>
                <p className={`text-xs ${low ? "font-bold text-destructive" : "text-muted-foreground"}`}>
                  
                  {t("المتوفر:")} {formatStockQty(p)}{low ? t(" — أقل من الحد") : ""}
                  {hasUnit2(p) ? ` — ${p.unit2_name}: ${formatMoney(Number(p.unit2_factor))} ${p.unit}${p.unit2_price ? ` / ${formatMoney(Number(p.unit2_price))}` : ""}` : ""}
                </p>
              </div>
              {!isPendingProduct(p) && (
                <Button asChild variant="ghost" size="icon" aria-label={t("حركة الصنف")}>
                  <Link to="/product-movement" search={{ id: p.id }}><MoveHorizontal className="text-primary" /></Link>
                </Button>
              )}
              {isAdmin && (
                <>
                  <Button variant="ghost" size="icon" aria-label={t("تعديل")} onClick={() => openEdit(p)}><Pencil className="text-info" /></Button>
                  <Button variant="ghost" size="icon" aria-label={t("حذف")} onClick={() => setToDelete(p)}><Trash2 className="text-destructive" /></Button>
                </>
              )}
            </div>
          );
        })}
        {list.length === 0 && (notLoaded ? (
          <NotLoadedState what={t("الأصناف")} queryKey={["products"]} />
        ) : (
          <EmptyState>{t("لا توجد أصناف — أضف أول صنف")}</EmptyState>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{editing ? t("تعديل صنف") : t("صنف جديد")}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-2.5">
            {FIELDS.map(([key, label, numeric]) => (
              <div key={key} className={key === "name" || key === "code" ? "col-span-2 space-y-1" : "space-y-1"}>
                <Label className="text-xs">{t(label)}</Label>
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
                ) : (
                  <Input inputMode={numeric ? "decimal" : "text"} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                )}
              </div>
            ))}
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف الصنف")} description={t("حذف \"{v0}\"؟", { v0: toDelete?.name ?? "" })} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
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
