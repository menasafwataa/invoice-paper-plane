#!/usr/bin/env bash
# Is the APK the updater serves the one built for it?
#
# The app reads the newest release on the download page, downloads its app-release.apk and hands it
# to Android. Android refuses a copy signed with a key other than the installed app's, so a
# debug-signed APK published under that name reaches every phone as a notice that cannot install:
# the phone says «التحديث ما اتركبش», the build looks published, and nobody finds out until a rep
# tries to update. This checks the certificate of the file that is actually being served.
#
# exit 0  the served app-release.apk carries the expected certificate
# exit 2  the release has no app-release.apk at all, so nothing is served
# exit 1  the file is there and the certificate is wrong, or it cannot be read
#
# Usage: verify-release-asset.sh [--repo OWNER/REPO] [--tag TAG] [--asset NAME] [--expect-cert SHA256]
set -uo pipefail

REPO="menasafwataa/Almandoub-app"
TAG=""
ASSET="app-release.apk"
# The key the Amazon build is signed with. An APK carrying this installs over every copy that came
# from the store or from the download page before the workflow switched to its own debug key.
EXPECTED_CERT="CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92"

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="$2"; shift 2 ;;
    --tag) TAG="$2"; shift 2 ;;
    --asset) ASSET="$2"; shift 2 ;;
    --expect-cert) EXPECTED_CERT="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done
if [ -z "$TAG" ]; then
  echo "verify-release-asset.sh needs --tag" >&2
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
URL="https://github.com/${REPO}/releases/download/${TAG}/${ASSET}"

# Anonymous on purpose: this is the same request a phone makes, and a check that needs a token does
# not prove the download page works.
HTTP="$(curl -sL -o "$WORK/served.apk" -w '%{http_code}' "$URL" || echo 000)"
if [ "$HTTP" = "404" ]; then
  echo "${TAG} carries no ${ASSET}: nothing is served from this release"
  exit 2
fi
if [ "$HTTP" != "200" ]; then
  echo "cannot read ${URL} (http ${HTTP})"
  exit 1
fi

if ! unzip -o -q "$WORK/served.apk" 'META-INF/*' -d "$WORK/out" 2>/dev/null; then
  echo "${TAG}/${ASSET} is not a readable APK"
  exit 1
fi
CERT_FILE="$(find "$WORK/out" -type f \( -name '*.RSA' -o -name '*.DSA' -o -name '*.EC' \) | head -1)"
if [ -z "$CERT_FILE" ]; then
  echo "${TAG}/${ASSET} carries no signing certificate"
  exit 1
fi
FOUND="$(openssl pkcs7 -inform DER -in "$CERT_FILE" -print_certs 2>/dev/null \
  | openssl x509 -noout -fingerprint -sha256 2>/dev/null \
  | sed -n 's/^.*=//p' | head -1 | tr -d ' \r')"
if [ -z "$FOUND" ]; then
  echo "cannot read the certificate of ${TAG}/${ASSET}"
  exit 1
fi

SIZE="$(wc -c < "$WORK/served.apk" | tr -d ' ')"
if [ "$(printf '%s' "$FOUND" | tr 'a-f' 'A-F')" = "$(printf '%s' "$EXPECTED_CERT" | tr 'a-f' 'A-F')" ]; then
  echo "${TAG}/${ASSET} (${SIZE} bytes) is signed with the release key: ${FOUND}"
  exit 0
fi

echo "${TAG}/${ASSET} (${SIZE} bytes) is signed with ${FOUND}"
echo "expected the release key ${EXPECTED_CERT}"
exit 1
