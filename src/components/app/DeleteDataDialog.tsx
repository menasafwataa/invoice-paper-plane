import { toast } from "sonner";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteMyData, settingsQuery } from "@/lib/data";
import { hashPin } from "@/lib/pin";
import {
  backupBeforeDelete,
  judgeCheck,
  readDeleteCheck,
  COUNTED_ROWS,
  type CountMap,
  type CheckVerdict,
} from "@/lib/delete-data";
import { t } from "@/lib/i18n";
import { DELETE_DATA_WARNINGS } from "@/lib/danger-warnings";
import { mayPush } from "@/lib/local-only";
import { deviceDeleteCounts, wipeMyDataOnDevice } from "@/lib/wipe-device";
import { storedUserId } from "@/lib/auth-session";

/**
 * حذف كل البيانات: الشاشة بتقول اللي هيتمسح بالأرقام، وبتعمل نسخة احتياطية وتتأكد منها
 * قبل ما أي حاجة تتمسح. لو النسخة ما تمّتش، مافيش حذف.
 *
 * الترتيب مقصود: أرقام من السيرفر ← كلمة التأكيد ← نسخة + مقارنة ← حذف.
 */
const WORD = "امسح";

type Stage = "checking" | "ready" | "blocked" | "backing-up" | "deleting" | "done" | "failed";

