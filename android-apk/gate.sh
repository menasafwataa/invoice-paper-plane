#!/usr/bin/env bash
# **بوابة البناء** (٢٧ ديسمبر ٢٠٢٦): تستات + `tsc` + **بناء إنتاج حقيقي**.
#
# ليه: `reports.tsx` كان فيه `const monthFrom` مرتين في نفس النطاق. `tsc --noEmit` عدّاه،
# و`vite build` وقف عليه — فأول رفعة على `main` فشلت في البناء والويب اتأخر. `tsc` لوحدها مش بوابة.
#
# الاستخدام: `bash android-apk/gate.sh` (بعد `npm ci`). أي خطوة تفشل ⇒ البوابة تفشل.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== ٠) حارس الخصوصية (ob-105): أسماء ناس أو أرقام تواصل في ملفات الإنتاج =="
# **قبل أي حاجة تانية**: لو دخل اسم عميل أو رقم تليفون الشجرة، البوابة تقف هنا — مش بعد البناء
# وبعد ما الملف يبقى على الإنترنت. الحارس بيطبع عدد ومسار، مش القيمة.
node scripts/privacy-guard.mjs

echo "== ١) التستات =="
npx vitest run "$@"

echo "== ٢) TypeScript: مفيش خطأ جديد (خط الأساس مسجّل) =="
bash android-apk/tsc-gate.sh

echo "== ٣) بناء إنتاج (نفس اللي بيتحزم في الـAPK والويب) =="
APK_BUILD=1 npm run build

echo "== ٤) قاعدة مسار الويب (الصفحة البيضا ٢٧ ديسمبر) =="
# **الصفحة الحيّة كانت بتطلب `/assets/index-*.js` من جذر الدومين**، والملف تحت `/Almandoub-app/` بس،
# فالصفحة فتحت بيضا. `tsc` والبناء الاتنين عدّوا. الحاجز هنا: تست على الدالة نفسها، وبعدين بناء
# ويب حقيقي بقاعدة `/Almandoub-app/` والفحص بيتشغّل على الصفحة اللي طلعت منه فعلًا.
bash android-apk/test-web-base.sh
WEB_BASE=/Almandoub-app/ APK_BUILD=1 npm run build
# shellcheck source=/dev/null
. android-apk/web-base-check.sh
web_base_is_under_app_path .output/public/_shell.html

echo "== البوابة خضر: تستات + tsc + build + قاعدة مسار الويب =="
