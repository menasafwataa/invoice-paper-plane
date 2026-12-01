import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, RefreshCw, Users } from "lucide-react";
import { joinCompany, regenerateJoinCodes, removeMember, renameCompany, setMemberRole, setMemberTarget, targetsQuery, teamQuery, transferOwnership, type MemberRole } from "@/lib/data";
import { shareText } from "@/lib/share";
import { t } from "@/lib/i18n";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const ROLE_LABEL: Record<MemberRole, string> = { owner: "المالك", manager: "مدير", rep: "مندوب" };

/** Company name, role, join codes and team members. Admin actions show for owner/manager only. */
export function TeamSection() {
  // Quiet if the team tables are not installed yet (older database) or while loading.
  const { data } = useQuery(teamQuery());
  if (!data) return null;
  return <TeamBody data={data} />;
}

function TeamBody({ data }: { data: NonNullable<ReturnType<typeof useQuery<Awaited<ReturnType<NonNullable<ReturnType<typeof teamQuery>["queryFn"]>>>>>["data"]> }) {
  const qc = useQueryClient();
  const { me, members, company } = data;
  const [name, setName] = useState(company?.name ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [toRemove, setToRemove] = useState<string | null>(null);
  const [toTransfer, setToTransfer] = useState<string | null>(null);
  const { data: targets } = useQuery(targetsQuery());
  const monthKey = new Date().toISOString().slice(0, 7);
  const [targetDrafts, setTargetDrafts] = useState<Record<string, { target: string; pct: string; salary: string }>>({});

  const refresh = () => qc.invalidateQueries({ queryKey: ["team"] });
  const run = async (fn: () => Promise<unknown>, ok: string, afterAll = false) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      if (afterAll) await qc.invalidateQueries();
      else await refresh();
    } catch (e) {
      toast.error((e as Error)?.message || t("تعذر تنفيذ العملية"));
    } finally {
      setBusy(false);
    }
  };

  if (!me) return null;
  const isOwner = me.role === "owner";
  const isAdmin = isOwner || me.role === "manager";
  const alone = members.length <= 1;
  const copy = async (label: string, value: string) => {
    const r = await shareText(`${t("كود الانضمام ({label}): {code}", { label, code: value })}`);
    if (r === "copied") toast.success(t("تم النسخ"));
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold"><Users className="size-5 text-primary" /> {t("الشركة والفريق")}</div>
      <p className="text-sm">
        {t("دورك:")} <b>{t(ROLE_LABEL[me.role])}</b>
        {me.rep_code ? <span className="text-muted-foreground"> — {t("كود المندوب")} {me.rep_code}</span> : null}
      </p>
      {!isAdmin && <p className="text-xs text-muted-foreground">{t("كمندوب ترى فواتيرك وسنداتك ومصروفاتك فقط، والأصناف والعملاء مشتركة مع الشركة.")}</p>}

      {isAdmin && company && (
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("اسم الشركة")} />
          <Button variant="outline" disabled={busy || !name.trim() || name.trim() === company.name} onClick={() => run(() => renameCompany(company.id, name.trim()), t("تم الحفظ"))}>{t("حفظ")}</Button>
        </div>
      )}

      {isAdmin && company?.join_rep && (
        <div className="space-y-2 rounded-lg bg-secondary p-3 text-sm">
          <p className="text-xs text-muted-foreground">{t("أعطِ الكود للشخص ليكتبه في تطبيقه بعد التسجيل. لا يعمل إلا لحساب جديد فارغ.")}</p>
          <div className="flex items-center justify-between"><span>{t("كود المندوب")}: <b dir="ltr">{company.join_rep}</b></span>
            <Button size="icon" variant="ghost" aria-label={t("نسخ")} onClick={() => copy(t("مندوب"), company.join_rep!)}><Copy className="size-4" /></Button></div>
          {isOwner && company.join_manager && (
            <div className="flex items-center justify-between"><span>{t("كود المدير")}: <b dir="ltr">{company.join_manager}</b></span>
              <Button size="icon" variant="ghost" aria-label={t("نسخ")} onClick={() => copy(t("مدير"), company.join_manager!)}><Copy className="size-4" /></Button></div>
          )}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => run(regenerateJoinCodes, t("تم إنشاء أكواد جديدة"))}><RefreshCw className="size-4" /> {t("إنشاء أكواد جديدة")}</Button>
        </div>
      )}

      {alone && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">{t("عندك كود انضمام من شركة؟ اكتبه هنا. (يتطلب حساباً جديداً بلا بيانات)")}</p>
          <div className="flex gap-2">
            <Input dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="CODE" />
            <Button disabled={busy || !code.trim()} onClick={() => run(() => joinCompany(code), t("تم الانضمام"), true)}>{t("انضمام")}</Button>
          </div>
        </div>
      )}

      {!alone && (
        <ul className="divide-y divide-border text-sm">
          {members.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{m.display_name || m.rep_code || m.user_id.slice(0, 6)} <span className="text-xs text-muted-foreground">({t(ROLE_LABEL[m.role])})</span></span>
              {isOwner && m.user_id !== me.user_id && (
                <span className="flex gap-1">
                  {m.role === "rep" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => setMemberRole(m.user_id, "manager"), t("تمت الترقية"))}>{t("اجعله مديراً")}</Button>}
                  {m.role === "manager" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => setMemberRole(m.user_id, "rep"), t("تم التعديل"))}>{t("اجعله مندوباً")}</Button>}
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setToTransfer(m.user_id)}>{t("نقل الملكية")}</Button>
                  <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => setToRemove(m.user_id)}>{t("إزالة")}</Button>
                  <span className="flex w-full items-center gap-1">
                    <Input className="h-8 w-20" inputMode="decimal" placeholder={t("الهدف")} value={targetDrafts[m.user_id]?.target ?? String(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.target || "")} onChange={(e) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: e.target.value, pct: d[m.user_id]?.pct ?? String(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.commission_pct || ""), salary: d[m.user_id]?.salary ?? String(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.salary || "") } }))} />
                    <Input className="h-8 w-14" inputMode="decimal" placeholder={t("عمولة٪")} value={targetDrafts[m.user_id]?.pct ?? String(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.commission_pct || "")} onChange={(e) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: d[m.user_id]?.target ?? "", pct: e.target.value, salary: d[m.user_id]?.salary ?? "" } }))} />
                    <Input className="h-8 w-20" inputMode="decimal" placeholder={t("المرتب")} value={targetDrafts[m.user_id]?.salary ?? String(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.salary || "")} onChange={(e) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: d[m.user_id]?.target ?? "", pct: d[m.user_id]?.pct ?? "", salary: e.target.value } }))} />
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const d = targetDrafts[m.user_id]; if (d && company) run(() => setMemberTarget(company.id, m.user_id, monthKey, Number(d.target) || 0, Number(d.pct) || 0, Number(d.salary) || 0), t("تم حفظ الهدف")); }}>{t("حفظ الهدف")}</Button>
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog open={!!toRemove} onOpenChange={(o) => !o && setToRemove(null)} title={t("إزالة عضو")} description={t("سيفقد العضو الوصول لبيانات الشركة.")} confirmLabel={t("إزالة")} onConfirm={() => toRemove && run(() => removeMember(toRemove), t("تمت الإزالة"))} />
      <ConfirmDialog open={!!toTransfer} onOpenChange={(o) => !o && setToTransfer(null)} title={t("نقل الملكية")} description={t("ستصبح مديراً وينتقل دور المالك لهذا العضو. لا يمكنك التراجع بنفسك.")} confirmLabel={t("نقل")} onConfirm={() => toTransfer && run(() => transferOwnership(toTransfer), t("تم نقل الملكية"))} />
    </section>
  );
}
