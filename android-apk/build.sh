#!/usr/bin/env bash
# Everything the Android build does. The workflow in .github/workflows only calls this file, so a fix
# here needs no re-pasting on the phone.
set -euo pipefail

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

# The app is a Bun project (bun.lock, no package-lock.json) and its dependency tree cannot be
# installed with npm, so `npm ci` fails here in a second. It does not need to be installed at all:
# the APK wraps the published site. We install Capacitor alone, from its own package.json, then put
# it where the CLI looks for the platform.
echo "== tools for the wrapper =="
npm --prefix android-apk install --no-audit --no-fund
[ -d node_modules ] || mv android-apk/node_modules node_modules

echo "== wrapping the published site =="
mkdir -p www
[ -f www/index.html ] || printf '<!doctype html><meta charset="utf-8"><title>المندوب</title>' > www/index.html
npx --no-install cap add android
npx --no-install cap sync android

echo "== app icon and splash =="
cp -r android-apk/res/. android/app/src/main/res/

echo "== building the APK =="
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon

ls -l app/build/outputs/apk/debug/
