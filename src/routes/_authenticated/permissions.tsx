import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, ChevronLeft, Copy, Plus, ShieldCheck, UserPlus, Users } from "lucide-react";
import { memberLabel } from "@/lib/member-name";
import { PageHeader } from "@/components/app/PageHeader";
import { NotAllowed, PermissionGate } from "@/components/app/NotAllowed";
import { myPermissionState } from "@/lib/permissions-api";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { teamQuery, type Membership } from "@/lib/data";
import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";
import { formatDateTime } from "@/lib/format";
import { isOfflineNow } from "@/lib/offline-cache";
import { storedSession, storedUserId } from "@/lib/auth-session";
import { shareText } from "@/lib/share";
import {
  ROLE_LABEL,
  isPermissionKey,
  roleOf,
  type PermissionKey,
  type PermissionMap,
} from "@/lib/permissions";
import { LockedFeature } from "@/components/app/LockedFeature";
import {
  addInvite,
  canManageTeam,
  applyInvite,
  changedKeys,
  inviteMatchesMember,
  keysForScreen,
  loadPermissionKeys,
  loadRolePermissions,
  loadUserPermissions,
  readInvites,
  removeInvite,
  roleBaseline,
  saveRolePermissionRows,
  saveUserPermissionRows,
  setMemberActive,
  updateMember,
  userBaseline,
  type PermissionInvite,
  type StaffRole,
  clearUserPermissionRows,
} from "@/lib/permission-admin";

/**
 * شاشة الصلاحيات — للمالك بس.
 *
 * كلام مينا (١٩ ديسمبر ٢٠٢٦) اللي الشاشة دي بتعمله بالحرف:
 *  ١. «كل الصلاحيات وهو يختار مين يشوف إيه» — تاب الأدوار: ٢٠ صلاحية، قدام كل واحدة مفتاح مدير
 *     ومفتاح مندوب، وزرار حفظ. المالك مش ظاهر لأنه دايماً كامل.
 *  ٢. تاب المستخدمين: كل واحد بسطر — اسمه، دوره، حالته، إيقاف/تشغيل، وزرار صلاحياته الفردية.
 *  ٣. «بعد ما تكتب اسم المندوب، الشاشة اللي بعدها على طول الصلاحيات، متحمّلة بافتراضي المندوب».
 *  ٤. أي حد غير المالك يفتحها باللينك: «مش متاح لك».
 *
 * والقاعدة هي الحكم: `role_permissions` + `user_permissions` + `can()`. الشاشة بتقرا وتكتب بس،
 * ومفيش نسخة تانية من الحساب هنا. الحفظ محتاج نت لأن القفل نفسه في السيرفر — والحفظ اللي ما
 * اتعملش لازم يتقال، مش يتقال عليه «تم».
 */
