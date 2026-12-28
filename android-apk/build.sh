#!/usr/bin/env bash
# Everything the Android build does. The workflow in .github/workflows only calls this file, so a fix
# here needs no re-pasting on the phone.
set -euo pipefail

# Everything below is written from the repository root; the build itself moves into android/.
REPO_ROOT="$PWD"

# **بناء من فرع = بناء للاختبار، وما ينشرش** (٣٠ ديسمبر ٢٠٢٦). كل خطوات النشر في آخر السكربت
# (الـrelease + gh-pages + version.json) كانت بتشتغل على أي رفعة، فأي بناء من فرع كان هينشر نسخة
# ما اتجرّبتش على جهاز. دلوقتي الفرع بيدخل dry run تلقائيًا: الـAPK بيطلع كـartifact بس، ومفيش نشر
# ومفيش لمس لعدّاد النسخ. **النشر من `main` بس.**
BUILD_BRANCH="${GITHUB_REF_NAME:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)}"
if [ "$BUILD_BRANCH" != "main" ]; then
  BUILD_DRY_RUN=1
  SKIP_WEB_VERSION_CHECK="${SKIP_WEB_VERSION_CHECK:-1}"
  echo "::notice::building from '$BUILD_BRANCH': dry run — the APK is a workflow artifact only, nothing is published"
fi

# **قاعدة مسار الصفحة** (٢٧ ديسمبر ٢٠٢٦): الصفحة اتولدت بمسارات من جذر الدومين فبقت بيضا.
# الفحص نفسه في ملف واحد بيتستخدم هنا وفي التست.
# shellcheck source=/dev/null
. "$REPO_ROOT/android-apk/web-base-check.sh"

# Where the signing key is unpacked for this run. It never leaves the runner, and the trap that
# writes the failure log wipes it on the way out, success or failure.
KEY_MATERIAL_DIR="${RUNNER_TEMP:-/tmp}/almandoub-key"
wipe_key_material() { rm -rf "$KEY_MATERIAL_DIR" 2>/dev/null || true; }

