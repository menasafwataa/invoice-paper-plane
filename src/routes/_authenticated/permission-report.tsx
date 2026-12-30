import { createFileRoute } from "@tanstack/react-router";
import { commandLabel } from "@/lib/permission-command-keys";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Printer, ShieldCheck } from "lucide-react";
import { PageHeader, Card } from "@/components/app/PageHeader";
import { NotAllowed, useDenied } from "@/components/app/NotAllowed";
import { featureUnlocked } from "@/lib/license";
import {
  myPermissionState,
  fetchCompanyPermissions,
  type CompanyPermissions,
} from "@/lib/permissions-api";
import { roleOf, ROLE_LABEL, type Role } from "@/lib/permissions";
import { settingsQuery, teamQuery } from "@/lib/data";
import { COMMANDS, SCREENS } from "@/lib/permission-catalog.generated";
import { COMMAND_KEYS, COMMAND_LABELS } from "@/lib/permission-command-keys";
import {
  STATE_LABEL,
  allowedFor,
  commandState,
  screenState,
  type AccessState,
  type Person,
} from "@/lib/permission-matrix";
import { printDoc } from "@/lib/print-doc";
import { reportHtml, logoSrc } from "@/lib/share";
import { currencyOf } from "@/lib/format";
import { t } from "@/lib/i18n";
import { Button } from "@/components/ui/button";

/**
 * **كشف الصلاحيات الشامل** (مينا، ٢٣ ديسمبر ٢٠٢٦: «كشف صلاحيات شامل كل حاجة في البرنامج كل حاجة»).
 *
 * الشاشة دي بتعرض **كل شاشة وكل أمر** اللي في الكود — من `permission-catalog.generated.ts` اللي
 * بيتولّد من ملفات الشاشات و`data.ts`، مش من قايمة مكتوبة بإيد — وكل واحد فيهم قدام كل شخص بحالة
 * من تلات: **يفتح · يشوف بس · مقفول**.
 *
 * الشاشة لصاحب الحساب بس، وقابلة للطباعة، ومربوطة من شاشة الصلاحيات.
 */
