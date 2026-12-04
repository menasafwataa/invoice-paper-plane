# بناء ملف APK للتطبيق

التطبيق على أندرويد هو نفس الموقع المنشور داخل غلاف نيتف (Capacitor)، فالتعديلات اللي بتتنشر على Lovable بتوصل للتليفون من غير ما تبني APK جديد.

- اسم الباكيدج: `com.almandoub.app` (مش بيتغير بعد أول رفع على Google Play)
- الملف اللي بيتبني: `app-debug.apk` — موقّع بمفتاح الـdebug، بيتثبت على أي تليفون مباشرة، ومينفعش يترفع على Google Play (لازم نسخة release موقّعة بمفتاحك).
- الملف اللي في الفولدر ده (`build-apk.yml`) هو اللي بيتحط في `.github/workflows/build-apk.yml`. التوكن بتاع التعديلات مش مسموح له يكتب في `.github/workflows`، فالمستخدم بيلصقه من المتصفح.

## الخطوات من الموبايل

1. افتح `github.com/menasafwataa/invoice-paper-plane` في كروم على التليفون.
2. دوس **Add file** ← **Create new file**.
3. في خانة الاسم اكتب بالظبط:

   ```
   .github/workflows/build-apk.yml
   ```

4. في الخانة الكبيرة الصق محتوى `android-apk/build-apk.yml` كله.
5. انزل تحت ← **Commit changes** ← **Commit changes** (على `main` مباشرة).
6. افتح تاب **Actions** ← اختار **Build Android APK** من الشمال ← **Run workflow** ← **Run workflow** (الزرار الأخضر).
7. استنى ٥–١٠ دقايق، وافتح الـrun اللي ظهر (دائرة صفراء بتتحول لعلامة خضراء).
8. انزل لآخر الصفحة عند **Artifacts** ← دوس **almandoub-apk** — هينزل ملف zip.
9. فك الـzip، ودوس على `app-debug.apk` ← **تثبيت**. لو ظهر تحذير «تثبيت من مصدر غير معروف» اسمح به للتطبيق اللي بتثبت منه (كروم أو مدير الملفات).
