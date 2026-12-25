/**
 * شاشة الصلاحيات: صاحب الحساب بيحدد لكل دور — ولكل شخص — إيه اللي يشوفه ويعمله.
 *
 * القاعدة عندها الجدول ده من ١٩ ديسمبر ٢٠٢٦ (`role_permissions` و`user_permissions` و`can()`)،
 * والحكم بيشتغل في RLS وفي تنزيل البيانات — بس **مفيش شاشة بتكتبه**: صاحب الحساب مكانش قادر يفتح
 * أو يقفل حاجة، وأي مفتاح مقفول كان بيظهر للمندوب كشاشة فاضية. الشاشة دي هي الطرف اللي كان ناقص.
 *
 * قواعد معروضة في الشاشة نفسها، لأنها اللي بتحكم:
 *  - المالك دايماً كامل ومش بيتقفل (عشان ما يقفلش نفسه برّه).
 *  - اللي مالوش صف = الافتراضي: الموردين وتكلفة الشراء مقفولين على المندوب، والباقي مفتوح.
 *  - صلاحية الشخص بتسبق صلاحية دوره: تقفيل حاجة لمندوب واحد ما بيأثرش على التاني.
 */
import { useMemo, useState } from "react";
import { memberLabel } from "@/lib/member-name";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldCheck, UserCog } from "lucide-react";
import { teamQuery } from "@/lib/data";
import { PERMISSION_KEYS, permissionDefault, permissionState } from "@/lib/permissions-device";
import { roleOf } from "@/lib/permissions";
import {
  clearUserPermissions,
  fetchCompanyPermissions,
  permissionStateOnDevice,
  readPermissionCache,
  refreshMyPermissions,
  saveRolePermission,
  saveUserPermission,
  type CompanyPermissions,
} from "@/lib/permissions-api";
import { readLocalMatrix, setLocalPermission } from "@/lib/permissions-local";
import { isOfflineNow } from "@/lib/offline-cache";
import { isLocalOnly } from "@/lib/local-only";
import { userMessage } from "@/lib/user-error";
import { t } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

const ROLE_LABEL: Record<string, string> = { owner: "المالك", manager: "مدير", supervisor: "مشرف", rep: "مندوب" };

type Draft = Record<string, boolean>;

