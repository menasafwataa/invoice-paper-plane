import { useQuery, useQueryClient } from "@tanstack/react-query";
import { memberLabel } from "@/lib/member-name";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { NumberField } from "@/components/app/NumberField";
import { toast } from "sonner";
import { Copy, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { listCompanies } from "@/lib/scope";
import { assignMemberBranch, ensureJoinCodes, joinCompany, regenerateJoinCodes, targetsQuery, teamQuery, transferOwnership, type MemberRole } from "@/lib/data";
import { setMemberActive } from "@/lib/permissions-api";
import { writeOrQueue } from "@/lib/write-queue";
import { applyTeamPending, usePendingWrites } from "@/lib/pending";
import { shareText } from "@/lib/share";
import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";
import { featureUnlocked } from "@/lib/license";
import { canChangeRole, canRemoveMember, capabilities, roleChangeRefusal, roleOf } from "@/lib/permissions";
import { LockedFeature } from "@/components/app/LockedFeature";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cairoMonth } from "@/lib/cairo-time";

const ROLE_LABEL: Record<MemberRole, string> = { owner: "المالك", manager: "مدير", rep: "مندوب" };

/** Company name, role, join codes and team members. Admin actions show for owner/manager only. */
export function TeamSection() {
  // Quiet if the team tables are not installed yet (older database) or while loading.
  const { data: server } = useQuery(teamQuery());
  const writes = usePendingWrites();
  // What was changed here shows here at once: a removed member is gone, a new name is written, a new
  // role is read — even with no connection.
  const data = useMemo(() => (server ? applyTeamPending(server, writes) : server), [server, writes]);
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
  // قفل الحساب: صف العضو بيقفل/يتفتح في القاعدة (`is_active`)، والبيانات ما بتتمسحش.
  const [toLock, setToLock] = useState<{ userId: string; active: boolean; name: string } | null>(null);
  const [toTransfer, setToTransfer] = useState<string | null>(null);
  const { data: targets } = useQuery(targetsQuery());
  // Cairo month, the same month the report measures the target on (UTC month is a day off at month start).
  const monthKey = cairoMonth(new Date());
  const [targetDrafts, setTargetDrafts] = useState<Record<string, { target: number; pct: number; salary: number }>>({});

  const refresh = () => qc.invalidateQueries({ queryKey: ["team"] });
  // Branches of this company, for moving a rep. Paid feature; quiet when offline or not paid.
  const branchesOn = featureUnlocked("multiCompany");
  const { data: companyList } = useQuery({ queryKey: ["my_companies"], queryFn: listCompanies, enabled: branchesOn, retry: false });
  const branches = companyList?.find((c) => c.company_id === company?.id)?.branches ?? [];
  const defaultBranch = branches.find((b) => b.is_default)?.id ?? branches[0]?.id ?? "";
  const run = async (fn: () => Promise<unknown>, ok: string, afterAll = false) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      if (afterAll) await qc.invalidateQueries();
      else await refresh();
    } catch (e) {
      toast.error(userMessage(e, t("تعذر تنفيذ العملية")));
    } finally {
      setBusy(false);
    }
  };

  // A change made on the device: it reads done here now, and the queue sends it in the background.
  const runQueued = async (w: Parameters<typeof writeOrQueue>[0], ok: string) => {
    setBusy(true);
    try {
      const how = await writeOrQueue(w);
      toast.success(how === "queued" ? t("{msg} — على الموبايل، هيتبعت لوحده", { msg: ok }) : ok);
      await refresh();
    } catch (e) {
      toast.error(userMessage(e, t("تعذر تنفيذ العملية")));
    } finally {
      setBusy(false);
    }
  };

  // A company created before the join-codes table has no row, and nothing on this screen could make
  // one. It is filled in once on open, so the codes are simply there.
  const triedCodes = useRef(false);
  useEffect(() => {
    if (!me || triedCodes.current) return;
    if (me.role !== "owner" && me.role !== "manager") return;
    if (!company || company.join_rep) return;
    triedCodes.current = true;
    void ensureJoinCodes()
      .then(() => refresh())
      .catch(() => undefined);
  }, [me, company]);

  if (!me) return null;
  // الفريق كله (أكواد الانضمام والأعضاء) هو ميزة «تعدد المستخدمين» المدفوعة. صاحب الحساب لوحده مش
  // محتاجها، فالمجاني بيشوف شرحها وزر التفعيل بدل ما يفتح حاجة مقفولة.
  if (!featureUnlocked("multiUser")) {
    return (
      <section className="space-y-3">
        <LockedFeature feature="multiUser" />
      </section>
    );
  }
  // الصلاحيات من جدول واحد (src/lib/permissions.ts): إدارة الفريق للمالك، وإدارة الشركة للمالك
  // والمدير. نفس الجدول بيرفض الترقية لملكية وبيقول السبب بدل ما الزرار يشتغل ولا حاجة تحصل.
  const caps = capabilities(roleOf(me.role));
  const isOwner = caps.manageTeam;
  const isAdmin = caps.manageCompany;
  const alone = members.length <= 1;
  const copy = async (label: string, value: string) => {
    const r = await shareText(`${t("كود الانضمام ({label}): {code}", { label, code: value })}`);
    if (r === "copied") toast.success(t("تم النسخ — الصقه في أي تطبيق"));
    else if (r === "failed") toast.error(t("مش قادر أنسخ الكود — علّمه وانسخه بنفسك"));
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold"><Users className="size-5 text-primary" /> {t("الشركة والفريق")}</div>
      {isOwner && (
        // شاشة الصلاحيات للمالك بس، ومن هنا بيدخلها: مين يشوف إيه، ومين شغال ومين موقوف.
        <Button asChild size="sm" variant="outline" className="w-full">
          <Link to="/permissions">
            <ShieldCheck className="size-4" /> {t("الصلاحيات — مين يشوف إيه")}
          </Link>
        </Button>
      )}
      <p className="text-sm">
        {t("دورك:")} <b>{t(ROLE_LABEL[me.role])}</b>
        {me.rep_code ? <span className="text-muted-foreground"> — {t("كود المندوب")} {me.rep_code}</span> : null}
      </p>
      {!isAdmin && <p className="text-xs text-muted-foreground">{t("كمندوب ترى فواتيرك وسنداتك ومصروفاتك فقط، والأصناف والعملاء مشتركة مع الشركة.")}</p>}

      {isAdmin && company && (
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("اسم الشركة")} />
          <Button
            variant="outline"
            disabled={busy || !name.trim() || name.trim() === company.name}
            onClick={() => void runQueued({ op: "company_name", args: { companyId: company.id, name: name.trim() } }, t("تم الحفظ"))}
          >
            {t("حفظ")}
          </Button>
        </div>
      )}

      {isAdmin && company && (
        <div className="space-y-2 rounded-lg bg-secondary p-3 text-sm">
          {company.join_rep ? (
            <>
              <p className="text-xs text-muted-foreground">{t("أعطِ الكود للشخص ليكتبه في تطبيقه بعد التسجيل. لا يعمل إلا لحساب جديد فارغ.")}</p>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1 break-all text-xs">{t("كود المندوب")}: <b dir="ltr" className="select-all">{company.join_rep}</b></span>
                <Button size="icon" variant="ghost" aria-label={t("نسخ")} onClick={() => copy(t("مندوب"), company.join_rep!)}><Copy className="size-4" /></Button>
              </div>
              {isOwner && company.join_manager && (
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 break-all text-xs">{t("كود المدير")}: <b dir="ltr" className="select-all">{company.join_manager}</b></span>
                  <Button size="icon" variant="ghost" aria-label={t("نسخ")} onClick={() => copy(t("مدير"), company.join_manager!)}><Copy className="size-4" /></Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t("الشركة دي لسه مالهاش أكواد انضمام. دوس «إنشاء أكواد» وتطلع فورًا.")}</p>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const codes = await regenerateJoinCodes();
                if (codes) await refresh();
              }, t("تم إنشاء أكواد جديدة"))
            }
          >
            <RefreshCw className="size-4" /> {company.join_rep ? t("إنشاء أكواد جديدة") : t("إنشاء أكواد")}</Button>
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
              <span>{memberLabel(m)} <span className="text-xs text-muted-foreground">({t(ROLE_LABEL[m.role])})</span>{(m as { is_active?: boolean }).is_active === false && (
                <span className="ms-1 rounded bg-destructive/10 px-1 text-[10px] font-bold text-destructive-deep">{t("مقفول")}</span>
              )}</span>
              {isOwner && m.user_id !== me.user_id && (
                <span className="flex gap-1">
                  {m.role === "rep" && branches.length > 1 && (
                    <select
                      aria-label={t("الفرع")}
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                      disabled={busy}
                      value={m.branch_id ?? defaultBranch}
                      onChange={(e) => void run(() => assignMemberBranch(m.user_id, e.target.value), t("تم نقل المندوب للفرع"))}
                    >
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  )}
                  {m.role === "rep" && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                      const refusal = roleChangeRefusal(roleOf(me.role), roleOf(m.role), "manager");
                      if (refusal) { toast.error(t(refusal)); return; }
                      void runQueued({ op: "member_role", args: { userId: m.user_id, role: "manager" } }, t("تمت الترقية"));
                    }}>{t("اجعله مديراً")}</Button>
                  )}
                  {m.role === "manager" && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                      const refusal = roleChangeRefusal(roleOf(me.role), roleOf(m.role), "rep");
                      if (refusal) { toast.error(t(refusal)); return; }
                      void runQueued({ op: "member_role", args: { userId: m.user_id, role: "rep" } }, t("تم التعديل"));
                    }}>{t("اجعله مندوباً")}</Button>
                  )}
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setToTransfer(m.user_id)}>{t("نقل الملكية")}</Button>
                  {/* القفل مش بديل عن الإزالة: المقفول ما يدخلش وما يقراش، وصفوفه مكانها لما يرجع. */}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      setToLock({
                        userId: m.user_id,
                        active: (m as { is_active?: boolean }).is_active === false,
                        name: memberLabel(m),
                      })
                    }
                  >
                    {(m as { is_active?: boolean }).is_active === false ? t("افتح الحساب") : t("اقفل الحساب")}
                  </Button>
                  <Button size="sm" variant="outline" className="text-destructive-deep" disabled={busy || !canRemoveMember(roleOf(me.role), m.user_id === me.user_id)} onClick={() => setToRemove(m.user_id)}>{t("إزالة")}</Button>
                  <span className="flex w-full items-center gap-1">
                    <NumberField className="h-8 w-20" placeholder={t("الهدف")} value={targetDrafts[m.user_id]?.target ?? Number(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.target ?? 0)} onValue={(v) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: v, pct: d[m.user_id]?.pct ?? Number(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.commission_pct ?? 0), salary: d[m.user_id]?.salary ?? Number(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.salary ?? 0) } }))} />
                    <NumberField className="h-8 w-14" placeholder={t("عمولة٪")} value={targetDrafts[m.user_id]?.pct ?? Number(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.commission_pct ?? 0)} onValue={(v) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: d[m.user_id]?.target ?? 0, pct: v, salary: d[m.user_id]?.salary ?? 0 } }))} />
                    <NumberField className="h-8 w-20" placeholder={t("المرتب")} value={targetDrafts[m.user_id]?.salary ?? Number(targets?.find((x) => x.user_id === m.user_id && x.month === monthKey)?.salary ?? 0)} onValue={(v) => setTargetDrafts((d) => ({ ...d, [m.user_id]: { target: d[m.user_id]?.target ?? 0, pct: d[m.user_id]?.pct ?? 0, salary: v } }))} />
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                      const d = targetDrafts[m.user_id];
                      // **مفيش تعديل = مفيش سكوت** (٢٧ ديسمبر ٢٠٢٦): الزرار كان بيرجع من غير كلمة لو
                      // محدش كتب حاجة في الصف، واللي داسه يفتكر إن الهدف اتحفظ.
                      if (!d) {
                        toast(t("عدّل الهدف أو العمولة أو المرتب الأول، وبعدها اضغط حفظ"));
                        return;
                      }
                      if (!company) return;
                      // On the device first: a target typed in the field must not wait on the signal.
                      void run(async () => {
                        const how = await writeOrQueue({
                          op: "target",
                          args: { companyId: company.id, userId: m.user_id, month: monthKey, target: d.target, pct: d.pct, salary: d.salary },
                        });
                        if (how === "queued") toast(t("الهدف اتحفظ على الموبايل — هيتبعت لوحده"));
                      }, t("تم حفظ الهدف"));
                    }}>{t("حفظ الهدف")}</Button>
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog open={!!toRemove} onOpenChange={(o) => !o && setToRemove(null)} title={t("إزالة عضو")} description={t("سيفقد العضو الوصول لبيانات الشركة.")} confirmLabel={t("إزالة")} onConfirm={() => toRemove && void runQueued({ op: "member_remove", args: { userId: toRemove } }, t("تمت الإزالة"))} />
      <ConfirmDialog
        open={!!toLock}
        onOpenChange={(o) => !o && setToLock(null)}
        title={toLock?.active ? t("فتح حساب {name}", { name: toLock?.name ?? "" }) : t("قفل حساب {name}", { name: toLock?.name ?? "" })}
        description={
          toLock?.active
            ? t("هيرجع يدخل ويقرا ويكتب زي الأول. مفيش حاجة اتغيرت في بياناته وهو مقفول.")
            : t("المقفول ما يقدرش يدخل ولا يقرا ولا يكتب، وما ينزلش بيانات على جهازه. بياناته كلها مكانها وترجع زي ما هي أول ما تفتحه.")
        }
        confirmLabel={toLock?.active ? t("افتح") : t("اقفل")}
        onConfirm={() => {
          if (!toLock) return;
          const target = toLock;
          void run(async () => {
            await setMemberActive(target.userId, !target.active);
          }, target.active ? t("اتفتح الحساب") : t("اتقفل الحساب"));
        }}
      />
      <ConfirmDialog open={!!toTransfer} onOpenChange={(o) => !o && setToTransfer(null)} title={t("نقل الملكية")} description={t("هتبقى مدير، ودور المالك هينتقل للعضو ده. مش هتقدر ترجّعها بنفسك.")} confirmLabel={t("نقل")} onConfirm={() => toTransfer && run(() => transferOwnership(toTransfer), t("تم نقل الملكية"))} />
    </section>
  );
}
