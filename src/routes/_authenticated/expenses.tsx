import { ExportButton } from "@/components/app/ExportXlsx";
import { shopName } from "@/lib/share";
import { newestFirst } from "@/lib/invoice-order";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { Money, moneyTone } from "@/components/app/Money";
import { cairoDay } from "@/lib/cairo-time";
import { useNotLoaded } from "@/lib/offline-status";
import { interstitialAtBreak } from "@/lib/ads";
import { openExternal } from "@/lib/native-bridge";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, FileDown, Paperclip, Pencil, Plus, Printer, Sheet, Trash2 } from "lucide-react";
import { expensesQuery, settingsQuery, receiptUrl, uploadReceipt } from "@/lib/data";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { newReceiptKey, putPendingReceipt } from "@/lib/receipt-store";
import { useExpensesWithPending } from "@/lib/pending";
import { supabase } from "@/integrations/supabase/client";
import { formatDateTime, formatMoney, parseNumber, moneyWithCurrency, currencyOf } from "@/lib/format";
import { NumberField } from "@/components/app/NumberField";
import { Label } from "@/components/ui/label";
import type { Expense } from "@/lib/types";
import { PageHeader } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { downloadXlsx } from "@/lib/xlsx";
import { logoSrc, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { t } from "@/lib/i18n";
import { DEFAULT_EXPENSE_CATEGORY, expenseCategories } from "@/lib/expense-categories";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { inRange, type ReportRange } from "@/lib/accounting";
import { PeriodPicker, newPeriod, periodLabel, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";
import { BranchLine } from "@/components/app/BranchScope";
import { writeOrQueue } from "@/lib/write-queue";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/expenses")({
  validateSearch: (s: Record<string, unknown>): { focus?: string | undefined; from?: string | undefined; to?: string | undefined } => ({
    // A tap in the activity log lands here with the expense it wants opened.
    focus: typeof s["focus"] === "string" ? (s["focus"] as string) : undefined,
    from: /^\d{4}-\d{2}-\d{2}$/.test(String(s["from"] ?? "")) ? (s["from"] as string) : undefined,
    to: /^\d{4}-\d{2}-\d{2}$/.test(String(s["to"] ?? "")) ? (s["to"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "المصروفات — المندوب" },
      { name: "description", content: "تسجيل المصروفات اليومية حسب التصنيف ومتابعة إجماليها." },
      { property: "og:title", content: "المصروفات — المندوب" },
      { property: "og:description", content: "تسجيل المصروفات ومتابعة إجماليها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => settleWithin([queryClient.ensureQueryData(expensesQuery())]),
  component: ExpensesPage,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * المصروفات: صلاحية «المصروفات».
 */
function ExpensesPage() {
  const denied = useDenied("expenses", "المصروفات");
  if (denied) return denied;
  return <ExpensesPageBody />;
}

function ExpensesPageBody() {
  const allExpenses = useExpensesWithPending();
  const branchView = useBranchView();
  const expenses = useMemo(() => filterByBranch(allExpenses, branchView), [allExpenses, branchView]);
  const { focus, from, to } = Route.useSearch();
  // الفترة هي فلتر الشاشة، زي كل شاشة تانية في التقارير: الكارت بيوصل بفترته، ولو الشاشة اتفتحت
  // من القائمة بتفتح على «الكل» — نفس اللي كانت بتعرضه قبل كده، بس دلوقتي بيتقال وبينفلتر.
  const [period, setPeriod] = useState<PeriodState>(() => (from && to ? { ...newPeriod("range"), kind: "range", from, to } : newPeriod("all")));
  const win = periodWindow(period);
  const range: ReportRange = win ? "custom" : "all";
  const now = useMemo(() => new Date(), []);
  const inPeriod = useMemo(() => newestFirst(expenses.filter((e) => inRange(e.created_at, range, now, win))), [expenses, range, now, win]);
  const periodText = periodLabel(period);
  // A total of zero from a list that never downloaded is the lie this screen must not tell.
  // **بس القايمة اللي لسه في الطابور هي على الجهاز** (٢٣ ديسمبر ٢٠٢٦، ٣٢٢): `useNotLoaded` بتتكلم عن
  // النسخة اللي نزلت من السيرفر بس، فكانت بتحط «—» فوق شاشة فيها مصروفات مكتوبة هنا ومستنية ترفع.
  // الصفر يبان صفر، والمصروف يبان رقمه؛ «—» تفضل للحالة اللي مفيش فيها حاجة على الجهاز خالص.
  const expensesMissing = useNotLoaded("expenses") && allExpenses.length === 0;
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState(0);
  /**
   * **«اكتب المبلغ الأول» مش أول حاجة يشوفها** (٢٤ ديسمبر ٢٠٢٦، ٣٣٠): السطر كان ظاهر من أول ما
   * الفورم يفتح، قبل أي لمس — تحذير على حاجة ما عملش. بقى بيظهر بعد ما يلمس خانة المبلغ ويسيبها فاضية.
   */
  const [amountTouched, setAmountTouched] = useState(false);
  const [category, setCategory] = useState(DEFAULT_EXPENSE_CATEGORY);
  // «قسم جديد» opens a text box; otherwise the category is picked from what the shop already uses.
  const [newCategory, setNewCategory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Expense | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [search, setSearch] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  // The categories the shop already uses, most used first: the form offers them instead of asking
  // a child to spell one from memory.
  const categories = useMemo(() => expenseCategories(expenses), [expenses]);
  const total = inPeriod.reduce((s, e) => s + Number(e.amount), 0);
  const s = search.trim().toLowerCase();
  const shown = inPeriod.filter((e) => !s || `${e.description} ${e.category}`.toLowerCase().includes(s));

  // Coming from the activity log: open that expense instead of dropping him on a list.
  // Once only: بعد الحفظ أو الإلغاء القائمة بتتحدّث، وكان الإفكت بيفتح نفس المصروف تاني
  // فالفورم يفضل مفتوح على التعديل مهما عملت.
  const focusHandled = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || focusHandled.current === focus) return;
    const found = expenses.find((e) => e.id === focus);
    if (found) {
      focusHandled.current = focus;
      setEditing(found);
    }
  }, [focus, expenses]);
  const shownTotal = shown.reduce((sum, e) => sum + Number(e.amount), 0);
  const doc = () =>
    reportHtml(
      shopName(settings),
      `${t("المصروفات")} — ${periodText}`,
      shown
        .map((e) => [`${e.description} (${e.category}) — ${formatDateTime(e.created_at)}`, `${moneyWithCurrency(Number(e.amount), settings)}`] as [string, string])
        // **الورقة تقول إن الرقم مفلتر**: كانت تطبع «الإجمالي» = مجموع المعروض، والكارت فوق
        // بيقول رقم تاني، ومفيش كلمة تقول ليه (١٨ ديسمبر ٢٠٢٦). نفس اللي شاشة التحصيلات بتعمله.
        .concat([
          [t("إجمالي المعروض"), `${moneyWithCurrency(shownTotal, settings)}`] as [string, string],
          ...(shown.length !== inPeriod.length
            ? [[t("إجمالي الكل قبل الفلتر"), `${moneyWithCurrency(total, settings)}`] as [string, string]]
            : []),
        ]),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const pdf = async () => {
    try {
      const { result } = await sharePdf(doc(), `${t("المصروفات")}-${cairoDay(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };
  const csv = () =>
    downloadXlsx(
      `${t("المصروفات")}-${cairoDay(new Date())}`,
      ([[t("التاريخ"), t("الوصف"), t("التصنيف"), t("المبلغ")]] as Array<Array<string | number>>).concat(
        shown.map((e) => [formatDateTime(e.created_at), e.description, e.category, Number(e.amount)]),
      ),
    );
  const startEdit = (e: Expense) => {
    setEditing(e);
    setDesc(e.description);
    setAmount(Number(e.amount));
    setCategory(e.category);
    setReceipt(null);
    if (fileRef.current) fileRef.current.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const cancelEdit = () => {
    setEditing(null);
    setDesc("");
    setAmount(0);
    /**
     * **«اكتب المبلغ الأول» ما تفضلش مكتوبة** (٢٦ ديسمبر ٢٠٢٦، قياس على vc368: بعد إضافة مصروف
     * ٥٠ الشاشة بتفضل تقول «اكتب المبلغ الأول» تحت الفورم الفاضي — `amount` بيترجّع صفر و
     * `amountTouched` بيفضل true، فالشرط `touched && !(amount>0)` يفضل صحيح للأبد).
     * التصفير بيرجّع الفورم لحالته الأولى: مفيش تحذير قبل أي لمس.
     */
    setAmountTouched(false);
    setCategory("عام");
    setReceipt(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const openReceipt = async (path: string) => {
    const url = await receiptUrl(path);
    if (url) openExternal(url);
    else toast.error(t("تعذر فتح صورة الإيصال — اختار صورة تانية"));
  };

  const add = async () => {
    const v = amount;
    if (!desc.trim() || v <= 0) {
      toast.error(t("اكتب وصفاً ومبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    try {
      const receiptPath: string | null = null;
      let receiptKey: string | undefined;
      if (receipt) {
        // The photo goes onto the device first, always. Uploading it here made saving an expense wait
        // on a request that a weak connection answers slowly or not at all; the queue uploads it and
        // then sends the expense with its path.
        receiptKey = newReceiptKey();
        if (!(await putPendingReceipt(receiptKey, receipt))) {
          toast.error(t("تعذر حفظ صورة الإيصال على الجهاز — جرّب من غير الصورة"));
          return;
        }
      }
      const patch = {
        description: desc.trim(),
        category: category.trim() || "عام",
        amount: v,
        ...(receiptPath ? { receipt_path: receiptPath } : {}),
      };
      const outcome = editing
        ? await writeOrQueue({ op: "expense_update", args: { id: editing.id, patch }, ...(receiptKey ? { receiptKey } : {}) })
        : await writeOrQueue({ op: "expense", args: { description: desc.trim(), category: category.trim() || "عام", amount: v, receipt_path: receiptPath }, ...(receiptKey ? { receiptKey } : {}) });
      if (outcome === "queued") {
        // The queued write is the row on the screen: useExpensesWithPending draws it. Putting a
        // second copy in the cache here is what made one 250 expense read twice and the total 500
        // until the connection came back.
        const wasEditing = !!editing;
        cancelEdit();
        toast.success(wasEditing ? t("التعديل اتحفظ على الجهاز وبيتبعت لوحده") : t("اتحفظ على الجهاز وبيتبعت لوحده"));
        interstitialAtBreak();
        return;
      }
      await qc.invalidateQueries({ queryKey: ["expenses"] });
      const wasEditing = !!editing;
      cancelEdit();
      toast.success(wasEditing ? t("تم تعديل المصروف") : t("تم تسجيل المصروف"));
      interstitialAtBreak();
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ — جرّب تاني"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: Expense) => {
    try {
      const outcome = await writeOrQueue({ op: "expense_delete", args: { id: e.id } });
      if (outcome === "queued") {
        qc.setQueryData<Expense[]>(["expenses"], (old) => (old ?? []).filter((x) => x.id !== e.id));
        toast.success(t("اتحذف على الجهاز وبيتبعت لوحده"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["expenses"] });
    } catch {
      toast.error(t("تعذر الحذف — جرّب تاني"));
    }
  };

  return (
    <div>
      <PageHeader
        back
        stackActions
        title={t("المصروفات")}
        actions={
          <div className="flex w-full items-center gap-1.5">
            <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("طباعة")} onClick={() => void printDoc(doc())} disabled={shown.length === 0}><Printer className="size-5" /></Button>
            <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("مشاركة PDF")} onClick={() => void pdf()} disabled={shown.length === 0}><FileDown className="size-5" /></Button>
            <ExportButton onExport={csv} disabled={shown.length === 0}><Sheet className="size-5" /></ExportButton>
          </div>
        }
      />
      <BranchLine view={branchView} />
      <PeriodPicker value={period} onChange={setPeriod} />
      <div className="rounded-2xl bg-tile-1 p-4 text-tile-foreground shadow-card">
        <p className="text-sm opacity-90">{t("إجمالي المصروفات")} — {periodText}</p>
        {/* No expenses is not «0»: a confident zero looks like a month he spent nothing in, when it
            may simply be a month he has not recorded yet. */}
        {expensesMissing ? (
          /**
           * **«0 ج.م» زي باقي البرنامج** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): كان بيطلع «—» في نفس
           * المكان اللي كل شاشة تانية بتكتب فيه «0 ج.م»، فالإجمالي يبان مختلف عن باقي البرنامج.
           * الصفر بيتكتب زي ما هو، والتحذير إن القايمة لسه ما نزلتش بيتقال تحته بكلام صريح.
           */
          <p className="font-display text-3xl font-extrabold tabular-nums">
            <Money value={total} settings={settings} />
          </p>
        ) : total > 0 ? (
          <p className="font-display text-3xl font-extrabold tabular-nums"><Money value={total} settings={settings} /></p>
        ) : (
          // **الرقم مكان الرقم**: «مفيش مصروفات» كانت بتاخد مكان الإجمالي بخط كبير؛ الصفر هو
          // الإجابة، والكلام مكانه تحت في القايمة (٢٣ ديسمبر ٢٠٢٦).
          <p className="font-display text-3xl font-extrabold tabular-nums">
            <Money value={0} settings={settings} />
          </p>
        )}
      </div>
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث في المصروفات...")} />
      </div>
      <div className="mt-3 space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
        {/* One row per field, each label next to its own box: side-by-side boxes left him typing the
            category into what he read as the amount row, and the form then refused a filled form. */}
        <div className="space-y-1.5">
          <Label htmlFor="exp-desc">{t("الوصف")}</Label>
          <Input id="exp-desc" placeholder={t("مثال: مغسلة")} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="exp-amount">{t("المبلغ")}</Label>
          <NumberField
            id="exp-amount"
            placeholder={t("مثلاً قيمة المصروف")}
            value={amount}
            onValue={(v) => {
              setAmountTouched(true);
              setAmount(v);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="exp-cat">{t("التصنيف")}</Label>
          {newCategory ? (
            <div className="flex gap-2">
              <Input
                id="exp-cat"
                autoFocus
                placeholder={t("اسم القسم الجديد")}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setNewCategory(false);
                  setCategory(DEFAULT_EXPENSE_CATEGORY);
                }}
              >
                {t("إلغاء")}
              </Button>
            </div>
          ) : (
            <select
              id="exp-cat"
              aria-label={t("التصنيف")}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={category}
              onChange={(e) => {
                if (e.target.value === "__new") {
                  setNewCategory(true);
                  setCategory("");
                  return;
                }
                setCategory(e.target.value);
              }}
            >
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
              <option value="__new">{t("+ قسم جديد")}</option>
            </select>
          )}
        </div>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" className="w-full" onClick={() => fileRef.current?.click()}>
          <Camera /> {receipt ? t("صورة الإيصال جاهزة — {name}", { name: receipt.name }) : t("إرفاق صورة إيصال (اختياري)")}
        </Button>
        {/* An expense of zero is not an expense: the button waits for a real amount, and says so. */}
        {amountTouched && !(Number(amount) > 0) && (
          <p className="text-center text-xs font-semibold text-muted-foreground">
            {/* المبلغ السالب مش «مبلغ ناقص» — رسالة تانية تقول السبب (٢٦ ديسمبر ٢٠٢٦). */}
            {Number(amount) < 0 ? t("المبلغ لازم يكون أكبر من صفر") : t("اكتب المبلغ الأول")}
          </p>
        )}
        {/* **الزرار الرمادي بيقول ناقص إيه** (٢٦ ديسمبر ٢٠٢٦): القرار المسجّل إن السطر مش أول حاجة
            يشوفها — فبيظهر بعد **دوسة على الزرار** وهو ناقص، ويختفي أول ما يكتب مبلغ. */}
        <Button
          className="w-full"
          onClick={() => {
            if (!(Number(amount) > 0)) {
              setAmountTouched(true);
              return;
            }
            add();
          }}
          disabled={saving}
          aria-disabled={!(Number(amount) > 0)}
        >
          <Plus /> {saving ? "..." : editing ? t("حفظ التعديل") : t("إضافة مصروف")}
        </Button>
        {editing && (
          <Button variant="outline" className="w-full" onClick={cancelEdit} disabled={saving}>{t("إلغاء التعديل")}</Button>
        )}
      </div>
      <div className="mt-3 space-y-2">
        {shown.map((e) => (
          <div key={e.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{e.description}</p>
              <p className="text-xs text-muted-foreground">{e.category} • {formatDateTime(e.created_at)}</p>
            </div>
            <span className={`font-bold ${moneyTone(e.amount, "text-destructive-deep")}`}><Money value={e.amount} settings={settings} /></span>
            {e.receipt_path && (
              <Button variant="ghost" size="icon" aria-label={t("عرض الإيصال")} onClick={() => void openReceipt(e.receipt_path as string)}><Paperclip className="text-info" /></Button>
            )}
            <Button variant="ghost" size="icon" aria-label={t("تعديل")} onClick={() => startEdit(e)}><Pencil className="text-info" /></Button>
            <Button variant="ghost" size="icon" aria-label={t("حذف")} onClick={() => setToDelete(e)}><Trash2 className="text-destructive-deep" /></Button>
          </div>
        ))}
        {/* فاضي = سطر واحد تحت الفورم على طول، مش مساحة ميتة تحت الشاشة */}
        {shown.length === 0 && (
          <p className="py-2 text-center text-sm text-muted-foreground">{t("مفيش مصروفات في الفترة دي")}</p>
        )}
      </div>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف المصروف")} description={t("حذف \"{v0}\"؟", { v0: toDelete?.description ?? "" })} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
    </div>
  );
}
