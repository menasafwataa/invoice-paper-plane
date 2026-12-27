#!/usr/bin/env bash
# **فحص تطابق الويب مع الـAPK: تجربة من غير نت ومن غير بناء** (٢٧ ديسمبر ٢٠٢٦).
#
# الفحص ده هو اللي بيمنع نسختين على نفس الموقع، فلازم يتجرّب لوحده: الدالة بتتاخد من `build.sh`
# بالحرف (مش نسخة تانية)، والـ`curl` بيتبدّل بأداة وهمية بترجّع باندل معروف أو بتفشل.
#
# الحالات: نفس الباندل · باندل قديم (لازم يوقف) · نفس الحالة مع REQUIRE_WEB_MATCH=0 (تحذير بس) ·
# الصفحة مش مقروءة (تحذير، مش وقف) · SKIP_WEB_VERSION_CHECK=1 (مفيش فحص خالص).
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0
say() { printf '%s\n' "$*"; }
check() { if [ "$1" = "1" ]; then say "  ok   $2"; else say "  FAIL $2"; FAIL=1; fi; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# الدالة من السكربت نفسه، بين أول سطر بيعرّفها وآخر `}` بتاعها.
awk '/^web_page_serves_this_build\(\) \{/{on=1} on{print} on && /^\}$/{exit}' "$REPO/android-apk/build.sh" > "$WORK/check.sh"
if [ ! -s "$WORK/check.sh" ]; then
  say "  FAIL web_page_serves_this_build was not found in android-apk/build.sh"
  exit 1
fi
# shellcheck disable=SC1091
. "$WORK/check.sh"

# curl وهمي: بيمسك ملف فيه اسم الباندل اللي الصفحة بتخدمه، أو بيفشل.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/curl" <<'CURL'
#!/usr/bin/env bash
[ -f "$FAKE_PAGE" ] || exit 22
printf '<script src="/assets/%s"></script>\n' "$(cat "$FAKE_PAGE")"
CURL
chmod +x "$WORK/bin/curl"
PATH="$WORK/bin:$PATH"
export WEB_MATCH_TRIES=1 WEB_MATCH_WAIT=0
export BUNDLE_WWW_NAME="index-NEW.js"

run_case() {
  local name="$1" page="$2" want_status="$3" env_line="$4"
  if [ -n "$page" ]; then printf '%s' "$page" > "$WORK/page"; export FAKE_PAGE="$WORK/page"; else rm -f "$WORK/page"; export FAKE_PAGE="$WORK/page"; fi
  # shellcheck disable=SC2086
  out=$(env $env_line bash -c '. "$1/check.sh"; web_page_serves_this_build' _ "$WORK" 2>&1)
  status=$?
  check "$([ "$status" = "$want_status" ] && echo 1 || echo 0)" "$name (exit $status, expected $want_status)"
  printf '%s\n' "$out" | sed 's/^/       /'
}

run_case "الصفحة بتخدم نفس الباندل" "index-NEW.js" 0 ""
run_case "الصفحة على بناء قديم ⇒ البناء بيقف" "index-OLD.js" 1 ""
run_case "بناء قديم مع REQUIRE_WEB_MATCH=0 ⇒ تحذير" "index-OLD.js" 0 "REQUIRE_WEB_MATCH=0"
run_case "الصفحة مش مقروءة ⇒ تحذير مش وقف" "" 0 ""
run_case "SKIP_WEB_VERSION_CHECK=1 ⇒ مفيش فحص" "index-OLD.js" 0 "SKIP_WEB_VERSION_CHECK=1"

if [ "$FAIL" = "0" ]; then say "web match check: all cases passed"; else say "web match check: FAILED"; fi
exit "$FAIL"
