#!/usr/bin/env bash
# تجربة المسارين (العادية وأمازون) من البداية للنهاية في وضع جاف: مفيش نشر، ومفيش كتابة
# لسجل الإصدار ولا لعدّاد النسخ. كل أدوات البناء برّه (bun, gradle, cap, apksigner) مستبدلة
# بأدوات وهمية بتعمل الملفات اللي السكربت بيتوقعها، فالتجربة بتقيس السكربت نفسه.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
say() { printf '%s\n' "$*"; }
check() { if [ "$1" = "1" ]; then say "  ok   $2"; else say "  FAIL $2"; FAIL=1; fi; }

run_one() {
  local mode="$1" tree="$2" log="$3"
  rm -rf "$tree"; mkdir -p "$tree"
  # شجرة العمل نفسها (مش آخر كوميت): التجربة لازم تقيس السكربت اللي هنبعته
  ( cd "$REPO" && tar -c --exclude=.git --exclude=node_modules --exclude=.output --exclude=www . ) | tar x -C "$tree"
  local stubs="$tree/.stubs"
  mkdir -p "$stubs"
  # bun: بيعمل ملف الـshell اللي السكربت بيتأكد منه
  cat > "$stubs/bun" <<'BN'
#!/bin/bash
if [ "$1" = "run" ]; then mkdir -p .output/public; : > .output/public/_shell.html; fi
exit 0
BN
  printf '#!/bin/bash\nexit 0\n' > "$stubs/npm"
  printf '#!/bin/bash\nexit 0\n' > "$stubs/npx"
  printf '#!/bin/bash\nexit 0\n' > "$stubs/curl"
  # gradle وهمي: بيعمل APK حقيقي موقّع بنفس مفتاح المشروع، ففحص الشهادة في السكربت بيتنفّذ فعلاً
  cat > "$tree/android/gradlew" <<'GR'
#!/bin/bash
work="$(mktemp -d)"
echo mandoub > "$work/a.txt"
( cd "$work" && "$JAVA_HOME/bin/jar" cf app.apk a.txt ) || exit 1
"$JAVA_HOME/bin/jarsigner" -keystore "$PWD/../android-apk/debug.keystore" \
  -storepass "${PINNED_STORE_PASSWORD:-android}" -keypass "${PINNED_KEY_PASSWORD:-android}" \
  "$work/app.apk" "${PINNED_KEY_ALIAS:-androiddebugkey}" >/dev/null || exit 1
for a in "$@"; do case "$a" in
  assembleRelease) mkdir -p app/build/outputs/apk/release; cp "$work/app.apk" app/build/outputs/apk/release/app-release.apk ;;
  assembleDebug)   mkdir -p app/build/outputs/apk/debug;   cp "$work/app.apk" app/build/outputs/apk/debug/app-debug.apk ;;
esac; done
rm -rf "$work"
exit 0
GR
  chmod +x "$stubs/bun" "$stubs/npm" "$stubs/npx" "$stubs/curl" "$tree/android/gradlew"
  mkdir -p "$tree/android-apk/node_modules/.bin"
  cp "$stubs/bun" "$tree/android-apk/node_modules/.bin/bun"
  # نشر وهمي: بيسجّل إنه اتنادى (ماينفعش يتنادى في الوضع الجاف)
  printf '#!/bin/bash\ntouch "%s/published-marker"\nexit 0\n' "$tree" > "$tree/android-apk/publish-release.py"

  ( cd "$tree" && env -i HOME="$tree/.home" PATH="$stubs:/usr/local/bin:/usr/bin:/bin" \
      ADS="$mode" BUILD_DRY_RUN=1 USE_RELEASE_KEYSTORE=0 AMAZON_CERT_SHA256=14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96 bash android-apk/build.sh ) > "$log" 2>&1
  echo "EXIT=$?" > "$log.exit"
}

