import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { clearDiag, diagEntries, diagText, type DiagEntry } from "@/lib/diagnostics";
import { lastAutoBackupAt } from "@/lib/auto-backup";
import { readAll } from "@/lib/read-all";
import { storedUserId } from "@/lib/auth-session";
import { t } from "@/lib/i18n";
import { toast } from "sonner";

/**
 * **شاشة تشخيص** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد): الكونسول مش متاح على تليفون مينا. الشاشة دي بتعرض
 * أسباب `localDbBalances` و`getLocalDbSession` و`auto-backup` بالنص، ومعاها أرقام الجهاز الحالية،
 * وزرار «انسخ التشخيص» بيحط كل ده في الحافظة عشان يتبعت بضغطة.
 *
 * **بناء تشخيصي بس** — الشاشة ما بتغيّرش أي رقم وما بتكتبش في أي جدول. قراءة وعرض ونسخ.
 */
export const Route = createFileRoute("/_authenticated/diagnostics")({
  head: () => ({ meta: [{ title: "تشخيص — المندوب" }] }),
  component: DiagnosticsPage,
});

function DiagnosticsPage() {
  const [entries, setEntries] = useState<DiagEntry[]>(() => diagEntries());
  const [counts, setCounts] = useState<{ invoices: number | null; products: number | null; parties: number | null }>({
    invoices: null,
    products: null,
    parties: null,
  });
  const uid = storedUserId() ?? "";

  useEffect(() => {
    const timer = setTimeout(() => setEntries(diagEntries()), 500);
    void (async () => {
      try {
        const [invoices, products, parties] = await Promise.all([
          readAll("invoices").catch(() => null),
          readAll("products").catch(() => null),
          readAll("parties").catch(() => null),
        ]);
        setCounts({
          invoices: invoices ? invoices.length : null,
          products: products ? products.length : null,
          parties: parties ? parties.length : null,
        });
      } catch {
        /* الأرقام تفضل «—» */
      }
    })();
    return () => clearTimeout(timer);
  }, []);

  const lastAuto = uid ? lastAutoBackupAt(uid) : null;
  const summary = {
    userId: uid || "(فاضي)",
    آخر_نسخة_تلقائية: lastAuto ? new Date(lastAuto).toISOString() : "مفيش",
    فواتير: counts.invoices ?? "—",
    أصناف: counts.products ?? "—",
    أطراف: counts.parties ?? "—",
  };

  return (
    <div className="space-y-4">
      <PageHeader back title={t("تشخيص")} />
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <p className="text-sm font-bold">{t("الأرقام")}</p>
        <ul className="mt-2 space-y-1 text-xs" dir="rtl">
          {Object.entries(summary).map(([k, v]) => (
            <li key={k}>
              <span className="text-muted-foreground">{k}:</span> <bdi>{String(v)}</bdi>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            void copyToClipboard(diagText(summary)).then((ok) =>
              ok ? toast.success(t("اتنسخ")) : toast.error(t("مقدرناش ننسخ")),
            );
          }}
        >
          {t("انسخ التشخيص")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => { clearDiag(); setEntries([]); }}>
          {t("فضّي السجل")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setEntries(diagEntries())}>
          {t("حدّث")}
        </Button>
      </div>
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <p className="text-sm font-bold">{t("السجل ({n})", { n: String(entries.length) })}</p>
        {entries.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">{t("مفيش سطور — افتح البرنامج وارجع للشاشة دي.")}</p>
        ) : (
          <ul className="mt-2 space-y-2 text-xs" dir="ltr">
            {entries.map((e, i) => (
              <li key={`${e.at}-${i}`} className="rounded-lg bg-muted/40 p-2">
                <div className="font-mono text-[10px] text-muted-foreground">{e.at}</div>
                <div className="font-bold">{e.tag}</div>
                <div className="break-all font-mono text-[11px]">{JSON.stringify(e.payload)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
