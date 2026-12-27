#!/usr/bin/env bash
# **بوابة البناء** (٢٧ ديسمبر ٢٠٢٦): تستات + `tsc` + **بناء إنتاج حقيقي**.
#
# ليه: `reports.tsx` كان فيه `const monthFrom` مرتين في نفس النطاق. `tsc --noEmit` عدّاه،
# و`vite build` وقف عليه — فأول رفعة على `main` فشلت في البناء والويب اتأخر. `tsc` لوحدها مش بوابة.
#
# الاستخدام: `bash android-apk/gate.sh` (بعد `npm ci`). أي خطوة تفشل ⇒ البوابة تفشل.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== ١) التستات =="
npx vitest run "$@"

echo "== ٢) TypeScript =="
npx tsc --noEmit -p tsconfig.json

echo "== ٣) بناء إنتاج (نفس اللي بيتحزم في الـAPK والويب) =="
APK_BUILD=1 npm run build

echo "== البوابة خضر: تستات + tsc + build =="
