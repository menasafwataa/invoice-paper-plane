#!/usr/bin/env bash
# Everything the Android build does. The workflow in .github/workflows only calls this file, so a fix
# here needs no re-pasting on the phone.
set -euo pipefail

# Everything below is written from the repository root; the build itself moves into android/.
REPO_ROOT="$PWD"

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

# One signing key for every build, and it is the app's release key.
#
# Android refuses to install a build signed with a different key over the old one, and a fresh key
# each run is exactly what Gradle's implicit debug signing does. Every APK this script publishes is
# therefore signed with the release keystore: the same certificate the versions already on the store
# carry, so an update installs over the old copy and the store accepts it as the same app.
#
# Amazon rejected version 1.6 on 8 Dec 2026 — "You uploaded an APK that was signed in debug mode" —
# because this script used to sign with the committed debug test key and only renamed the file
# app-release.apk. The name was never the signature.
#
# The keystore is not in this file and not in a secret: it is kept, with its passwords, in this
# repository's own release "keystore-release-v1" (asset almandoub-keystore.zip) and read at build
# time with the token the workflow already has for this repository. A workflow edit is not needed.
echo "== signing key: the release keystore =="
# The certificate every published APK must carry (CN=Almandoub, the key the store versions use).
EXPECTED_CERT_SHA256="CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92"
# The Android debug certificate. Anything carrying it is refused: it is what Amazon rejected.
DEBUG_CERT_SHA256="14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96"

# Actions logs and artifacts cannot be read from outside, so the token for this repository is the
# only way in; GitHub puts it in the checkout's git config. LOCAL_RELEASE_TOKEN overrides it.
KEYS_TOKEN="${LOCAL_RELEASE_TOKEN:-}"
if [ -z "$KEYS_TOKEN" ]; then
  KEYS_TOKEN="$(git config --get http.https://github.com/.extraheader 2>/dev/null | sed -n 's/.*basic //p' | base64 -d 2>/dev/null | cut -d: -f2 || true)"
fi
test -n "$KEYS_TOKEN" || { echo "::error::no token for this repository: the release keystore cannot be read, so no APK is published"; exit 1; }
export KEYS_TOKEN

KEYSTORE_DIR="${RUNNER_TEMP:-/tmp}/release-keystore"
rm -rf "$KEYSTORE_DIR"
mkdir -p "$KEYSTORE_DIR"
chmod 700 "$KEYSTORE_DIR"
python3 - "$KEYSTORE_DIR" <<'FETCHKS'
import json, os, sys, urllib.request

dest = sys.argv[1]
token = os.environ["KEYS_TOKEN"]
repo = os.environ.get("GITHUB_REPOSITORY", "menasafwataa/invoice-paper-plane")
api = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
hdr = {"Authorization": "Bearer " + token}


def get(url, accept="application/vnd.github+json"):
    req = urllib.request.Request(url, headers={**hdr, "Accept": accept})
    return urllib.request.urlopen(req, timeout=120)


release = json.load(get("%s/repos/%s/releases/tags/keystore-release-v1" % (api, repo)))
asset = next((a for a in release.get("assets", []) if a["name"] == "almandoub-keystore.zip"), None)
if asset is None:
    sys.exit("::error::release keystore-release-v1 has no almandoub-keystore.zip asset")
target = os.path.join(dest, "keystore.zip")
with get(asset["url"], "application/octet-stream") as r, open(target, "wb") as f:
    f.write(r.read())
print("release keystore fetched: %d bytes" % os.path.getsize(target))
FETCHKS

