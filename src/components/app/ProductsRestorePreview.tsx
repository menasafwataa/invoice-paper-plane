import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "@/lib/i18n";
import { fileProductRows, planProductsRestore, writeProductsRestore } from "@/lib/products-restore";
import { currentUid, readAll } from "@/lib/read-all";

/**
 * **زرار واحد: «رجّع الأصناف»** (٢٩ ديسمبر ٢٠٢٦، ٤٤٠).
 *
 * الشاشة بتعرض الأرقام (قبل / في الملف / هيزيد / موجود ومش هيتلمس) من غير أي كتابة، والزرار الواحد
 * بينفّذ ويقول النتيجة: اتكتب كام، اتضاف كام، وفشل ليه. مفيش خطوتين ومفيش صمت.
 *
 * الكتابة على `products` بس، بالضمّ بالمعرّف، ومن غير `allowShrink` — فمفيش صف بيتشال من جهازه.
 */
export function ProductsRestorePreview({ parsed }: { parsed: object }) {
  const qc = useQueryClient();
  const [device, setDevice] = useState<unknown[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    void readAll("products")
      .then((rows) => setDevice(rows))
      .catch(() => setDevice(null));
  };
  useEffect(load, []);
  const fileRows = useMemo(() => fileProductRows(parsed), [parsed]);
  const plan = useMemo(() => (device ? planProductsRestore(fileRows, device) : null), [fileRows, device]);

  const run = async () => {
    if (!device || busy) return;
    setBusy(true);
    setFailed(false);
    setResult(null);
    try {
      const uid = await currentUid();
      if (!uid) throw new Error(t("مفيش مستخدم على الجهاز"));
      const res = await writeProductsRestore(uid, fileRows, device);
      if (res.ok) {
        setResult(
          `${t("اتكتب:")} ${res.after} · ${t("اتضاف:")} ${res.added} · ${t("قبل:")} ${res.before}`,
        );
        await qc.invalidateQueries({ queryKey: ["products"] });
        load();
      } else {
        setFailed(true);
        setResult(`${t("فشل:")} ${res.error} · ${t("قبل:")} ${res.before} · ${t("مفيش حاجة اتغيرت")}`);
      }
    } catch (e) {
      setFailed(true);
      setResult(`${t("فشل:")} ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-primary/40 bg-primary/5 p-2 text-[11px] leading-relaxed">
      <p className="font-bold">{t("استرجاع الأصناف بس من الملف ده")}</p>
      {!plan ? (
        <p className="mt-1 text-muted-foreground">{t("بقرا أصناف الجهاز…")}</p>
      ) : (
        <>
          <p className="mt-1">
            {t("على الجهاز:")} <b className="tabular-nums">{plan.device}</b>
            {" · "}
            {t("في الملف:")} <b className="tabular-nums">{plan.file}</b>
            {" · "}
            {t("هيزيد:")} <b className="tabular-nums">{plan.add}</b>
            {" · "}
            {t("موجود ومش هيتلمس:")} <b className="tabular-nums">{plan.keep}</b>
          </p>
          {plan.addNames.length > 0 && (
            <p className="mt-1 text-muted-foreground">
              {t("من اللي هيزيد:")} {plan.addNames.join(" · ")}
            </p>
          )}
          <p className="mt-1 text-muted-foreground">
            {t("الضمّ بالمعرّف: الموجود على الجهاز بيكسب، والناقص بس بيتضاف، ومفيش صف بيتشال.")}
          </p>
        </>
      )}
      {/** **٤٤٠ مابيكتبش**: الزرار مقفول لحد ما نتفق على مصدر الاسترجاع بعد شيل فلتر الفرع. */}
      <button
        type="button"
        onClick={() => void run()}
        disabled
        className="mt-2 w-full rounded-lg bg-primary px-2 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
      >
        {t("التنفيذ مقفول — الزرار ده مش بيكتب حاجة")}
      </button>
      {result && (
        <p className={`mt-1 font-bold ${failed ? "text-destructive-deep" : "text-success"}`}>{result}</p>
      )}
    </div>
  );
}
