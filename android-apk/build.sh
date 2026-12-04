#!/usr/bin/env bash
# Everything the Android build does. The workflow in .github/workflows only calls this file, so a
# fix here needs no re-pasting on the phone.
set -euo pipefail

# Capacitor 7 builds with JDK 21. The runner has several; take 21 when it is there.
if [ -d /usr/lib/jvm ]; then
  for d in /usr/lib/jvm/*21* /usr/lib/jvm/*temurin*21*; do
    [ -d "$d" ] && export JAVA_HOME="$d" && break
  done
fi
if [ -n "${JAVA_HOME:-}" ]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
java -version || true

echo "== installing the app's dependencies =="
npm ci

echo "== wrapping the published site =="
npm i --no-save @capacitor/core @capacitor/android
npm i --no-save -D @capacitor/cli
# Capacitor wants a local folder to copy; the app loads the published site, so a placeholder is enough.
mkdir -p www
[ -f www/index.html ] || printf '<!doctype html><meta charset="utf-8"><title>المندوب</title>' > www/index.html
npx cap add android
npx cap sync android

echo "== app icon and splash =="
cp -r android-apk/res/. android/app/src/main/res/

echo "== building the APK =="
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon

ls -l app/build/outputs/apk/debug/
