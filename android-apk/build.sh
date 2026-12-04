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
# When this copy was made: the update check compares it with the publish time of the newest
# GitHub Release, so publishing the Release is the whole release act.
export VITE_BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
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

# One signing key for every build. Android refuses to install a build signed with a different key
# over the old one ("حزمة التثبيت تتعارض مع حزمة حالية"), and a fresh key each run is exactly what
# the Gradle debug signing does: it generates ~/.android/debug.keystore on the runner the first
# time it is used. Putting our own file there makes every run sign with the same certificate, so a
# new APK installs straight over the old one and the device keeps its data.
#
# This is a TEST key, committed on purpose: it only signs debug builds. A Play release must use a
# separate upload key that never lives in this repository.
echo "== one signing key for every build =="
KEYSTORE="android-apk/debug.keystore.b64"
test -f "$KEYSTORE" || { echo "missing $KEYSTORE"; exit 1; }
mkdir -p "$HOME/.android"
base64 -d "$KEYSTORE" > "$HOME/.android/debug.keystore"
chmod 600 "$HOME/.android/debug.keystore"
# Fail here, with a plain message, if the committed key cannot be read: the alternative is a
# Gradle error far away from its cause.
if ! "$JAVA_HOME/bin/keytool" -list -keystore "$HOME/.android/debug.keystore" -storepass android -alias androiddebugkey >/dev/null 2>&1; then
  echo "the committed signing key cannot be read (alias androiddebugkey, storepass android)"
  exit 1
fi
"$JAVA_HOME/bin/keytool" -list -v -keystore "$HOME/.android/debug.keystore" -storepass android -alias androiddebugkey 2>/dev/null | grep -E "Alias name|SHA256:" || true

echo "== building the APK =="
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon

ls -l app/build/outputs/apk/debug/

# Print the certificate the APK actually carries, so two runs can be compared in the log without a
# phone: the line has to read the same SHA-256 fingerprint every time.
# Printing the certificate is a convenience, not part of the build: nothing in this block may fail
# the run. set -e is off until it is done, because a missing apksigner or a grep that found nothing
# ended the whole step after a perfectly good APK had already been built.
set +e
APK=app/build/outputs/apk/debug/app-debug.apk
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
