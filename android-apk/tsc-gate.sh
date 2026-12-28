#!/usr/bin/env bash
# **بوابة `tsc` بخط أساس** (٢٧ ديسمبر ٢٠٢٦، الوالد: «البوابة لازم تفشل على أي خطأ tsc جديد»).
#
# ليه: `pending.ts` استخدم `useNotLoaded` من غير استيراد. `tsc` شافها (`Cannot find name`) بس كان
# فيه ٥٦ خطأ قديم في المستودع، فالبوابة كانت بتعدّي على أي عدد — والخطأ الجديد مشي لحد البناء،
# والملف المنشور طلع فيه نداء لدالة مش موجودة، وأول فتح وقع على «تعذر تحميل الصفحة» (١.٩.٣٩٨).
#
# الحل: الخطأ المعروف مسجّل في `android-apk/tsc-baseline.txt`. أي خطأ **مش في الملف** يوقف.
# الأخطاء القديمة ما بتمنعش الشغل، والجديد ما بيعدّيش في الهدوم.
#
#   bash android-apk/tsc-gate.sh            # فحص
#   bash android-apk/tsc-gate.sh --update    # إعادة تسجيل الخط الأساسي (لما الخطأ القديم يتصلح)
set -uo pipefail
cd "$(dirname "$0")/.."

BASE="android-apk/tsc-baseline.txt"

# السطر: `src/lib/x.ts(12,34): error TS2304: Cannot find name 'y'.`
# أرقام السطر والعمود بتتشال: أي إصلاح بيزحزح السطور، ولو سبناها كل خطأ قديم يبان جديد.
normalize() {
  grep -oE '^[^(]+\([0-9]+,[0-9]+\): error TS[0-9]+: .*$' \
    | sed -E 's#^([^(]+)\([0-9]+,[0-9]+\): (error TS[0-9]+: .*)$#\1: \2#' \
    | sort -u
}

# **`tsc` لازم يخلّص فعلًا** (٢٨ ديسمبر ٢٠٢٦، ثغرة اتلقطت بالصدفة): في رن اتقتل `tsc` بـOOM
# (exit 137، صفر مخرجات)، والسكربت قرا المخرجات الفاضية على إنها «مفيش أخطاء» — فطبع «كل أخطاء
# خط الأساس راحت» وعدّى. يعني بناء كان يقدر ينشر بأخطاء نوع حقيقية. القاعدة: النتيجة تتحسب بس لو
# `tsc` خلّص بكود 0 (مفيش أخطاء) أو 2 (فيه أخطاء) **ومعاه مخرجات مقروءة**. أي كود تاني = البوابة
# فشلت، مش عدّت.
out="$(npx tsc --noEmit -p tsconfig.json 2>&1)"
code=$?
if [ "$code" -ne 0 ] && [ "$code" -ne 2 ]; then
  echo "::error::tsc لم يكتمل (exit $code) — النتيجة مش صالحة، والبوابة ما بتعدّيش على فحص ما خلصش"
  printf '%s\n' "$out" | tail -20
  exit 1
fi
if [ -z "$(printf '%s' "$out" | tr -d '[:space:]')" ] && [ "$code" -ne 0 ]; then
  echo "::error::tsc رجع بكود $code ومن غير أي مخرجات — الفحص ما اشتغلش، مش إن مفيش أخطاء"
  exit 1
fi
now="$(printf '%s\n' "$out" | normalize)"

if [ "${1:-}" = "--update" ]; then
  printf '%s\n' "$now" | sed '/^$/d' > "$BASE"
  echo "tsc baseline updated: $(grep -c . "$BASE") known errors"
  exit 0
fi

if [ ! -f "$BASE" ]; then
  echo "::error::$BASE is missing — there is no baseline, so a new type error cannot be told apart from an old one"
  exit 1
fi

new_errors="$(comm -13 <(grep . "$BASE" | sort -u) <(printf '%s\n' "$now" | sed '/^$/d'))"
fixed_errors="$(comm -23 <(grep . "$BASE" | sort -u) <(printf '%s\n' "$now" | sed '/^$/d'))"

if [ -n "$fixed_errors" ]; then
  echo "::notice::$(printf '%s\n' "$fixed_errors" | grep -c .) known tsc error(s) are gone — run 'bash android-apk/tsc-gate.sh --update' to shrink the baseline"
fi

if [ -n "$new_errors" ]; then
  echo "::error::new TypeScript error(s) that are not in $BASE — this is what let 'useNotLoaded is not defined' reach a published build:"
  printf '%s\n' "$new_errors"
  echo "::error::fix them, or (only if they are genuinely pre-existing) re-record the baseline with --update"
  exit 1
fi

echo "tsc gate: no new errors (baseline: $(grep -c . "$BASE") known)"