export const Route = createFileRoute("/_authenticated/permissions")({
  head: () => ({
    meta: [
      { title: "الصلاحيات — المندوب" },
      { name: "description", content: "إيه اللي كل دور يشوفه، وصلاحيات كل مستخدم، وإيقاف/تشغيل الحسابات." },
      { property: "og:title", content: "الصلاحيات — المندوب" },
      { property: "og:description", content: "صلاحيات المدير والمندوب، وصلاحيات كل مستخدم لوحده." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => {
    void queryClient.ensureQueryData(teamQuery()).catch(() => null);
  },
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="users">
      <PermissionsPage />
    </PermissionGate>
  ),
});

type View =
  | { k: "roles" }
  | { k: "users" }
  | { k: "add" }
  | { k: "add-perms" }
  | { k: "user"; id: string }
  | { k: "edit"; id: string };

export function PermissionsPage() {
  const { data: team, isPending } = useQuery(teamQuery());
  const me = team?.me ?? null;
  // الشاشة دي للمالك بس — بالكلام واللينك، مش بإخفاء زرار.
  if (!me) {
    if (isPending) {
      return (
        <div>
          <PageHeader back title={t("الصلاحيات")} />
          <div className="h-40 animate-pulse rounded-xl border border-border bg-card" aria-busy="true" />
        </div>
      );
    }
    return <NotAllowed permission="users" state={myPermissionState("users")} />;
  }
  if (roleOf(me.role) !== "owner") return <NotAllowed permission="users" state={myPermissionState("users")} />;
  return <PermissionsBody me={me} members={team?.members ?? []} companyId={me.company_id} joinRep={team?.company?.join_rep ?? null} joinManager={team?.company?.join_manager ?? null} />;
}

/** العضو زي ما هو في القاعدة — `is_active` لسه مش في نوع `Membership`. */
interface MemberRow extends Membership {
  is_active?: boolean | null;
}

/**
 * **تاريخ الدعوة ما يوقّعش الشاشة** (٢٨ ديسمبر ٢٠٢٦): الدعوات محفوظة على الجهاز من ١٩ ديسمبر، وقراءة
 * الدعوة بتتحقق من الاسم والصلاحيات بس (`readInvites`) — دعوة قديمة بلا `at` كانت بتوصل هنا،
 * و`new Date(undefined).toISOString()` بترمي `RangeError` فالصفحة كلها تبقى «تعذر تحميل الصفحة».
 * التاريخ المش مقروء بيتقال «—» بدل ما يوقّع الشاشة.
 */
function inviteWhen(at: unknown): string {
  const ms = Number(at);
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  try {
    return formatDateTime(new Date(ms).toISOString());
  } catch {
    return "—";
  }
}

function PermissionsBody({
  me,
  members,
  companyId,
  joinRep,
  joinManager,
}: {
  me: Membership;
  members: Membership[];
  companyId: string;
  joinRep: string | null;
  joinManager: string | null;
}) {
  const qc = useQueryClient();
  /**
   * **بوابة «تعدد المستخدمين والمناديب»** (١٩ ديسمبر ٢٠٢٦): ميزة مدفوعة (50 ج/شهر)، والقفل
   * بيتحقق على الجهاز أوفلاين. القرار من `canManageTeam()` — مكان واحد لكل مسارات الميزة.
   *
   * كانت مقفولة على `TeamSection` بس، والشاشة دي (مسار تاني لنفس الميزة) مفتوحة على طول: المالك
   * على حساب مجاني بيضيف مستخدم ويطلّع كود انضمام، والفريق كله بيتجهّز بكود مش هيتقبل بعدين.
   */
  const teamAllowed = canManageTeam();
  const [view, setView] = useState<View>({ k: "roles" });
  const [busy, setBusy] = useState(false);
  const [toStop, setToStop] = useState<MemberRow | null>(null);

  const keys = useQuery({
    queryKey: ["permission-keys"],
    queryFn: loadPermissionKeys,
    staleTime: Infinity,
    retry: false,
  });
  const roleRows = useQuery({
    queryKey: ["role-permissions", companyId],
    queryFn: loadRolePermissions,
    retry: false,
  });
  const userRows = useQuery({
    queryKey: ["user-permissions", companyId],
    queryFn: loadUserPermissions,
    retry: false,
  });

  const list = keysForScreen(keys.data);
  const rows = roleRows.data ?? [];
  /**
   * **الجدول الفاضي مش رسالة** (٢٥ ديسمبر ٢٦، مراجعة الصلاحيات): السيرفر لما يقع، `roleRows`
   * بتفشل (retry: false) و`rows` تبقى [] فالشاشة تعرض العناوين وبس — المالك يفتكر إن مفيش
   * صلاحيات في البرنامج. باقي البرنامج بيقول «محتاج نت»؛ دي كانت الشاشة الوحيدة الساكتة.
   */
  const rolesFailed = !roleRows.isPending && roleRows.data === undefined;
  const perUser = userRows.data ?? [];
  // الدعوات على الجهاز: في حالة عشان الحذف والإضافة يظهروا فورًا (useMemo بـ[view] كان بيخلي
  // حذف دعوة وانت في نفس التاب ما يتشافش).
  const [invites, setInvites] = useState<PermissionInvite[]>(() => readInvites(companyId));

  const staff = useMemo(
    () => (members as MemberRow[]).slice().sort((a, b) => (a.role === "owner" ? -1 : b.role === "owner" ? 1 : 0)),
    [members],
  );

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["role-permissions", companyId] }),
      qc.invalidateQueries({ queryKey: ["user-permissions", companyId] }),
      qc.invalidateQueries({ queryKey: ["team"] }),
    ]);
  };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await refresh();
      return true;
    } catch (e) {
      // الصلاحيات بتتحفظ في السيرفر (القفل هناك)، فالحفظ محتاج نت — والرسالة تقول كده بالنص.
      toast.error(isOfflineNow() ? t("محتاج نت لحفظ الصلاحيات") : userMessage(e, t("ماحصلش حفظ — جرّب تاني")));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (view.k === "add" || view.k === "add-perms") {
    // مسار الحفظ كمان، مش الزر بس: لو الشاشة وصلت للحالة دي بأي طريقة، الإضافة ما بتتمشيش.
    if (!teamAllowed) {
      return (
        <section className="space-y-3">
          <LockedFeature feature="multiUser" />
        </section>
      );
    }
    return (
      <AddUser
        view={view.k}
        onBack={() => setView({ k: view.k === "add" ? "users" : "add" })}
        onNext={() => setView({ k: "add-perms" })}
        roleRows={rows}
        list={list}
        joinRep={joinRep}
        joinManager={joinManager}
        busy={busy}
        onSave={async (draft) => {
          if (!canManageTeam()) {
            toast.error(t("إضافة مستخدمين ميزة مدفوعة (50 ج/شهر) — فعّل النسخة المدفوعة الأول."));
            return;
          }
          const ok = await run(async () => {
            setInvites(
              addInvite(companyId, {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: draft.name.trim(),
                role: draft.role,
                perms: draft.perms,
                at: Date.now(),
              }),
            );
          }, t("اتحفظت — أول ما {name} ينضم هتلاقيه هنا بصلاحياته", { name: draft.name.trim() }));
          if (ok) setView({ k: "users" });
        }}
      />
    );
  }

  if (view.k === "user") {
    const member = staff.find((m) => m.user_id === view.id);
    if (!member || member.role === "owner") return <NotAllowed permission="users" state={myPermissionState("users")} />;
    return (
      <UserPermissions
        key={`${member.user_id}:${perUser.length}`}
        member={member}
        list={list}
        values={userBaseline(member.role as StaffRole, rows, perUser, member.user_id)}
        inherited={roleBaseline(member.role as StaffRole, rows)}
        busy={busy}
        onBack={() => setView({ k: "users" })}
        onSave={async (values) => {
          const inherited = roleBaseline(member.role as StaffRole, rows);
          const changed = changedKeys(values, inherited);
          /**
           * **الصفوف اللي رجعت لافتراضي الدور بتتشال** (٢٢ ديسمبر ٢٠٢٦): كانت بتفضل في الجدول،
           * فالصلاحية تبان مقفولة في الشاشة ومسموحة في التنفيذ.
           */
          const changedSet = new Set<string>(changed);
          const backToDefault = rows.map((r) => r.permission_key).filter((key) => !changedSet.has(key));
          const ok = await run(
            async () => {
              await clearUserPermissionRows(companyId, member.user_id, backToDefault);
              return saveUserPermissionRows(companyId, member.user_id, changed.map((key) => ({ key, allowed: values[key] })));
            },
            changed.length ? t("اتحفظت صلاحيات {name}", { name: nameOf(member) }) : t("مفيش تغيير"),
          );
          if (ok) setView({ k: "users" });
        }}
      />
    );
  }

  if (view.k === "edit") {
    const member = staff.find((m) => m.user_id === view.id);
    if (!member || member.role === "owner") return <NotAllowed permission="users" state={myPermissionState("users")} />;
    return (
      <EditMember
        member={member}
        busy={busy}
        onBack={() => setView({ k: "users" })}
        onSave={async (patch) => {
          const ok = await run(
            () => updateMember(member.user_id, patch),
            t("اتحفظ"),
          );
          if (ok) setView({ k: "users" });
        }}
      />
    );
  }

  return (
    <div className="pb-24">
      <PageHeader back title={t("الصلاحيات")} subtitle={t("إيه اللي كل دور يشوفه، ومين شغال ومين موقوف")} />
      {/* كشف الصلاحيات الشامل (٢٤ ديسمبر ٢٠٢٦): كل شاشة وكل أمر بحالاته التلاتة، مطبوع. */}
      <Link to="/permission-report" className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-semibold">
        <span className="flex items-center gap-2"><ShieldCheck className="size-4 text-primary" /> {t("كشف الصلاحيات الشامل")}</span>
        <ChevronLeft className="size-4 text-muted-foreground ltr:rotate-180" />
      </Link>

      <Tabs value={view.k} onValueChange={(v) => setView({ k: v === "users" ? "users" : "roles" })}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="roles">
            <ShieldCheck className="me-1 size-4" /> {t("الأدوار")}
          </TabsTrigger>
          <TabsTrigger value="users">
            <Users className="me-1 size-4" /> {t("المستخدمون")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="roles" className="mt-3">
          {rolesFailed && (
            <div className="mb-3 rounded-xl border border-border bg-secondary p-3 text-sm">
              <p className="font-semibold">{t("الصلاحيات محتاجة نت")}</p>
              <p className="mt-1 text-muted-foreground">
                {t("مش قادرين نقرا صلاحيات الفريق من السيرفر دلوقتي. اللي على الجهاز شغال زي ما هو — جرّب تحديث لما النت يرجع.")}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => void roleRows.refetch()}
              >
                {t("حدّث")}
              </Button>
            </div>
          )}
          <RolesTab
            list={list}
            rows={rows}
            loading={roleRows.isPending && !roleRows.data}
            busy={busy}
            onSave={async (draft) => {
              const changed: Array<{ role: StaffRole; key: PermissionKey; allowed: boolean }> = [];
              for (const role of ["manager", "rep"] as const) {
                const before = roleBaseline(role, rows);
                for (const key of changedKeys(draft[role], before)) {
                  changed.push({ role, key, allowed: draft[role][key] });
                }
              }
              if (!changed.length) {
                toast(t("مفيش تغيير"));
                return;
              }
              await run(async () => {
                await saveRolePermissionRows(companyId, changed);
                // الجهاز ده بيقرا can() من نسخة محفوظة — بعد تغيير الدور لازم يقراها تاني.
                await qc.invalidateQueries({ queryKey: ["my-permissions"] });
              }, t("اتحفظت صلاحيات الأدوار"));
            }}
          />
        </TabsContent>

        <TabsContent value="users" className="mt-3 space-y-3">
          {teamAllowed ? (
            <Button className="w-full" onClick={() => setView({ k: "add" })}>
              <UserPlus className="size-4" /> {t("إضافة مستخدم")}
            </Button>
          ) : (
            <LockedFeature feature="multiUser" />
          )}

          <div className="space-y-2">
            {staff.map((m) => (
              <MemberCard
                key={m.user_id}
                member={m}
                isMe={m.user_id === me.user_id}
                busy={busy}
                custom={perUser.some((r) => r.user_id === m.user_id)}
                onPermissions={() => setView({ k: "user", id: m.user_id })}
                onEdit={() => setView({ k: "edit", id: m.user_id })}
                onToggle={(active) => {
                  if (!active) {
                    setToStop(m);
                    return;
                  }
                  void run(() => setMemberActive(m.user_id, true), t("اتشغّل — {name} رجع يدخل", { name: nameOf(m) }));
                }}
              />
            ))}
          </div>

          {invites.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-bold text-muted-foreground">{t("بانتظار الانضمام")}</p>
              {invites.map((inv) => {
                const match = staff.find((m) => m.role !== "owner" && inviteMatchesMember(inv, m));
                return (
                  <div key={inv.id} className="rounded-xl border border-dashed border-border bg-card p-3" data-testid="invite">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold">{inv.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ROLE_LABEL[inv.role] ? t(ROLE_LABEL[inv.role]) : String(inv.role ?? "—")} — {t("الصلاحيات متحفظة")} · {inviteWhen(inv.at)}
                        </p>
                      </div>
                      <Button size="sm" variant="ghost" className="text-destructive-deep" disabled={busy} onClick={() => {
                        setInvites(removeInvite(companyId, inv.id));
                      }}>{t("حذف")}</Button>
                    </div>
                    {/* الكود مش بيتعرض من غير تفعيل — والكود القديم على السيرفر ما بيتمسحش. */}
                    {teamAllowed && <div className="mt-2 flex items-center gap-2 rounded-lg bg-secondary p-2">
                      <span className="text-[11px] font-bold">{t("كود الانضمام")}</span>
                      <b dir="ltr" className="min-w-0 flex-1 select-all truncate font-mono text-xs">
                        {(inv.role === "manager" ? joinManager : joinRep) ?? "—"}
                      </b>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t("نسخ")}
                        onClick={async () => {
                          const code = (inv.role === "manager" ? joinManager : joinRep) ?? "";
                          const r = await shareText(t("كود الانضمام ({role}): {code}", { role: t(ROLE_LABEL[inv.role]), code }));
                          if (r === "copied") toast.success(t("تم النسخ — الصقه في أي تطبيق"));
                          else if (r === "failed") toast.error(t("مش قادر أنسخ — علّم الكود وانسخه بنفسك"));
                        }}
                      >
                        <Copy className="size-4" />
                      </Button>
                    </div>}
                    {match && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-2 w-full"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await applyInvite(companyId, inv, { user_id: match.user_id, role: match.role as StaffRole });
                            setInvites(readInvites(companyId));
                          }, t("اتطبقت على {name}", { name: nameOf(match) }))
                        }
                      >
                        {t("تطبيق على {name}", { name: nameOf(match) })}
                      </Button>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          <p className="text-start text-[11px] leading-relaxed text-muted-foreground">
            {t("إيقاف الحساب بيقفله في السيرفر على طول: ما يدخلش، وبياناته ما تنزلش على جهازه. مفيش حاجة بتتمسح — أول ما تشغّله يرجع زي ما كان.")}
          </p>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={!!toStop}
        onOpenChange={(o) => !o && setToStop(null)}
        title={t("إيقاف {name}؟", { name: toStop ? nameOf(toStop) : "" })}
        description={t("هيخرج من البرنامج على طول، وبياناته بتفضل مكانها. أول ما تشغّله يرجع زي ما كان.")}
        confirmLabel={t("إيقاف")}
        onConfirm={() => {
          const target = toStop;
          setToStop(null);
          if (target) void run(() => setMemberActive(target.user_id, false), t("اتوقف — {name} ما بقاش يدخل", { name: nameOf(target) }));
        }}
      />
    </div>
  );
}

/**
 * الاسم اللي بيتعرض للعضو.
 *
 * **المالك كان بيظهر بكود «4e8439 (انت)»** (١٩ ديسمبر ٢٠٢٦): صف العضوية بتاعه مالوش `display_name`
 * ولا `rep_code`، فالكود كان بينزل لـ٦ حروف من `user_id`. اللي دخل بإيميله أول مرة الإيميل بتاعه هو
 * اسمه المعروف — أوضح من حروف من معرّف مش بيشوفه في أي مكان تاني. والكود (لو موجود) بيتعرض جنبه.
 */
function nameOf(m: { display_name?: string | null; rep_code?: string | null; user_id: string }): string {
  const name = String(m.display_name ?? "").trim();
  if (name) return name;
  const code = String(m.rep_code ?? "").trim();
  if (code) return code;
  if (m.user_id === storedUserId()) {
    const email = String(storedSession()?.user?.email ?? "").trim();
    if (email) return email;
  }
  return memberLabel(m);
}

// ---------------------------------------------------------------- تاب الأدوار

function RolesTab({
  list,
  rows,
  loading,
  busy,
  onSave,
}: {
  list: Array<{ key: string; label: string }>;
  rows: Awaited<ReturnType<typeof loadRolePermissions>>;
  loading: boolean;
  busy: boolean;
  onSave: (draft: Record<StaffRole, PermissionMap>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<StaffRole, PermissionMap> | null>(null);
  const base = useMemo(
    () => ({ manager: roleBaseline("manager", rows), rep: roleBaseline("rep", rows) }),
    [rows],
  );
  const values = draft ?? base;
  const changed = changedKeys(values.manager, base.manager).length + changedKeys(values.rep, base.rep).length;

  const toggle = (role: StaffRole, key: string) => {
    if (!isKey(key)) return;
    setDraft({
      ...values,
      [role]: { ...values[role], [key]: !values[role][key] },
    });
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-primary/5 p-3 text-xs leading-relaxed">
        <p className="font-bold text-primary">{t("المالك بيشوف كل حاجة دايماً — مش بيتقفل عليه حاجة.")}</p>
        <p className="mt-1 text-muted-foreground">
          {t("اللي بتشيله هنا بيتشال من القاعدة نفسها: البيانات ما بتنزلش على جهاز اللي مش مسموح له، مش مجرد الشاشة اللي بتختفي.")}
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="grid grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2 border-b border-border bg-secondary px-3 py-2 text-[11px] font-bold text-muted-foreground">
          <span>{t("الصلاحية")}</span>
          <span className="text-center">{t("مدير")}</span>
          <span className="text-center">{t("مندوب")}</span>
        </div>
        {loading ? (
          <div className="space-y-2 p-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-8 animate-pulse rounded bg-secondary" />
            ))}
          </div>
        ) : (
          list.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2 border-b border-border/60 px-3 py-2.5 last:border-0"
            >
              <span className="text-sm leading-tight">{t(row.label)}</span>
              <span className="grid place-items-center">
                <Switch
                  dir="ltr"
                  checked={values.manager[row.key as PermissionKey] ?? true}
                  onCheckedChange={() => toggle("manager", row.key)}
                  disabled={busy}
                  aria-label={`${t(row.label)} — ${t("مدير")}`}
                />
              </span>
              <span className="grid place-items-center">
                <Switch
                  dir="ltr"
                  checked={values.rep[row.key as PermissionKey] ?? true}
                  onCheckedChange={() => toggle("rep", row.key)}
                  disabled={busy}
                  aria-label={`${t(row.label)} — ${t("مندوب")}`}
                />
              </span>
            </div>
          ))
        )}
      </div>

      <div className="sticky bottom-16 z-10 rounded-xl border border-border bg-card/95 p-2 shadow-card backdrop-blur">
        <Button className="w-full" disabled={busy || !changed} onClick={() => void onSave(values)}>
          {busy ? t("بيتحفظ…") : changed ? t("حفظ ({n} تغيير)", { n: changed }) : t("حفظ")}
        </Button>
      </div>
    </div>
  );
}