say "== تجربة المسارين في وضع جاف =="
for mode in on off; do
  tree="/tmp/dryrun-$mode"; log="/tmp/dryrun-$mode.log"
  run_one "$mode" "$tree" "$log"
  code=$(sed -n 's/^EXIT=//p' "$log.exit")
  say "المسار ADS=$mode: exit=$code"
  check "$([ "$code" = "0" ] && echo 1 || echo 0)" "السكربت خلص بنجاح (ADS=$mode)"
  check "$(grep -q 'reached the end of the script\|kept as a workflow artifact only' "$log" && echo 1 || echo 0)" "وصل لآخر السكربت (ADS=$mode)"
  check "$(cmp -s "$REPO/android-apk/VERSION_CODE" "$tree/android-apk/VERSION_CODE" && echo 1 || echo 0)" "عدّاد النسخ ما اتغيّرش (ADS=$mode)"
  check "$(cmp -s "$REPO/android-apk/version-history.txt" "$tree/android-apk/version-history.txt" && echo 1 || echo 0)" "سجل الإصدار ما اتغيّرش (ADS=$mode)"
  check "$([ -f "$tree/published-marker" ] && echo 0 || echo 1)" "ما فيش نشر (ADS=$mode)"
  check "$(grep -qi 'No such file or directory\|::error::' "$log" && echo 0 || echo 1)" "ما فيش خطأ في السجل (ADS=$mode)"
  if [ "$mode" = "off" ]; then
    check "$(grep -q 'release signingConfig: same key, release build type' "$log" && echo 1 || echo 0)" "نسخة أمازون اتبنت release"
    check "$(grep -q 'Amazon build: expected certificate' "$log" && echo 1 || echo 0)" "مسار أمازون بيستهدف شهادة الرفع التاريخية"
    check "$(grep -q 'USE_RELEASE_KEYSTORE=\"${USE_RELEASE_KEYSTORE:-1}\"' "$REPO/android-apk/build.sh" && echo 1 || echo 0)" "مسار أمازون بيروح على مفتاح الـrelease افتراضياً"
    check "$(grep -q 'app-release.apk' "$log" && echo 1 || echo 0)" "السكربت قرأ ملف release"
    check "$(grep -q 'debuggable' "$log" || echo 1)" "مسار أمازون ما مرّش على assembleDebug"
    check "$([ -f "$tree/android/app/src/main/java/com/almandoub/app/AdMobPlugin.java" ] && echo 0 || echo 1)" "ملفات الإعلانات اتشالت من المصادر"
    check "$([ -f "$tree/android/app/src/main/java/com/almandoub/app/AdMobIds.java" ] && echo 0 || echo 1)" "AdMobIds.java اتشال من المصادر"
    check "$(grep -q 'REQUEST_INSTALL_PACKAGES' "$tree/android/app/src/main/AndroidManifest.xml" && echo 0 || echo 1)" "إذن تثبيت التطبيقات اتشال من مانيفست نسخة المتجر"
  fi
  if [ "$mode" = "on" ]; then
    check "$(grep -q 'REQUEST_INSTALL_PACKAGES' "$tree/android/app/src/main/AndroidManifest.xml" && echo 1 || echo 0)" "النسخة العادية محتفظة بإذن التثبيت (مسار تحديثها زي ما هو)"
  fi
  say "  سجل: $log"
done
v1=$(sed -n 's/.*built versionCode \([0-9]*\) .*/\1/p' /tmp/dryrun-on.log | head -1)
v2=$(sed -n 's/.*built versionCode \([0-9]*\) .*/\1/p' /tmp/dryrun-off.log | head -1)
say "versionCode: العادية=$v1 أمازون=$v2"
check "$([ -n "$v1" ] && [ "$v1" = "$v2" ] && echo 1 || echo 0)" "النسختين طلعوا نفس versionCode من نفس الملفات"
say "النتيجة: $([ "$FAIL" = "0" ] && echo نجح || echo فشل)"
exit "$FAIL"