( cd "$KEYSTORE_DIR" && unzip -q -o keystore.zip && chmod 600 ./* )
RELEASE_KEYSTORE="$KEYSTORE_DIR/almandoub-release.jks"
CREDENTIALS="$KEYSTORE_DIR/credentials.txt"
test -f "$RELEASE_KEYSTORE" || { echo "::error::the keystore archive has no almandoub-release.jks"; exit 1; }
test -f "$CREDENTIALS" || { echo "::error::the keystore archive has no credentials.txt"; exit 1; }
export RELEASE_KEYSTORE_PATH="$RELEASE_KEYSTORE"
export RELEASE_KEY_ALIAS="$(sed -n 's/^Alias:[[:space:]]*//p' "$CREDENTIALS" | tr -d '\r' | head -1)"
export RELEASE_STORE_PASSWORD="$(sed -n 's/^Store password:[[:space:]]*//p' "$CREDENTIALS" | tr -d '\r' | head -1)"
export RELEASE_KEY_PASSWORD="$(sed -n 's/^Key password:[[:space:]]*//p' "$CREDENTIALS" | tr -d '\r' | head -1)"
if [ -z "$RELEASE_KEY_ALIAS" ] || [ -z "$RELEASE_STORE_PASSWORD" ] || [ -z "$RELEASE_KEY_PASSWORD" ]; then
  echo "::error::credentials.txt is missing the alias or a password"
  exit 1
fi

# Read the certificate out of the keystore before anything is built: a wrong or unreadable key has to
# stop the run here, not after ten minutes of Gradle.
KEYSTORE_INFO=$("$JAVA_HOME/bin/keytool" -list -v -keystore "$RELEASE_KEYSTORE" -storepass "$RELEASE_STORE_PASSWORD" -alias "$RELEASE_KEY_ALIAS" 2>&1 || true)
KEYSTORE_SHA=$(printf '%s\n' "$KEYSTORE_INFO" | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$KEYSTORE_SHA" != "$EXPECTED_CERT_SHA256" ]; then
  echo "::error::the release keystore is not the pinned certificate (found '${KEYSTORE_SHA:-nothing}')"
  printf '%s\n' "$KEYSTORE_INFO" | head -20
  exit 1
fi
echo "release keystore certificate matches the pin: $KEYSTORE_SHA"

# Name the key inside the generated project. A second android { } block is enough: the debug build
# type picks up signingConfigs.debug by default, so nothing else in the template changes. The values
# come from the environment, so no password is ever written into a file in the checkout.
test -f android/app/build.gradle || { echo "android/app/build.gradle is missing after cap add"; exit 1; }
python3 - <<'GRADLE'
import re

path = "android/app/build.gradle"
s = open(path, encoding="utf-8").read()
# Drop a signing block an earlier run (or the committed file) left behind, so this is idempotent and
# there is never a second signingConfigs block.
s = re.sub(r"android \{\s*signingConfigs \{.*?\n\}\n", "", s, flags=re.S).rstrip() + "\n"
s += r"""
android {
    signingConfigs {
        debug {
            storeFile file(System.getenv("RELEASE_KEYSTORE_PATH"))
            storePassword System.getenv("RELEASE_STORE_PASSWORD")
            keyAlias System.getenv("RELEASE_KEY_ALIAS")
            keyPassword System.getenv("RELEASE_KEY_PASSWORD")
        }
    }
}
"""
open(path, "w", encoding="utf-8").write(s)
print("signing block written into android/app/build.gradle")
GRADLE
test "$(grep -c 'signingConfigs' android/app/build.gradle)" = "1" || { echo "::error::android/app/build.gradle has more than one signing block"; exit 1; }
grep -q 'RELEASE_KEYSTORE_PATH' android/app/build.gradle || { echo "::error::the signing block could not be written into android/app/build.gradle"; exit 1; }
echo "the build is set to sign with the release keystore"

echo "== building the APK =="
cd android
chmod +x gradlew
# Diagnostics only, and never allowed to fail the run: this prints the store, alias and certificate
# Gradle will sign with, so the log answers "which key?" on its own. The hard check is on the APK.
set +e
./gradlew :app:signingReport --no-daemon 2>&1 | grep -A 9 "Variant: debug" | head -14
set -e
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

# The hard check. Printing the certificate lets a person compare two logs; this makes a build with
# the wrong key impossible to download in the first place. An unreadable certificate counts as a
# mismatch: silence is not a pass.
APK_INFO=$("$JAVA_HOME/bin/keytool" -printcert -jarfile "$APK" 2>&1 || true)
APK_SHA=$(printf '%s\n' "$APK_INFO" | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$APK_SHA" = "$DEBUG_CERT_SHA256" ]; then
  echo "::error::this APK is signed with the Android debug certificate — Amazon rejects that, so it is not published"
  exit 1
fi
if [ "$APK_SHA" != "$EXPECTED_CERT_SHA256" ]; then
  echo "::error::this APK is signed with the wrong certificate (found '${APK_SHA:-nothing}') — it would refuse to install over the copy already on the phone, so it is not published"
  exit 1
fi
echo "APK certificate matches the release pin: $APK_SHA"

# Publishing. The workflow calls this script and nothing else, so the APK goes up from here: a
# build that stays in an artifact nobody can download leaves the phone on the old copy.
echo "== publishing =="
cd "$REPO_ROOT"
# A copy in this repository first. Actions logs and artifacts cannot be read from outside, so this
# copy is how a build gets checked. GitHub hands the workflow a token for this repository, and it
# arrives in the checkout's git config; LOCAL_RELEASE_TOKEN overrides it when it is set.
# The copy in this repository stopped being updated on 4 December: the checkout token this step used
# is not allowed to write releases here, and the step only printed a warning. The token that already
# publishes the download page can write here too, so it is tried first, and the checkout token stays
# as the fallback. If neither can write, the build is kept as a DRAFT on the download page instead:
# a draft is invisible to everyone and the app skips drafts, so it is a holding place, not a release.
if [ -n "${PUBLIC_RELEASE_TOKEN:-}" ]; then
  LOCAL_RELEASE_TOKEN="$PUBLIC_RELEASE_TOKEN"
elif [ -z "${LOCAL_RELEASE_TOKEN:-}" ]; then
  LOCAL_RELEASE_TOKEN="$(git config --get http.https://github.com/.extraheader 2>/dev/null | sed -n 's/.*basic //p' | base64 -d 2>/dev/null | cut -d: -f2 || true)"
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
# Then the download page, which lives in another repository and needs its own token.
#
# The app asks GitHub for this repository's LATEST release and compares the «build:» line in its
# notes with its own build time (src/lib/update-check.ts). Replacing the APK on an older release
# does not make that release the latest one, so the update prompt would never appear and every
# phone would stay on the copy it already has. Each version code therefore gets its own release,
# named after the code, which is the newest release by construction.
# This build is signed with the pinned debug certificate (14:B3:CC:...), while the APKs people have
# installed are signed with the release certificate (CB:29:EE:...). Android refuses to install one over
# the other, and this release would be the newest, so it is NOT published here any more. The signed APK
# goes up by hand, after the certificate check. Set PUBLISH_DEBUG_PINNED_PUBLICLY=1 to publish anyway.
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
