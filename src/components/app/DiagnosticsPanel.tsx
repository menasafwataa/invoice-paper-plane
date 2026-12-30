import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { clearDiag, diagEntries, diagText, type DiagEntry } from "@/lib/diagnostics";
import { lastAutoBackupAt } from "@/lib/auto-backup";
import { readAll } from "@/lib/read-all";
import { storedUserId } from "@/lib/auth-session";
import { t } from "@/lib/i18n";
import { toast } from "sonner";

/**
 * **لوحة تشخيص** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد): الكونسول مش متاح على تليفون مينا. اللوحة دي بتعرض
 * أسباب `localDbBalances` و`getLocalDbSession` و`auto-backup` بالنص، ومعاها أرقام الجهاز الحالية،
 * وزرار «انسخ التشخيص» بيحط كل ده في الحافظة عشان يتبعت بضغطة.
 *
 * **بناء تشخيصي بس** — قراءة وعرض ونسخ. ما بتحسبش ولا بتكتب أي رقم.
 *
 * **لوحة مش شاشة** (٣٠ ديسمبر ٢٠٢٦): الشاشة كانت هتضيف مسار جديد في `routeTree.gen.ts`، وبوابة
 * `tsc` بتشتغل قبل البناء فكانت هتفشل على المسار غير المولّد. اللوحة جوه «عن البرنامج» بتوصل لنفس
 * الحاجة من غير مسار جديد — نفس اللي `MemoryPanel` بيعمله.
 */
export function DiagnosticsPanel() {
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
    lastAutoBackup: lastAuto ? new Date(lastAuto).toISOString() : "none",
    invoices: counts.invoices ?? "—",
    products: counts.products ?? "—",
    parties: counts.parties ?? "—",
  };

  return (
    <div className="mb-3 rounded-xl border border-border bg-card p-4 shadow-card" data-testid="diagnostics-panel">
      <p className="text-sm font-bold">{t("تشخيص")}</p>
      <ul className="mt-2 space-y-1 text-xs" dir="ltr">
        {Object.entries(summary).map(([k, v]) => (
          <li key={k}>
            <span className="text-muted-foreground">{k}:</span> <bdi>{String(v)}</bdi>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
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
      <div className="mt-3">
        <p className="text-xs font-bold">{t("السجل ({n})", { n: String(entries.length) })}</p>
        {entries.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">{t("مفيش سطور — افتح البرنامج وارجع للشاشة دي.")}</p>
        ) : (
          <ul className="mt-1 space-y-2 text-xs" dir="ltr">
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
