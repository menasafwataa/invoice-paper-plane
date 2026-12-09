#!/usr/bin/env bash
# Everything the Android build does. The workflow in .github/workflows only calls this file, so a fix
# here needs no re-pasting on the phone.
set -euo pipefail

# Everything below is written from the repository root; the build itself moves into android/.
REPO_ROOT="$PWD"

# Which store this copy is for. The Gradle project carries two product flavors:
#   phone  (default) what the download page and the phone run today, with AdMob
#   amazon           the same app with no ad library at all, release-signed, for Amazon Appstore
# AMAZON_BUILD=1 picks the amazon flavor and leaves every other step of the phone build untouched.
AMAZON="${AMAZON_BUILD:-0}"
if [ "$AMAZON" = "1" ]; then
  echo "== amazon build: no ad library, release-signed =="
fi

# A failed build has to explain itself somewhere it can be read back: Actions logs are not readable
# from outside the run, so the tail of this one is pushed to the build-log branch when it fails.
exec > >(tee -a /tmp/build.log) 2>&1
save_log() {
  status=$?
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
BUN="$PWD/android-apk/node_modules/.bin/bun"

# Build the web app as a static copy (APK_BUILD=1 switches on the single-page shell, see
# vite.config.ts) so the APK carries it and opens with no network.
echo "== building the web app =="
"$BUN" install
# When this copy was made, and from which commit. Both are compiled into the bundle, so the app can
# say which build it is (الإعدادات ← الدعم ← عن البرنامج) and can compare itself with the build the
# download page offers. The same two values go to build-stamp.txt for the publishing step.
export VITE_BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export VITE_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo "")"
printf 'time=%s\ncommit=%s\n' "$VITE_BUILD_TIME" "$VITE_COMMIT" > build-stamp.txt
echo "build stamp: $VITE_BUILD_TIME $VITE_COMMIT"
# The amazon copy of the web app must not even ask for an ad: VITE_AMAZON_BUILD is read once in
# src/lib/ads.ts and folded in at build time.
if [ "$AMAZON" = "1" ]; then export VITE_AMAZON_BUILD=1; fi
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

echo "== ads =="
# Ads are the phone flavor. Its ad ids live in android/app/src/phone/java/com/almandoub/app/AdMobIds.java
# and nowhere else, and the merged manifest has to carry the app id too, so it is read from that file
# rather than typed a second time: two copies of an id is how a build ends up serving the wrong account.
# The amazon flavor carries no ad dependency, no ad plugin source and no ad id, so there is nothing to
# patch there; the checks below prove it stayed that way.
if [ "$AMAZON" = "1" ]; then
  echo "amazon build: no ad dependency, no ad plugin source, no ad id in the manifest"
else
  ADS_IDS=android/app/src/phone/java/com/almandoub/app/AdMobIds.java
  ADS_APP_ID=$(sed -n 's/.*static final String APP_ID = "\([^"]*\)".*/\1/p' "$ADS_IDS" | head -1)
  test -n "$ADS_APP_ID" || { echo "$ADS_IDS has no APP_ID"; exit 1; }
  python3 - "$ADS_APP_ID" <<'ADS'
import sys

app_id = sys.argv[1]
manifest = "android/app/src/phone/AndroidManifest.xml"
x = open(manifest, encoding="utf-8").read()
if app_id not in x:
    meta = '        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="%s"/>\n' % app_id
    x = x.replace("</application>", meta + "    </application>", 1)
    open(manifest, "w", encoding="utf-8").write(x)
print("ads: app id in the phone manifest: %s" % app_id)
ADS
  grep -q "phoneImplementation 'com.google.android.gms:play-services-ads" android/app/build.gradle || { echo "the ads sdk is not in the phone flavor's dependencies"; exit 1; }
  grep -q "com.google.android.gms.ads.APPLICATION_ID" android/app/src/phone/AndroidManifest.xml || { echo "the ads app id was not added to the phone manifest"; exit 1; }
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
EXPECTED_CERT_SHA256="14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96"
# The release certificate Amazon holds for com.almandoub.app (CN=Almandoub). The amazon build must
# carry it, or Amazon would take the APK as a different app and a phone could not install it over the
# copy already there.
EXPECTED_RELEASE_CERT_SHA256="CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92"
KEYSTORE="android-apk/debug.keystore.b64"
test -f "$KEYSTORE" || { echo "missing $KEYSTORE"; exit 1; }
# The key is decoded inside the project and named to Gradle outright. Run #17 showed why it cannot
# be left to Gradle's implicit debug keystore: the Capacitor template ships no signingConfigs block,
# so Gradle signed with a key it generated on the runner and the APK carried 20:37:BE… instead of
# the pin. The guard caught it; this makes the key explicit instead of assumed.
PINNED_KEYSTORE="$REPO_ROOT/android-apk/debug.keystore"
base64 -d "$KEYSTORE" > "$PINNED_KEYSTORE"
chmod 600 "$PINNED_KEYSTORE"
export PINNED_KEYSTORE
mkdir -p "$HOME/.android"
cp "$PINNED_KEYSTORE" "$HOME/.android/debug.keystore"
chmod 600 "$HOME/.android/debug.keystore"
echo "user.home as Gradle sees it: $("$JAVA_HOME/bin/java" -XshowSettings:properties -version 2>&1 | sed -n 's/.*user.home = //p' | head -1)"
# Fail here, with a plain message, if the committed key cannot be read: the alternative is a
# Gradle error far away from its cause.
if ! "$JAVA_HOME/bin/keytool" -list -keystore "$PINNED_KEYSTORE" -storepass android -alias androiddebugkey >/dev/null 2>&1; then
  echo "the committed signing key cannot be read (alias androiddebugkey, storepass android)"
  exit 1