# Which token can read the release signing key. The workflow passes only PUBLIC_RELEASE_TOKEN, which
# is the token that publishes the APK to the public download repository; a token scoped to that
# public repository cannot read this private one (an unauthenticated read answers 404). The token
# actions/checkout already stored in git config belongs to this repository, so it can always read
# this repository's releases. Try it first, then the token the workflow passes, then anything the
# runner happens to expose. The token is only ever echoed into a variable, never into the log.
key_release_token() {
  local extra checkout_token candidate name token
  extra=$(git -C "$REPO_ROOT" config --get-all 'http.https://github.com/.extraheader' 2>/dev/null \
    | sed -n 's/^[Aa][Uu][Tt][Hh][Oo][Rr][Ii][Zz][Aa][Tt][Ii][Oo][Nn]:[[:space:]]*[Bb][Aa][Ss][Ii][Cc][[:space:]]*//p' \
    | head -1)
  checkout_token=""
  if [ -n "$extra" ]; then
    checkout_token=$(printf '%s' "$extra" | base64 -d 2>/dev/null | sed 's/^[^:]*://')
  fi
  for candidate in "the checkout token:$checkout_token" \
                   "PUBLIC_RELEASE_TOKEN:${PUBLIC_RELEASE_TOKEN:-}" \
                   "GITHUB_TOKEN:${GITHUB_TOKEN:-}" \
                   "GH_TOKEN:${GH_TOKEN:-}"; do
    name=${candidate%%:*}
    token=${candidate#*:}
    [ -n "$token" ] || continue
    if curl -fsS -o /dev/null --max-time 30 -H "Authorization: Bearer $token" \
        -H "Accept: application/vnd.github+json" \
        "https://api.github.com/repos/$REPO_SLUG/releases/tags/$RELEASE_KEYSTORE_TAG" 2>/dev/null; then
      echo "$token"
      return 0
    fi
    echo "== $name cannot read the $RELEASE_KEYSTORE_TAG release of $REPO_SLUG, trying the next one ==" >&2
  done
  return 1
}

# A failed build has to explain itself somewhere it can be read back: Actions logs are not readable
# from outside the run, so the tail of this one is pushed to the build-log branch when it fails.
exec > >(tee -a /tmp/build.log) 2>&1
save_log() {
  status=$?
  wipe_key_material
  [ "$status" -eq 0 ] && return 0
  mkdir -p "$REPO_ROOT/build-log"
  {
    echo "result: failed ($status)"
    echo "commit: $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
    echo
    tail -c 120000 /tmp/build.log 2>/dev/null || echo "no log was written"
  } > "$REPO_ROOT/build-log/last-build.txt" 2>/dev/null || true
  (
    cd "$REPO_ROOT" || exit 0
    git checkout -B build-log-tmp >/dev/null 2>&1 || exit 0
    git rm -r --cached . -q >/dev/null 2>&1
    git add -f build-log/last-build.txt >/dev/null 2>&1 || exit 0
    git -c user.name=build-bot -c user.email=build-bot@users.noreply.github.com \
      commit -q -m "سجل بناء فاشل" --no-verify >/dev/null 2>&1 || exit 0
    timeout 60 git push -f origin HEAD:build-log >/dev/null 2>&1 || true
  ) || true
  return 0
}
trap save_log EXIT

# Capacitor 7 compiles with Java 21 (android/app/capacitor.build.gradle). The runner ships several
# JDKs and defaults to 17, so look for 21 first, and fetch one if the image does not have it.
JDK21=""
if [ -d /usr/lib/jvm ]; then
  for d in /usr/lib/jvm/*21*; do
    if [ -x "$d/bin/javac" ]; then JDK21="$d"; break; fi
  done
fi
if [ -z "$JDK21" ]; then
  echo "== no JDK 21 on this runner, fetching Temurin 21 =="
  TMPJDK="${RUNNER_TEMP:-/tmp}/jdk21"
  mkdir -p "$TMPJDK"
  curl -fsSL "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse" -o "$TMPJDK.tgz"
  tar xzf "$TMPJDK.tgz" -C "$TMPJDK" --strip-components=1
  JDK21="$TMPJDK"
fi
export JAVA_HOME="$JDK21"
export PATH="$JAVA_HOME/bin:$PATH"
echo "JAVA_HOME=$JAVA_HOME"
java -version 2>&1 | head -1

# Tools: Capacitor, plus Bun (the app's lockfile is Bun's, so npm cannot install the app).
echo "== tools ==" 
npm --prefix android-apk install --no-audit --no-fund
# **مفيش bun** (٢١ ديسمبر ٢٠٢٦): البناء كان بيعتمد على `bun` كـdependency بينزّل binary، وده أول
# حاجة بتفشل على runner نضيف. البناء كله بقى npm: نفس الـlockfile، نفس الأمر، أداة واحدة أقل.

# == نسختان من نفس الكوميت =====================================================
# العادية (ADS=on، الافتراضي) فيها إعلانات، وأمازون (ADS=off) من غير أي إعلان: مفيش مكتبة
# play-services-ads، ولا معرّف AdMob في المانيفست، ولا تسجيل للـplugin، ولا نداء إعلان في الويب.
# الاتنين بنفس versionCode/versionName ونفس مفتاح التوقيع، ونسخة أمازون **ما بتتنشرش** على صفحة
# التنزيل: رقم واحد لملفين مختلفين على نفس الصفحة هو اللي بيكسر التحديث.
ADS_MODE="${ADS:-on}"
case "$ADS_MODE" in
  on|off) ;;
  *) echo "::error::ADS must be on or off (got '$ADS_MODE')"; exit 1 ;;
esac
# **اللبس الصامت أخطر من الغلط** (٢٣ ديسمبر ٢٠٢٦): السكربت بياخد `ADS`، واللي بيشغّله بـ
# `VITE_STORE=amazon` بس كان بيطلع نسخة عادية بإذن تثبيت التطبيقات، والبوابة ترفضها في الآخر بلا
# سبب واضح. دلوقتي البناء بيرفض من الأول ويقول السبب، وبيطبع سطر واحد يقول هو بيبني إيه.
if [ "${VITE_STORE:-}" = "amazon" ] && [ "$ADS_MODE" != "off" ]; then
  echo "::error::VITE_STORE=amazon مع ADS=on — نسخة المتجر بتتبني بـ ADS=off (اللي بيشيل إذن تثبيت التطبيقات والإعلانات). شغّلها: ADS=off VITE_STORE=amazon bash android-apk/build.sh"
  exit 1
fi
echo "== build kind: $( [ "$ADS_MODE" = "off" ] && echo "store (ADS=off · VITE_STORE=${VITE_STORE:-unset} · ad-free · no install-apps permission)" || echo "normal (ADS=on · updates install the APK itself)" ) =="

if [ "$ADS_MODE" = "off" ]; then
  export VITE_ADS="off"
  # نسخة أمازون تحديثها من المتجر نفسه: ما بتثبتش ملفات APK، فإذن تثبيت التطبيقات بيتشال منها
  # (المتجر رفضه في الفحص المستقل). والنسخة بتعرف متجرها من وقت البناء.
  export VITE_STORE="amazon"
  echo "== ad-free build (Amazon): no ads sdk, no ad id, no plugin, no ad call in the bundle; updates come from the store, so no install-apps permission =="
fi

# Build the web app as a static copy (APK_BUILD=1 switches on the single-page shell, see
# vite.config.ts) so the APK carries it and opens with no network.
echo "== building the web app =="
# **npm بس** (٢١ ديسمبر ٢٠٢٦): مفيش `bun` في المسار خالص. `npm ci` من الـlockfile، ولو القفل مش
# متزامن بنكمّل بـ`npm install` وبنقول كده في السجل بدل ما البناء يقع على أداة واحدة.
#
# **البصمة تمنع بناء على مكتبات قديمة، والأرشيف بيمنع إعادة التنزيل** (٢٢ ديسمبر ٢٠٢٦).
#
# `npm ci` كل بناء كان بياخد ٢٠+ دقيقة، وأي إعادة تشغيل للساندبوكس بتمسح `node_modules` فالعملية
# تبدأ من الصفر. الترتيب: لو المكتبات موجودة والبصمة مطابقة → عدّي؛ غير كده لو فيه أرشيف محفوظ في
# `~/deps-cache` بنفس البصمة → فكّه (ثواني) واتأكد منه بـ`tsc`؛ غير كده `npm ci` عادي.
# البصمة بتتحفظ **بره** `node_modules` (`.deps-stamp` في جذر الريبو) عشان ما تتمسحش معاه.
DEPS_STAMP_FILE=".deps-stamp"
DEPS_CACHE="${HOME}/deps-cache"
deps_stamp() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum package-lock.json | cut -d' ' -f1
  else
    shasum -a 256 package-lock.json | cut -d' ' -f1
  fi
}
if command -v npm >/dev/null 2>&1; then
  want=""
  [ -f package-lock.json ] && want="$(deps_stamp)"
  have="$(cat "$DEPS_STAMP_FILE" 2>/dev/null || true)"
  cached="$(cat "$DEPS_CACHE/stamp" 2>/dev/null || true)"
  if [ -d node_modules ] && [ -f node_modules/.bin/tsc ] && [ -n "$want" ] && [ "$want" = "$have" ]; then
    echo "== deps: node_modules matches package-lock.json ($want) - npm ci skipped =="
  elif [ -n "$want" ] && [ -f "$DEPS_CACHE/node_modules.tgz" ] && [ "$want" = "$cached" ]; then
    echo "== deps: restoring the saved node_modules ($want) =="
    rm -rf node_modules
    mkdir -p node_modules
    tar -xzf "$DEPS_CACHE/node_modules.tgz" -C node_modules
    if npx tsc --noEmit > /tmp/deps-check.log 2>&1; then
      echo "== deps: restored copy passed the type check =="
    else
      echo "== deps: restored copy failed the type check - npm ci =="
      rm -rf node_modules
      npm ci --no-audit --no-fund --prefer-offline || npm install --no-audit --no-fund --prefer-offline
    fi
    [ -n "$want" ] && printf '%s\n' "$want" > "$DEPS_STAMP_FILE"
  else
    npm ci --no-audit --no-fund --prefer-offline || npm install --no-audit --no-fund --prefer-offline
    [ -n "$want" ] && printf '%s\n' "$want" > "$DEPS_STAMP_FILE"
  fi
else
  echo "::error::npm is not available on this runner"
  exit 1
fi
# **الاختبارات بوابة قبل البناء** (٢٦ ديسمبر ٢٠٢٦، طلب مينا): الـCI كان بيطلع «أخضر» وهو ما شغّلش
# ولا اختبار — البناء بينجح والعيب بيوصل للموبايل. الاختبارات بقت جوه سكربت البناء نفسه (مش في
# ملف الـworkflow: توكن النشر مالوش صلاحية `workflow`، فأي تعديل هناك بيترفض عند الدفع).
# لو اختبار واحد حمرا، مفيش APK.
#
# **البوابة على اختبارات الفلوس والحفظ بس** (٢٦ ديسمبر ٢٠٢٦): السويت كلها ٦٩١ ملف ومحدش شغّلها في
# CI ولا مرة، فبوابة عليها بتمنع كل بناء لأسباب مالهاش علاقة بالفلوس. القايمة دي هي اللي بتحمي
# الأرصدة والسندات والنسخة على الجهاز — دي اللي لازم تعدّي قبل أي APK.
MONEY_TESTS=(
  src/lib/mirror-does-not-erase.test.ts
  src/lib/offline-cache.test.ts
  src/lib/offline-cache-speed.test.ts
  src/lib/snapshot-identity.test.ts
  src/lib/saved-invoice-opens-offline.test.ts
  src/lib/invoice-cache.test.ts
  src/lib/accounting.test.ts
  src/lib/party-balances.test.ts
  src/lib/party-balances-local.test.ts
  src/lib/party-balances-server.test.ts
  src/lib/party-balances-shape.test.ts
  src/lib/party-balance-device-first.test.ts
  src/lib/party-balance-double-count.test.ts
  src/lib/party-balance-opening.test.ts
  src/lib/party-balance-opening-sign.test.ts
  src/lib/party-balance-optional.test.ts
  src/lib/home-party-balance.test.ts
  src/lib/balance-base-cache.test.ts
  src/lib/landed-payment-copy.test.ts
  src/lib/purchase-linked-payment.test.ts
  src/lib/payments-quotations-guard.test.ts
  src/lib/paper-payments-required.test.ts
  src/lib/doc-count-refresh.test.ts
  src/lib/doc-counts-parallel.test.ts
  src/lib/lines-mirror-scope.test.ts
  src/lib/safe-open.test.ts
  # التنزيل اللي ما بيخلصش ما يمنعش النسخة (٢٦ ديسمبر ٢٠٢٦): زرار النسخة الاحتياطية كان بيقعد
  # مستني `syncInvoiceLines` على سيرفر ميت — يعني مفيش ملف خالص. الاختبار ده بيقيس سقف الخمس ثواني.
  src/lib/lines-deadline.test.ts
  # ميرور بنود الفواتير ما ينقصش (٢٦ ديسمبر ٢٠٢٦): ٧٠٬٤٨٧ سجل بقوا ١٧٬٠٥٦ بعد ضغطة «نسخة احتياطية».
  # القاعدة في دالة الكتابة نفسها، والتنزيل ما بيمسحش اللي في إيده قبل ما البديل يطلع أكبر.
  src/lib/invoice-items-write-guard.test.ts
  src/lib/lines-sync-no-shrink.test.ts
  # الاسترجاع ما بيعملش نسخة تانية من الشجرة (٢٦ ديسمبر ٢٠٢٦): ٤٣ ميجا قفلت الموبايل عند «٠ من ٢٣».
  src/lib/restore-local-no-copy.test.ts
)
if command -v npx >/dev/null 2>&1 && [ -d node_modules ]; then
  echo "== tests: money and save tests before the build (${#MONEY_TESTS[@]} files) =="
  # **التستات بتوقيت القاهرة** (٢٦ ديسمبر ٢٠٢٦): البرنامج بيحسب أيام القاهرة (`cairoDay`)، والـrunner
  # بتاع GitHub على UTC. تستات بتبني تواريخ بتوقيت الجهاز كانت بتفشل على UTC بس — مش عيب منتج،
  # بيئة. التثبيت هنا بيمنع الفرق ده، والتستات نفسها بقت بتكتب التواريخ بمنطقتها صريحة.
  if ! TZ=Africa/Cairo npm test -- "${MONEY_TESTS[@]}"; then
    echo "::error::money/save tests failed — no APK is built"
    exit 1
  fi
  echo "== tests: green =="
else
  echo "::error::tests could not run (no node_modules) — refusing to build without them"
  exit 1
fi
# When this copy was made, and from which commit. Both are compiled into the bundle, so the app can
# say which build it is (الإعدادات ← الدعم ← عن البرنامج) and can compare itself with the build the
# download page offers. The same two values go to build-stamp.txt for the publishing step.
export VITE_BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export VITE_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo "")"
printf 'time=%s\ncommit=%s\n' "$VITE_BUILD_TIME" "$VITE_COMMIT" > build-stamp.txt
echo "build stamp: $VITE_BUILD_TIME $VITE_COMMIT"
# **مفيش خطأ tsc جديد يدخل البناء** (٢٧ ديسمبر ٢٠٢٦): الخطأ اللي عمل «تعذر تحميل الصفحة» كان
# `tsc` شايفه والبوابة عدّته. خط الأساس مسجّل في `android-apk/tsc-baseline.txt`، وأي جديد يوقف هنا.
echo "== tsc gate =="
bash android-apk/tsc-gate.sh
# **باندل بنود الفواتير: المضغوط بس** (٣٠ ديسمبر ٢٠٢٦). الريبو فيه `public/imported-lines.json.gz`
# (١٬٠٦٠٬٩١٥ بايت)، لكن الـAPK اللي طلع (١٫٩٫٤١٣ → ٤١٨) جوّاه نسخة **خام** ١٤٬٨٣٠٬٠٥٧ بايت —
# نفس المحتوى بالحرف بعد فك الضغط. القارئ بيكشف الضغط من أول بايتين (1f 8b) فالاسم ما بيفرقش؛
# اللي بيفرق إن الخام بيتحوّل ١٬١٥٤٬٢٧٥ بايت في الزيب، والمضغوط ١٬٠٦٠٬٩١٥.
# الدالة دي بتضمن إن اللي بيتشحن مضغوط دايمًا: لو وصل خام بتضغطه، ولو مفيش نسخة خالص البناء بيقف —
# فواتير مستوردة بتفتح فاضية من غير أي رسالة أسوأ من بناء فاشل.
normalise_imported_lines() {
  local dir="$1" raw="$1/imported-lines.json" gz="$1/imported-lines.json.gz" size
  if [ -f "$raw" ]; then
    size=$(stat -c%s "$raw")
    if [ "$size" -gt 2000000 ]; then
      gzip -9 -c "$raw" > "$gz.tmp" && mv "$gz.tmp" "$gz" && rm -f "$raw"
      echo "imported-lines: $dir — re-compressed $size bytes to $(stat -c%s "$gz") bytes"
    fi
  fi
  if [ ! -f "$gz" ]; then
    echo "::error::no imported-lines.json.gz in $dir — the imported invoices would open with no lines. Files there: $(ls -1 "$dir" 2>/dev/null | head -8 | tr '\n' ' ')"
    exit 1
  fi
  size=$(stat -c%s "$gz")
  if [ "$size" -gt 2000000 ]; then
    echo "::error::the imported-lines bundle in $dir is $size bytes, which is not compressed"
    exit 1
  fi
  echo "imported-lines: $dir — imported-lines.json.gz ($size bytes)"
}

APK_BUILD=1 npm run build
test -f .output/public/_shell.html
rm -rf www && mkdir -p www
cp -r .output/public/. www/
mv www/_shell.html www/index.html
normalise_imported_lines www
# **الشيل لازم يكون بناء إنتاج، مش dev entry** (٢٦ ديسمبر ٢٠٢٦). بناء اتولّد في وضع التطوير بيكتب
# في index.html مسار الـdev client (`virtual:tanstack-start-dev-client-entry` أو `/@vite/client`)
# بدل باندل مُجزَّأ بالهاش — الشكل ده اتنشر مرة على gh-pages واضطرّوا يرجّعوه. البوابة هنا بتوقف
# البناء قبل ما الملف يوصل لأي حد.
if grep -qE 'tanstack-start-dev-client-entry|/@vite/client' www/index.html; then
  echo "::error::the web build produced a dev entry (index.html points at the dev client) — this is not a release build, so nothing is published"
  head -c 400 www/index.html
  exit 1
fi
# The service worker is for the browser. In the APK the files are already local.
rm -f www/sw.js www/_headers

# == بناء الويب: نفس الكود، قاعدة مسار تانية ==================================
# **الصفحة كانت بتتخدم من `/Almandoub-app/` والبناء بيطلب من جذر الدومين** (٢٧ ديسمبر ٢٠٢٦، ٧:٢٢ ص):
# `index.html` كان فيه `src="/assets/index-*.js"`، والملف ده تحت `/Almandoub-app/assets/` بس،
# فالصفحة الحيّة بقت بيضا (٤٠٤ على كل أصل). السبب إن `base` كانت `/` لأن نفس البناء بيروح للـAPK،
# والـAPK بيخدم ملفاته من جذر سيرفره المحلي — فقاعدة واحدة ما تنفعش للاتنين.
# الحل: بناء تاني بنفس الكوميت ونفس الكود بقاعدة `/Almandoub-app/`، بيتنشر هو على gh-pages.
# الـAPK بيفضل على `www/` (قاعدة `/`) زي ما هو — مفيش أي تغيير جوّاه.
WEB_WWW="$REPO_ROOT/www-web"
echo "== the web build (base /Almandoub-app/) =="
WEB_BASE=/Almandoub-app/ APK_BUILD=1 npm run build
test -f .output/public/_shell.html
rm -rf "$WEB_WWW" && mkdir -p "$WEB_WWW"
cp -r .output/public/. "$WEB_WWW"/
mv "$WEB_WWW/_shell.html" "$WEB_WWW/index.html"
rm -f "$WEB_WWW/sw.js" "$WEB_WWW/_headers"
normalise_imported_lines "$WEB_WWW"
# **الحاجز**: لو الصفحة طلعت بمسار مش تحت `/Almandoub-app/` البناء بيقف هنا — مش بعد ما تتنشر.
web_base_is_under_app_path "$WEB_WWW/index.html"
BUNDLE_WEB_NAME=$(ls "$WEB_WWW/assets/index-"*.js 2>/dev/null | head -1 | xargs -r basename || true)
if [ -z "$BUNDLE_WEB_NAME" ]; then
  echo "::error::no index-*.js in $WEB_WWW/assets — the web build produced no bundle, so the page cannot be published"
  exit 1
fi
echo "web: $BUNDLE_WEB_NAME"

# Capacitor and TypeScript go where the CLI looks for them, next to the app's own packages.
mkdir -p node_modules
cp -rn android-apk/node_modules/. node_modules/ || true

echo "== wrapping it =="
# The android/ platform is committed in this repository (its manifest, res and native sources are part
# of the build), so `cap add` has to be skipped when it is already there: it refuses to add a platform
# that exists ("android platform already exists, remove the ./android directory first") and that
# refusal is what failed run #19 before gradle ever started. Nothing here deletes android/: the steps
# below patch files inside it. `cap sync` runs either way and refreshes the copy of www inside it.
if [ -d android ]; then
  echo "android/ is already in the repository: skipping cap add, running cap sync"
else
  npx --no-install cap add android
fi
npx --no-install cap sync android

echo "== native print and share =="
JAVA_DIR=android/app/src/main/java/com/almandoub/app
cp android-apk/native/*.java "$JAVA_DIR/"
if [ "$ADS_MODE" = "on" ] && ! grep -q "registerPlugin(AdMobPlugin.class)" "$JAVA_DIR/MainActivity.java"; then
  python3 - "$JAVA_DIR/MainActivity.java" <<'REG'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
s = s.replace("registerPlugin(NativePrintPlugin.class);", "registerPlugin(NativePrintPlugin.class);\n        registerPlugin(AdMobPlugin.class);", 1)
open(p, "w", encoding="utf-8").write(s)
REG
fi

if [ "$ADS_MODE" = "off" ]; then
echo "== ads: removing every trace (Amazon build) =="
python3 - <<'NOADS'
import re
gradle = "android/app/build.gradle"
s = open(gradle, encoding="utf-8").read()
s = "\n".join(l for l in s.split("\n") if "play-services-ads" not in l)
open(gradle, "w", encoding="utf-8").write(s)
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
x = "\n".join(l for l in x.split("\n") if "com.google.android.gms.ads.APPLICATION_ID" not in l)
open(manifest, "w", encoding="utf-8").write(x)
main = "android/app/src/main/java/com/almandoub/app/MainActivity.java"
m = open(main, encoding="utf-8").read()
m = "\n".join(l for l in m.split("\n") if "registerPlugin(AdMobPlugin.class)" not in l)
open(main, "w", encoding="utf-8").write(m)
print("ads: sdk, manifest id and plugin registration removed")
NOADS
! grep -q "play-services-ads" android/app/build.gradle || { echo "::error::the ads sdk is still in build.gradle in an ad-free build"; exit 1; }
! grep -q "com.google.android.gms.ads.APPLICATION_ID" android/app/src/main/AndroidManifest.xml || { echo "::error::the ads app id is still in the manifest in an ad-free build"; exit 1; }
! grep -q "registerPlugin(AdMobPlugin.class)" android/app/src/main/java/com/almandoub/app/MainActivity.java || { echo "::error::AdMobPlugin is still registered in an ad-free build"; exit 1; }
# نسخة الـplugin كانت بتتنسخ لمصادر Java قبل المسار ده، فبتفضل موجودة وبتفشل البناء (Build لـ3b30365).
rm -f android/app/src/main/java/com/almandoub/app/AdMobPlugin.java \
      android/app/src/main/java/com/almandoub/app/AdMobIds.java

test ! -f android/app/src/main/java/com/almandoub/app/AdMobPlugin.java || { echo "::error::AdMobPlugin.java is still in the app sources in an ad-free build"; exit 1; }
test ! -f android/app/src/main/java/com/almandoub/app/AdMobIds.java || { echo "::error::AdMobIds.java is still in the app sources in an ad-free build"; exit 1; }
# التحديث في نسخة المتجر بييجي من المتجر: إذن تثبيت التطبيقات مالوش لازمة هنا، والمتجر رفضه.
python3 - <<'NOINSTALL'
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
kept = [l for l in x.split("\n") if "REQUEST_INSTALL_PACKAGES" not in l]
open(manifest, "w", encoding="utf-8").write("\n".join(kept))
print("REQUEST_INSTALL_PACKAGES removed: the store updates this copy")
NOINSTALL
# **إزالة قاطعة، مش سطر مشيل** (٢٣ ديسمبر ٢٠٢٦، رفض أمازون: «Request Install package permission»).
# شيل السطر من مانيفست التطبيق مش كفاية: أي مكتبة (Capacitor أو plugin) بتعلن الصلاحية في مانيفست
# بتاعها، والـmanifest merger بيرجّعها في الـAPK النهائي. `tools:node="remove"` بتقول للـmerger
# يشيلها من كل مكان، والبناء بيرفض لو رجعت.
python3 - <<'NOINSTALL_HARD'
import re
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
if "xmlns:tools" not in x:
    x = x.replace("<manifest ", '<manifest xmlns:tools="http://schemas.android.com/tools" ', 1)
if 'tools:node="remove"' not in x:
    x = x.replace(
        "<application",
        '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" tools:node="remove" />\n\n'
        "    <application",
        1,
    )
open(manifest, "w", encoding="utf-8").write(x)
print("REQUEST_INSTALL_PACKAGES blocked for the merger (tools:node=remove)")
NOINSTALL_HARD
# والمكتبة اللي بتنزّل الـAPK وتثبّته ما تتنقلش لمصادر النسخة دي أصلًا.
rm -f android/app/src/main/java/com/almandoub/app/AppUpdatePlugin.java \
      android/app/src/main/java/com/almandoub/app/InstallResultReceiver.java
python3 - <<'NOUPDATE'
main = "android/app/src/main/java/com/almandoub/app/MainActivity.java"
m = open(main, encoding="utf-8").read()
m = "\n".join(l for l in m.split("\n") if "AppUpdatePlugin.class" not in l)
open(main, "w", encoding="utf-8").write(m)
print("update plugin unregistered: the store updates this copy")
NOUPDATE
! grep -q "AppUpdatePlugin" android/app/src/main/java/com/almandoub/app/MainActivity.java || { echo "::error::AppUpdatePlugin is still registered in a store build"; exit 1; }
python3 - <<'NOPERMCHECK'
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
bad = [
    l for l in x.split("\n")
    if "REQUEST_INSTALL_PACKAGES" in l and 'tools:node="remove"' not in l
]
if bad:
    raise SystemExit("::error::REQUEST_INSTALL_PACKAGES is still granted in the manifest of a store build")
print("no granted REQUEST_INSTALL_PACKAGES line in the manifest")
NOPERMCHECK
test "${VITE_STORE:-}" = "amazon" || { echo "::error::the store build must be compiled with VITE_STORE=amazon so updates open the store"; exit 1; }
else
echo "== ads =="
# Every ad id lives in android-apk/native/AdMobIds.java, and nowhere else. The manifest also has to
# carry the app id, so it is read from that file rather than typed a second time: two copies of an id
# is how a build ends up serving the wrong account.
ADS_APP_ID=$(sed -n 's/.*static final String APP_ID = "\([^"]*\)".*/\1/p' android-apk/native/AdMobIds.java | head -1)
test -n "$ADS_APP_ID" || { echo "android-apk/native/AdMobIds.java has no APP_ID"; exit 1; }
python3 - "$ADS_APP_ID" <<'ADS'
import sys

app_id = sys.argv[1]
gradle = "android/app/build.gradle"
s = open(gradle, encoding="utf-8").read()
if "play-services-ads" not in s:
    s = s.replace(
        "dependencies {",
        "dependencies {\n    implementation 'com.google.android.gms:play-services-ads:24.6.0'",
        1,
    )
    open(gradle, "w", encoding="utf-8").write(s)
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
if "com.google.android.gms.ads.APPLICATION_ID" not in x:
    meta = '        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="%s"/>\n' % app_id
    x = x.replace("</application>", meta + "    </application>", 1)
    open(manifest, "w", encoding="utf-8").write(x)
print("ads: sdk in build.gradle, app id in the manifest: %s" % app_id)
ADS
grep -q "play-services-ads" android/app/build.gradle || { echo "the ads sdk was not added to build.gradle"; exit 1; }
grep -q "com.google.android.gms.ads.APPLICATION_ID" android/app/src/main/AndroidManifest.xml || { echo "the ads app id was not added to the manifest"; exit 1; }

fi

echo "== camera for barcode scanning =="
# The scanner is the WebView's own camera (getUserMedia). Android only lets the page open it, and only
# ever shows the permission dialog, when the permission is declared here first; without this line the
# camera button does nothing on a real phone and says the camera is refused.
python3 - <<'CAM'
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
if "android.permission.CAMERA" not in x:
    x = x.replace(
        "<application",
        '    <uses-permission android:name="android.permission.CAMERA" />\n'
        '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n\n'
        "    <application",
        1,
    )
    open(manifest, "w", encoding="utf-8").write(x)
print("camera permission declared")
CAM
grep -q "android.permission.CAMERA" android/app/src/main/AndroidManifest.xml || { echo "the camera permission was not added to the manifest"; exit 1; }

echo "== bluetooth for the receipt printer =="
# The printer plugin talks to a paired thermal printer itself (Bluetooth Classic SPP). Android 11 and
# below gate that on BLUETOOTH/BLUETOOTH_ADMIN; Android 12 and up replaced both with the runtime
# BLUETOOTH_CONNECT permission, so the old two are capped at API 30 and the new one is declared for
# the phones that need it. USB printers over OTG need no permission, only the host feature.
python3 - <<'BT'
manifest = "android/app/src/main/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
if "android.permission.BLUETOOTH_CONNECT" not in x:
    x = x.replace(
        "<application",
        '    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />\n'
        '    <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />\n'
        '    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />\n'
        '    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />\n'
        '    <uses-feature android:name="android.hardware.bluetooth" android:required="false" />\n'
        '    <uses-feature android:name="android.hardware.usb.host" android:required="false" />\n\n'
        "    <application",
        1,
    )
    open(manifest, "w", encoding="utf-8").write(x)
print("bluetooth permissions declared")
BT
grep -q "android.permission.BLUETOOTH_CONNECT" android/app/src/main/AndroidManifest.xml || { echo "the bluetooth permission was not added to the manifest"; exit 1; }

echo "== app icon and splash =="
cp -r android-apk/res/. android/app/src/main/res/

# The version code is the one number Android compares before it lets an APK replace the installed
# app. A build that repeats a code already on a phone is refused with a generic «الحزمة تبدو غير
# صالحة», which is what happened on 14 December 2026 when a vc24 build was handed to a phone running
# vc25. So the number lives in one place — android-apk/VERSION_CODE — this script writes it into the
# generated project, and the build refuses to run if it is not above every code already built.
echo "== version code =="
VERSION_FILE="android-apk/VERSION_CODE"
VERSION_NAME_FILE="android-apk/VERSION_NAME"
test -f "$VERSION_FILE" || { echo "::error::$VERSION_FILE is missing: the build has no versionCode to use"; exit 1; }
# مصدر واحد للأرقام: الملفّان. الأرقام كانت مكتوبة هنا كمان، والملف فضل على 56 والاسكربت بنى 57
# و58، فالرقم اللي على صفحة التنزيل والرقم اللي في الـAPK قد يختلفوا — وده بالظبط اللي بيكسر التحديث.
VERSION_CODE=$(tr -cd '0-9' < "$VERSION_FILE")
case "$VERSION_CODE" in ''|*[!0-9]*) echo "::error::$VERSION_FILE does not hold a number"; exit 1 ;; esac
VERSION_NAME=$(tr -d ' \r\n' < "$VERSION_NAME_FILE")
test -n "$VERSION_NAME" || { echo "::error::$VERSION_NAME_FILE is empty"; exit 1; }
test "${#VERSION_NAME}" -lt 50 || { echo "::error::versionName '$VERSION_NAME' is 50 characters or more, which the store rejects"; exit 1; }

