import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { NotAllowedError, updatePayment } from "@/lib/data";
import { refreshAfterMoneyChange } from "@/lib/invoice-cache";
import { writeOrQueue } from "@/lib/write-queue";
import type { Payment } from "@/lib/types";
import { NumberField } from "@/components/app/NumberField";
import { DateField } from "@/components/app/DateField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/lib/i18n";

/** How the money arrived. Stored as the Arabic word so the paper and the app say the same thing. */
const PAY_METHODS = ["نقدي", "تحويل بنكي", "محفظة إلكترونية", "شيك"];
const needsReference = (method: string) => method === "شيك" || method === "تحويل بنكي";
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Corrects a recorded voucher (amount, method, reference, note, day). Same rules as on the statement. */
export function VoucherEditDialog({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  const [method, setMethod] = useState("نقدي");
  const [reference, setReference] = useState("");
  const [day, setDay] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) return;
    setAmount(Number(payment.amount));
    setNote(payment.notes ?? "");
    setMethod(payment.method || "نقدي");
    setReference(payment.reference ?? "");
    setDay(dayOf(payment.created_at));
  }, [payment]);

  const save = async () => {
    if (!payment) return;
    if (amount <= 0) {
      toast.error(t("اكتب مبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    try {
      const patch: Parameters<typeof updatePayment>[1] = {
        amount,
        notes: note.trim() || null,
        method,
        reference: needsReference(method) ? reference.trim() || null : null,
      };
      // Only a changed day moves the voucher; it keeps its time of day.
      if (day && day !== dayOf(payment.created_at)) {
        const old = new Date(payment.created_at);
        const moved = new Date(`${day}T00:00:00`);
        moved.setHours(old.getHours(), old.getMinutes(), old.getSeconds());
        patch.created_at = moved.toISOString();
      }
      const outcome = await writeOrQueue({ op: "payment_update", args: { id: payment.id, patch } });
      qc.setQueryData<Payment[]>(["payments"], (rows) => rows?.map((x) => (x.id === payment.id ? { ...x, ...patch } : x)));
      if (outcome === "saved") {
        await qc.invalidateQueries({ queryKey: ["payments"] });
        refreshAfterMoneyChange(qc);
      }
      toast.success(outcome === "queued" ? t("اتحفظ على الجهاز — هيتبعت لوحده أول ما النت يرجع") : t("تم تعديل السند"));
      onClose();
    } catch (e) {
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بتعديل السند ده — كلّم صاحب الحساب") : t("تعذر تعديل السند"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!payment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("تعديل السند")}</DialogTitle></DialogHeader>
        <div className="space-y-2.5">
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("المبلغ")}
            <NumberField autoFocus placeholder="0" value={amount} onValue={setAmount} />
          </label>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger aria-label={t("طريقة الدفع")}><SelectValue placeholder={t("طريقة الدفع")} /></SelectTrigger>
            <SelectContent>
              {PAY_METHODS.map((m) => <SelectItem key={m} value={m}>{t(m)}</SelectItem>)}
            </SelectContent>
          </Select>
          {needsReference(method) && <Input placeholder={method === "شيك" ? t("رقم الشيك") : t("رقم التحويل")} value={reference} onChange={(e) => setReference(e.target.value)} />}
          <Input placeholder={t("ملاحظات (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} />
          <label className="block space-y-1 text-xs text-muted-foreground">{t("التاريخ")}<DateField value={day} onChange={setDay} /></label>
        </div>
        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
          <Button variant="outline" onClick={onClose}>{t("إلغاء")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
