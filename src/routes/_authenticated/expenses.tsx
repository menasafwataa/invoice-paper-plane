import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { interstitialAtBreak } from "@/lib/ads";
import { openExternal } from "@/lib/native-bridge";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, FileDown, Paperclip, Pencil, Plus, Printer, Sheet, Trash2 } from "lucide-react";
import { expensesQuery, settingsQuery, receiptUrl, uploadReceipt } from "@/lib/data";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { newReceiptKey, putPendingReceipt } from "@/lib/receipt-store";
import { useExpensesWithPending } from "@/lib/pending";
import { supabase } from "@/integrations/supabase/client";
import { formatDateTime, formatMoney, parseNumber } from "@/lib/format";
import { NumberField } from "@/components/app/NumberField";
import { Label } from "@/components/ui/label";
import type { Expense } from "@/lib/types";
import { PageHeader } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { downloadCsv } from "@/lib/csv";
import { logoSrc, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { t } from "@/lib/i18n";
import { writeOrQueue } from "@/lib/write-queue";
import { dayKey } from "@/lib/accounting";

export const Route = createFileRoute("/_authenticated/expenses")({
  validateSearch: (s: Record<string, unknown>): { focus?: string | undefined } => ({
    // A tap in the activity log lands here with the expense it wants opened.
    focus: typeof s["focus"] === "string" ? (s["focus"] as string) : undefined,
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
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(expensesQuery()),
  component: ExpensesPage,
});

function ExpensesPage() {
  const expenses = useExpensesWithPending();
  // A total of zero from a list that never downloaded is the lie this screen must not tell.
  const expensesMissing = useNotLoaded("expenses");
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState(0);
  const [category, setCategory] = useState("عام");
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Expense | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [search, setSearch] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const s = search.trim().toLowerCase();
  const shown = expenses.filter((e) => !s || `${e.description} ${e.category}`.toLowerCase().includes(s));

  // Coming from the activity log: open that expense instead of dropping him on a list.
  // Once only: بعد الحفظ أو الإلغاء القائمة بتتحدّث، وكان الإفكت بيفتح نفس المصروف تاني
  // فالفورم يفضل مفتوح على التعديل مهما عملت.
  const { focus } = Route.useSearch();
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
      settings.store_name || t("مبيعاتي"),
      t("المصروفات"),
      shown.map((e) => [`${e.description} (${e.category}) — ${formatDateTime(e.created_at)}`, `${formatMoney(Number(e.amount))} ${settings.currency}`] as [string, string]).concat([[t("الإجمالي"), `${formatMoney(shownTotal)} ${settings.currency}`]]),
      settings.currency,
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const pdf = async () => {
    try {
      const { result } = await sharePdf(doc(), `${t("المصروفات")}-${dayKey(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف"));
    }
  };
  const csv = () =>
    downloadCsv(
      `${t("المصروفات")}-${dayKey(new Date())}`,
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
    setCategory("عام");
    setReceipt(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const openReceipt = async (path: string) => {
    const url = await receiptUrl(path);
    if (url) openExternal(url);
    else toast.error(t("تعذر فتح صورة الإيصال"));
  };

  const add = async () => {
    const v = amount;
    if (!desc.trim() || v <= 0) {
      toast.error(t("اكتب وصفاً ومبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    try {
      let receiptPath: string | null = null;
      let receiptKey: string | undefined;
      if (receipt) {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user) throw new Error("not signed in");
        try {
          receiptPath = await uploadReceipt(u.user.id, receipt);
        } catch (e) {
          // No connection: the photo waits on the device with the expense and is uploaded with it.
          // It used to block the expense itself, so a receipt taken in the street lost both.
          if (!isNetworkFailure(e)) {
            toast.error(t("تعذر رفع صورة الإيصال — تأكد أن التخزين مفعّل ثم حاول مرة أخرى"));
            return;
          }
          receiptKey = newReceiptKey();
          if (!(await putPendingReceipt(receiptKey, receipt))) {
            toast.error(t("تعذر حفظ صورة الإيصال على الجهاز — جرّب من غير الصورة"));
            return;
          }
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
        // On the screen now: a queued expense used to vanish until the connection returned.
        if (!editing) {
          const row: Expense = { id: `local-${Date.now().toString(36)}`, ...patch, receipt_path: receiptPath, created_at: new Date().toISOString() };
          qc.setQueryData<Expense[]>(["expenses"], (old) => [row, ...(old ?? [])]);
        }
        const wasEditing = !!editing;
        cancelEdit();
        toast.success(wasEditing ? t("التعديل اتحفظ على الجهاز — هيتبعت لوحده أول ما النت يرجع") : t("اتحفظ على الجهاز — هيتبعت لوحده أول ما النت يرجع"));
        interstitialAtBreak();
        return;
      }
      await qc.invalidateQueries({ queryKey: ["expenses"] });
      const wasEditing = !!editing;
      cancelEdit();
      toast.success(wasEditing ? t("تم تعديل المصروف") : t("تم تسجيل المصروف"));
      interstitialAtBreak();
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: Expense) => {
    try {
      const outcome = await writeOrQueue({ op: "expense_delete", args: { id: e.id } });
      if (outcome === "queued") {
        qc.setQueryData<Expense[]>(["expenses"], (old) => (old ?? []).filter((x) => x.id !== e.id));
        toast.success(t("هيتحذف أول ما النت يرجع"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["expenses"] });
    } catch {
      toast.error(t("تعذر الحذف"));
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
            <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("تصدير CSV")} onClick={csv} disabled={shown.length === 0}><Sheet className="size-5" /></Button>
          </div>
        }
      />
      <div className="rounded-2xl bg-tile-8 p-4 text-tile-foreground shadow-card">
        <p className="text-sm opacity-90">{t("إجمالي المصروفات")}</p>
        <p className="font-display text-3xl font-extrabold">{expensesMissing ? "—" : formatMoney(total)}</p>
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
          <NumberField id="exp-amount" placeholder="0" emptyWhenZero={false} value={amount} onValue={setAmount} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="exp-cat">{t("التصنيف")}</Label>
          <Input id="exp-cat" placeholder={t("عام، مواصلات، بضاعة...")} value={category} onChange={(e) => setCategory(e.target.value)} />
        </div>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" className="w-full" onClick={() => fileRef.current?.click()}>
          <Camera /> {receipt ? t("صورة الإيصال جاهزة — {name}", { name: receipt.name }) : t("إرفاق صورة إيصال (اختياري)")}
        </Button>
        <Button className="w-full" onClick={add} disabled={saving}>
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
            <span className="font-bold text-destructive">{formatMoney(e.amount)}</span>
            {e.receipt_path && (
              <Button variant="ghost" size="icon" aria-label={t("عرض الإيصال")} onClick={() => void openReceipt(e.receipt_path as string)}><Paperclip className="text-info" /></Button>
            )}
            <Button variant="ghost" size="icon" aria-label={t("تعديل")} onClick={() => startEdit(e)}><Pencil className="text-info" /></Button>
            <Button variant="ghost" size="icon" aria-label={t("حذف")} onClick={() => setToDelete(e)}><Trash2 className="text-destructive" /></Button>
          </div>
        ))}
        {/* فاضي = سطر واحد تحت الفورم على طول، مش مساحة ميتة تحت الشاشة */}
        {shown.length === 0 && (expensesMissing ? <NotLoadedState what={t("المصروفات")} queryKey={["expenses"]} /> : <p className="py-2 text-center text-sm text-muted-foreground">{t("لا توجد مصروفات")}</p>)}
      </div>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف المصروف")} description={t("حذف \"{v0}\"؟", { v0: toDelete?.description ?? "" })} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
    </div>
  );
}