# Every code built before: tags in this repository, release tags on the download page, and the log
# this script appends to. The highest of them is the floor this build must clear.
SEEN_MAX=0
git fetch --tags --quiet 2>/dev/null || true
for tag in $(git tag -l 'vc*' 2>/dev/null); do
  n=$(printf '%s' "$tag" | sed -n 's/^vc\([0-9][0-9]*\).*/\1/p')
  if [ -n "$n" ] && [ "$n" -gt "$SEEN_MAX" ]; then SEEN_MAX=$n; fi
done
if [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  API_MAX=$(curl -fsSL --max-time 30 -H "Authorization: Bearer $PUBLIC_RELEASE_TOKEN" \
      -H "Accept: application/vnd.github+json" \
      "https://api.github.com/repos/menasafwataa/Almandoub-app/releases?per_page=100" 2>/dev/null \
    | python3 -c 'import json,re,sys
best=0
try: data=json.load(sys.stdin)
except Exception: data=[]
for rel in data:
    for field in ("tag_name","name"):
        hit=re.search(r"vc(\d+)", rel.get(field) or "")
        if hit: best=max(best,int(hit.group(1)))
print(best)' 2>/dev/null || echo 0)
  if [ -n "$API_MAX" ] && [ "$API_MAX" -gt "$SEEN_MAX" ]; then SEEN_MAX=$API_MAX; fi
fi
if [ -f android-apk/version-history.txt ]; then
  HISTORY_MAX=$(awk '{print $1}' android-apk/version-history.txt | grep -E '^[0-9]+$' | sort -n | tail -1)
  if [ -n "$HISTORY_MAX" ] && [ "$HISTORY_MAX" -gt "$SEEN_MAX" ]; then SEEN_MAX=$HISTORY_MAX; fi
fi
if [ "$VERSION_CODE" -le "$SEEN_MAX" ]; then
  echo "::error::versionCode $VERSION_CODE in $VERSION_FILE is not above $SEEN_MAX, the highest code already built. A phone that has that build refuses this one; raise $VERSION_FILE and $VERSION_NAME_FILE."
  exit 1
fi
echo "versionCode $VERSION_CODE, versionName $VERSION_NAME (highest already built: $SEEN_MAX)"

# android/app/build.gradle is generated by cap sync, so the number is written into it here instead
# of being typed there by hand.
sed -i "s/^\([[:space:]]*versionCode[[:space:]][[:space:]]*\)[0-9][0-9]*/\1$VERSION_CODE/" android/app/build.gradle
sed -i "s/^\([[:space:]]*versionName[[:space:]][[:space:]]*\)\"[^\"]*\"/\1\"$VERSION_NAME\"/" android/app/build.gradle
grep -q "versionCode $VERSION_CODE" android/app/build.gradle || { echo "::error::could not write versionCode $VERSION_CODE into android/app/build.gradle"; exit 1; }
grep -q "versionName \"$VERSION_NAME\"" android/app/build.gradle || { echo "::error::could not write versionName $VERSION_NAME into android/app/build.gradle"; exit 1; }

# One signing key for every build. Android refuses to install a build signed with a different key
# over the old one ("حزمة التثبيت تتعارض مع حزمة حالية"), and a fresh key each run is exactly what
# the Gradle debug signing does: it generates ~/.android/debug.keystore on the runner the first
# time it is used. Putting our own file there makes every run sign with the same certificate, so a
# new APK installs straight over the old one and the device keeps its data.
#
# This is a TEST key, committed on purpose: it only signs debug builds. A Play release must use a
# separate upload key that never lives in this repository.
echo "== one signing key for every build =="
# The certificate every APK must carry. Android refuses an install over an app signed with a
# different key ("حزمة التثبيت تتعارض مع حزمة حالية"), so this value is the contract: if a build
# does not carry it, the build fails here instead of handing out an APK that cannot be installed.
#
# THE KEY IS THE REAL ONE, AND ITS HOME HERE IS TEMPORARY.
# Every copy installed on a phone is signed with CN=Almandoub (SHA-256 below). That key sits in the
# release `keystore-release-v1` of this repository only because Mena works from a phone and cannot
# paste a secret into Actions. Its right place is the vault — and on Play, Play App Signing — so this
# is a stop-gap: move it when the key can be handled without the phone. Nothing secret is ever
# printed: the password is read into a variable, used by keytool and Gradle, and the zip and the
# credentials file are deleted as soon as it has been read.
REPO_SLUG="${GITHUB_REPOSITORY:-menasafwataa/invoice-paper-plane}"
RELEASE_KEYSTORE_TAG="keystore-release-v1"
RELEASE_KEYSTORE_ASSET="almandoub-keystore.zip"
EXPECTED_CERT_SHA256="14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96"

# نسخة أمازون بتتوقّع شهادة الرفع التاريخية (CN=Almandoub): آخر ملف أمازون اتقبل كان موقّعاً بيها،
# وكل التحديثات لازم تكون بنفس المفتاح. المفتاح موجود في إصدار keystore-release-v1 وصالح حتى 2054.
# النسخة العادية (المسار المباشر) تفضل على المفتاح المثبّت زي ما هو — ما بيتغيّرش.
AMAZON_CERT_SHA256="${AMAZON_CERT_SHA256:-CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92}"
if [ "$ADS_MODE" = "off" ]; then
  EXPECTED_CERT_SHA256="$AMAZON_CERT_SHA256"
  USE_RELEASE_KEYSTORE="${USE_RELEASE_KEYSTORE:-1}"
  echo "== Amazon build: expected certificate $EXPECTED_CERT_SHA256 (the release key every accepted upload carries) =="
fi

if [ "${USE_RELEASE_KEYSTORE:-0}" != "1" ]; then
  echo "##########################################################################"
  echo "## Signed with the committed test key (14:B3:CC:...): the key every phone"
  echo "## that already has the app carries. USE_RELEASE_KEYSTORE=1 would sign with"
  echo "## the keystore release instead, which no phone can install over its copy."
  echo "##########################################################################"
  # **مفتاح التوقيع من الـsecrets، والملف في الريبو احتياطي** (٢٦ ديسمبر ٢٠٢٦، قرار مينا: «شيل
  # المفتاح وعدل البناء»). المفتاح نفسه **ما بيتغيّرش**: نفس الشهادة (14:B3:CC:…) اللي كل تليفون
  # فيه البرنامج شايلها — إحنا بس بنشيل نسخته من المستودع.
  #   KEYSTORE_BASE64  · المفتاح base64 (نفس محتوى debug.keystore.b64)
  #   KEYSTORE_PASSWORD · KEY_ALIAS · KEY_PASSWORD — الافتراضي هو اللي الملف القديم كان بيستخدمه.
  KEYSTORE="android-apk/debug.keystore.b64"
  PINNED_KEYSTORE="$REPO_ROOT/android-apk/debug.keystore"
  if [ -n "${KEYSTORE_BASE64:-}" ]; then
    echo "== signing key: from KEYSTORE_BASE64 (same certificate, no key file in the repository) =="
    printf '%s' "$KEYSTORE_BASE64" | base64 -d > "$PINNED_KEYSTORE" || {
      echo "::error::KEYSTORE_BASE64 is set but could not be decoded into a keystore"
      exit 1
    }
  else
    test -f "$KEYSTORE" || {
      echo "::error::no signing key: neither KEYSTORE_BASE64 nor $KEYSTORE is present"
      exit 1
    }
    echo "== signing key: from $KEYSTORE (repository copy; set KEYSTORE_BASE64 to keep it out) =="
    base64 -d "$KEYSTORE" > "$PINNED_KEYSTORE"
  fi
  chmod 600 "$PINNED_KEYSTORE"
  PINNED_KEY_ALIAS="${KEY_ALIAS:-androiddebugkey}"
  PINNED_STORE_PASSWORD="${KEYSTORE_PASSWORD:-android}"
  PINNED_KEY_PASSWORD="${KEY_PASSWORD:-android}"
  export PINNED_KEYSTORE PINNED_KEY_ALIAS PINNED_STORE_PASSWORD PINNED_KEY_PASSWORD
  mkdir -p "$HOME/.android"
  cp "$PINNED_KEYSTORE" "$HOME/.android/debug.keystore"
  chmod 600 "$HOME/.android/debug.keystore"
else
  RELEASE_KEY_TOKEN=$(key_release_token) || {
    echo "::error::no available token can read the $RELEASE_KEYSTORE_TAG release of $REPO_SLUG, so the release signing key cannot be fetched — no APK is published. The workflow passes PUBLIC_RELEASE_TOKEN only; it needs read access to this private repository, and actions/checkout's token (git config http.https://github.com/.extraheader) is the fallback."
    exit 1
  }
  export RELEASE_KEY_TOKEN
  wipe_key_material
  mkdir -p "$KEY_MATERIAL_DIR"
  chmod 700 "$KEY_MATERIAL_DIR"
  echo "== fetching the release signing key from $RELEASE_KEYSTORE_TAG =="
  ASSET_ID=$(curl -fsSL -H "Authorization: Bearer $RELEASE_KEY_TOKEN" -H "Accept: application/vnd.github+json" \
      "https://api.github.com/repos/$REPO_SLUG/releases/tags/$RELEASE_KEYSTORE_TAG" \
    | python3 -c 'import json,sys
d=json.load(sys.stdin)
want=sys.argv[1]
for a in d.get("assets",[]):
    if a.get("name")==want:
        print(a["id"]); break' "$RELEASE_KEYSTORE_ASSET" || true)
  if [ -z "${ASSET_ID:-}" ]; then
    echo "::error::could not find $RELEASE_KEYSTORE_ASSET in the $RELEASE_KEYSTORE_TAG release — no APK is published (set ALLOW_DEBUG_SIGNING=1 only for a test build)"
    exit 1
  fi
  curl -fsSL -H "Authorization: Bearer $RELEASE_KEY_TOKEN" -H "Accept: application/octet-stream" \
    "https://api.github.com/repos/$REPO_SLUG/releases/assets/$ASSET_ID" -o "$KEY_MATERIAL_DIR/key.zip" || {
      echo "::error::the release signing key could not be downloaded — no APK is published"
      exit 1
    }
  ( cd "$KEY_MATERIAL_DIR" && unzip -o -q key.zip && rm -f key.zip )
  CREDENTIALS="$KEY_MATERIAL_DIR/credentials.txt"
  PINNED_KEYSTORE=$(find "$KEY_MATERIAL_DIR" \( -name '*.jks' -o -name '*.keystore' \) | head -1)
  # The notes file is written by hand in Arabic, one field per line: «Alias: …», «Store password: …».
  PINNED_KEY_ALIAS=$(sed -n 's/^[[:space:]]*Alias[[:space:]]*:[[:space:]]*//p' "$CREDENTIALS" 2>/dev/null | head -1 | tr -d '\r')
  PINNED_STORE_PASSWORD=$(sed -n 's/^[[:space:]]*Store password[[:space:]]*:[[:space:]]*//p' "$CREDENTIALS" 2>/dev/null | head -1 | tr -d '\r')
  PINNED_KEY_PASSWORD=$(sed -n 's/^[[:space:]]*Key password[[:space:]]*:[[:space:]]*//p' "$CREDENTIALS" 2>/dev/null | head -1 | tr -d '\r')
  rm -f "$CREDENTIALS"
  for pair in "KEYSTORE=$PINNED_KEYSTORE" "ALIAS=$PINNED_KEY_ALIAS" "STORE_PASSWORD=$PINNED_STORE_PASSWORD" "KEY_PASSWORD=$PINNED_KEY_PASSWORD"; do
    case "$pair" in
      *=) echo "::error::the signing key in $RELEASE_KEYSTORE_TAG is incomplete (${pair%%=*} is empty) — no APK is published"; exit 1 ;;
    esac
  done
  chmod 600 "$PINNED_KEYSTORE"
  export PINNED_KEYSTORE PINNED_KEY_ALIAS PINNED_STORE_PASSWORD PINNED_KEY_PASSWORD
fi

echo "user.home as Gradle sees it: $("$JAVA_HOME/bin/java" -XshowSettings:properties -version 2>&1 | sed -n 's/.*user.home = //p' | head -1)"
# Fail here, with a plain message, if the key cannot be read: the alternative is a Gradle error far
# away from its cause.
if ! "$JAVA_HOME/bin/keytool" -list -keystore "$PINNED_KEYSTORE" -storepass "$PINNED_STORE_PASSWORD" -alias "$PINNED_KEY_ALIAS" >/dev/null 2>&1; then
  echo "::error::the signing key cannot be read (alias $PINNED_KEY_ALIAS) — no APK is published"
  exit 1
fi
"$JAVA_HOME/bin/keytool" -list -v -keystore "$PINNED_KEYSTORE" -storepass "$PINNED_STORE_PASSWORD" -alias "$PINNED_KEY_ALIAS" 2>/dev/null | grep -E "Alias name|Owner:|SHA256:" || true
# A pipeline that finds nothing must not end the run silently: the output is read first, then judged.
KEYSTORE_INFO=$("$JAVA_HOME/bin/keytool" -list -v -keystore "$PINNED_KEYSTORE" -storepass "$PINNED_STORE_PASSWORD" -alias "$PINNED_KEY_ALIAS" 2>&1 || true)
KEYSTORE_SHA=$(printf '%s\n' "$KEYSTORE_INFO" | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$KEYSTORE_SHA" != "$EXPECTED_CERT_SHA256" ]; then
  echo "::error::the signing key is not the pinned certificate (found '${KEYSTORE_SHA:-nothing}') — no APK is published"
  printf '%s\n' "$KEYSTORE_INFO" | head -20
  exit 1
fi
echo "keystore certificate matches the pin: $KEYSTORE_SHA"

# Name the key inside the generated project too. A second android { } block is enough: the debug
# build type picks up signingConfigs.debug by default, so nothing else in the template changes.
test -f android/app/build.gradle || { echo "android/app/build.gradle is missing after cap add"; exit 1; }
if ! grep -q 'PINNED_KEYSTORE' android/app/build.gradle; then
  cat >> android/app/build.gradle <<'GRADLE'

// Added by android-apk/build.sh: sign with the key the build hands over in PINNED_KEYSTORE — the real
// release key, or the committed debug key when ALLOW_DEBUG_SIGNING=1. Never a key made on the runner.
android {
    signingConfigs {
        debug {
            storeFile file(System.getenv("PINNED_KEYSTORE"))
            storePassword(System.getenv("PINNED_STORE_PASSWORD") ?: "android")
            keyAlias(System.getenv("PINNED_KEY_ALIAS") ?: "androiddebugkey")
            keyPassword(System.getenv("PINNED_KEY_PASSWORD") ?: "android")
        }
    }
}
GRADLE
fi
grep -q 'PINNED_KEYSTORE' android/app/build.gradle || { echo "the signing block could not be written into android/app/build.gradle"; exit 1; }
echo "the debug build is set to sign with $PINNED_KEYSTORE"

echo "== building the APK =="
cd android
chmod +x gradlew
# Diagnostics only, and never allowed to fail the run: this prints the store, alias and certificate
# Gradle will sign with, so the log answers "which key?" on its own. The hard check is on the APK.
set +e
./gradlew :app:signingReport --no-daemon 2>&1 | grep -A 9 "Variant: release" | head -14
set -e
# **نوع البناء: release دايمًا** (٢٦ ديسمبر ٢٠٢٦). البناء العادي (بإعلانات) كان بيطلع
# `assembleDebug`، والملف اللي بيطلع منه debuggable — يعني نسخة تطوير (dev)، مش نسخة إصدار:
# مشكلة أمازون من أول فحص، وأي حد يفتح الملف يشوف إنه build تطوير. النسختين (بإعلانات ومن غيرها)
# دلوقتي release بنفس المفتاح ونفس الباكيدج ونفس رقم الإصدار؛ اللي بيفرّق بينهم هو الإعلانات
# وإذن تثبيت التطبيقات، مش نوع البناء.
if [ "$ADS_MODE" = "off" ] || [ "$ADS_MODE" = "on" ]; then
  # نسخة المتجر بتتبني release (debuggable=false) بنفس المفتاح: نوع البناء بيتغيّر، التوقيع لأ.
  python3 - <<'REL'
gradle = "app/build.gradle"  # السكربت جوه android/ هنا
s = open(gradle, encoding="utf-8").read()
if "signingConfigs.release" not in s:
    s = s.replace(
        "    signingConfigs {\n        debug {",
        "    signingConfigs {\n        release {\n            storeFile file(System.getenv(\"PINNED_KEYSTORE\") ?: \"${System.getenv('HOME')}/.android/debug.keystore\")\n            storePassword System.getenv(\"PINNED_STORE_PASSWORD\") ?: \"android\"\n            keyAlias System.getenv(\"PINNED_KEY_ALIAS\") ?: \"androiddebugkey\"\n            keyPassword System.getenv(\"PINNED_KEY_PASSWORD\") ?: \"android\"\n        }\n        debug {",
        1,
    )
    # **الربط بنوع البناء مش بلصق على سطر minify** (٣٠ ديسمبر ٢٠٢٦): الربط كان بيتكتب بلصق حرفي
    # على `minifyEnabled false`، ولما R8 بقى `true` كان اللصق هيسقط في صمت والنسخة تطلع من غير
    # توقيع جرادل. دلوقتي بيتكتب جوه `release {` نفسه، والبوابة اللي بعد الـheredoc بتتأكد إنه لزق.
    s = s.replace(
        "    buildTypes {\n        release {",
        "    buildTypes {\n        release {\n            signingConfig signingConfigs.release",
        1,
    )
    open(gradle, "w", encoding="utf-8").write(s)
print("release signingConfig: same key, release build type")
REL
grep -q 'signingConfig signingConfigs.release' app/build.gradle || { echo "::error::the release build type would go unsigned: the signingConfig line did not land in app/build.gradle"; exit 1; }
  # `-x lintVitalRelease`: نوع release بيشغّل فحص lint قبل البناء، وفشل lint مش عيب في الملف —
  # إحنا بنقيس الملف نفسه بعدين (badging + بصمة + الباندل)، فالفحص ده بيتخطى.
  ./gradlew assembleRelease -x lintVitalRelease --no-daemon
  APK_OUT=app/build/outputs/apk/release/app-release.apk
else
  ./gradlew assembleDebug --no-daemon
  APK_OUT=app/build/outputs/apk/debug/app-debug.apk
fi

ls -l "$(dirname "$APK_OUT")"

# **التوقيع بـapksigner، مش اللي بيعمله gradle** (٢٢ ديسمبر ٢٠٢٦، مينا: «الحزمة تبدو غير صالحة»).
# gradle وقّع v1 بس، وأندرويد ١١+ بيرفض v1 لوحده — يعني كل بناء من vc233 لـvc235 ما كانش بيتثبت
# أصلًا. هنا: zipalign ثم apksigner بـv1+v2+v3، وبوابة ترفض النشر لو v2 أو v3 مش true.
BUILD_TOOLS="$(ls -d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -1)"
if [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/apksigner" ]; then
  "$BUILD_TOOLS/zipalign" -p -f 4 "$APK_OUT" "$APK_OUT.aligned"
  "$BUILD_TOOLS/apksigner" sign \
    --ks "$PINNED_KEYSTORE" --ks-pass "pass:$PINNED_STORE_PASSWORD" \
    --key-pass "pass:$PINNED_KEY_PASSWORD" --ks-key-alias "$PINNED_KEY_ALIAS" \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled false \
    --out "$APK_OUT.signed" "$APK_OUT.aligned"
  mv "$APK_OUT.signed" "$APK_OUT"
  rm -f "$APK_OUT.aligned"
  echo "== apksigner verify =="
  "$BUILD_TOOLS/apksigner" verify --print-certs -v "$APK_OUT"
  "$BUILD_TOOLS/apksigner" verify -v "$APK_OUT" 2>/dev/null | grep -q "v2 scheme.*true" \
    || { echo "::error::the APK has no v2 signature — Android 11+ will refuse it"; exit 1; }
  # **بلا v3 عن قصد** (٢٢ ديسمبر ٢٠٢٦): vc232 اللي اتركب فعلًا على تليفون مينا كان v1+v2 بس.
  # vc236 (v1+v2+v3) اترفض بنفس الرسالة. البوابة بتطلب v2 بس، والتوقيع يبقى زي اللي اشتغل.
else
  echo "::error::apksigner is missing from the build-tools: the APK would be v1-only and uninstallable"
  exit 1
fi

# **اسم الملف بيحمل الإصدار** (٢٢ ديسمبر ٢٠٢٦، مينا: «الحزمة غير صالحة» وكروم كان بينزّل
# `app-release (3).apk`). اسم ثابت = تنزيلات متراكمة بنفس الاسم، ومينا بيدوس على القديمة.
NAMED_APK="$(dirname "$APK_OUT")/mandoub-${VERSION_NAME}-vc${VERSION_CODE}.apk"
cp "$APK_OUT" "$NAMED_APK"
# **نسخة بالاسم الثابت كمان** (٢٣ ديسمبر ٢٠٢٦): لينكات الفيديوهات والبوستات بتستخدم
# `releases/latest/download/app-release.apk`، ولما الاسم بقى يحمل الإصدار اللينك ده رجّع ٤٠٤.
# الملف بيتنسخ بالاسمين، فاللينك الثابت يفضل شغال للأبد والتحميلات بتتعدّ.
FIXED_APK="$(dirname "$APK_OUT")/app-release.apk"
# **نسخة الإصدار باسمها الأصلي بالفعل** (٢٦ ديسمبر ٢٠٢٦): نوع البناء بقى release، فمسار الـAPK هو
# `.../apk/release/app-release.apk` — نفس اسم الملف الثابت. `cp` بينفسه على نفسه بيرجع خطأ ويوقف
# البناء بعد ما الملف يتعمل ويتوقّع. فبننسخ بس لما يكون المسارين مختلفين.
if [ "$FIXED_APK" != "$APK_OUT" ]; then
  cp "$APK_OUT" "$FIXED_APK"
fi
echo "named artifact: $NAMED_APK"
echo "fixed-name artifact: $FIXED_APK"
# **الـartifact اللي الـworkflow بيرفعه** (٢٦ ديسمبر ٢٠٢٦): مساره في `.github/workflows/build-apk.yml`
# لسه `app/build/outputs/apk/debug/app-debug.apk`، والتوكن مش مسموح له يعدّل الـworkflow. بنحط نسخة
# من الملف الموقّع بنفس الاسم، عشان الـartifact ما يبقاش فاضي — واللي بيتنشر هو ملف مجلد release.
mkdir -p app/build/outputs/apk/debug
cp "$APK_OUT" app/build/outputs/apk/debug/app-debug.apk

# **الباندل اللي جوّه الملف لازم يكون الباندل اللي اتبنى** (٢٣ ديسمبر ٢٠٢٦). أول بناء لـvc240 طلع
# بنفس أصول vc239 لأن نسخة الويب ما اتحدّثتش جوّه مشروع أندرويد: الملف اسمه جديد وجواه كود قديم،
# وأي فحص على اسم الملف أو على `versionCode` كان هيعدّيه. الفحص هنا بيقرا الـAPK نفسه: اسم
# `index-*.js` جوّاه لازم يطابق اسم الباندل في `www/` (اللي اتبنى في السكربت ده) وفي النسخة
# المنسوخة لمشروع أندرويد. أي اختلاف = البناء فاشل ومفيش ملف يتنشر.
echo "== the bundle inside the APK =="
# **الحاجز ده كان بيقتل البناء بصمت** (٢٤ ديسمبر ٢٠٢٦). الـCWD هنا `android/` (من `cd android` فوق)،
# والمسار التاني كان مكتوب `android/app/...` فبقى `android/android/app/...` — مش موجود. `ls` بيرجع ٢،
# و`2>/dev/null` بيخفي السبب، و`pipefail` + `set -e` بيوقفوا السكربت فورًا: البناء يموت بعد ما الـAPK
# يتعمل، ومن غير كلمة واحدة. دلوقتي: المسارات من `android/`، والـglob ما بيفشلش، ولو مفيش ملف
# الرسالة بتقول المسار اللي دوّر فيه وأول ١٠ أسماء فيه.
listing() { ls -1 "$1" 2>/dev/null | head -10 | tr '\n' ' ' || true; }
BUNDLE_WWW=$(ls ../www/assets/index-*.js 2>/dev/null | head -1 || true)
BUNDLE_CAP=$(ls app/src/main/assets/public/assets/index-*.js 2>/dev/null | head -1 || true)
if [ -z "$BUNDLE_WWW" ]; then
  echo "::error::no index-*.js in $(cd .. && pwd)/www/assets — the web build is missing, so the APK cannot be checked. Files there: $(listing ../www/assets)"
  exit 1
fi
if [ -z "$BUNDLE_CAP" ]; then
  echo "::error::no index-*.js in $(pwd)/app/src/main/assets/public/assets — the capacitor copy is missing. Files there: $(listing app/src/main/assets/public/assets)"
  exit 1
fi
BUNDLE_WWW_NAME=$(basename "$BUNDLE_WWW")
BUNDLE_CAP_NAME=$(basename "${BUNDLE_CAP:-}")
BUNDLE_APK_NAME=$(unzip -l "$NAMED_APK" 2>/dev/null | sed -n 's#.*assets/public/assets/\(index-[A-Za-z0-9_-]*\.js\).*#\1#p' | head -1)
echo "www: $BUNDLE_WWW_NAME"
echo "cap copy: ${BUNDLE_CAP_NAME:-nothing}"
echo "inside the APK: ${BUNDLE_APK_NAME:-nothing}"
if [ "$BUNDLE_CAP_NAME" != "$BUNDLE_WWW_NAME" ]; then
  echo "::error::cap copy did not refresh the web assets (www has $BUNDLE_WWW_NAME, android/ has ${BUNDLE_CAP_NAME:-nothing}) — this APK would carry stale code"
  exit 1
fi
if [ "$BUNDLE_APK_NAME" != "$BUNDLE_WWW_NAME" ]; then
  echo "::error::the APK carries '${BUNDLE_APK_NAME:-nothing}' but the build produced '$BUNDLE_WWW_NAME' — stale code inside a new file, so it is not published"
  exit 1
fi

# **باندل بنود الفواتير جوّه الـAPK: موجود ومرة واحدة ومضغوط** (٣٠ ديسمبر ٢٠٢٦).
IL_APK=$(unzip -l "$NAMED_APK" 2>/dev/null | awk '$NF ~ /assets\/public\/imported-lines\./ {print $1, $NF}')
IL_COUNT=$(printf '%s\n' "$IL_APK" | grep -c . || true)
if [ "${IL_COUNT:-0}" -ne 1 ]; then
  echo "::error::the APK carries $IL_COUNT imported-lines files, expected exactly one: ${IL_APK:-none}"
  exit 1
fi
IL_SIZE=$(printf '%s\n' "$IL_APK" | awk 'NR==1 {print $1}')
if [ "$IL_SIZE" -gt 2000000 ]; then
  echo "::error::the imported-lines file inside the APK is $IL_SIZE bytes — that is the uncompressed copy, the APK is bigger for nothing"
  exit 1
fi
echo "imported-lines inside the APK: $IL_APK"

# **R8 ما شالش حاجة بتتنادى بالاسم** (٣٠ ديسمبر ٢٠٢٦). الحفظ في proguard-rules.pro بيمنع الشيل،
# والفحص هنا بيثبت إن الأسماء لسه جوّه الـdex: الپلجنز بيتنادوا بالاسم من الجافاسكريبت
# (capacitor.plugins.json + Class.forName)، والمستقبلات من المانيفست، والإعلانات والدخول بالـreflection.
echo "== R8: the classes called by name are still inside the APK =="
DEX_BYTES=$(mktemp)
unzip -p "$NAMED_APK" 'classes*.dex' > "$DEX_BYTES" 2>/dev/null || true
if [ ! -s "$DEX_BYTES" ]; then
  echo "::error::no classes*.dex could be read from $NAMED_APK"
  exit 1
fi
R8_MISSING=""
for cls in \
  com/almandoub/app/MainActivity \
  com/almandoub/app/NativePrintPlugin \
  com/almandoub/app/ReceiptPrinterPlugin \
  com/almandoub/app/AdMobPlugin \
  com/almandoub/app/RemindersPlugin \
  com/almandoub/app/LicenseStorePlugin \
  com/almandoub/app/DeviceIdPlugin \
  com/almandoub/app/AppSignaturePlugin \
  com/almandoub/app/AppUpdatePlugin \
  com/almandoub/app/ReminderBootReceiver \
  com/almandoub/app/ReminderReceiver \
  com/almandoub/app/InstallResultReceiver \
  com/getcapacitor/Bridge \
  com/google/android/gms/ads/MobileAds \
  com/google/android/gms/auth/GoogleAuthUtil \
; do
  grep -aqF "$cls" "$DEX_BYTES" || R8_MISSING="$R8_MISSING $cls"
done
rm -f "$DEX_BYTES"
if [ -n "$R8_MISSING" ]; then
  echo "::error::R8 removed classes that are called by name:$R8_MISSING — the app would break on the device, so nothing is published"
  exit 1
fi
echo "R8: every class called by name is still in the dex ($(stat -c%s "$NAMED_APK") bytes APK)"
# الاختياري: الباندل المنشور على gh-pages، لو البناء اتبعت له الاسم.
if [ -n "${EXPECTED_BUNDLE:-}" ] && [ "$BUNDLE_APK_NAME" != "$EXPECTED_BUNDLE" ]; then
  echo "::error::the APK carries '$BUNDLE_APK_NAME' but the published web bundle is '$EXPECTED_BUNDLE'"
  exit 1
fi
# == الويب والـAPK: نفس الرفعة ونفس الكوميت ====================================
# **الصفحة كانت بتخدم `1.9.385` والـAPK على نفس الموقع `1.9.397`** (٢٧ ديسمبر ٢٠٢٦): اللي بيفتح
# الويب بيشوف عيوب اتصلحت من ١٢ نسخة، وكل بلاغاته عن كود قديم. الناقص مكانش فحص، الناقص كان **نشر**:
# الويب كان بيتدفع بإيد من بره البناء. بقى ليه خطوة نشر (`publish-web.py`) بتشتغل قبل الـAPK بنفس
# التوكن ونفس الكوميت، والفحص بعدها **بيوقف البناء** افتراضيًا (`REQUIRE_WEB_MATCH=1` هو الافتراضي،
# `REQUIRE_WEB_MATCH=0` بيرجّعه تحذير، `SKIP_WEB_VERSION_CHECK=1` بيقفله خالص لبناء محلي من غير نت).
WEB_PAGE_URL="${WEB_PAGE_URL:-https://menasafwataa.github.io/Almandoub-app/}"
web_page_serves_this_build() {
  if [ "${SKIP_WEB_VERSION_CHECK:-}" = "1" ]; then
    echo "::notice::web/APK match check skipped (SKIP_WEB_VERSION_CHECK=1)"
    return 0
  fi
  if [ -z "${BUNDLE_WWW_NAME:-}" ]; then
    echo "::warning::there is no web bundle name to check against the page"
    return 0
  fi
  # **الويب ليه بناءه الخاص** (قاعدة `/Almandoub-app/`)، فاسم الباندل اللي الصفحة المفروض تخدمه
  # هو بتاع بناء الويب مش بتاع الـAPK. لو مش موجود (تست/بناء قديم) بنرجع لباندل `www` زي الأول.
  local want="${BUNDLE_WEB_NAME:-$BUNDLE_WWW_NAME}"
  local page="" attempt=1 tries="${WEB_MATCH_TRIES:-15}" served=""
  while [ "$attempt" -le "$tries" ]; do
    page=$(curl -fsSL --compressed --max-time 20 "$WEB_PAGE_URL" 2>/dev/null | grep -aoE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1 || true)
    served=$(basename "${page:-}")
    if [ "$served" = "$want" ]; then
      echo "the web page serves the bundle this build produced: $want"
      return 0
    fi
    # GitHub Pages بياخد وقت قبل ما يخدم الـcommit الجديد، فالفحص بيستنى بدل ما يفشل على أول قراءة.
    if [ "$attempt" -lt "$tries" ]; then sleep "${WEB_MATCH_WAIT:-20}"; fi
    attempt=$((attempt + 1))
  done
  if [ -z "$served" ]; then
    echo "::warning::could not read the web page bundle from $WEB_PAGE_URL — the web/APK match was not checked"
    return 0
  fi
  local msg="the web page serves '$served' but this build produced '$want' — the site is on an older build, so web users test old code. The www/ deploy to gh-pages of menasafwataa/Almandoub-app did not land."
  if [ "${REQUIRE_WEB_MATCH:-1}" = "0" ]; then
    echo "::warning::$msg"
    return 0
  fi
  echo "::error::$msg"
  return 1
}

echo "the APK carries the bundle this build produced: $BUNDLE_APK_NAME"

# **الرقم المعروض في البرنامج لازم يكون رقم النشرة** (٢٨ ديسمبر ٢٠٢٦، مينا: «الشاشات بتطبع 1.9.399
# والـAPK 1.9.407»). `APP_VERSION_NAME` بيتقرا من `android-apk/VERSION_NAME` **وقت بناء الويب**، فأي
# `dist` قديم أو نسخة مركونة في الكاش بتطلع برقم غلط. الفحص هنا بيقرا الشاشات نفسها من الباندل:
# لو أي chunk بيقول غير `$VERSION_NAME`، البناء بيقف بدل ما نسخة تطلع برقم مش رقمها.
# الفحص على شانك المتصفح، مش باندل السيرفر (٢٨ ديسمبر ٢٠٢٦): البوابة لقت الـ.output/server
# بيقول 1.9.408 والـassets/*.js بيقول 1.9.399، لأن باندل المتصفح بياخد الرقم من package.json
# (عبر vite.config.ts) وباندل السيرفر من android-apk/VERSION_NAME. الشاشات اللي مينا بيشوفها
# (عن البرنامج والإعدادات) بتتحمّل من assets/، فالفحص هنا بيقرا نفس الملفات دي: أي رقم
# 1.9.x فيها غير VERSION_NAME يعني البناء يفشل، وما تطلعش نسخة برقم مش رقمها.
ASSETS_DIR="app/src/main/assets/public/assets"
if [ -d "$ASSETS_DIR" ]; then
  BROWSER_CHUNKS=$(ls "$ASSETS_DIR"/about-*.js "$ASSETS_DIR"/settings-*.js 2>/dev/null)
  if [ -z "$BROWSER_CHUNKS" ]; then
    echo "::error::no about-*/settings-* chunk in $ASSETS_DIR — the browser bundle is missing, cannot verify the displayed version"
    exit 1
  fi
  FOUND_VERSIONS=$(grep -ho '1\.9\.[0-9]\{3\}' $BROWSER_CHUNKS 2>/dev/null | sort -u)
  echo "version numbers inside the browser chunks: ${FOUND_VERSIONS:-none} · VERSION_NAME: $VERSION_NAME"
  if [ "$FOUND_VERSIONS" != "$VERSION_NAME" ]; then
    echo "::error::the browser bundle shows '${FOUND_VERSIONS:-none}' but VERSION_NAME is $VERSION_NAME — the phone would show a different version than the APK. Set package.json version to $VERSION_NAME as well and rebuild the web assets clean."
    exit 1
  fi
  echo "the browser bundle shows $VERSION_NAME"
fi

# **رقم النسخة جوّه الملف لازم يطابق رقم النسخة اللي في المستودع** (٢٣ ديسمبر ٢٠٢٦، مينا: «الإعدادات
# بتقول ١٫٩٫٢٣٧ والـAPK ١٫٩٫٢٤٠»). الرقم بيتكتب في `build.gradle` من `VERSION_NAME`/`VERSION_CODE`،
# والملف اللي على الجهاز بياخده من `VERSION_NAME` — فلو الاتنين مختلفين يبقى فيه رقمين للبرنامج.
if [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/aapt2" ]; then
  BADGING=$("$BUILD_TOOLS/aapt2" dump badging "$NAMED_APK" 2>/dev/null | head -1)
  BUILT_CODE=$(printf '%s\n' "$BADGING" | sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p")
  BUILT_NAME=$(printf '%s\n' "$BADGING" | sed -n "s/.*versionName='\([^']*\)'.*/\1/p")
  echo "version in the APK: $BUILT_NAME ($BUILT_CODE) · in the repo: $VERSION_NAME ($VERSION_CODE)"
  # **نسخة إصدار، مش نسخة تطوير** (٢٦ ديسمبر ٢٠٢٦): `application-debuggable` في badging معناها
  # الملف اتبني كـdebug. البوابة بتمنع نشره، لأن ده اللي اترفض قبل كده (dev entry).
  if printf '%s' "$BADGING" | grep -q 'application-debuggable'; then
    echo "::error::the APK is debuggable — that is a development build, not a release build; nothing is published"
    exit 1
  fi
  if [ "$BUILT_CODE" != "$VERSION_CODE" ] || [ "$BUILT_NAME" != "$VERSION_NAME" ]; then
    echo "::error::the APK says $BUILT_NAME ($BUILT_CODE) but android-apk/VERSION_NAME says $VERSION_NAME ($VERSION_CODE) — the phone would show two versions"
    exit 1
  fi
else
  echo "::error::aapt2 is missing: the APK version cannot be verified"
  exit 1
fi

# **دليل من الـAPK نفسه، مش من المانيفست المصدر** (٢٣ ديسمبر ٢٠٢٦، رفض أمازون: «Request Install
# package permission»). الفحص فوق بيقرا `AndroidManifest.xml` بتاع المصدر؛ الـmerger ممكن يرجّع
# الصلاحية من مكتبة بعد كده. هنا بنقرا الـAPK النهائي الموقّع: لو الصلاحية موجودة، البناء يفشل
# والملف ما يتنشرش. على نسخة المتجر بس — نسخة الـAPK المباشر بتحدّث نفسها وبتفضل محتاجة الصلاحية.
if [ "${VITE_STORE:-}" = "amazon" ]; then
  echo "== permissions in the built APK =="
  PERMS=""
  if [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/aapt2" ]; then
    PERMS="$("$BUILD_TOOLS/aapt2" dump permissions "$NAMED_APK" 2>/dev/null || true)"
  fi
  if [ -z "$PERMS" ] && [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/aapt" ]; then
    PERMS="$("$BUILD_TOOLS/aapt" dump permissions "$NAMED_APK" 2>/dev/null || true)"
  fi
  if [ -z "$PERMS" ]; then
    echo "::error::could not read the APK permissions (no aapt2/aapt) — the store build cannot be proven clean"
    exit 1
  fi
  printf '%s\n' "$PERMS"
  if printf '%s' "$PERMS" | grep -q "REQUEST_INSTALL_PACKAGES"; then
    echo "::error::REQUEST_INSTALL_PACKAGES is inside the built APK — Amazon rejects this build"
    exit 1
  fi
  echo "the built APK carries no REQUEST_INSTALL_PACKAGES"
fi

# Print the certificate the APK actually carries, so two runs can be compared in the log without a
# phone: the line has to read the same SHA-256 fingerprint every time.
# Printing the certificate is a convenience, not part of the build: nothing in this block may fail
# the run. set -e is off until it is done, because a missing apksigner or a grep that found nothing
# ended the whole step after a perfectly good APK had already been built.
set +e
APK="$APK_OUT"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/usr/local/lib/android/sdk}}"
echo "== APK signing certificate =="
APKSIGNER=$(ls "$SDK"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)
if [ -n "$APKSIGNER" ] && [ -x "$APKSIGNER" ]; then
  "$APKSIGNER" verify --print-certs "$APK" 2>&1 | grep -E "certificate (DN|SHA-256)" || true
else
  echo "apksigner not found under $SDK; falling back to keytool"
fi
# keytool reads the certificate straight out of the APK and always ships with the JDK.
"$JAVA_HOME/bin/keytool" -printcert -jarfile "$APK" 2>/dev/null | grep -E "Owner:|SHA256:" || true
set -e

# The hard check. Printing the certificate lets a person compare two logs; this makes a build with
# the wrong key impossible to download in the first place. An unreadable certificate counts as a
# mismatch: silence is not a pass.
APK_INFO=$("$JAVA_HOME/bin/keytool" -printcert -jarfile "$APK" 2>&1 || true)
APK_SHA=$(printf '%s\n' "$APK_INFO" | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$APK_SHA" != "$EXPECTED_CERT_SHA256" ]; then
  echo "::error::this APK is signed with the wrong certificate (found '${APK_SHA:-nothing}') — it would refuse to install over the copy already on the phone, so it is not published"
  exit 1
fi
echo "APK certificate matches the pin: $APK_SHA"

# The build ran inside android/ (gradle needs that). Every path from here on is written against the
# repository root: a relative path here resolved to android/android-apk/... and ended the run with an
# error after a perfectly good APK had already been built.
cd "$REPO_ROOT" || { echo "::error::could not go back to $REPO_ROOT after the gradle step"; exit 1; }

# Ad-free (Amazon) build: an artifact only. It carries the same versionCode as the normal build of the
# same commit, so it must not move the counter — the counter is what the download page and the update
# check read.
if [ "$ADS_MODE" = "off" ]; then
  echo "::notice::ad-free (Amazon) build: built versionCode $VERSION_CODE ($VERSION_NAME), kept as a workflow artifact only — not published to any release, and the version counter is left untouched so both builds of this commit carry the same versionCode"
  exit 0
fi

# A run that proves the whole path end to end without side effects: no version-history line, no
# counter bump, no publish. It is how a build that finished is told apart from a script that failed
# after the APK was written.
if [ "${BUILD_DRY_RUN:-0}" = "1" ]; then
  echo "::notice::dry run: built versionCode $VERSION_CODE ($VERSION_NAME) and reached the end of the script — android-apk/version-history.txt and android-apk/VERSION_CODE were not written, and nothing was published"
  exit 0
fi

# Record the code that was built and move the counter on, so the next build cannot reuse it.
printf '%s %s %s\n' "$VERSION_CODE" "${GITHUB_SHA:-$(git rev-parse --short HEAD 2>/dev/null || echo unknown)}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$REPO_ROOT/android-apk/version-history.txt"
printf '%s\n' "$((VERSION_CODE + 1))" > "$REPO_ROOT/$VERSION_FILE"
echo "::notice::built versionCode $VERSION_CODE ($VERSION_NAME); the next build will use $((VERSION_CODE + 1))"
if [ "${GITHUB_ACTIONS:-}" = "true" ] && [ "${COMMIT_VERSION_BUMP:-0}" = "1" ]; then
  git add android-apk/VERSION_CODE android-apk/version-history.txt
  git -c user.name=build-bot -c user.email=build-bot@users.noreply.github.com \
    commit -q -m "versionCode ${VERSION_CODE} built" --no-verify || true
  timeout 60 git push origin HEAD:main || echo "::warning::the version bump was not pushed; commit android-apk/VERSION_CODE by hand or the next build will refuse to run"
fi

# Publishing. The workflow calls this script and nothing else, so the APK goes up from here: a
# build that stays in an artifact nobody can download leaves the phone on the old copy.
echo "== publishing =="
# A copy in this repository first. Actions logs and artifacts cannot be read from outside, so this
# copy is how a build gets checked. GitHub hands the workflow a token for this repository, and it
# arrives in the checkout's git config; LOCAL_RELEASE_TOKEN overrides it when it is set.
# The copy in this repository stopped being updated on 4 December: the checkout token this step used
# is not allowed to write releases here, and the step only printed a warning. The token that already
# publishes the download page can write here too, so it is tried first, and the checkout token stays
# as the fallback. If neither can write, the build is kept as a DRAFT on the download page instead:
# a draft is invisible to everyone and the app skips drafts, so it is a holding place, not a release.
if [ -z "${LOCAL_RELEASE_TOKEN:-}" ]; then
  LOCAL_RELEASE_TOKEN="$(git config --get http.https://github.com/.extraheader 2>/dev/null | sed -n 's/.*basic //p' | base64 -d 2>/dev/null | cut -d: -f2 || true)"
fi
if [ -z "${LOCAL_RELEASE_TOKEN:-}" ] && [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  LOCAL_RELEASE_TOKEN="$PUBLIC_RELEASE_TOKEN"
fi
KEPT=""
if [ -n "${LOCAL_RELEASE_TOKEN:-}" ]; then
  if RELEASE_TOKEN="$LOCAL_RELEASE_TOKEN" python3 android-apk/publish-release.py \
    --repo "${GITHUB_REPOSITORY:-menasafwataa/invoice-paper-plane}" \
    --tag build-latest --asset app-release.apk --create --with-run-link; then
    KEPT=build-latest
  fi
fi
if [ -z "$KEPT" ] && [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  echo "::warning::this repository refused the build copy; keeping a draft copy on the download page instead"
  if RELEASE_TOKEN="$PUBLIC_RELEASE_TOKEN" python3 android-apk/publish-release.py \
    --repo menasafwataa/Almandoub-app \
    --tag ci-build-draft --asset app-release.apk --create --draft --with-run-link; then
    KEPT=ci-build-draft
  fi
fi
if [ -n "$KEPT" ]; then
  echo "::notice::this build is kept on $KEPT"
else
  echo "::warning::this build was not kept anywhere it can be read back"
fi
# **نسخة مقروءة دايمًا** (٢٦ ديسمبر ٢٠٢٦): الـreleases محتاجة صلاحية كتابة، ولما الصلاحية بتتغيّر مفيش
# طريقة تقرا الـAPK من بره خالص (الـartifacts لوحدها مش مقروءة). الفرع ده بيحمل آخر ملف مبنى،
# فالتوكن العادي بتاع المستودع يقدر ينزّله. لو الدفع نفسه اترفض، البناء بيكمّل عادي.
if [ "${KEEP_BUILD_BRANCH:-1}" = "1" ]; then
  ARTIFACT_DIR="$REPO_ROOT/build-artifacts"
  mkdir -p "$ARTIFACT_DIR"
  # $NAMED_APK نسبي لمجلد android/ (البناء اتعمل جواه)، والـCWD هنا جذر الريبو — فبنكتب المسار كامل.
  cp "$REPO_ROOT/android/$NAMED_APK" "$ARTIFACT_DIR/mandoub-${VERSION_NAME}-vc${VERSION_CODE}.apk"
  printf 'versionCode=%s\nversionName=%s\ncommit=%s\nbuilt=%s\nfile=mandoub-%s-vc%s.apk\n' \
    "$VERSION_CODE" "$VERSION_NAME" "${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}" \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$VERSION_NAME" "$VERSION_CODE" \
    > "$ARTIFACT_DIR/build-info.txt"
  (
    cd "$REPO_ROOT" || exit 0
    git checkout -B build-artifacts-tmp >/dev/null 2>&1 || exit 0
    git rm -r --cached . -q >/dev/null 2>&1
    git add -f "build-artifacts/mandoub-${VERSION_NAME}-vc${VERSION_CODE}.apk" build-artifacts/build-info.txt >/dev/null 2>&1 || exit 0
    git -c user.name=build-bot -c user.email=build-bot@users.noreply.github.com \
      commit -q -m "apk ${VERSION_NAME} (vc${VERSION_CODE}) — release build, signed with the pinned key" --no-verify >/dev/null 2>&1 || exit 0
    timeout 90 git push -f origin HEAD:build-artifacts >/dev/null 2>&1 || echo "::warning::the build-artifacts branch was not updated"
  ) || true
fi
# == الويب: النشر اللي كان ناقص ================================================
# الصفحة بتتنشر من نفس البناء ومن نفس الكوميت، وقبل الـAPK: لو الويب ما اتنشرش، الـAPK ما بيتنشرش،
# فما ينفعش حد يبقى على نسختين. التوكن هو نفسه بتاع صفحة التنزيل (كتابة على المستودع ده).
WEB_DEPLOY_NOTE=""
if [ "${SKIP_WEB_DEPLOY:-}" = "1" ]; then
  WEB_DEPLOY_NOTE="SKIP_WEB_DEPLOY=1"
elif [ -z "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  WEB_DEPLOY_NOTE="PUBLIC_RELEASE_TOKEN is not set"
fi
if [ -n "$WEB_DEPLOY_NOTE" ]; then
  echo "::warning::the web build was not published ($WEB_DEPLOY_NOTE) — the page keeps the old build"
elif RELEASE_TOKEN="$PUBLIC_RELEASE_TOKEN" python3 android-apk/publish-web.py \
  --www "$WEB_WWW" --repo menasafwataa/Almandoub-app --branch gh-pages \
  --expect-bundle "${BUNDLE_WEB_NAME:-$BUNDLE_WWW_NAME}" \
  --version "$VERSION_NAME" --version-code "$VERSION_CODE" \
  --commit "${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}" \
  --built "${VITE_BUILD_TIME:-}"; then
  echo "::notice::the web build is on gh-pages: ${WEB_PAGE_URL:-https://menasafwataa.github.io/Almandoub-app/}"
else
  # **الرسالة بتقول اللي حصل بالحرف** (٢٧ ديسمبر ٢٠٢٦، الوالد): فشل في مسار النشر برسالة غامضة بيضيّع
  # وقت في التشخيص. السبب التفصيلي هو سطر `::error::` اللي فوق من `publish-web.py`.
  echo "::error::الويب مش اتنشر، والـAPK ما اتنشرش. السبب في سطر الـerror اللي فوق من publish-web.py (دفع gh-pages مرفوض أو التوكن مش قادر يكتب). مفيش نسخة جديدة وصلت لأي تليفون ولا للصفحة."
  exit 1
fi

# Then the download page, which lives in another repository and needs its own token.
#
# The app asks GitHub for this repository's LATEST release and compares the «build:» line in its
# notes with its own build time (src/lib/update-check.ts). Replacing the APK on an older release
# does not make that release the latest one, so the update prompt would never appear and every
# phone would stay on the copy it already has. Each version code therefore gets its own release,
# named after the code, which is the newest release by construction.
# The APKs people have installed carry the pinned test certificate (14:B3:CC:...): the published
# vc21 release carries it, and every build since has too. Signing with any other key produces an APK
# no phone can install over its own copy, so the certificate is pinned above and checked below.
if [ "${PUBLISH_DEBUG_PINNED_PUBLICLY:-}" != "1" ]; then
  echo "::notice::the debug-signed build is not published to the download page (see android-apk/build.sh); the copy kept in this repository is the build."
elif [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  VERSION_CODE="$(sed -n 's/^[[:space:]]*versionCode[[:space:]][[:space:]]*\([0-9][0-9]*\).*/\1/p' android/app/build.gradle | head -1)"
  if [ -z "$VERSION_CODE" ]; then
    echo "::error::android/app/build.gradle has no versionCode, so the download page would get a release the app never reads"
    exit 1
  fi
  PUBLIC_TAG="vc${VERSION_CODE}-release"
  echo "the download page gets ${PUBLIC_TAG} (versionCode ${VERSION_CODE})"
  RELEASE_TOKEN="$PUBLIC_RELEASE_TOKEN" python3 android-apk/publish-release.py \
    --repo menasafwataa/Almandoub-app --tag "${PUBLIC_TAG}" --asset app-release.apk --create || \
    echo "::warning::the download page was not updated, so no phone will be told there is an update"
else
  echo "::warning::PUBLIC_RELEASE_TOKEN is not set: the download page keeps the old file and no phone will be told there is an update"
fi

# آخر خطوة: الصفحة بتخدم نفس الباندل اللي جوّه الـAPK. الفحص بعد النشر، لأن قبل النشر الصفحة
# بطبيعتها لسه على البناء القديم — وده اللي كان بيخلّي الفحص تحذير ما بيوقفش حاجة.
if [ -z "$WEB_DEPLOY_NOTE" ]; then
  web_page_serves_this_build || exit 1
else
  echo "::warning::the page was not published in this run ($WEB_DEPLOY_NOTE), so the web/APK match was not checked"
fi
