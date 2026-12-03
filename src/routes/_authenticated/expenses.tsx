import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Paperclip, Plus, Trash2 } from "lucide-react";
import { deleteRow, expensesQuery, receiptUrl, saveExpense, uploadReceipt } from "@/lib/data";
import { supabase } from "@/integrations/supabase/client";
import { formatDateTime, formatMoney, parseNumber } from "@/lib/format";
import { NumberField } from "@/components/app/NumberField";
import type { Expense } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/expenses")({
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
  const { data: expenses } = useSuspenseQuery(expensesQuery());
  const qc = useQueryClient();
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState(0);
  const [category, setCategory] = useState("عام");
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Expense | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);

  const openReceipt = async (path: string) => {
    const url = await receiptUrl(path);
    if (url) window.open(url, "_blank");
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
      if (receipt) {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user) throw new Error("not signed in");
        try {
          receiptPath = await uploadReceipt(u.user.id, receipt);
        } catch {
          toast.error(t("تعذر رفع صورة الإيصال — تأكد أن التخزين مفعّل ثم حاول مرة أخرى"));
          return;
        }
      }
      await saveExpense({ description: desc.trim(), category: category.trim() || "عام", amount: v, receipt_path: receiptPath });
      await qc.invalidateQueries({ queryKey: ["expenses"] });
      setDesc("");
      setAmount(0);
      setReceipt(null);
      if (fileRef.current) fileRef.current.value = "";
      toast.success(t("تم تسجيل المصروف"));
    } catch {
      toast.error(t("تعذر الحفظ"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (e: Expense) => {
    try {
      await deleteRow("expenses", e.id);
      await qc.invalidateQueries({ queryKey: ["expenses"] });
    } catch {
      toast.error(t("تعذر الحذف"));
    }
  };

  return (
    <div>
      <PageHeader back title={t("المصروفات")} />
      <div className="rounded-2xl bg-tile-8 p-4 text-tile-foreground shadow-card">
        <p className="text-sm opacity-90">{t("إجمالي المصروفات")}</p>
        <p className="font-display text-3xl font-extrabold">{formatMoney(total)}</p>
      </div>
      <div className="mt-3 space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
        <Input placeholder={t("وصف المصروف")} value={desc} onChange={(e) => setDesc(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <NumberField placeholder={t("المبلغ")} value={amount} onValue={setAmount} />
          <Input placeholder={t("التصنيف (عام، مواصلات...)")} value={category} onChange={(e) => setCategory(e.target.value)} />
        </div>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" className="w-full" onClick={() => fileRef.current?.click()}>
          <Camera /> {receipt ? t("صورة الإيصال جاهزة — {name}", { name: receipt.name }) : t("إرفاق صورة إيصال (اختياري)")}
        </Button>
        <Button className="w-full" onClick={add} disabled={saving}><Plus /> {saving ? "..." : t("إضافة مصروف")}</Button>
      </div>
      <div className="mt-3 space-y-2">
        {expenses.map((e) => (
          <div key={e.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{e.description}</p>
              <p className="text-xs text-muted-foreground">{e.category} • {formatDateTime(e.created_at)}</p>
            </div>
            <span className="font-bold text-destructive">{formatMoney(e.amount)}</span>
            {e.receipt_path && (
              <Button variant="ghost" size="icon" aria-label={t("عرض الإيصال")} onClick={() => void openReceipt(e.receipt_path as string)}><Paperclip className="text-info" /></Button>
            )}
            <Button variant="ghost" size="icon" aria-label={t("حذف")} onClick={() => setToDelete(e)}><Trash2 className="text-destructive" /></Button>
          </div>
        ))}
        {expenses.length === 0 && <EmptyState>{t("لا توجد مصروفات")}</EmptyState>}
      </div>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("حذف المصروف")} description={t("حذف \"{v0}\"؟", { v0: toDelete?.description ?? "" })} confirmLabel={t("حذف")} onConfirm={() => toDelete && remove(toDelete)} />
    </div>
  );
}
