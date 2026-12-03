import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileDown, HandCoins, Plus, Printer } from "lucide-react";
import { addAdvance, advancesQuery, settingsQuery, teamQuery } from "@/lib/data";
import { formatDateTime, formatMoney, parseNumber } from "@/lib/format";
import { logoSrc, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { SearchBox } from "@/components/app/SearchBox";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/custody")({
  head: () => ({
    meta: [
      { title: "العهدة والسلف — المندوب" },
      { name: "description", content: "صندوق نقدية كل مندوب: تسليم العهدة وتسوياتها." },
      { property: "og:title", content: "العهدة والسلف — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([qc.ensureQueryData(advancesQuery()), qc.ensureQueryData(settingsQuery()), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: Custody,
});

function Custody() {
  const { data: advances } = useSuspenseQuery(advancesQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState("");
  const [kind, setKind] = useState<"give" | "settle">("give");
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const me = team?.me ?? null;
  const members = team?.members ?? [];
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.display_name || members.find((m) => m.user_id === id)?.rep_code || id.slice(0, 6);

  const balances = new Map<string, number>();
  for (const a of advances) balances.set(a.member_id, (balances.get(a.member_id) ?? 0) + (a.kind === "give" ? Number(a.amount) : -Number(a.amount)));
  const list = [...advances].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const q = search.trim().toLowerCase();
  const shown = list.filter((a) => !q || `${nameOf(a.member_id)} ${a.note ?? ""}`.toLowerCase().includes(q));
  const doc = () =>
    reportHtml(
      settings.store_name || t("مبيعاتي"),
      t("العهدة والسلف"),
      [...balances.entries()]
        .map(([id, bal]) => [nameOf(id), `${formatMoney(bal)} ${settings.currency}`] as [string, string])
        .concat(shown.map((a) => [`${nameOf(a.member_id)} — ${a.kind === "give" ? t("تسليم عهدة") : t("تسوية")} — ${formatDateTime(a.created_at)}${a.note ? ` — ${a.note}` : ""}`, `${a.kind === "give" ? "+" : "−"}${formatMoney(a.amount)}`] as [string, string])),
      settings.currency,
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const pdf = async () => {
    try {
      const { result } = await sharePdf(doc(), `${t("العهدة والسلف")}-${new Date().toISOString().slice(0, 10)}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف"));
    }
  };

  const save = async () => {
    const v = amount;
    if (!member || v <= 0) {
      toast.error(t("اختر المندوب واكتب مبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    try {
      await addAdvance({ member_id: member, kind, amount: v, note: note.trim() || null });
      await qc.invalidateQueries({ queryKey: ["advances"] });
      setOpen(false);
      setAmount(0);
      setNote("");
      toast.success(t("تم الحفظ"));
    } catch {
      toast.error(t("تعذر الحفظ"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        back
        title={t("العهدة والسلف")}
        actions={isAdmin ? <Button onClick={() => { setMember(members.find((m) => m.user_id !== me?.user_id)?.user_id ?? me?.user_id ?? ""); setOpen(true); }}><Plus /> {t("حركة جديدة")}</Button> : undefined}
      />
      <div className="mt-3 flex gap-2">
        <div className="flex-1"><SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو الملاحظة...")} /></div>
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("طباعة")} onClick={() => void printDoc(doc())} disabled={list.length === 0}><Printer className="size-5" /></Button>
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("مشاركة PDF")} onClick={() => void pdf()} disabled={list.length === 0}><FileDown className="size-5" /></Button>
      </div>
      <div className="space-y-2">
        {[...balances.entries()].map(([id, bal]) => (
          <div key={id} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
            <p className="font-bold">{nameOf(id)}</p>
            <p className={`text-lg font-bold ${bal >= 0 ? "text-primary" : "text-destructive"}`}>{formatMoney(bal)} {settings.currency}</p>
          </div>
        ))}
        {balances.size === 0 && <EmptyState>{t("لا توجد عهدة مسجلة بعد")}</EmptyState>}
      </div>
      <h2 className="mt-5 mb-2 text-sm font-bold">{t("الحركات")}</h2>
      <div className="space-y-2">
        {shown.map((a) => (
          <div key={a.id} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">{nameOf(a.member_id)} — {a.kind === "give" ? t("تسليم عهدة") : t("تسوية")}</p>
              <span className={`font-bold ${a.kind === "give" ? "text-success" : "text-destructive"}`}>{a.kind === "give" ? "+" : "−"}{formatMoney(a.amount)}</span>
            </div>
            <p className="text-xs text-muted-foreground">{formatDateTime(a.created_at)}{a.note ? ` — ${a.note}` : ""}</p>
          </div>
        ))}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("حركة عهدة")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <div className="flex gap-1.5">
              <Button size="chip" variant={kind === "give" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("give")}>{t("تسليم عهدة")}</Button>
              <Button size="chip" variant={kind === "settle" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("settle")}>{t("تسوية")}</Button>
            </div>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={member} onChange={(e) => setMember(e.target.value)}>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>)}
            </select>
            <NumberField placeholder={t("المبلغ")} value={amount} onValue={setAmount} />
            <Input placeholder={t("ملاحظة (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {list.length === 0 && balances.size > 0 && null}
      <HandCoins className="hidden" />
    </div>
  );
}