export const Route = createFileRoute("/_authenticated/permission-report")({
  head: () => ({
    meta: [
      { title: "كشف الصلاحيات — المندوب" },
      {
        name: "description",
        content: "كل شاشة وكل أمر في البرنامج، ومين يقدر يفتحه أو يشوفه أو مقفول عليه.",
      },
      { property: "og:title", content: "كشف الصلاحيات — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PermissionReportPage,
});

const CHIP: Record<AccessState, string> = {
  open: "bg-success/15 text-success",
  view: "bg-warning/15 text-warning",
  closed: "bg-destructive/15 text-destructive",
};

function PermissionReportPage() {
  const denied = useDenied("users", "كشف الصلاحيات");
  if (denied) return denied;
  /**
   * **الكشف ده بيخص النسخة المدفوعة** (٢٥ ديسمبر ٢٠٢٦): بيعرض صلاحيات كل الناس في الشركة، وده
   * `multiUser` نفسه — وهو في `PAID_FEATURES` (`license.ts:29`). بلا فحص، حساب مجاني على شركة
   * فيها مناديب كان بيشوف الكشف كامل. البوابة بعد بوابة الصلاحية، فالاتنين لازم يعدّوا.
   */
  if (!featureUnlocked("multiUser")) {
    return (
      <div>
        <PageHeader back title={t("كشف الصلاحيات")} />
        <div className="mx-auto max-w-lg p-6 text-center text-sm leading-6 text-muted-foreground">
          <p className="mb-1 font-semibold text-foreground">
            {t("كشف الصلاحيات في النسخة المدفوعة")}
          </p>
          <p>
            {t("الكشف بيوضّح صلاحيات كل الناس في الشركة — وده ضمن «تعدد المستخدمين والمناديب».")}
          </p>
        </div>
      </div>
    );
  }
  return <ReportBody />;
}

interface Member {
  user_id: string;
  role: string;
  display_name: string | null;
  rep_code: string | null;
}

function ReportBody() {
  const { data: team } = useQuery(teamQuery());
  const { data: settings } = useQuery(settingsQuery());
  const me = team?.me ?? null;
  const members = (team?.members ?? []) as unknown as Member[];
  const companyId = me?.company_id ?? "";
  const owner = roleOf(me?.role ?? null) === "owner";
  // صفوف الصلاحيات بتيجي من السيرفر — الكشف بيحكم على كل الناس، والجهاز ما بيعرفش غير صاحبه.
  const {
    data: rows,
    isPending,
    isError,
  } = useQuery({
    queryKey: ["company-permissions", companyId],
    queryFn: () => fetchCompanyPermissions(companyId),
    enabled: owner && !!companyId,
    retry: false,
  });

  const people: Person[] = useMemo(() => {
    const list: Person[] = [];
    for (const m of members) {
      const role = roleOf(m.role) as Role;
      list.push({
        userId: m.user_id,
        name: m.display_name || m.rep_code || (role === "owner" ? t("صاحب الحساب") : t("بدون اسم")),
        role,
      });
    }
    return list.sort((a, b) =>
      a.role === "owner" ? -1 : b.role === "owner" ? 1 : a.name.localeCompare(b.name),
    );
  }, [members]);

  const [picked, setPicked] = useState<string | null>(null);
  const person = people.find((p) => p.userId === picked) ?? people[0] ?? null;

  if (!me)
    return (
      <div
        className="h-40 animate-pulse rounded-xl border border-border bg-card"
        aria-busy="true"
      />
    );
  if (!owner) return <NotAllowed permission="users" state={myPermissionState("users")} />;

  const data: CompanyPermissions = rows ?? { roles: {}, users: {} };

  /** سطور شخص واحد: كل شاشة، وتحتها أوامرها. */
  const linesFor = (p: Person): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    for (const screen of SCREENS) {
      const cmds = COMMANDS.filter((c) => c.screens.includes(screen.id));
      const keys = cmds.map((c) => COMMAND_KEYS[c.id] ?? null);
      const state = screenState(data, p, screen.gate, keys);
      out.push([`${t(screen.title)}  (${screen.path})`, t(STATE_LABEL[state])]);
      for (const c of cmds) {
        const key = COMMAND_KEYS[c.id] ?? null;
        const cs = commandState(state, allowedFor(data, p, key));
        out.push([`    — ${t(commandLabel(c.id))}${key ? `  [${key}]` : ""}`, t(STATE_LABEL[cs])]);
      }
    }
    return out;
  };

  const print = () => {
    if (!people.length) {
      toast.error(t("مفيش حد في الحساب يتطبع له كشف"));
      return;
    }
    const lines: Array<[string, string]> = [];
    for (const p of people) {
      lines.push([`${p.name} — ${t(ROLE_LABEL[p.role])}`, ""]);
      lines.push(...linesFor(p));
      lines.push(["", ""]);
    }
    void printDoc(
      reportHtml(
        settings?.store_name || t("مبيعاتي"),
        t("كشف الصلاحيات"),
        lines,
        currencyOf(settings),
        logoSrc(settings?.logo_path),
        [settings?.phone, settings?.address].filter(Boolean).join(" — ") || null,
        t("يفتح · يشوف بس · مقفول"),
      ),
    );
  };

  return (
    <div>
      <PageHeader back title={t("كشف الصلاحيات")} />
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
        {t(
          "كل شاشة وكل أمر في البرنامج، ومين يقدر يفتحه. الشاشات والأوامر دي متولّدة من الكود نفسه — لو ظهرت شاشة جديدة، تظهر هنا لوحدها.",
        )}
      </p>

      {isPending ? (
        <div
          className="h-40 animate-pulse rounded-xl border border-border bg-card"
          aria-busy="true"
        />
      ) : isError ? (
        <Card>
          <p className="text-sm font-semibold text-destructive">
            {t("مش قادر أقرأ صلاحيات الفريق دلوقتي")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("الكشف بيحكم على كل الناس، ومحتاج نت. جرّب تاني وانت متصل.")}
          </p>
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {people.map((p) => (
              <button
                key={p.userId}
                type="button"
                onClick={() => setPicked(p.userId)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${person?.userId === p.userId ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"}`}
              >
                {p.name} · {t(ROLE_LABEL[p.role])}
              </button>
            ))}
          </div>

          <div className="mb-2 flex items-center gap-2 text-xs">
            {(["open", "view", "closed"] as AccessState[]).map((s) => (
              <span key={s} className={`rounded px-2 py-0.5 font-semibold ${CHIP[s]}`}>
                {t(STATE_LABEL[s])}
              </span>
            ))}
          </div>

          {person ? (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {SCREENS.map((screen) => {
                const cmds = COMMANDS.filter((c) => c.screens.includes(screen.id));
                const keys = cmds.map((c) => COMMAND_KEYS[c.id] ?? null);
                const state = screenState(data, person, screen.gate, keys);
                return (
                  <div key={screen.id} className="border-b border-border last:border-b-0">
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">
                        {t(screen.title)}
                        <span className="ms-1 text-xs font-normal text-muted-foreground" dir="ltr">
                          {screen.path}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${CHIP[state]}`}
                      >
                        {t(STATE_LABEL[state])}
                      </span>
                    </div>
                    {cmds.map((c) => {
                      const key = COMMAND_KEYS[c.id] ?? null;
                      const cs = commandState(state, allowedFor(data, person, key));
                      return (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-2 bg-secondary/30 px-3 py-1 ps-6"
                        >
                          <span
                            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                            dir="ltr"
                          >
                            {c.id}
                            {key ? ` · ${key}` : ` · ${t("بدون مفتاح")}`}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${CHIP[cs]}`}
                          >
                            {t(STATE_LABEL[cs])}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            /**
             * **الشاشة ما تفضلش بيضا** (٢٧ ديسمبر ٢٠٢٦): لو قايمة الفريق راجعة فاضية، الكشف كان بيعرض
             * العنوان وتحته ولا حاجة — واللي بيشوفها يفتكر إن الصلاحيات ضاعت. السطر بيقول الحقيقة،
             * والطباعة بتتقفل بدل ما تطلع ورقة فاضية.
             */
            <Card>
              <p className="text-sm font-semibold">{t("مفيش أعضاء فريق ظاهرين دلوقتي")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "الكشف بيحتاج قايمة الفريق على الجهاز. اتأكد من النت وافتح الشاشة تاني — الصلاحيات نفسها مكانها.",
                )}
              </p>
            </Card>
          )}

          <Button className="mt-3 w-full" onClick={print} disabled={people.length === 0}>
            <Printer className="size-4" /> {t("طباعة الكشف")}
          </Button>
          <p className="mt-2 flex items-center justify-center gap-1 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5" /> {t("الكشف لصاحب الحساب بس")}
          </p>
        </>
      )}
    </div>
  );
}
