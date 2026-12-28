import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "@/lib/i18n";
import { linesReview } from "@/lib/lines-review";
import { storedUserId } from "@/lib/auth-session";
import { localDbSales } from "@/lib/local-db-session";

/**
 * **شاشة القياس على تليفونه** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «الرقم الحقيقي هو اللي على تليفونه، مش
 * على الكروم» — قياس الكروم طلع فرق ١١٦ ميجا في نفس الجلسة، فمش صالح للحكم).
 *
 * بتقرا:
 * - **ذاكرة الـJS الفعلية** من `performance.memory` (المتصفح/الـWebView بيديها). لو مش متاحة بتقول
 *   «مش متاحة على الجهاز ده» — **مش صفر ومش تخمين**.
 * - **كائنات السطور المحمّلة** في الرام: مجموع `invoice_items` في كاش الاستعلامات (المستندات) +
 *   ميرور `invoice_items` لو محمّل.
 * - عدد الفواتير في القاعدة، وعدد صفوف السطور.
 *
 * كل الأرقام بتتقري بالعين، والزرار بيقيس تاني بعد أي تنقّل.
 */

interface Readings {
  heapUsed: number | null;
  heapTotal: number | null;
  heapLimit: number | null;
  docLines: number;
  docsWithLines: number;
  docs: number;
  mirrorRows: number | null;
  dbInvoices: number | null;
}

const MB = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10;

function jsMemory(): { used: number; total: number; limit: number } | null {
  const perf = typeof performance !== "undefined" ? (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }) : undefined;
  const m = perf?.memory;
  if (!m || !Number.isFinite(m.usedJSHeapSize)) return null;
  return { used: m.usedJSHeapSize, total: m.totalJSHeapSize, limit: m.jsHeapSizeLimit };
}

export function MemoryPanel() {
  const qc = useQueryClient();
  const [reading, setReading] = useState<Readings | null>(null);

  const measure = async () => {
    const mem = jsMemory();
    let docLines = 0;
    let docsWithLines = 0;
    let docs = 0;
    let mirrorRows: number | null = null;
    try {
      for (const q of qc.getQueryCache().getAll()) {
        const key = q.queryKey;
        if (!Array.isArray(key) || key[0] !== "invoices") continue;
        const rows = q.state.data;
        if (!Array.isArray(rows)) continue;
        docs = Math.max(docs, rows.length);
        for (const row of rows as Array<{ invoice_items?: unknown[] }>) {
          const lines = row?.invoice_items;
          if (Array.isArray(lines) && lines.length) {
            docsWithLines += 1;
            docLines += lines.length;
          }
        }
      }
      const mirror = qc.getQueryData(["invoice_items"]);
      if (Array.isArray(mirror)) mirrorRows = mirror.length;
    } catch {
      /* القياس ما يوقفش الشاشة */
    }
    let dbInvoices: number | null = null;
    try {
      const uid = storedUserId();
      if (uid) {
        const sales = await localDbSales(uid).catch(() => null);
        dbInvoices = sales?.count ?? null;
      }
    } catch {
      dbInvoices = null;
    }
    setReading({
      heapUsed: mem ? mem.used : null,
      heapTotal: mem ? mem.total : null,
      heapLimit: mem ? mem.limit : null,
      docLines,
      docsWithLines,
      docs,
      mirrorRows,
      dbInvoices,
    });
  };

  useEffect(() => {
    void measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const review = (() => {
    try {
      const uid = storedUserId();
      return uid ? linesReview(uid).length : 0;
    } catch {
      return 0;
    }
  })();

  return (
    <div className="mb-3 rounded-xl border border-border bg-card p-3" data-testid="memory-panel">
      <p className="lbl mb-1">{t("القياس على الجهاز")}</p>
      <ul className="space-y-0.5 text-[11px] leading-relaxed" dir="rtl">
        <li>
          <span className="font-semibold">{t("ذاكرة الـJS")}:</span>{" "}
          {reading?.heapUsed != null ? (
            <span dir="ltr">{MB(reading.heapUsed)} MB</span>
          ) : (
            t("مش متاحة على الجهاز ده")
          )}
          {reading?.heapTotal != null ? (
            <span className="text-muted-foreground">
              {" · "}
              <span dir="ltr">
                {MB(reading.heapTotal)} / {MB(reading.heapLimit ?? 0)} MB
              </span>
            </span>
          ) : null}
        </li>
        <li>
          <span className="font-semibold">{t("كائنات السطور في الرام")}:</span>{" "}
          <span dir="ltr">{reading ? reading.docLines : "—"}</span>{" "}
          {reading ? <span className="text-muted-foreground">({t("في {n} مستند", { n: String(reading.docsWithLines) })})</span> : null}
        </li>
        <li>
          <span className="font-semibold">{t("ميرور البنود")}:</span>{" "}
          {reading?.mirrorRows != null ? <span dir="ltr">{reading.mirrorRows}</span> : t("مش محمّل")}
        </li>
        <li>
          <span className="font-semibold">{t("الفواتير المحمّلة")}:</span>{" "}
          <span dir="ltr">{reading ? reading.docs : "—"}</span>
          {reading?.dbInvoices != null ? (
            <span className="text-muted-foreground">
              {" · "}
              {t("في القاعدة")} <span dir="ltr">{reading.dbInvoices}</span>
            </span>
          ) : null}
        </li>
        <li>
          <span className="font-semibold">{t("فواتير محتاجة مراجعة بنود")}:</span> <span dir="ltr">{review}</span>
        </li>
      </ul>
      <button
        type="button"
        className="mt-2 rounded-md border border-border px-2 py-1 text-[11px] font-bold"
        onClick={() => void measure()}
      >
        {t("قيس تاني")}
      </button>
    </div>
  );
}
