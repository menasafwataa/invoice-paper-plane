import { createFileRoute } from "@tanstack/react-router";
import { PermissionGate } from "@/components/app/NotAllowed";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, Copy, Loader2, RefreshCw } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";
import { formatDateTime } from "@/lib/format";
import { amIPlatformAdmin, listActivationRequests, setRequestStatus, type ActivationRequest, type RequestStatus } from "@/lib/activation-requests";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/activation-requests")({
  head: () => ({
    meta: [
      { title: "طلبات التفعيل — المندوب" },
      { name: "description", content: "طلبات التفعيل اللي وصلت من البرامج: الشركة، الموبايل، بصمة الجهاز، وكود الطلب." },
      { property: "og:title", content: "طلبات التفعيل — المندوب" },
      { property: "og:type", content: "website" },
    ],
  }),
  // بوابة الصلاحية: «طلبات التفعيل» مفتاح في شاشة الصلاحيات.
  component: () => (
    <PermissionGate permission="activations">
      <ActivationRequestsScreen />
    </PermissionGate>
  ),
});

const STATUS_LABEL: Record<RequestStatus, string> = {
  pending: "مستني",
  activated: "اتفعّل",
  rejected: "اترفض",
};

const STATUS_STYLE: Record<RequestStatus, string> = {
  pending: "bg-warning/15 text-warning-deep",
  activated: "bg-success/15 text-success",
  rejected: "bg-destructive/10 text-destructive-deep",
};

/**
 * وقت الطلب على ساعة الشركة: يوم القاهرة وساعتها، زي كل تاريخ في البرنامج.
 *
 * كان `new Date(iso).getHours()` — ساعة الموبايل — و`formatDateLong(iso.slice(0, 10))` — مفتاح يوم
 * بيتقري UTC ويتطبع بتوقيت الجهاز، فموبايل غرب جرينتش بيعرض الطلب يوم قبل يومه (١٩ ديسمبر ٢٠٢٦).
 * والوقت ده هو اللي بيتقارن بتحويل إنستابايم، فالغلط بيضيّع مطابقة الفلوس.
 */
function stamp(iso: string): string {
  return formatDateTime(iso);
}

/**
 * The owner's screen: every activation request that came from inside the app, newest first, with the
 * four things needed to match an InstaPay transfer — the sender's company, the phone, the device
 * fingerprint and the exact time — and the short code the buyer reads out.
 *
 * Only the app owner's account can open it (the database decides; this screen just says so).
 */
/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * طلبات التفعيل: صلاحية «طلبات التفعيل».
 */
function ActivationRequestsScreen() {
  const denied = useDenied("activations", "طلبات التفعيل");
  if (denied) return denied;
  return <ActivationRequestsScreenBody />;
}

function ActivationRequestsScreenBody() {
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const admin = useQuery({ queryKey: ["platform-admin"], queryFn: amIPlatformAdmin, staleTime: 5 * 60_000 });
  const list = useQuery({
    queryKey: ["activation-requests"],
    queryFn: listActivationRequests,
    enabled: admin.data === true,
    refetchOnWindowFocus: true,
  });

  const mark = async (req: ActivationRequest, status: RequestStatus) => {
    setBusyId(req.id);
    try {
      await setRequestStatus(req.id, status);
      toast.success(status === "activated" ? t("الطلب اتفعّل") : t("الطلب اترفض"));
      await qc.invalidateQueries({ queryKey: ["activation-requests"] });
    } catch (e) {
      toast.error(userMessage(e, t("ماحصلش تنفيذ الطلب")));
    } finally {
      setBusyId(null);
    }
  };

  const rows = list.data ?? [];
  const pending = rows.filter((r) => r.status === "pending");

  return (
    <div className="px-4 pb-24 pt-2">
      <PageHeader
        title={t("طلبات التفعيل")}
        subtitle={t("كل طلب من البرامج، وبعده كود التفعيل اللي هتبعته للعميل.")}
        stackActions
        actions={
          <Button size="sm" variant="outline" disabled={list.isFetching} onClick={() => void list.refetch()}>
            {list.isFetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {t("تحديث")}
          </Button>
        }
      />

      {admin.isLoading ? (
        <p className="mt-6 text-center text-sm text-muted-foreground">{t("بيتحمّل…")}</p>
      ) : admin.data !== true ? (
        <EmptyState>{t("الشاشة دي لصاحب البرنامج — الحساب اللي داخل مش من حسابات صاحب البرنامج.")}</EmptyState>
      ) : list.isError && rows.length === 0 ? (
        <EmptyState>
          {t("مش قادر أقرأ الطلبات — جرّب «تحديث» فوق.")}
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>{t("مفيش طلبات لسه. أول ما حد يبعت طلب تفعيل هيظهر هنا.")}</EmptyState>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{t("{n} مستني، {m} الكل", { n: pending.length, m: rows.length })}</p>
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.id} className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{r.company_name || t("من غير اسم")}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{stamp(r.created_at)}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[r.status]}`}>
                    {t(STATUS_LABEL[r.status])}
                  </span>
                </div>

                <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-secondary p-2">
                  <span className="text-[11px] font-bold">{t("كود الطلب")}</span>
                  <b dir="ltr" className="font-mono text-base tracking-widest">
                    {r.request_code}
                  </b>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("نسخ الكود")}
                    onClick={() => {
                      void navigator.clipboard?.writeText(r.request_code);
                      toast.success(t("اتنسخ الكود"));
                    }}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>

                <dl className="mt-2 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t("الموبايل")}</dt>
                    <dd dir="ltr" className="select-all font-mono">
                      {r.phone || "—"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t("بصمة الجهاز")}</dt>
                    <dd dir="ltr" className="select-all font-mono">
                      {r.device_fingerprint || "—"}
                    </dd>
                  </div>
                </dl>

                {r.status === "pending" ? (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" className="flex-1" disabled={busyId === r.id} onClick={() => void mark(r, "activated")}>
                      <BadgeCheck className="size-4" />
                      {t("اتفعّل")}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive-deep" disabled={busyId === r.id} onClick={() => void mark(r, "rejected")}>
                      {t("ارفض")}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">{r.handled_at ? t("اتعلّم في {d}", { d: stamp(r.handled_at) }) : ""}</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