export function DeleteDataDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const { data: settings } = useQuery(settingsQuery());
  const needPin = !!settings?.pin_for_delete && !!settings?.app_pin_hash;

  const [stage, setStage] = useState<Stage>("checking");
  const [verdict, setVerdict] = useState<CheckVerdict | null>(null);
  const [reason, setReason] = useState("");
  /** النسخة فشلت — الحذف لسه متاح بقرار المستخدم. */
  const [backupFailed, setBackupFailed] = useState(false);
  const [word, setWord] = useState("");
  const [pin, setPin] = useState("");
  const [wrongPin, setWrongPin] = useState(false);
  const [backupName, setBackupName] = useState("");
  /**
   * **٥ تحذيرات قبل أي تنفيذ** (٢٠ ديسمبر ٢٠٢٦، مينا): كل تحذير لوحده، مفيش تخطي، وبعدهم كلمة
   * التأكيد. الأرقام اللي فوق بتفضل ظاهرة عشان يعرف هو بيمسح إيه بالظبط.
   */
  const [warnStep, setWarnStep] = useState(0);

  useEffect(() => {
    if (!open) {
      setStage("checking");
      setVerdict(null);
      setReason("");
      setWord("");
      setPin("");
      setWrongPin(false);
      setBackupName("");
      setWarnStep(0);
      return;
    }
    let alive = true;
    (async () => {
      try {
        /**
         * **الوضع المحلي: الأرقام من الجهاز، والحذف على الجهاز** (٢٥ ديسمبر ٢٠٢٦، vc285).
         *
         * `delete_my_data` دالة على السيرفر، والشركة المحلية مالهاش سيرفر — فالزر كان بيقف عند
         * «مش قادر أقرأ التقرير». والأرقام اللي بتتعرض هي اللي على الجهاز فعلًا.
         */
        if (!mayPush()) {
          const counts = (await deviceDeleteCounts()) as CountMap;
          if (!alive) return;
          setVerdict({ counts, blocked: null });
          setStage("ready");
          return;
        }
        const rows = await readDeleteCheck();
        if (!alive) return;
        const v = judgeCheck(rows);
        setVerdict(v);
        if (v.blocked) {
          setReason(v.blocked);
          setStage("blocked");
        } else {
          setStage("ready");
        }
      } catch (e) {
        if (!alive) return;
        setReason(
          t("مش قادر أقرأ التقرير من السيرفر: {reason}", { reason: (e as Error)?.message ?? "" }),
        );
        setStage("blocked");
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  const canDelete = stage === "ready" && word.trim() === WORD && !!verdict && !verdict.blocked;

  /** الحذف نفسه — بيتنادى بعد نسخة ناجحة، أو بعد ما المستخدم يختار «امسح من غير نسخة». */
  const doDelete = async () => {
    setStage("deleting");
    try {
      if (!mayPush()) {
        const uid = storedUserId();
        if (!uid) throw new Error("no user");
        /**
         * **نتيجة صريحة** (٢٥ ديسمبر ٢٠٢٦، مينا: «الزر بيقفل كأنه نجح ومفيش حذف»): الحذف المحلي
         * بيرجّع عدد المفاتيح اللي اتشالت. لو صفر، الحذف **ما حصلش** — والرسالة تقول كده، مش
         * «تم». والزرار ما يقولش نجاح وهو مش عارف.
         */
        const removed = await wipeMyDataOnDevice(uid);
        qc.clear();
        setStage("done");
        if (removed > 0) toast.success(t("اتمسح {n} مفتاح من الجهاز", { n: String(removed) }), { duration: 8000 });
        else toast.warning(t("ما اتمسحش حاجة — مفيش بيانات على الجهاز بالمعرّف ده، أو التخزين رافض المسح."), { duration: 10_000 });
        return;
      }
      await deleteMyData();
      await qc.invalidateQueries();
      setStage("done");
    } catch {
      setReason(t("تعذر حذف البيانات. تأكد من الاتصال وحاول مرة أخرى."));
      setStage("failed");
    }
  };

  const confirm = async () => {
    if (!canDelete || !verdict) return;
    if (needPin && settings) {
      /**
       * **نفس المفتاح اللي القفل بيستخدمه** (٢٥ ديسمبر ٢٠٢٦): القفل (`route.tsx:1393`) بيهش الرقم
       * بـ`user.id` من الجلسة، والتأكيد كان بيهشه بـ`settings.user_id`. لو الاتنين مختلفين (بيحصل في
       * الوضع المحلي)، الرقم الصح بيتقبل في القفل ويترفض في تأكيد الحذف — فالحماية تمنع الحذف خلاص.
       */
      if ((await hashPin(pin, storedUserId() ?? settings.user_id)) !== settings.app_pin_hash) {
        setWrongPin(true);
        setPin("");
        return;
      }
    }
    setWrongPin(false);
    setStage("backing-up");
    try {
      /**
       * **مهلة ٣٠ ثانية على النسخة الاحتياطية** (٢٥ ديسمبر ٢٠٢٦، vc287): الخطوة كانت بتعلّق للأبد
       * على جهاز فيه حركات في الطابور، من غير رسالة ولا تايم أوت.
       */
      const copy = await Promise.race([
        backupBeforeDelete(verdict.counts),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(t("النسخة الاحتياطية خدت أكتر من ٣٠ ثانية — مفيش حذف."))), 30_000),
        ),
      ]);
      setBackupName(copy.name);
      // المقارنة بالأعداد تمّت؛ المبالغ بتتم لو الدالة على القاعدة متنفذة. لما ما تتمّش، بتتقال
      // هنا — قبل الحذف — مش بعد ما المستخدم يمسح على أمل إن النسخة متطابقة.
      if (!copy.moneyChecked) {
        toast.warning(t("النسخة اتأكدنا منها بالأعداد، مش بالمبالغ — دالة التحقق بالأرقام لسه مش متنفذة على القاعدة."), {
          duration: 14_000,
        });
      }
    } catch (e) {
      setReason(
        t("النسخة الاحتياطية ما تمّتش: {reason}", {
          reason: (e as Error)?.message ?? "",
        }),
      );
      /**
       * **الحذف ما يتوقفش على النسخة** (٢٥ ديسمبر ٢٠٢٦، مينا): كان الطريق الوحيد مسدود — النسخة
       * بتفشل، والحذف ممنوع، والمستخدم محبوس في شاشة. دلوقتي النسخة الفاشلة بتتقال بصراحة،
       * والقرار قراره: «امسح من غير نسخة» زرار واضح.
       */
      setBackupFailed(true);
      setStage("failed");
      return;
    }
    await doDelete();
  };

  return (
    <Dialog
      open={open}
      // **الإغلاق شغال في أي لحظة** (٢٥ ديسمبر ٢٠٢٦، vc287): كان بيتبلوك وسط «بنجهّز النسخة
      // الاحتياطية…»، والمستخدم يفضل محبوس في شاشة الحذف لحد ما يعمل تحديث للصفحة.
      onOpenChange={(o) => onOpenChange(o)}
    >
      <DialogContent className="max-h-[85vh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>{t("حذف بياناتي")}</DialogTitle>
        </DialogHeader>

        {stage === "checking" && (
          <p className="text-sm text-muted-foreground">{t("بنجهّز الأرقام…")}</p>
        )}

        {stage === "blocked" && (
          <div className="space-y-3">
            <p className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
              {reason}
            </p>
            <p className="text-xs text-muted-foreground">{t("ما اتمسحش أي حاجة.")}</p>
            <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
              {t("قفل")}
            </Button>
          </div>
        )}

        {stage === "ready" && warnStep < DELETE_DATA_WARNINGS.length && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-muted-foreground">
              {t("تحذير {n} من {m}", { n: String(warnStep + 1), m: String(DELETE_DATA_WARNINGS.length) })}
            </p>
            <p className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
              {t(DELETE_DATA_WARNINGS[warnStep] ?? "")}
            </p>
            <Button
              variant="destructive"
              className="w-full"
              onClick={() => setWarnStep((n) => n + 1)}
            >
              {t("فهمت، كمّل")}
            </Button>
            <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
              {t("إلغاء")}
            </Button>
          </div>
        )}

        {(stage === "backing-up" ||
          stage === "deleting" ||
          stage === "failed" ||
          (stage === "ready" && warnStep >= DELETE_DATA_WARNINGS.length)) &&
          verdict && (
            <div className="space-y-3">
              <p className="text-sm font-semibold">{t("هيتمسح من شركتك نهائياً:")}</p>
              <div className="rounded-xl border">
                {COUNTED_ROWS.map((row) => (
                  <div
                    key={row.table}
                    className="flex items-center justify-between border-b px-3 py-2 last:border-b-0"
                  >
                    <span className="text-sm">{t(row.label)}</span>
                    <span className="text-sm font-semibold tabular-nums">
                      {(verdict.counts[row.table] ?? 0) < 0 ? "—" : (verdict.counts[row.table] ?? 0)}
                    </span>
                  </div>
                ))}
              </div>

              <p className="rounded-xl bg-muted p-3 text-xs">
                {t(
                  "قبل الحذف بيتعمل نسخة احتياطية كاملة على الموبايل، وبتتقارن بالأرقام اللي فوق. لو النسخة ما تمّتش، مافيش حذف.",
                )}
              </p>

              <div className="space-y-1">
                <label className="text-sm font-semibold" htmlFor="delete-word">
                  {t("اكتب كلمة «{word}» عشان زرار الحذف يتفتح", { word: WORD })}
                </label>
                <Input
                  id="delete-word"
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  disabled={stage !== "ready"}
                  autoComplete="off"
                  placeholder={WORD}
                />
              </div>

              {needPin && (
                <div className="space-y-1">
                  <label className="text-sm font-semibold" htmlFor="delete-pin">
                    {t("رقم السر")}
                  </label>
                  <Input
                    id="delete-pin"
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value);
                      setWrongPin(false);
                    }}
                    disabled={stage !== "ready"}
                    inputMode="numeric"
                    autoComplete="off"
                  />
                  {wrongPin && <p className="text-xs text-destructive-deep">{t("رقم السر غلط")}</p>}
                </div>
              )}

              {stage === "backing-up" && (
                <p className="text-sm text-muted-foreground">
                  {t("بنجهّز النسخة الاحتياطية ونتأكد إنها كاملة…")}
                </p>
              )}
              {stage === "deleting" && (
                <p className="text-sm text-muted-foreground">{t("بنمسح…")}</p>
              )}

              {stage === "failed" && (
                <p className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
                  {reason}
                </p>
              )}
              {stage === "failed" && backupFailed && (
                <div className="space-y-1">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t("النسخة الاحتياطية ما تمّتش — لو مسحت دلوقتي، مفيش رجوع. تقدر تجرب النسخة تاني، أو تمسح على مسؤوليتك.")}
                  </p>
                  <Button variant="outline" className="w-full" onClick={() => void confirm()}>
                    {t("جرّب النسخة تاني")}
                  </Button>
                  <Button variant="destructive" className="w-full" onClick={() => void doDelete()}>
                    {t("امسح من غير نسخة")}
                  </Button>
                </div>
              )}

              <Button
                variant="destructive"
                className="w-full"
                disabled={!canDelete}
                onClick={confirm}
              >
                {stage === "backing-up" || stage === "deleting"
                  ? t("لحظة…")
                  : t("امسح كل البيانات خالص")}
              </Button>
              <Button
                variant="outline"
                className="w-full"
                disabled={stage === "backing-up" || stage === "deleting"}
                onClick={() => onOpenChange(false)}
              >
                {t("إلغاء")}
              </Button>
            </div>
          )}

        {stage === "done" && (
          <div className="space-y-3">
            <p className="rounded-xl bg-primary/10 p-3 text-sm font-semibold">
              {t("اتمسح كل حاجة.")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "النسخة الاحتياطية محفوظة على الموبايل: {name} — من الإعدادات ← النسخ الاحتياطي.",
                { name: backupName },
              )}
            </p>
            <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
              {t("قفل")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
