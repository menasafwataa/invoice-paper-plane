import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { Money } from "@/components/app/Money";
import { partiesQuery } from "@/lib/data";
import { readSavedEntryNamed } from "@/lib/offline-cache";
import { currentUserId } from "@/lib/session";
import { directionOf, voucherEffect } from "@/lib/accounting";
import type { Payment } from "@/lib/types";

/**
 * **معاينة: سندات على الجهاز مش في كشف صاحبها** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند القبض مش بيأثر على رصيد
 * العميل»).
 *
 * الكشف كان بيقرا نسخة سندات خاصة بالطرف، والسند بيتكتب فيها بس لو كانت موجودة. يعني عميل عمره ما
 * اتفتح كشفه على الموبايل كانت سنداته ما تظهرش في كشفه، والكشف يقول رصيد قديم والكارت يقول الصح.
 *
 * القسم ده **بيعدّ بس**: كام عميل متأثر · كام سند · إجمالي الفرق بالجنيه · أكبر فرق وأصغر فرق.
 * **مفيش أي كتابة، ولا تعديل، ولا رقم بيتغيّر.** الحساب بيشتغل بضغطة، لأن قراءة نسخ كل العملاء
 * شغل مش لازم يحصل مع فتح الشاشة.
 */
interface GapRow {
  partyId: string;
  name: string;
  vouchers: number;
  delta: number;
}

async function computeGap(): Promise<GapRow[]> {
  const uid = await currentUserId();
  if (!uid) return [];
  const global = await readSavedEntryNamed<Payment[]>(uid, "payments").then((e) => e?.data).catch(() => undefined);
  if (!Array.isArray(global) || global.length === 0) return [];
  const byParty = new Map<string, Payment[]>();
  for (const p of global) {
    if (!p?.id || !p.party_id) continue;
    const list = byParty.get(p.party_id);
    if (list) list.push(p);
    else byParty.set(p.party_id, [p]);
  }
  const out: GapRow[] = [];
  for (const [partyId, rows] of byParty) {
    const copy = await readSavedEntryNamed<Payment[]>(uid, `party_payments:${partyId}`).then((e) => e?.data).catch(() => undefined);
    const have = new Set((Array.isArray(copy) ? copy : []).map((p) => p?.id).filter(Boolean) as string[]);
    const missing = rows.filter((p) => !have.has(p.id));
    if (missing.length === 0) continue;
    // فرق الرصيد هو أثر السندات الغايبة بالظبط — نفس دالة الرصيد.
    const delta = missing.reduce((sum, p) => sum + voucherEffect(p.party_type, p.direction ?? directionOf(p), Number(p.amount) || 0), 0);
    if (!delta) continue;
    out.push({ partyId, name: "", vouchers: missing.length, delta });
  }
  return out;
}

export function StatementVoucherGapPreview() {
  const [rows, setRows] = useState<GapRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: customers = [] } = useQuery(partiesQuery("customers"));
  const { data: suppliers = [] } = useQuery(partiesQuery("suppliers"));
  const nameOf = (id: string) =>
    [...customers, ...suppliers].find((p) => (p as { id?: string }).id === id)?.name ?? t("من غير اسم");
  const run = async () => {
    setBusy(true);
    try {
      const found = await computeGap();
      setRows(found.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)));
    } finally {
      setBusy(false);
    }
  };
  const totals = (rows ?? []).reduce(
    (acc, r) => ({ vouchers: acc.vouchers + r.vouchers, total: acc.total + r.delta }),
    { vouchers: 0, total: 0 },
  );
  const biggest = rows?.length ? rows.reduce((m, r) => (Math.abs(r.delta) > Math.abs(m.delta) ? r : m)) : null;
  const smallest = rows?.length ? rows.reduce((m, r) => (Math.abs(r.delta) < Math.abs(m.delta) ? r : m)) : null;

  return (
    <section className="mt-3 rounded-xl border border-border bg-card p-3 shadow-card">
      <p className="text-sm font-semibold">{t("سندات مش ظاهرة في كشف صاحبها")}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        {t(
          "سندات محفوظة على الموبايل بس مش موجودة في نسخة سندات العميل اللي الكشف بيقرا منها. دي الأرقام اللي هتتغيّر في كشفه لو اتوحّد المصدر. مفيش أي تعديل اتعمل.",
        )}
      </p>
      <Button className="mt-2" size="sm" disabled={busy} onClick={() => void run()}>
        {busy ? t("بيحسب…") : t("احسب")}
      </Button>
      {rows !== null && (
        <>
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl bg-secondary/40 p-3 text-xs">
            <p>{t("عملاء متأثرين")}: <b>{String(rows.length)}</b></p>
            <p>{t("سندات")}: <b>{String(totals.vouchers)}</b></p>
            <p>{t("إجمالي الفرق")}: <b><Money value={totals.total} /></b></p>
            <p>{t("أكبر فرق")}: <b>{biggest ? <Money value={biggest.delta} /> : "—"}</b></p>
            <p className="col-span-2">{t("أصغر فرق")}: <b>{smallest ? <Money value={smallest.delta} /> : "—"}</b></p>
          </div>
          {rows.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">{t("مفيش سندات غايبة — كل سند في كشف صاحبه.")}</p>
          ) : (
            <div className="mt-2 space-y-1">
              {rows.slice(0, 30).map((r) => (
                <div key={r.partyId} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1 text-[11px]">
                  <span className="font-semibold">{nameOf(r.partyId)}</span>
                  <span dir="ltr" className="tabular-nums">
                    <Money value={r.delta} /> · {r.vouchers}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
