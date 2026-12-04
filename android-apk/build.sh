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

# Tools: Capacitor, plus Bun (the app's lockfile is Bun's, so npm cannot install the app).
echo "== tools ==" 
npm --prefix android-apk install --no-audit --no-fund
BUN="$PWD/android-apk/node_modules/.bin/bun"

# Build the web app as a static copy (APK_BUILD=1 switches on the single-page shell, see
# vite.config.ts) so the APK carries it and opens with no network.
echo "== building the web app =="
"$BUN" install
APK_BUILD=1 "$BUN" run build
test -f .output/public/_shell.html
rm -rf www && mkdir -p www
cp -r .output/public/. www/
mv www/_shell.html www/index.html
# The service worker is for the browser. In the APK the files are already local.
rm -f www/sw.js www/_headers

# Capacitor and TypeScript go where the CLI looks for them, next to the app's own packages.
mkdir -p node_modules
cp -rn android-apk/node_modules/. node_modules/ || true

echo "== wrapping it =="
npx --no-install cap add android
npx --no-install cap sync android

echo "== native print and share =="
JAVA_DIR=android/app/src/main/java/com/almandoub/app
cp android-apk/native/*.java "$JAVA_DIR/"

echo "== app icon and splash =="
cp -r android-apk/res/. android/app/src/main/res/

echo "== building the APK =="
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon

ls -l app/build/outputs/apk/debug/
