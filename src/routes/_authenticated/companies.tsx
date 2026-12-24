import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PermissionGate } from "@/components/app/NotAllowed";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, Check, ChevronLeft, Loader2, Lock, Plus, Store } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { LockedFeature } from "@/components/app/LockedFeature";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";
import {
  activeBranchId,
  activeCompanyId,
  createBranch,
  createCompany,
  listCompanies,
  switchScope,
  type CompanyOption,
} from "@/lib/scope";

export const Route = createFileRoute("/_authenticated/companies")({
  head: () => ({
    meta: [
      { title: "الشركات والفروع — المندوب" },
      { name: "description", content: "بدّل بين شركاتك وفروعك، وكل واحدة بفواتيرها وحساباتها." },
      { property: "og:title", content: "الشركات والفروع — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="settings">
      <CompaniesPage />
    </PermissionGate>
  ),
});

/**
 * الشركات والفروع.
 *
 * ميزة مدفوعة: المجاني بيشوف الشاشة باسمها وإيه اللي بتعمله، والضغط بيوديه للتفعيل — مش شاشة
 * مخفية. والتبديل نفسه بيقفل للمجاني، لأن التبديل هو الميزة.
 */
function CompaniesPage() {
  if (!featureUnlocked("multiCompany")) {
    return (
      <div>
        <PageHeader back title={t("الشركات والفروع")} />
        <LockedFeature feature="multiCompany" />
      </div>
    );
  }
  return <CompaniesLoaded />;
}

function CompaniesLoaded() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<CompanyOption[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [newCompany, setNewCompany] = useState(false);
  const [newBranchFor, setNewBranchFor] = useState<string | null>(null);
  const [name, setName] = useState("");
  const active = activeCompanyId();

  const load = () => {
    listCompanies()
      .then(setCompanies)
      .catch(() => {
        setCompanies([]);
        toast.error(t("تعذر تحميل الشركات. اتأكد من النت."));
      });
  };

  useEffect(load, []);

  const doSwitch = async (companyId: string, branchId: string | null, label: string) => {
    if (companyId === active && !branchId) return;
    setBusy(branchId ?? companyId);
    try {
      // فرع جوه نفس الشركة: مفيش reload. الكاش بيتمسح والشاشة بترجع للرئيسية، والفرع الجديد
      // بيقرا مفاتيحه من الأول (كل المفاتيح مربوطة بـscopeKey).
      await switchScope(companyId, branchId, () => {
        qc.clear();
        void navigate({ to: "/" });
      });
      toast.success(t("اتحوّلت إلى {name}", { name: label }));
    } catch {
      setBusy(null);
      toast.error(t("تعذر التبديل. جرّب تاني."));
    }
  };

  const addCompany = async () => {
    const v = name.trim();
    if (!v) return;
    setBusy("new-company");
    try {
      await createCompany(v);
    } catch {
      setBusy(null);
      toast.error(t("تعذر إنشاء الشركة. جرّب تاني."));
    }
  };

  const addBranch = async (companyId: string) => {
    const v = name.trim();
    if (!v) return;
    setBusy("new-branch");
    try {
      // الشركة اللي الكارت بتاعها، مش الشغالة (كان الفرع بيتعمل في الشركة الغلط).
      await createBranch(v, null, null, companyId);
      setName("");
      setNewBranchFor(null);
      load();
      toast.success(t("اتضاف الفرع"));
    } catch {
      toast.error(t("تعذر إضافة الفرع. جرّب تاني."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader back title={t("الشركات والفروع")} subtitle={t("كل شركة بفواتيرها وحساباتها لوحدها")} />

      {companies === null && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t("جارٍ التحميل...")}
        </p>
      )}

      {companies?.length === 0 && (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-card">
          {t("مفيش شركات ظاهرة. اتأكد من النت وجرّب تاني.")}
        </p>
      )}

      <div className="space-y-3">
        {companies?.map((c) => {
          const isActive = c.company_id === active;
          return (
            <section
              key={c.company_id}
              className={`rounded-xl border p-3 shadow-card ${isActive ? "border-primary/40 bg-primary/5" : "border-border bg-card"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-bold">
                    <Building2 className="size-4 shrink-0 text-primary" />
                    <span className="truncate">{c.name || t("شركة بدون اسم")}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {c.role === "owner" ? t("مالك") : c.role === "manager" ? t("مدير") : t("مندوب")}
                    {isActive ? ` · ${t("الشغالة دلوقتي")}` : ""}
                  </p>
                </div>
                {!isActive && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    disabled={busy !== null}
                    onClick={() => void doSwitch(c.company_id, null, c.name)}
                  >
                    {busy === c.company_id ? <Loader2 className="animate-spin" /> : null} {t("تحويل")}
                  </Button>
                )}
                {isActive && <Check className="size-5 shrink-0 text-success" />}
              </div>

              <div className="mt-2 space-y-1.5 border-t border-border pt-2">
                {c.role === "rep" ? (
                  // A rep's branch is set by the owner: the server answers him for that branch only,
                  // so tapping another one here would move nothing and only look like it did.
                  <p className="px-1 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    {t("فرعك بيتحدد من صاحب الحساب — بتشوف شغل فرعك بس، ومش بتختار فرع تاني من هنا.")}
                  </p>
                ) : null}
                {c.role !== "rep" && c.branches.map((b) => {
                  const branchActive = isActive && b.id === activeBranchId();
                  return (
                    <button
                      key={b.id}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void doSwitch(c.company_id, b.id, `${c.name} — ${b.name}`)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-start text-xs hover:bg-accent disabled:opacity-60"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Store className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-semibold">{b.name}</span>
                        {b.is_default && (
                          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t("الرئيسي")}
                          </span>
                        )}
                      </span>
                      {branchActive ? (
                        <Check className="size-4 shrink-0 text-success" />
                      ) : (
                        <ChevronLeft className="size-3.5 shrink-0 text-muted-foreground ltr:rotate-180" />
                      )}
                    </button>
                  );
                })}
                {c.role !== "rep" && (
                  <button
                    type="button"
                    onClick={() => {
                      setName("");
                      setNewBranchFor(c.company_id);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-1 py-1.5 text-start text-xs font-semibold text-primary hover:bg-accent"
                  >
                    <Plus className="size-3.5" /> {t("فرع جديد")}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <Button
        variant="outline"
        className="mt-3 w-full"
        onClick={() => {
          setName("");
          setNewCompany(true);
        }}
      >
        <Plus /> {t("شركة جديدة")}
      </Button>

      <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
        <Lock className="mt-0.5 size-3 shrink-0" />
        {t("كل شركة بفواتيرها وأصنافها وعملائها ومخزونها وحساباتها لوحدها — مفيش رقم بيتخلط بينهم.")}
      </p>

      <p className="mt-1 text-[11px] text-muted-foreground">
        {t("بترجع للشركة اللي كنت فيها في أي وقت من نفس الشاشة.")}{" "}
        <Link to="/settings" search={{ sec: "company" }} className="font-semibold text-primary">
          {t("إعدادات الشركة")}
        </Link>
      </p>

      <Dialog open={newCompany} onOpenChange={setNewCompany}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("شركة جديدة")}</DialogTitle>
            <DialogDescription>
              {t("بتفتح فاضية: أصنافها وعملاؤها وفواتيرها من الأول، ومش بتشوف بيانات الشركة التانية.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="company-name">{t("اسم الشركة")}</Label>
            <Input
              id="company-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("مثال: شركة النور للتوزيع")}
            />
          </div>
          <Button disabled={busy !== null || !name.trim()} onClick={() => void addCompany()}>
            {busy === "new-company" ? <Loader2 className="animate-spin" /> : <Plus />} {t("إنشاء وتحويل")}
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={newBranchFor !== null} onOpenChange={(o) => !o && setNewBranchFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("فرع جديد")}</DialogTitle>
            <DialogDescription>
              {t("الفرع بيشوف نفس أصناف الشركة وعملائها، وبيفصل المخزون والفواتير والحسابات.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="branch-name">{t("اسم الفرع")}</Label>
            <Input
              id="branch-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("مثال: فرع المهندسين")}
            />
          </div>
          <Button
            disabled={busy !== null || !name.trim()}
            onClick={() => newBranchFor && void addBranch(newBranchFor)}
          >
            {busy === "new-branch" ? <Loader2 className="animate-spin" /> : <Plus />} {t("إضافة")}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
