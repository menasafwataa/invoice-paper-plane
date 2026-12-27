#!/usr/bin/env bash
# **تست قاعدة مسار الصفحة: من غير نت ومن غير بناء** (٢٧ ديسمبر ٢٠٢٦).
#
# الدالة بتتاخد من `android-apk/web-base-check.sh` بالحرف، والصفحات بتتولّد هنا: مسار تحت
# `/Almandoub-app/` (لازم يعدّي)، مسار من جذر الدومين (لازم يقف — ده اللي عمل صفحة بيضا)،
# صفحة فاضية، وصفحة مفيهاش باندل خالص.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
say() { printf '%s\n' "$*"; }
check() { if [ "$1" = "1" ]; then say "  ok   $2"; else say "  FAIL $2"; FAIL=1; fi; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=/dev/null
. "$REPO/android-apk/web-base-check.sh"
if ! declare -F web_base_is_under_app_path >/dev/null; then
  say "  FAIL web_base_is_under_app_path was not found in android-apk/web-base-check.sh"
  exit 1
fi

page() { printf '%s' "$1" > "$WORK/page.html"; printf '%s' "$WORK/page.html"; }

run_case() {
  local name="$1" html="$2" want="$3" file
  file=$(page "$html")
  out=$(web_base_is_under_app_path "$file" 2>&1)
  local status=$?
  check "$([ "$status" = "$want" ] && echo 1 || echo 0)" "$name (exit $status, expected $want)"
  printf '%s\n' "$out" | sed 's/^/       /'
}

run_case "كل المسارات تحت /Almandoub-app/ ⇒ يعدّي" \
  '<!DOCTYPE html><html><head><link rel="stylesheet" href="/Almandoub-app/assets/styles-x.css"/><link rel="modulepreload" href="/Almandoub-app/assets/index-NEW.js"/><script type="module" src="/Almandoub-app/assets/index-NEW.js"></script></head><body><div id="root"></div></body></html>' 0

run_case "مسار من جذر الدومين ⇒ يقف (دي الصفحة البيضا)" \
  '<!DOCTYPE html><html><head><link rel="modulepreload" href="/assets/index-OLD.js"/><script type="module" src="/assets/index-OLD.js"></script></head><body><div id="root"></div></body></html>' 1

run_case "مسار واحد غلط بين مسارات صح ⇒ يقف" \
  '<!DOCTYPE html><html><head><link rel="stylesheet" href="/Almandoub-app/assets/styles-x.css"/><script type="module" src="/assets/index-OLD.js"></script></head></html>' 1

run_case "صفحة من غير باندل تحت المسار الصح ⇒ يقف" \
  '<!DOCTYPE html><html><head><link rel="stylesheet" href="/Almandoub-app/assets/styles-x.css"/></head></html>' 1

run_case "صفحة فاضية ⇒ يقف" '' 1

if [ "$FAIL" = "0" ]; then say "web base check: all cases passed"; else say "web base check: FAILED"; fi
exit "$FAIL"
