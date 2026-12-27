#!/usr/bin/env bash
# **قاعدة مسار الصفحة: لازم تبقى تحت `/Almandoub-app/`** (٢٧ ديسمبر ٢٠٢٦).
#
# اللي حصل: بناء ١.٩.٣٩٨ طلع `index.html` بيطلب `/assets/index-*.js` — مسار مطلق من **جذر الدومين**.
# الصفحة بتتخدم من `menasafwataa.github.io/Almandoub-app/`، فالجذر بيرجع ٤٠٤ والصفحة بقت بيضا
# تمامًا لحد ما حد لاحظ. الـ`tsc` والبناء الاتنين عدّوا: الملف اتولد سليم الشكل، بس المسار غلط.
#
# الدالة دي بتتأكد إن **كل** مسار أصل في الصفحة تحت `/Almandoub-app/`، وإن فيه باندل تحت المسار ده
# أصلًا. بتتاخد من هنا بالحرف في `build.sh` (وقت البناء) وفي `android-apk/test-web-base.sh` (تست).
#
# الاستخدام: `web_base_is_under_app_path <path-to-index.html>` — بترجع ١ وبتطبع `::error::` لو غلط.

web_base_is_under_app_path() {
  local html="${1:-}" bad="" missing=""
  if [ -z "$html" ] || [ ! -s "$html" ]; then
    echo "::error::no index.html at '$html' — there is no page to check, so nothing is published"
    return 1
  fi
  # `tr -d '\0'` لأن الصفحة فيها محتوى عربي/ثنائي بيعمل grep يعتبرها binary ويسكت.
  bad=$(tr -d '\0' < "$html" | grep -oE '(src|href)="/[^"]*"' | grep -v '="/Almandoub-app/' | head -5 || true)
  if [ -n "$bad" ]; then
    echo "::error::the page points at root-absolute paths outside /Almandoub-app/, so the site opens blank (404 on every asset):"
    printf '%s\n' "$bad"
    return 1
  fi
  missing=$(tr -d '\0' < "$html" | grep -c '"/Almandoub-app/assets/index-[A-Za-z0-9_-]*\.js"' || true)
  if [ "${missing:-0}" = "0" ]; then
    echo "::error::the page has no \"/Almandoub-app/assets/index-*.js\" bundle in it, so the base was not applied to this build (or there is no bundle at all)"
    return 1
  fi
  echo "web base: every asset path in $(basename "$html") is under /Almandoub-app/"
  return 0
}