export function PermissionsSection() {
  const { data: team } = useQuery(teamQuery());
  const qc = useQueryClient();
  const me = team?.me ?? null;
  const role = roleOf(me?.role);
  const isOwner = role === "owner";
  const companyId = me?.company_id ?? "";
  const userId = me?.user_id ?? "";
  const members = (team?.members ?? []).filter((m) => m.user_id !== userId);

  // المالك بيقرا صفوف الشركة كلها (سياسة الجدولين بتسمح له)؛ غيره بيشوف حكمه هو من الكاش/السيرفر.
  const saved = useQuery({
    queryKey: ["company_permissions", companyId],
    // الجهاز المحلي مالوش `company_permissions` على أي سيرفر: القراءة بتفشل بلا داعي، والصفوف
    // بتبني من الافتراضي (كله مفتوح للمالك) زي ما الليبل بيقول.
    enabled: isOwner && !!companyId && !isLocalOnly(),
    queryFn: () => fetchCompanyPermissions(companyId),
    retry: false,
  });

  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState<string | null>(null);
  /** بيتغيّر بعد كل كتابة محلية، فالقراءة من localStorage تتعاد والصفوف تترسم من جديد. */
  const [localRev, setLocalRev] = useState(0);

  const offline = isOfflineNow();
  /**
   * **المصفوفة المحلية فوق اللي من السيرفر** (٢٥ ديسمبر ٢٠٢٦): في الوضع المحلي `saved.data` فاضية
   * (القراءة مقفولة أصلًا)، فكل المفاتيح كانت بتبني من الافتراضي وكل دوسة ترمي. اللي على الجهاز
   * بيكسب — هو اللي المالك داس عليه.
   */
  const localMatrix = useMemo(() => readLocalMatrix(companyId), [companyId, localRev]);
  const rows = useMemo<CompanyPermissions>(
    () => ({
      roles: { ...(saved.data?.roles ?? {}), ...localMatrix.roles },
      users: { ...(saved.data?.users ?? {}), ...localMatrix.users },
    }),
    [saved.data, localMatrix],
  );
  const withDraft = (key: string): boolean => {
    if (key in draft) return draft[key] === true;
    const [kind = "", id = "", permission = ""] = key.split("|");
    if (kind === "role") {
      const stored = rows.roles[`${id}:${permission}`];
      if (typeof stored === "boolean") return stored;
      // **الافتراضي مش «مقفول»** (٢٣ ديسمبر ٢٠٢٦، ١٩٩): الصف اللي مالوش استثناء كان بيترسم مقفول،
      // والشاشة نفسها بتقول «افتراضي مفتوح» — فصاحب الحساب يشوف كل حاجة مقفولة وهو ما قفلش حاجة.
      // اللي ما اتحددش بياخد افتراضي دوره بالحرف زي القاعدة.
      return permissionDefault(roleOf(id), permission);
    }
    return rows.users[`${id}:${permission}`] === true;
  };
  const isSet = (key: string): boolean => {
    const [kind = "", id = "", permission = ""] = key.split("|");
    return kind === "role" ? `${id}:${permission}` in rows.roles : `${id}:${permission}` in rows.users;
  };

  const toggle = async (key: string, next: boolean) => {
    const [kind = "", id = "", permission = ""] = key.split("|");
    setDraft((d) => ({ ...d, [key]: next }));
    setBusy(key);
    try {
      /**
       * **الصلاحيات بتتحفظ على الجهاز، مش على السيرفر** (٢٥ ديسمبر ٢٠٢٦، سكرين شوت مينا).
       *
       * الشاشة دي بتفتح وتتقفل على نفس الجهاز، والمالك بيحفظ اختياره على جهازه. الحفظ كان
       * `upsert` على السيرفر وبس، فكل دوسة في الوضع المحلي بترمي وتقول «محتاج نت، ومفيش حاجة
       * اتغيرت» — والبرنامج محلي بالكامل، فالمفتاح كان مستحيل يتحفظ.
       *
       * المحلي الأول دايمًا. لو فيه سيرفر، المزامنة بتحصل في الخلفية وما تمنعش الحفظ.
       */
      setLocalPermission(companyId, kind === "role" ? "role" : "user", id, permission, next);
      setLocalRev((n) => n + 1);
      toast.success(next ? t("اتفتحت") : t("اتقفلت"));
      if (!isLocalOnly()) {
        try {
          if (kind === "role") await saveRolePermission(companyId, id as "manager" | "supervisor" | "rep", permission, next);
          else await saveUserPermission(companyId, id, permission, next);
          await qc.invalidateQueries({ queryKey: ["company_permissions", companyId] });
          if (userId) await refreshMyPermissions(userId, companyId).catch(() => undefined);
        } catch {
          // السيرفر مش موجود: الاختيار محفوظ على الجهاز زي ما هو، والشاشة ما تقولش إنه ضاع.
        }
      }
    } catch (e) {
      // الحكم ما اتغيّرش على السيرفر: الشاشة بترجع للحالة القديمة بدل ما تعرض نجاح كاذب.
      setDraft((d) => {
        const next2 = { ...d };
        delete next2[key];
        return next2;
      });
      toast.error(userMessage(e, t("مش قادر أحفظ الصلاحية — محتاج نت، ومفيش حاجة اتغيرت")));
    } finally {
      setBusy(null);
    }
  };

  const clearPerson = async (memberId: string) => {
    setBusy(`clear|${memberId}`);
    try {
      await clearUserPermissions(companyId, memberId);
      await qc.invalidateQueries({ queryKey: ["company_permissions", companyId] });
      toast.success(t("رجعت لصلاحيات دوره"));
    } catch (e) {
      toast.error(userMessage(e, t("مش قادر أمسح الاستثناءات — محتاج نت")));
    } finally {
      setBusy(null);
    }
  };

  if (!me) return null;

  if (!isOwner) {
    return (
      <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
        <div className="flex items-center gap-2 font-bold">
          <ShieldCheck className="size-5 text-primary" /> {t("صلاحياتك")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("الصلاحيات دي بيحددها صاحب الحساب. اللي مقفول عليك ما بيظهرش في شاشاتك ولا بينزل على جهازك.")}
        </p>
        <ul className="divide-y divide-border text-sm">
          {PERMISSION_KEYS.map((k) => {
            const state = permissionStateOnDevice(userId, k.key);
            return (
              <li key={k.key} className="flex items-center justify-between py-2">
                <span>{t(k.label)}</span>
                <span
                  className={
                    state === "allowed"
                      ? "text-xs font-bold text-success"
                      : state === "denied"
                        ? "text-xs font-bold text-destructive-deep"
                        : "text-xs font-semibold text-muted-foreground"
                  }
                >
                  {state === "allowed" ? t("مسموح") : state === "denied" ? t("مقفول") : t("لسه ما نزلتش")}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-[11px] text-muted-foreground">
          {t("آخر تنزيل للصلاحيات:")}{" "}
          {readPermissionCache(userId)?.at
            ? new Date(readPermissionCache(userId)!.at).toLocaleString("ar-EG-u-nu-latn")
            : t("لسه ما نزلتش")}
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">
        <ShieldCheck className="size-5 text-primary" /> {t("الصلاحيات")}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("إنت صاحب الحساب: كل حاجة مفتوحة لك ومش بتتقفل. اللي تحدد هنا بيحكم الشاشات وقراءة البيانات وتنزيلها على جهاز كل دور.")}
      </p>
      {/* ١٩٨ (٢٣ ديسمبر ٢٠٢٦): النص كان `text-warning-deep` على خلفية `bg-warning/10` — **1.5:1**،
          يعني مش مقروء خالص. النص بقى بلون النص العادي، والأصفر فضل في الحدّ والأيقونة بس. */}
      {offline && (
        <p className="rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-[11px] font-semibold text-foreground">
          {t("الصلاحيات محتاجة نت عشان تتحفظ — اللي على الشاشة هو آخر حاجة محفوظة.")}
        </p>
      )}
      {saved.error && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11px] font-semibold text-destructive-deep">
          {t("مقدرتش أقرا صلاحيات الشركة دلوقتي. جرّب تحديث الشاشة.")}
        </p>
      )}

      <div className="space-y-1">
        <p className="text-xs font-bold">{t("صلاحيات الأدوار")}</p>
        {PERMISSION_KEYS.map((k) => (
          <div key={k.key} className="flex items-center justify-between gap-2 border-b border-border/60 py-1.5 last:border-0">
            <span className="min-w-0 flex-1 text-sm">{t(k.label)}</span>
            {(["manager", "supervisor", "rep"] as const).map((r) => {
              const key = `role|${r}|${k.key}`;
              const on = withDraft(key);
              return (
                <span key={r} className="flex w-16 flex-col items-center gap-0.5">
                  <Switch
                    checked={on}
                    disabled={busy !== null}
                    onCheckedChange={(v) => void toggle(key, v)}
                    aria-label={`${t(ROLE_LABEL[r] ?? r)} — ${t(k.label)}`}
                  />
                  <span className="text-[9px] text-muted-foreground">
                    {/* **كلمة واحدة للحالة** (٢٣ ديسمبر ٢٠٢٦): كان مكتوب «افتراضي مفتوح» تحت مفتاح
                        مقفول، فالاثنين بيتناقضوا. المفتاح نفسه بيعكس الحالة الحقيقية (المحفوظة أو
                        الافتراضية)، فالسطر ده بيكتب اسم الدور بس. */}
                    {t(ROLE_LABEL[r] ?? r)}
                  </span>
                </span>
              );
            })}
          </div>
        ))}
      </div>

      {members.length > 0 && (
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-bold">
            <UserCog className="size-4" /> {t("صلاحيات شخص معيّن")}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {t("صلاحية الشخص بتسبق صلاحية دوره: لو قفلت حاجة لمندوب واحد، التاني بيفضل على صلاحية دوره.")}
          </p>
          <div className="flex flex-wrap gap-1">
            {members.map((m) => (
              <Button
                key={m.user_id}
                size="sm"
                variant={selected === m.user_id ? "default" : "outline"}
                onClick={() => setSelected(selected === m.user_id ? null : m.user_id)}
              >
                {memberLabel(m)}
              </Button>
            ))}
          </div>
          {selected && (
            <div className="rounded-lg bg-secondary p-2">
              {PERMISSION_KEYS.map((k) => {
                const key = `user|${selected}|${k.key}`;
                return (
                  <div key={k.key} className="flex items-center justify-between gap-2 py-1">
                    <span className="text-sm">{t(k.label)}</span>
                    <span className="flex items-center gap-2">
                      {!isSet(key) && (
                        <span className="text-[9px] text-muted-foreground">{t("زي دوره")}</span>
                      )}
                      <Switch
                        checked={withDraft(key)}
                        disabled={busy !== null}
                        onCheckedChange={(v) => void toggle(key, v)}
                        aria-label={`${t(k.label)}`}
                      />
                    </span>
                  </div>
                );
              })}
              <Button
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                disabled={busy !== null}
                onClick={() => void clearPerson(selected)}
              >
                {t("امسح استثناءاته — يرجع لصلاحيات دوره")}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
