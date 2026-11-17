import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileText, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { deleteRow, invoicesQuery, partiesQuery, paymentsQuery, upsertParty } from "@/lib/data";
import { partyBalance } from "@/lib/accounting";
import { formatMoney, parseNumber } from "@/lib/format";
import type { Party, PartyKind } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/parties")({
  validateSearch: (s: Record<string, unknown>): { kind: PartyKind } => ({ kind: s["kind"] === "suppliers" ? "suppliers" : "customers" }),
  head: () => ({
    meta: [
      { title: "العملاء والموردين — المندوب" },
      { name: "description", content: "قائمة العملاء والموردين مع الأرصدة المستحقة وكشوف الحساب." },
      { property: "og:title", content: "العملاء والموردين — المندوب" },
      { property: "og:description", content: "قائمة العملاء والموردين والأرصدة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({ kind: search.kind }),
  loader: ({ context: { queryClient: qc }, deps }) =>
    Promise.all([qc.ensureQueryData(partiesQuery(deps.kind)), qc.ensureQueryData(invoicesQuery()), qc.ensureQueryData(paymentsQuery())]),
  component: PartiesPage,
});

const EMPTY = { name: "", phone: "", address: "", opening: "" };

function PartiesPage() {
  const { kind } = Route.useSearch();
  const isSupplier = kind === "suppliers";
  const partyType = isSupplier ? "supplier" : "customer";
  const { data: parties } = useSuspenseQuery(partiesQuery(kind));
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Party | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Party | null>(null);

  const openNew = () => { setEditing(null); setForm(EMPTY); setOpen(true); };
  const openEdit = (p: Party) => {
    setEditing(p);
    setForm({ name: p.name, phone: p.phone ?? "", address: p.address ?? "", opening: String(p.opening_balance) });
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t("اكتب الاسم"));
      return;
    }
    setSaving(true);
    try {
      await upsertParty(kind, editing?.id ?? null, {
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        address: form.address.trim() || null,
        opening_balance: parseNumber(form.opening) * (form.opening.trim().startsWith("-") ? -1 : 1),
      });
      await qc.invalidateQueries({ queryKey: [kind] });
      setOpen(false);
      toast.success(t("تم الحفظ"));
    } catch {
      toast.error(t("تعذر الحفظ"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: Party) => {
    try {
      await deleteRow(kind, p.id);
      await qc.invalidateQueries({ queryKey: [kind] });
      toast.success(t("تم الحذف"));
    } catch {
      toast.error(t("تعذر الحذف"));
    }
  };

  const s = search.trim().toLowerCase();
  const list = parties.filter((p) => !s || `${p.name} ${p.phone ?? ""}`.toLowerCase().includes(s));

  return (
    <div>
      <PageHeader
        back
        title={isSupplier ? t("الموردين") : t("العملاء")}
        actions={<Button onClick={openNew}><Plus /> {isSupplier ? t("مورد جديد") : t("عميل جديد")}</Button>}
      />
      <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو الهاتف...")} />
      <div className="mt-3 space-y-2">
        {list.map((p) => {
          const bal = partyBalance(p.id, p.opening_balance, invoices, payments, partyType);
          return (
            <div key={p.id} className="flex items-center gap-1 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <Link to="/statement/$kind/$id" params={{ kind, id: p.id }} className="min-w-0 flex-1">
                <p className="truncate font-bold">{p.name}</p>
                {p.phone && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Phone className="size-3" /><span dir="ltr">{p.phone}</span></p>}
                <p className={`mt-0.5 text-sm font-semibold ${bal > 0 ? (isSupplier ? "text-warning" : "text-destructive") : "text-success"}`}>
                  {isSupplier ? t("المستحق للمورد") : t("المستحق على العميل")}: {formatMoney(bal)}
                </p>
              </Link>
              <Button asChild variant="ghost" size="icon" aria-label={t("كشف حساب")}>
                <Link to="/statement/$kind/$id" params={{ kind, id: p.id }}><FileText className="text-info" /></Link>
              </Button>
              <Button variant="ghost" size="icon" aria-label={t("تعديل")} onClick={() => openEdit(p)}><Pencil className="text-muted-foreground" /></Button>
              <Button variant="ghost" size="icon" aria-label={t("حذف")} onClick={() => setToDelete(p)}><Trash2 className="text-destructive" /></Button>
            </div>
          );
        })}
        {list.length === 0 && <EmptyState>{t("لا توجد بيانات — أضف أول")} {isSupplier ? t("مورد") : t("عميل")}</EmptyState>}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader className="text-right sm:text-right"><DialogTitle>{editing ? t("تعديل") : isSupplier ? t("مورد جديد") : t("عميل جديد")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <Input placeholder={t("الاسم *")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input placeholder={t("رقم الهاتف")} inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Input placeholder={t("العنوان")} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            <Input placeholder={t("رصيد افتتاحي")} inputMode="decimal" value={form.opening} onChange={(e) => setForm({ ...form, opening: e.target.value })} />
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={save} disabled={saving}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف")}
        description={t("حذف \"{v0}\"؟ تبقى فواتيره محفوظة باسمه.", { v0: toDelete?.name ?? "" })}
        confirmLabel={t("حذف")}
        onConfirm={() => toDelete && remove(toDelete)}
      />
    </div>
  );
}
