#!/usr/bin/env bash
# توقيع نسخة أمازون عند مكان المفتاح.
# المفتاح ما بيتنقلش ولا يتكتب في الريبو ولا في رسالة: بيتقرأ من إصدار keystore-release-v1 وقت
# التوقيع، ويتشال بعد ما يخلص. المطلوب: APK غير موقّع من البناء، والمخرَج ملف موقّع بنفس شهادة
# الرفع التاريخية (CB:29:EE:45...) وجاهز للفحص النهائي.
set -euo pipefail
IN="${1:?usage: sign-amazon.sh <unsigned.apk> [out.apk]}"
OUT="${2:-${IN%.apk}-amazon-signed.apk}"
REPO_SLUG="${REPO_SLUG:-menasafwataa/invoice-paper-plane}"
TAG="keystore-release-v1"
ASSET="almandoub-keystore.zip"
EXPECT_CERT="CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92"
TOKEN="${RELEASE_KEY_TOKEN:-${GH_TOKEN:-}}"
test -n "$TOKEN" || { echo "::error::no token to read the $TAG release (set RELEASE_KEY_TOKEN)"; exit 1; }
test -f "$IN" || { echo "::error::no such APK: $IN"; exit 1; }

SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
find_tool() {
  local name="$1"
  if [ -n "$SDK" ]; then ls "$SDK"/build-tools/*/"$name" 2>/dev/null | sort -V | tail -1; fi
}
APKSIGNER="$(find_tool apksigner)"; ZIPALIGN="$(find_tool zipalign)"; AAPT2="$(find_tool aapt2)"
APKSIGNER="${APKSIGNER:-$(command -v apksigner || true)}"
test -n "$APKSIGNER" && [ -x "$APKSIGNER" ] || { echo "::error::apksigner not found: set ANDROID_SDK_ROOT to a build-tools install"; exit 1; }

MATERIAL=$(mktemp -d); chmod 700 "$MATERIAL"
wipe() { rm -rf "$MATERIAL"; }
trap wipe EXIT

echo "== reading the signing key from $TAG (not copied anywhere permanent) =="
ASSET_ID=$(curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$REPO_SLUG/releases/tags/$TAG" \
  | python3 -c 'import json,sys
want=sys.argv[1]
for a in json.load(sys.stdin).get("assets",[]):
    if a.get("name")==want: print(a["id"]); break' "$ASSET") || true
test -n "$ASSET_ID" || { echo "::error::$ASSET not found in $TAG"; exit 1; }
curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/octet-stream" \
  "https://api.github.com/repos/$REPO_SLUG/releases/assets/$ASSET_ID" -o "$MATERIAL/key.zip"
( cd "$MATERIAL" && unzip -o -q key.zip && rm -f key.zip )
KS=$(find "$MATERIAL" -name '*.jks' -o -name '*.keystore' | head -1)
CRED="$MATERIAL/credentials.txt"
ALIAS=$(sed -n 's/^[[:space:]]*Alias[[:space:]]*:[[:space:]]*//p' "$CRED" | head -1 | tr -d '\r')
STORE_PASS=$(sed -n 's/^[[:space:]]*Store password[[:space:]]*:[[:space:]]*//p' "$CRED" | head -1 | tr -d '\r')
KEY_PASS=$(sed -n 's/^[[:space:]]*Key password[[:space:]]*:[[:space:]]*//p' "$CRED" | head -1 | tr -d '\r')
rm -f "$CRED"
test -n "$KS" && test -n "$ALIAS" && test -n "$STORE_PASS" || { echo "::error::the key material in $TAG is incomplete"; exit 1; }
KEY_PASS="${KEY_PASS:-$STORE_PASS}"

KEYTOOL="${JAVA_HOME:+$JAVA_HOME/bin/keytool}"; KEYTOOL="${KEYTOOL:-keytool}"
KEY_SHA=$("$KEYTOOL" -list -v -keystore "$KS" -storepass "$STORE_PASS" -alias "$ALIAS" 2>/dev/null \
  | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ' \r')
if [ "$KEY_SHA" != "$EXPECT_CERT" ]; then
  echo "::error::the key in $TAG is not the upload certificate (found '${KEY_SHA:-nothing}') — nothing was signed"
  exit 1
fi
echo "key certificate matches the upload pin: $KEY_SHA"

# APK بنوع debug مرفوض في المتجر: الفحص قبل التوقيع، مش بعده.
if [ -n "${AAPT2:-}" ] && [ -x "$AAPT2" ]; then
  if "$AAPT2" dump xmltree --file AndroidManifest.xml "$IN" 2>/dev/null | grep -q 'debuggable.*true'; then
    echo "::error::this APK is debuggable (debuggable=true) — the store rejects it; not signing"; exit 1
  fi
  echo "not debuggable: ok"
else
  echo "::warning::aapt2 not found, so the debuggable flag was not checked"
fi

SIGN_IN="$IN"
if [ -n "${ZIPALIGN:-}" ] && [ -x "$ZIPALIGN" ]; then
  "$ZIPALIGN" -p -f 4 "$IN" "$MATERIAL/aligned.apk"
  SIGN_IN="$MATERIAL/aligned.apk"
  echo "zipalign: ok"
fi

export STORE_PASS KEY_PASS  # apksigner reads them through env: so they never appear in the process list
"$APKSIGNER" sign --ks "$KS" --ks-key-alias "$ALIAS" \
  --ks-pass "env:STORE_PASS" --key-pass "env:KEY_PASS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$OUT" "$SIGN_IN"
echo "== signed: $OUT =="
"$APKSIGNER" verify --print-certs "$OUT" | grep -E "Signer #1 certificate (DN|SHA-256)" || true
OUT_SHA=$("$APKSIGNER" verify --print-certs "$OUT" | sed -n 's/.*Signer #1 certificate SHA-256 digest: *//p' | head -1 | tr -d ' \r' | tr 'a-f' 'A-F')
# apksigner prints the digest without colons, so both sides are normalised to plain uppercase hex
EXPECT_UPPER=$(printf '%s' "$EXPECT_CERT" | tr -d ':' | tr 'a-f' 'A-F')
if [ "$OUT_SHA" != "$EXPECT_UPPER" ]; then
  echo "::error::the signed APK does not carry the upload certificate (found '${OUT_SHA:-nothing}')"; exit 1
fi
echo "signed APK carries the upload certificate: $OUT_SHA"
ls -l "$OUT"
