import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { NotAllowedError, settingsQuery, updatePayment } from "@/lib/data";
import { Money } from "@/components/app/Money";
import { useQuery } from "@tanstack/react-query";
import { directionOf, voucherEffect } from "@/lib/accounting";
import { formatMoney, moneyWithCurrency } from "@/lib/format";
import { balanceSide, sideAmount } from "@/lib/share";
import { usePartyBalanceMapDeviceFirst } from "@/lib/pending";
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
import { PAY_METHODS } from "@/lib/pay-methods";
import { cairoDay } from "@/lib/cairo-time";

/** How the money arrived. Stored as the Arabic word so the paper and the app say the same thing. */
const needsReference = (method: string) => method === "شيك" || method === "تحويل بنكي";
const dayOf = (iso: string) => cairoDay(iso);

/** Corrects a recorded voucher (amount, method, reference, note, day). Same rules as on the statement. */
export function VoucherEditDialog({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  const [method, setMethod] = useState("نقدي");
  const [reference, setReference] = useState("");
  const [day, setDay] = useState("");
  const [saving, setSaving] = useState(false);
  // What this voucher leaves behind, the same two lines the statement shows while he types: the
  // screen he edits from and the statement must not disagree about the same receipt.
  // الرصيد من الجهاز: النافذة ما تستناش السيرفر عشان تقول «الرصيد بعد».
  const balances = usePartyBalanceMapDeviceFirst();
  // **`useQuery` مش `useSuspenseQuery`** (٢٠ ديسمبر ٢٠٢٦): الديالوج ده بيتفتح فوق شاشة شغالة،
  // والـsuspense جواه بيوقف الشجرة كلها لو الإعدادات مش في الكاش (أول فتح، أو أوفلاين) ⇒ الشاشة
  // اللي وراه تتبدّل بالـfallback. `Money` و`currencyOf` بياخدوا `undefined` ويقولوا العملة
  // الافتراضية، فمفيش داعي نوقف حاجة.
  const { data: settings } = useQuery(settingsQuery());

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
    // **سند الصرف اللي أصله بالسالب** (مرتجع كاش بيتسجل في `payments` بمبلغ سالب): التعديل كان
    // بيرفض السالب وبيطلب مبلغ موجب، فالسند ما بيتعدلش خالص أو بيتحول لقبض (مني، ١٨ ديسمبر ٢٠٢٦).
    // السالب مقبول لو الأصل سالب، والموجب مقبول لو الأصل موجب — والإشارة ما بتتقلبش من الشاشة.
    const negativeOrigin = Number(payment.amount) < 0;
    if (negativeOrigin ? amount >= 0 : amount <= 0) {
      toast.error(negativeOrigin ? t("المبلغ لازم يفضل بالسالب — ده سند صرف") : t("اكتب مبلغاً صحيحاً"));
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
      toast.success(outcome === "queued" ? t("اتحفظ على الجهاز وبيتبعت لوحده") : t("تم تعديل السند"));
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
            <NumberField autoFocus placeholder={t("سيبه فاضي لو مفيش")} value={amount} onValue={setAmount} />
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
          {(() => {
            if (!payment || amount === 0) return null;
            const current = balances?.map.get(`${payment.party_type}:${payment.party_id}`);
            // No figure on the device for this party: say nothing rather than print a number
            // nobody computed.
            if (current === undefined) return null;
            const isSupplier = payment.party_type === "supplier";
            const dir = directionOf(payment);
            const was = voucherEffect(payment.party_type, payment.direction, Number(payment.amount) || 0);
            const now = voucherEffect(payment.party_type, dir, amount);
            const before = Math.round((current - was) * 100) / 100;
            const after = Math.round((before + now) * 100) / 100;
            return (
              <div className="rounded-xl border border-border bg-secondary/40 p-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{t("الرصيد قبل")}</span>
                  <span className="font-bold">
                    <Money value={before} settings={settings} />
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-muted-foreground">{t("الرصيد بعد")}</span>
                  <span className={`font-bold ${after > 0 ? (isSupplier ? "text-warning-deep" : "text-destructive-deep") : "text-success"}`}>
                    <Money value={balanceSide(after, isSupplier) ? sideAmount(after) : after} settings={settings} after={balanceSide(after, isSupplier)} />
                  </span>
                </div>
              </div>
            );
          })()}
        </div>
        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
          <Button variant="outline" onClick={onClose}>{t("إلغاء")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