fi
"$JAVA_HOME/bin/keytool" -list -v -keystore "$PINNED_KEYSTORE" -storepass android -alias androiddebugkey 2>/dev/null | grep -E "Alias name|SHA256:" || true
# A pipeline that finds nothing must not end the run silently: the output is read first, then judged.
KEYSTORE_INFO=$("$JAVA_HOME/bin/keytool" -list -v -keystore "$PINNED_KEYSTORE" -storepass android -alias androiddebugkey 2>&1 || true)
KEYSTORE_SHA=$(printf '%s\n' "$KEYSTORE_INFO" | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$KEYSTORE_SHA" != "$EXPECTED_CERT_SHA256" ]; then
  echo "::error::the committed signing key is not the pinned certificate (found '${KEYSTORE_SHA:-nothing}')"
  printf '%s\n' "$KEYSTORE_INFO" | head -20
  exit 1
fi
echo "keystore certificate matches the pin: $KEYSTORE_SHA"

# Name the key inside the generated project too. A second android { } block is enough: the debug
# build type picks up signingConfigs.debug by default, so nothing else in the template changes.
test -f android/app/build.gradle || { echo "android/app/build.gradle is missing after cap add"; exit 1; }
if ! grep -q 'PINNED_KEYSTORE' android/app/build.gradle; then
  cat >> android/app/build.gradle <<'GRADLE'

// Added by android-apk/build.sh: sign with the key committed in this repository, never with a key
// generated on the build machine.
android {
    signingConfigs {
        debug {
            storeFile file(System.getenv("PINNED_KEYSTORE"))
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"
        }
    }
}
GRADLE
fi
grep -q 'PINNED_KEYSTORE' android/app/build.gradle || { echo "the signing block could not be written into android/app/build.gradle"; exit 1; }
echo "the debug build is set to sign with $PINNED_KEYSTORE"

# A previous amazon build in this same checkout left its release signing block in build.gradle (the
# block is appended, never committed). Strip it first: a phone build after an amazon build would
# otherwise look for a release key that is not in this environment and fail before Gradle starts.
python3 - <<'STRIP'
marker = "// Added by android-apk/build.sh for the amazon flavor only"
p = "android/app/build.gradle"
s = open(p, encoding="utf-8").read()
i = s.find(marker)
if i != -1:
    open(p, "w", encoding="utf-8").write(s[:i].rstrip() + "\n")
    print("removed a signing block left by an earlier amazon build")
STRIP

# The amazon build is not a debug build: it goes to a store, so it is signed with the release key that
# Amazon already holds for com.almandoub.app. The key and its passwords arrive in the environment and
# are never written into the repository.
if [ "$AMAZON" = "1" ]; then
  test -n "${RELEASE_KEYSTORE:-}" || { echo "RELEASE_KEYSTORE is not set: the amazon build must be signed with the release key"; exit 1; }
  for v in RELEASE_KEY_ALIAS RELEASE_STORE_PASSWORD RELEASE_KEY_PASSWORD; do
    test -n "${!v:-}" || { echo "$v is not set: the amazon build must be signed with the release key"; exit 1; }
  done
  test -f "$RELEASE_KEYSTORE" || { echo "RELEASE_KEYSTORE does not exist: $RELEASE_KEYSTORE"; exit 1; }
  cat >> android/app/build.gradle <<'GRADLE'

// Added by android-apk/build.sh for the amazon flavor only: sign the release build with the release
// key Amazon already holds, so the APK installs over the copy on the phone and Amazon takes it as an
// update. The key arrives in the environment and is never committed.
android {
    signingConfigs {
        release {
            storeFile file(System.getenv("RELEASE_KEYSTORE"))
            storePassword System.getenv("RELEASE_STORE_PASSWORD")
            keyAlias System.getenv("RELEASE_KEY_ALIAS")
            keyPassword System.getenv("RELEASE_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
        }
    }
}
GRADLE
  echo "the amazon release build is set to sign with $RELEASE_KEYSTORE"
fi

echo "== building the APK =="
cd android
chmod +x gradlew
if [ "$AMAZON" = "1" ]; then
  GRADLE_TASK=assembleAmazonRelease
  GRADLE_VARIANT=amazonRelease
  BUILT_APK=app/build/outputs/apk/amazon/release/app-amazon-release.apk
else
  GRADLE_TASK=assemblePhoneDebug
  GRADLE_VARIANT=phoneDebug
  BUILT_APK=app/build/outputs/apk/phone/debug/app-phone-debug.apk
fi
# Diagnostics only, and never allowed to fail the run: this prints the store, alias and certificate
# Gradle will sign with, so the log answers "which key?" on its own. The hard check is on the APK.
set +e
./gradlew :app:signingReport --no-daemon 2>&1 | grep -A 9 "Variant: $GRADLE_VARIANT" | head -14
set -e
./gradlew "$GRADLE_TASK" --no-daemon

ls -l "$BUILT_APK"
if [ "$AMAZON" = "1" ]; then
  APK="$BUILT_APK"
else
  # The workflow uploads app/build/outputs/apk/debug/app-debug.apk. A product flavor puts the phone
  # build under apk/phone/debug instead, so the file the workflow looks for is put back where it has
  # always been, and nothing about the phone build's path changes for Mena.
  mkdir -p app/build/outputs/apk/debug
  cp "$BUILT_APK" app/build/outputs/apk/debug/app-debug.apk
  APK=app/build/outputs/apk/debug/app-debug.apk
fi

# Print the certificate the APK actually carries, so two runs can be compared in the log without a
# phone: the line has to read the same SHA-256 fingerprint every time.
# Printing the certificate is a convenience, not part of the build: nothing in this block may fail
# the run. set -e is off until it is done, because a missing apksigner or a grep that found nothing
# ended the whole step after a perfectly good APK had already been built.
set +e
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
if [ "$AMAZON" = "1" ]; then
  EXPECTED_APK_CERT="$EXPECTED_RELEASE_CERT_SHA256"
else
  EXPECTED_APK_CERT="$EXPECTED_CERT_SHA256"
fi
if [ "$APK_SHA" != "$EXPECTED_APK_CERT" ]; then
  echo "::error::this APK is signed with the wrong certificate (found '${APK_SHA:-nothing}') — it would refuse to install over the copy already on the phone, so it is not published"
  exit 1
fi
echo "APK certificate matches the pin: $APK_SHA"

# The amazon build is a store upload, not a phone update: it must never touch the download page, whose
# latest release is what the in-app update prompt reads.
if [ "$AMAZON" = "1" ]; then
  echo "== amazon build done =="
  echo "$REPO_ROOT/android/$APK"
  echo "not published to the download page: this copy is the Amazon upload, and the phone's update prompt must keep pointing at the phone build."
  exit 0
fi

# Publishing. The workflow calls this script and nothing else, so the APK goes up from here: a
# build that stays in an artifact nobody can download leaves the phone on the old copy.
echo "== publishing =="
cd "$REPO_ROOT"
# A copy in this repository first. Actions logs and artifacts cannot be read from outside, so this
# copy is how a build gets checked. GitHub hands the workflow a token for this repository, and it
# arrives in the checkout's git config; LOCAL_RELEASE_TOKEN overrides it when it is set.
if [ -z "${LOCAL_RELEASE_TOKEN:-}" ]; then
  LOCAL_RELEASE_TOKEN="$(git config --get http.https://github.com/.extraheader 2>/dev/null | sed -n 's/.*basic //p' | base64 -d 2>/dev/null | cut -d: -f2 || true)"
fi
if [ -n "${LOCAL_RELEASE_TOKEN:-}" ]; then
  RELEASE_TOKEN="$LOCAL_RELEASE_TOKEN" python3 android-apk/publish-release.py \
    --repo "${GITHUB_REPOSITORY:-menasafwataa/invoice-paper-plane}" \
    --tag build-latest --asset app-release.apk --create --with-run-link || \
    echo "::warning::the build finished but its copy could not be kept in this repository"
else
  echo "::warning::no token was available: this build was not kept anywhere it can be read back"
fi
# Then the download page, which lives in another repository and needs its own token.
#
# The app asks GitHub for this repository's LATEST release and compares the «build:» line in its
# notes with its own build time (src/lib/update-check.ts). Replacing the APK on an older release
# does not make that release the latest one, so the update prompt would never appear and every
# phone would stay on the copy it already has. Each version code therefore gets its own release,
# named after the code, which is the newest release by construction.
if [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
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
