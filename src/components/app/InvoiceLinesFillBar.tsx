import { t } from "@/lib/i18n";
import { useInvoiceLinesFill } from "@/lib/invoice-lines-fill";

/**
 * **شريط تعمير بنود الفواتير القديمة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * بيظهر بس وهو شغال: «بتعمّر بنود ٢٥٨ فاتورة قديمة — ٤٥ من ٢٥٨» وشريط رفيع تحته. لما يخلص بيختفي،
 * والرسالة اللي بتفضل هي توست واحد بالعدد. مش عايزين شريط دايم على الشاشة لشغل بيحصل مرة واحدة.
 */
export function InvoiceLinesFillBar() {
  const fill = useInvoiceLinesFill();
  if (fill.status !== "running" || fill.total <= 0) return null;
  const pct = Math.max(0, Math.min(100, Math.round((fill.scanned / fill.total) * 100)));
  return (
    <div
      className="rounded-xl bg-info-fill px-3 py-1.5 text-center text-xs font-bold text-info-foreground shadow-card"
      data-testid="invoice-lines-fill"
      role="status"
      aria-live="polite"
    >
      <div>{t("بتعمّر بنود {n} فاتورة قديمة — {done} من {total}", { n: fill.total, done: fill.scanned, total: fill.total })}</div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-black/10">
        <div className="h-full rounded-full bg-current" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
