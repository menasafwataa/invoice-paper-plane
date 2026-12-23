import { round2 } from "@/lib/format";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { CalendarClock, Check, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { chequesQuery, collectedOn, editCheque, partiesQuery, settingsQuery } from "@/lib/data";
import { parseNumber, arabicCount} from "@/lib/format";
import { Money, moneyTone } from "@/components/app/Money";
import { writeOrQueue, type WriteOp } from "@/lib/write-queue";
import { applyQueuedChequeWrites, queuedCollectPaymentId, usePendingWrites } from "@/lib/pending";
import type { Cheque, Party } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { COMPANY_ADMIN, deviceAllows } from "@/lib/role-gate";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { DateField } from "@/components/app/DateField";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/lib/i18n";
import { errorHint } from "@/lib/errors";
import { useNotLoaded } from "@/lib/offline-status";
import { featureUnlocked } from "@/lib/license";
import { LockedFeature } from "@/components/app/LockedFeature";
import { cairoDay, cairoMonth } from "@/lib/cairo-time";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/cheques")({
  head: () => ({
    meta: [
      { title: "الشيكات — المندوب" },
      { name: "description", content: "شيكات العملاء: المبلغ ورقم الشيك والبنك وتاريخ الاستحقاق، مع المتأخر والمستحق قريباً والتحصيل والارتجاع." },
      { property: "og:title", content: "الشيكات — المندوب" },
      { property: "og:description", content: "متابعة شيكات العملاء وتحصيلها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(chequesQuery()).catch(() => []),
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(settingsQuery()).catch(() => null),
    ]),
  component: ChequesPage,
});

/** Today as YYYY-MM-DD on the Cairo calendar, the same day the home screen watches. */
function todayKey(): string {
  return cairoDay(new Date());
}

function daysBetween(fromKey: string, toKey: string): number {
  const a = new Date(`${fromKey}T00:00:00`).getTime();
  const b = new Date(`${toKey}T00:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function dayLabel(key: string): string {
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

/** لون شارة حالة الشيك: نفس عيلة ألوان شارات الفواتير، والأبيض فوقهم كلهم. */
const CHEQUE_BADGE: Record<Cheque["status"], string> = {
  pending: "bg-badge-cheque-pending",
  collected: "bg-badge-cheque-collected",
  returned: "bg-badge-cheque-returned",
};

type Filter = "all" | "pending" | "collected" | "returned";

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "pending", label: "تحت التحصيل" },
  { key: "collected", label: "محصل" },
  { key: "returned", label: "مرتجع" },
];

type Form = { customer_id: string; customer_name: string; amount: string; cheque_number: string; bank: string; due_date: string; notes: string };

const EMPTY: Form = { customer_id: "", customer_name: "", amount: "", cheque_number: "", bank: "", due_date: "", notes: "" };

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الشيكات: صلاحية «الشيكات».
 */
function ChequesPage() {
  const denied = useDenied("cheques", "الشيكات");
  if (denied) return denied;
  return <ChequesPageBody />;
}

function ChequesPageBody() {
  const { user } = Route.useRouteContext();
  const { data: settings } = useQuery(settingsQuery());
  if (!settings) {
    return (
      <div>
        <PageHeader title={t("الشيكات")} back />
        <NotLoadedState what={t("الشيكات")} queryKey={["settings"]} />
      </div>
    );
  }
  if (!featureUnlocked("cheques")) {
    return (
      <div>
        <PageHeader title={t("الشيكات")} back />
        <LockedFeature feature="cheques" />
      </div>
    );
  }
  return <ChequesLoaded />;
}

function ChequesLoaded() {
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const { data: settings } = useQuery(settingsQuery());
  const { data: allCheques } = useSuspenseQuery(chequesQuery());
  // A cheque is one branch's work: an owner or manager working in one branch sees that branch's.
  const branchView = useBranchView();
  // اللي لسه على الجهاز بيدخل القايمة: شيك اتسجل بلا نت كان بيختفي بعد رسالة «اتسجل».
  const pendingWrites = usePendingWrites();
  const cheques = useMemo(
    () => filterByBranch(applyQueuedChequeWrites(allCheques, pendingWrites), branchView),
    [allCheques, pendingWrites, branchView],
  );
  // سجل الشيكات مش على الجهاز: رسالة «مفيش شيكات» تحت بتخلّيه يسجّل من الأول ويضيّع اللي موجود،
  // فالسطر ده بيقول الحقيقة قبلها.
  const chequesMissing = useNotLoaded("cheques");
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const [filter, setFilter] = useState<Filter>("pending");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Cheque | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Cheque | null>(null);

  const today = todayKey();

  const groups = useMemo(() => {
    const pending = cheques.filter((c) => c.status === "pending");
    return {
      pending,
      overdue: pending.filter((c) => c.due_date < today),
      soon: pending.filter((c) => c.due_date >= today && daysBetween(today, c.due_date) <= 30),
      later: pending.filter((c) => daysBetween(today, c.due_date) > 30),
      collected: cheques.filter((c) => c.status === "collected"),
      returned: cheques.filter((c) => c.status === "returned"),
    };
  }, [cheques, today]);

  const totals = useMemo(() => {
    // **مجموع الشيكات مقرّب** (٢٢ ديسمبر ٢٠٢٦): الجمع الخام كان بيطلع قرش زيادة/ناقص عن مجموع الصفوف.
    const sum = (list: Cheque[]) => round2(list.reduce((n, c) => n + round2(Number(c.amount || 0)), 0));
    const month = today.slice(0, 7);
    return {
      pending: sum(groups.pending),
      overdue: sum(groups.overdue),
      // **شهر القاهرة مش UTC**: `collected_at` UTC، وشيك اتحصّل ١ ديسمبر ٠٠:٣٠ القاهرة = ٣٠ نوفمبر
      // UTC — كان بيتحسب في نوفمبر ويغيب عن «محصل الشهر ده» (١٨ ديسمبر ٢٠٢٦).
      collected: sum(groups.collected.filter((c) => c.collected_at && cairoMonth(c.collected_at) === month)),
    };
  }, [groups, today]);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["cheques"] }),
      qc.invalidateQueries({ queryKey: ["payments"] }),
      qc.invalidateQueries({ queryKey: ["party_balances"] }),
      qc.invalidateQueries({ queryKey: ["home_summary"] }),
    ]);
  };

  const startNew = () => {
    setEditing(null);
    setForm({ ...EMPTY, due_date: today });
    setOpen(true);
  };

  const startEdit = (c: Cheque) => {
    setEditing(c);
    setForm({
      customer_id: c.customer_id ?? "",
      customer_name: c.customer_name ?? "",
      amount: String(c.amount),
      cheque_number: c.cheque_number ?? "",
      bank: c.bank ?? "",
      due_date: c.due_date,
      notes: c.notes ?? "",
    });
    setOpen(true);
  };

  // Supabase errors are plain objects, not Errors: read the message off either shape, never swallow it.
  const failure = (error: unknown, fallback: string) => toast.error(errorHint(error) || fallback, { duration: 8000 });

  const save = async () => {
    const amount = parseNumber(form.amount);
    const missing = !form.customer_id ? t("اختار العميل") : !(amount > 0) ? t("اكتب مبلغ صحيح") : !form.due_date ? t("اختار تاريخ الاستحقاق") : null;
    if (missing) {
      toast.error(missing);
      return;
    }
    const draft = {
      customer_id: form.customer_id,
      customer_name: form.customer_name || customers.find((p) => p.id === form.customer_id)?.name || null,
      amount,
      cheque_number: form.cheque_number.trim() || null,
      bank: form.bank.trim() || null,
      due_date: form.due_date,
      notes: form.notes.trim() || null,
    };
    setBusy("save");
    try {
      // **الشيك المحصل فلوسه في سند قبض، والتعديل لازم يحرّكه معاه**: الطابور بيكتب صف الشيك بس
      // (`cheque_update` -> `updateCheque`)، فالسند بيفضل بالمبلغ/الطرف القديم ورصيد العميل يفضل
      // غلط والشيك يقول حاجة تانية (١٨ ديسمبر ٢٠٢٦). `editCheque` في data.ts بيعمل الاتنين.
      // وهو كتابة على السيرفر (بيغيّر طرف السند كمان)، فالتعديل ده محتاج نت: أوفلاين بنقولها
      // صريح بدل ما نحفظ نص التعديل ونسيب الفلوس على القديم.
      const collectQueued = editing ? queuedCollectPaymentId(pendingWrites, editing.id) : null;
      if (editing && editing.status === "collected") {
        if (collectQueued) {
          toast.error(t("التحصيل لسه على الموبايل — استنى ما يتبعت، وبعدها عدّل الشيك"));
          return;
        }
        try {
          await editCheque(editing, draft);
        } catch (error) {
          failure(error, t("تعديل شيك محصل محتاج نت — عشان يتحرك معاه القبض اللي في حساب العميل"));
          return;
        }
        await refresh();
        setOpen(false);
        toast.success(t("اتعدل الشيك — والقبض اللي في حساب العميل اتحرك معاه"));
        return;
      }
      // On the device first: the cheque is recorded even with no signal, and the server hears
      // about it in the background.
      const how = editing
        ? await writeOrQueue({ op: "cheque_update", args: { id: editing.id, patch: draft } })
        : await writeOrQueue({ op: "cheque", args: draft });
      await refresh();
      setOpen(false);
      // اللي على الجهاز بيقول إنه على الجهاز — مش «اتسجل» وسايبه يستنى النت من غير ما يعرف.
      if (how === "queued") toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
      else toast.success(editing ? t("اتعدل الشيك") : t("اتسجل الشيك"));
    } catch (error) {
      failure(error, t("مقدرتش أحفظ الشيك"));
    } finally {
      setBusy(null);
    }
  };

  /** A cheque id for the money row, made on the device so a retried collection cannot pay twice. */
  const newId = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;

  /**
   * Every cheque action goes through the queue: a cheque is cashed at the bank, where the signal is
   * the last thing anyone has. On the device first, and the server hears about it when it can.
   */
  const act = async (c: Cheque, op: WriteOp, ok: string, fallback: string, apply: (list: Cheque[]) => Cheque[]) => {
    setBusy(c.id);
    try {
      const how = await writeOrQueue(op);
      if (how === "queued") {
        // Shown at once: a collection recorded at the bank must read as done without a signal.
        qc.setQueryData<Cheque[]>(chequesQuery().queryKey, (old) => (old ? apply(old) : old));
        toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
      } else {
        await refresh();
        toast.success(ok);
      }
      setOpen(false);
    } catch (error) {
      failure(error, fallback);
    } finally {
      setBusy(null);
    }
  };

  const row = (c: Cheque) => {
    const late = c.status === "pending" ? daysBetween(c.due_date, today) : 0;
    return (
      <button key={c.id} type="button" onClick={() => startEdit(c)} className="w-full rounded-xl border border-border bg-card p-3 text-start shadow-card active:scale-[0.99]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="whitespace-normal break-words text-sm font-bold">{c.customer_name || t("بدون اسم")}</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {c.cheque_number ? `${t("شيك")} ${c.cheque_number}` : t("بدون رقم")}
              {c.bank ? ` · ${c.bank}` : ""}
            </p>
            <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold text-tile-foreground ${CHEQUE_BADGE[c.status]}`}>
              {c.status === "pending" ? t("تحت التحصيل") : c.status === "collected" ? t("محصل") : t("مرتجع")}
            </span>
          </div>
          <div className="text-end">
            <p className="text-sm font-bold tabular-nums"><Money value={Number(c.amount)} settings={settings} /></p>
            {late > 0 ? (
              <p className="mt-0.5 text-[11px] font-bold text-destructive-deep">{t("متأخر {n} يوم", { n: arabicCount(late, "يوم", "يومين", "أيام") })}</p>
            ) : c.status === "pending" ? (
              <p className="mt-0.5 text-[11px] text-muted-foreground">{dayLabel(c.due_date)}</p>
            ) : null}
          </div>
        </div>
      </button>
    );
  };

  const section = (title: string, list: Cheque[], tone?: string) =>
    list.length > 0 && (
      <div className="mt-4">
        <h2 className={`mb-2 text-sm font-bold ${tone ?? ""}`}>
          {title} <span className="text-xs font-normal text-muted-foreground">({list.length})</span>
        </h2>
        <div className="space-y-2">{list.map(row)}</div>
      </div>
    );

  const showPending = filter === "all" || filter === "pending";
  // الدور من الجهاز (أوفلاين) — نفس `capabilities()` اللي السيرفر بيحكم بيها.
  const canAddCheque = deviceAllows(user?.id ?? null, COMPANY_ADMIN);

  return (
    <div>
      <PageHeader
        title={t("الشيكات")}
        back
        actions={
          // بوابة الدور: تسجيل شيك جديد بيمسك فلوس — مالك أو مدير. المندوب بيشوف الشيكات اللي عليه بس.
          canAddCheque ? (
          <Button size="sm" onClick={startNew}>
            <Plus className="size-4" /> {t("شيك جديد")}
          </Button>
          ) : undefined
        }
      />
      <BranchLine view={branchView} />

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-border bg-card p-2.5 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("تحت التحصيل")}</p>
          <p className="mt-0.5 text-sm font-bold tabular-nums"><Money value={totals.pending} settings={settings} /></p>
        </div>
        <div className={`rounded-xl border p-2.5 text-center shadow-card ${totals.overdue > 0 ? "border-destructive/40 bg-destructive-soft" : "border-border bg-card"}`}>
          <p className="text-[11px] text-muted-foreground">{t("متأخر")}</p>
          <p className={`mt-0.5 text-sm font-bold tabular-nums ${moneyTone(totals.overdue, "text-destructive-deep")}`}><Money value={totals.overdue} settings={settings} /></p>
        </div>
        <div className="rounded-xl border border-border bg-card p-2.5 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("محصل الشهر ده")}</p>
          <p className={`mt-0.5 text-sm font-bold tabular-nums ${moneyTone(totals.collected, "text-success")}`}><Money value={totals.collected} settings={settings} /></p>
        </div>
      </div>

      {groups.overdue.length > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-destructive-soft p-3 text-sm font-semibold text-destructive-deep">
          <CalendarClock className="size-4 shrink-0" />
          {t("تنبيه: {n} شيك متأخر — لازم تتابعهم", { n: groups.overdue.length })}
        </div>
      )}
      {groups.overdue.length === 0 && groups.soon.length > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-warning/10 p-3 text-sm font-semibold text-warning-deep">
          <CalendarClock className="size-4 shrink-0" />
          {t("فيه {n} شيك مستحق خلال 30 يوم", { n: groups.soon.length })}
        </div>
      )}

      {chequesMissing && (
        <p className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("سجل الشيكات لسه ما نزلش على الجهاز — القايمة تحت ناقصة، متسجّلش من الأول.")}
        </p>
      )}

      <div className="mt-3 grid grid-cols-4 gap-1.5">
        {FILTERS.map((f) => (
          <Button key={f.key} variant={filter === f.key ? "default" : "outline"} className="h-9 px-1 text-xs" onClick={() => setFilter(f.key)}>
            {t(f.label)}
          </Button>
        ))}
      </div>

      {showPending && section(t("متأخرة"), groups.overdue, "text-destructive-deep")}
      {showPending && section(t("مستحقة خلال 30 يوم"), groups.soon)}
      {showPending && section(t("بعد كده"), groups.later)}
      {(filter === "all" || filter === "collected") && section(t("محصلة"), groups.collected, "text-success")}
      {(filter === "all" || filter === "returned") && section(t("مرتجعة"), groups.returned, "text-destructive-deep")}

      {cheques.length === 0 && <EmptyState>{t("مفيش شيكات مسجلة. سجّل شيك من زر «شيك جديد».")}</EmptyState>}
      {cheques.length > 0 && groups.pending.length === 0 && filter === "pending" && <EmptyState>{t("مفيش شيكات تحت التحصيل.")}</EmptyState>}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? t("تفاصيل الشيك") : t("شيك جديد")}</DialogTitle>
          </DialogHeader>

          <div>
            <Label className="text-xs font-bold">{t("العميل")}</Label>
            <Select
              value={form.customer_id}
              onValueChange={(v) => setForm((f) => ({ ...f, customer_id: v, customer_name: customers.find((p: Party) => p.id === v)?.name ?? "" }))}
            >
              <SelectTrigger>
                <SelectValue placeholder={t("اختار العميل")} />
              </SelectTrigger>
              <SelectContent>
                {customers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="ch-amount" className="text-xs font-bold">{t("المبلغ")}</Label>
              <Input id="ch-amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} inputMode="decimal" dir="ltr" />
            </div>
            <div>
              <Label htmlFor="ch-due" className="text-xs font-bold">{t("تاريخ الاستحقاق")}</Label>
              <DateField id="ch-due" value={form.due_date} onChange={(v) => setForm((f) => ({ ...f, due_date: v }))} />
            </div>
            <div>
              <Label htmlFor="ch-num" className="text-xs font-bold">{t("رقم الشيك")}</Label>
              <Input id="ch-num" value={form.cheque_number} onChange={(e) => setForm((f) => ({ ...f, cheque_number: e.target.value }))} inputMode="numeric" dir="ltr" />
            </div>
            <div>
              <Label htmlFor="ch-bank" className="text-xs font-bold">{t("البنك")}</Label>
              <Input id="ch-bank" value={form.bank} onChange={(e) => setForm((f) => ({ ...f, bank: e.target.value }))} />
            </div>
          </div>

          <div>
            <Label htmlFor="ch-notes" className="text-xs font-bold">{t("ملاحظات")}</Label>
            <Textarea id="ch-notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder={t("اختياري")} />
          </div>

          <Button disabled={busy === "save"} onClick={() => void save()}>
            {t("حفظ")}
          </Button>

          {editing && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {editing.status !== "collected" && (
                  <Button
                    variant="outline"
                    className="text-success"
                    disabled={busy === editing.id}
                    onClick={() => {
                      const paymentId = newId();
                      // يوم التحصيل هو النهاردة، مش يوم الاستحقاق المكتوب على الشيك — نفس `collectedOn()` اللي
                      // السيرفر بيكتب بيها الدفعة (`data.ts:1824`). كان الشيك بيتعلم «محصل» بتاريخ
                      // الاستحقاق لحد ما الليستة ترجع من السيرفر، وأوفلاين كان التاريخ الغلط بيفضل.
                      const collected = { ...editing, payment_id: paymentId, status: "collected" as const, collected_at: collectedOn(), returned_at: null };
                      void act(
                        editing,
                        { op: "cheque_collect", args: { cheque: collected, paymentId } },
                        t("اتحصل الشيك واتخصم من رصيد العميل"),
                        t("مقدرتش أسجل التحصيل"),
                        (list) => list.map((x) => (x.id === editing.id ? collected : x)),
                      );
                    }}
                  >
                    <Check className="size-4" /> {t("اتحصل")}
                  </Button>
                )}
                {editing.status !== "returned" && (
                  <Button
                    variant="outline"
                    className="text-destructive-deep"
                    disabled={busy === editing.id}
                    onClick={() => {
                      // الدفعة اللي الشيك عملها بتتشال معاه — حتى لو التحصيل لسه في الطابور ومعندوش
                      // `payment_id` على الصف: معرّفه بيتقرا من الطابور، وإلا الدفعة تفضل على حساب
                      // العميل للأبد (مني، ١٨ ديسمبر ٢٠٢٦).
                      const collectId = editing.payment_id ?? queuedCollectPaymentId(pendingWrites, editing.id) ?? undefined;
                      const bounced = { ...editing, status: "returned" as const, returned_at: new Date().toISOString(), collected_at: null, payment_id: null };
                      void act(
                        editing,
                        { op: "cheque_return", args: { cheque: editing, ...(collectId ? { paymentId: collectId } : {}) } },
                        t("اتسجل الشيك مرتجع، ورصيد العميل رجع زي ما كان"),
                        t("مقدرتش أسجل الارتجاع"),
                        (list) => list.map((x) => (x.id === editing.id ? bounced : x)),
                      );
                    }}
                  >
                    <Undo2 className="size-4" /> {t("مرتجع")}
                  </Button>
                )}
              </div>
              <Button variant="ghost" className="text-destructive-deep" onClick={() => setToDelete(editing)}>
                <Trash2 className="size-4" /> {t("حذف الشيك")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {editing.status === "collected"
                  ? t("الشيك ده محصل ومحسوب في رصيد العميل. لو رجع من البنك، دوس «مرتجع» وهيتشال من الرصيد.")
                  : editing.status === "returned"
                    ? t("الشيك ده مرتجع ومش محسوب في رصيد العميل.")
                    : t("الشيك لسه تحت التحصيل، ومش محسوب في رصيد العميل لحد ما تدوس «اتحصل».")}
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف الشيك")}
        description={t("هيتحذف الشيك نهائي. لو كان محصل، التحصيل هيتشال من رصيد العميل كمان.")}
        confirmLabel={t("حذف")}
        onConfirm={() => {
          const c = toDelete;
          setToDelete(null);
          if (c)
            void act(
              c,
              (() => {
                const payId = c.payment_id ?? queuedCollectPaymentId(pendingWrites, c.id);
                return { op: "cheque_delete", args: { cheque: c, ...(payId ? { paymentId: payId } : {}) } } as const;
              })(),
              t("اتحذف الشيك"),
              t("مقدرتش أحذف الشيك"),
              (list) => list.filter((x) => x.id !== c.id),
            );
        }}
      />
    </div>
  );
}