function isKey(key: string): key is PermissionKey {
  return isPermissionKey(key);
}

// ---------------------------------------------------------------- صف المستخدم

function MemberCard({
  member,
  isMe,
  busy,
  custom,
  onPermissions,
  onEdit,
  onToggle,
}: {
  member: MemberRow;
  isMe: boolean;
  busy: boolean;
  custom: boolean;
  onPermissions: () => void;
  onEdit: () => void;
  onToggle: (active: boolean) => void;
}) {
  const owner = member.role === "owner";
  const active = member.is_active !== false;
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-card" data-testid="member-row">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">
            {nameOf(member)} {isMe && <span className="text-[11px] font-normal text-muted-foreground">({t("انت")})</span>}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {t(ROLE_LABEL[roleOf(member.role)])}
            {member.rep_code ? ` · ${t("كود المندوب")} ${member.rep_code}` : ""}
            {custom ? ` · ${t("صلاحيات مخصصة")}` : ""}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
            active ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive-deep"
          }`}
        >
          {active ? t("شغال") : t("موقوف")}
        </span>
      </div>

      {owner ? (
        <p className="mt-2 text-[11px] text-muted-foreground">{t("المالك — كل الصلاحيات دايماً، ومش بيتقفل.")}</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={busy} onClick={onPermissions}>
            {t("صلاحياته")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onEdit}>
            {t("تعديل")}
          </Button>
          {active ? (
            <Button size="sm" variant="outline" className="text-destructive-deep" disabled={busy} onClick={() => onToggle(false)}>
              {t("إيقاف")}
            </Button>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => onToggle(true)}>
              {t("تشغيل")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- صلاحيات مستخدم

function UserPermissions({
  member,
  list,
  values,
  inherited,
  busy,
  onBack,
  onSave,
}: {
  member: MemberRow;
  list: Array<{ key: string; label: string }>;
  values: PermissionMap;
  inherited: PermissionMap;
  busy: boolean;
  onBack: () => void;
  onSave: (values: PermissionMap) => Promise<void>;
}) {
  const [draft, setDraft] = useState<PermissionMap>(values);
  const changed = changedKeys(draft, inherited).length;
  return (
    <div className="pb-24">
      <PageHeader back title={t("صلاحيات {name}", { name: nameOf(member) })} subtitle={t(ROLE_LABEL[roleOf(member.role)])} />
      <button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3.5" /> {t("رجوع للمستخدمين")}
      </button>

      <div className="mb-3 rounded-xl border border-border bg-primary/5 p-3 text-xs leading-relaxed">
        <p className="font-bold text-primary">{t("اللي بتغيّره هنا لـ{name} لوحده، وبيغلب صلاحية الدور.", { name: nameOf(member) })}</p>
        <p className="mt-1 text-muted-foreground">{t("اللي تسيبه زي ما هو بيفضل تابع لصلاحيات {role}.", { role: t(ROLE_LABEL[roleOf(member.role)]) })}</p>
      </div>

      <PermissionTable
        list={list}
        values={draft}
        inherited={inherited}
        disabled={busy}
        onChange={(key, next) => setDraft({ ...draft, [key]: next })}
      />

      <div className="sticky bottom-16 z-10 mt-3 rounded-xl border border-border bg-card/95 p-2 shadow-card backdrop-blur">
        <Button className="w-full" disabled={busy} onClick={() => void onSave(draft)}>
          {busy ? t("بيتحفظ…") : changed ? t("حفظ ({n} تغيير)", { n: changed }) : t("حفظ")}
        </Button>
      </div>
    </div>
  );
}

/** جدول صلاحية واحدة في السطر بمفتاح واحد (شاشة المستخدم). */
function PermissionTable({
  list,
  values,
  inherited,
  disabled,
  onChange,
}: {
  list: Array<{ key: string; label: string }>;
  values: PermissionMap;
  inherited: PermissionMap;
  disabled: boolean;
  onChange: (key: PermissionKey, next: boolean) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      {list.map((row) => {
        const key = row.key as PermissionKey;
        const own = isKey(row.key) && values[key] !== inherited[key];
        return (
          <div key={row.key} className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5 last:border-0">
            <span className="min-w-0 text-sm leading-tight">
              {t(row.label)}
              {own && <span className="ms-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">{t("مخصص")}</span>}
            </span>
            <Switch
              dir="ltr"
              checked={isKey(row.key) ? values[key] : true}
              onCheckedChange={(v) => isKey(row.key) && onChange(key, v)}
              disabled={disabled}
              aria-label={t(row.label)}
            />
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- إضافة مستخدم

interface AddDraft {
  name: string;
  role: StaffRole;
  perms: PermissionMap;
}

function AddUser({
  view,
  list,
  roleRows,
  joinRep,
  joinManager,
  busy,
  onBack,
  onNext,
  onSave,
}: {
  view: "add" | "add-perms";
  list: Array<{ key: string; label: string }>;
  roleRows: Awaited<ReturnType<typeof loadRolePermissions>>;
  joinRep: string | null;
  joinManager: string | null;
  busy: boolean;
  onBack: () => void;
  onNext: () => void;
  onSave: (draft: AddDraft) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState<StaffRole>("rep");
  const [perms, setPerms] = useState<PermissionMap | null>(null);

  if (view === "add") {
    return (
      <div className="pb-24">
        <PageHeader back title={t("مستخدم جديد")} subtitle={t("الاسم والدور، وبعدها على طول صلاحياته")} />
        <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <label className="block text-xs font-bold" htmlFor="member-name">
            {t("الاسم")}
          </label>
          <Input
            id="member-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("اسم المندوب")}
            autoFocus
          />
          <p className="text-[11px] text-muted-foreground">{t("الاسم بيظهر لك في تاب المستخدمين وفي التقارير.")}</p>

          <p className="pt-1 text-xs font-bold">{t("الدور")}</p>
          <div className="grid grid-cols-2 gap-2">
            {(["rep", "manager"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRole(r);
                  setPerms(null);
                }}
                className={`rounded-lg border p-2 text-sm font-bold transition ${
                  role === r ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground"
                }`}
                aria-pressed={role === r}
              >
                {t(ROLE_LABEL[r])}
                <span className="mt-0.5 block text-[10px] font-normal text-muted-foreground">
                  {r === "rep" ? t("فواتيره هو بس") : t("يشوف شغل الشركة")}
                </span>
              </button>
            ))}
          </div>

          <Button className="w-full" disabled={!name.trim()} onClick={() => onNext()}>
            {t("التالي: الصلاحيات")} <ArrowRight className="size-4 rtl:rotate-180" />
          </Button>
        </div>
      </div>
    );
  }

  const values = perms ?? roleBaseline(role, roleRows);
  const baseline = roleBaseline(role, roleRows);
  const code = role === "manager" ? joinManager : joinRep;

  return (
    <div className="pb-24">
      <PageHeader
        back
        title={t("صلاحيات {name}", { name: name.trim() || t("المستخدم") })}
        subtitle={t("متحمّلة على افتراضي {role} — شيل أو حط وبعدين احفظ", { role: t(ROLE_LABEL[role]) })}
      />
      <button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3.5" /> {t("رجوع للاسم والدور")}
      </button>

      <PermissionTable
        list={list}
        values={values}
        inherited={baseline}
        disabled={busy}
        onChange={(key, next) => setPerms({ ...values, [key]: next })}
      />

      <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-secondary p-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold">{t("كود الانضمام ({role})", { role: t(ROLE_LABEL[role]) })}</p>
          <p dir="ltr" className="truncate font-mono text-xs select-all">
            {code ?? t("لسه مفيش كود — اعمله من شاشة الشركة")}
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("نسخ")}
          disabled={!code}
          onClick={async () => {
            const r = await shareText(t("كود الانضمام ({role}): {code}", { role: t(ROLE_LABEL[role]), code }));
            if (r === "copied") toast.success(t("تم النسخ — الصقه في أي تطبيق"));
          }}
        >
          <Copy className="size-4" />
        </Button>
      </div>

      <div className="sticky bottom-16 z-10 mt-3 rounded-xl border border-border bg-card/95 p-2 shadow-card backdrop-blur">
        <Button className="w-full" disabled={busy || !name.trim()} onClick={() => void onSave({ name, role, perms: values })}>
          {busy ? t("بيتحفظ…") : <><Plus className="size-4" /> {t("حفظ")}</>}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- تعديل عضو

function EditMember({
  member,
  busy,
  onBack,
  onSave,
}: {
  member: MemberRow;
  busy: boolean;
  onBack: () => void;
  onSave: (patch: { display_name: string | null; role?: StaffRole }) => Promise<void>;
}) {
  const [name, setName] = useState(String(member.display_name ?? ""));
  const [role, setRole] = useState<StaffRole>(member.role === "manager" ? "manager" : "rep");
  return (
    <div className="pb-24">
      <PageHeader back title={t("تعديل {name}", { name: nameOf(member) })} subtitle={t("الاسم والدور")} />
      <button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3.5" /> {t("رجوع للمستخدمين")}
      </button>
      <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
        <label className="block text-xs font-bold" htmlFor="edit-name">{t("الاسم")}</label>
        <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("اسم المندوب")} />
        <p className="text-xs font-bold">{t("الدور")}</p>
        <div className="grid grid-cols-2 gap-2">
          {(["rep", "manager"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={`rounded-lg border p-2 text-sm font-bold ${role === r ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
            >
              {t(ROLE_LABEL[r])}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t("تغيير الدور بيغيّر الصلاحيات اللي لسه على افتراضي الدور. الصلاحيات اللي اتخصصت ليه بتفضل زي ما هي.")}
        </p>
        <Button
          className="w-full"
          disabled={busy}
          onClick={() => void onSave({ display_name: name.trim() || null, role })}
        >
          {busy ? t("بيتحفظ…") : t("حفظ")}
        </Button>
      </div>
    </div>
  );
}
