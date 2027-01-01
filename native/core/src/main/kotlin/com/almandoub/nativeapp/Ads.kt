package com.almandoub.nativeapp

/**
 * **الإعلانات (AdMob) — المعرّفات والقرار في مكان واحد.**
 *
 * الملف ده **مش بيعرف أندرويد ولا بيكلم جوجل**: بيقول بس «إعلان على الشاشة دي، دلوقتي؟».
 * التنفيذ في `AdsBanner.kt` (بانر) و`AdsInterstitial.kt` (إعلان التخطي) جوّه التطبيق.
 *
 * **قرار مينا (١ يناير ٢٠٢٧):**
 * - **البانر: في كل النسخ** — المجانية **والمدفوعة**. التفعيل بيشيل إعلان التخطي، مش البانر.
 * - **إعلان التخطي: في المجانية بس**، وبعد **حفظ** مستند (فاتورة/صنف/عميل/مصروف/سند)، وبفاصل
 *   زمني بين إعلانين ([INTERSTITIAL_GAP_MS]) — مش بعد كل حفظة.
 *
 * القواعد التانية:
 * - **الشاشات الرئيسية بس** للبانر ([SHOW_ON]): أي شاشة جديدة = من غير إعلان لحد ما تتضاف بقرار.
 * - **ممنوع في شاشات الفواتير والكشوف والطباعة والتفعيل** ([NEVER_ON]) — نفس قاعدة النسخة
 *   القديمة (`src/lib/ads-config.ts`: `neverOn = ["/new-invoice", "/invoice/", "/statement/"]`).
 *
 * **المعرّفات الحقيقية بتتحط هنا.** القيم اللي تحت هي **معرّفات اختبار جوجل** العامة: بتشتغل
 * وبترجع إعلان تجريبي، وأرباحها صفر — آمنة للتطوير. لما مينا يسجّل التطبيق في AdMob ويجيب
 * المعرّفات، بدّل:
 * - [APP_ID] هنا **و** نفس القيمة في `native/app/src/main/AndroidManifest.xml`
 *   (`com.google.android.gms.ads.APPLICATION_ID`) — `AdsTest` بيفشل لو الاتنين اختلفوا.
 * - [BANNER_UNIT_ID] و[INTERSTITIAL_UNIT_ID] هنا بس.
 */
object Ads {

    /**
     * معرّف التطبيق في AdMob (`~` مش `/` — ده معرّف تطبيق، مش وحدة إعلان).
     * **لازم يطابق** الـmeta-data في المانيفست، وإلا الـSDK بيرفض يشتغل ويرمي استثناء وقت التشغيل.
     */
    const val APP_ID = "ca-app-pub-3940256099942544~3347511713"

    /** وحدة إعلان البانر (320×50) — معرّف اختبار جوجل. */
    const val BANNER_UNIT_ID = "ca-app-pub-3940256099942544/6300978111"

    /** وحدة إعلان التخطي (interstitial) — معرّف اختبار جوجل. */
    const val INTERSTITIAL_UNIT_ID = "ca-app-pub-3940256099942544/1033173712"

    /**
     * **أقل فاصل بين إعلانين تخطي = ٣ دقايق.**
     *
     * ليه ٣: المندوب بيحفظ فاتورة ورا فاتورة في دقايق، وإعلان بعد كل حفظة بيبقى تعطيل مش دخل.
     * ٣ دقايق معناها إعلان واحد كل كام مستند، والفاتورة اللي بعدها بتتحفظ على طول.
     */
    const val INTERSTITIAL_GAP_MS: Long = 3 * 60 * 1000L

    /**
     * **سطر سياسة الخصوصية** — النص المعتمد اللي لازم يظهر للمستخدم في «عن البرنامج» لما
     * الإعلانات تتفعّل. محفوظ هنا عشان يبقى نسخة واحدة، مش نص مكتوب في شاشة والكلام بيتغيّر
     * في مكان تاني.
     */
    const val PRIVACY_LINE: String =
        "النسخة المجانية بتعرض إعلانات Google AdMob. البانر بيظهر تحت الشاشات الرئيسية، " +
            "وإعلان التخطي بعد الحفظ (مش بعد كل حفظة). جوجل ممكن تجمع معرّف الإعلانات في جهازك؛ " +
            "تقدر تتحكم فيه من إعدادات الإعلانات في التليفون. سياسة خصوصية جوجل: policies.google.com/privacy"

    /**
     * **الشاشات اللي البانر بيظهر فيها**: القوايم واللوحات الرئيسية بس.
     *
     * كل اسم هنا = `javaClass.simpleName` للشاشة (مفيش تصغير أسماء في البناء: `isMinifyEnabled
     * = false`). أي شاشة مش في القايمة دي = **من غير إعلان**، وده الافتراضي الصح: الغلط هنا
     * بيبقى إعلان ناقص مش إعلان زيادة.
     */
    val SHOW_ON: Set<String> = setOf(
        "MainActivity", // الرئيسية
        "PartiesActivity", // الحسابات (عملاء وموردين)
        "InventoryActivity", // المخزون
        "ReportsActivity", // التقارير
        "VouchersActivity", // السندات
        "DocumentsActivity", // الطلبيات وعروض الأسعار
        "ExpensesActivity", // المصروفات
        "VisitsActivity", // الزيارات
        "CustodyActivity", // العهدة والسلف
        "ChequesActivity", // الشيكات
        "WarehousesActivity", // المخازن والتحويل
        "MessagesActivity", // الرسائل المجدولة
        "PriceListsActivity", // قوايم الأسعار
        "ShoppingListActivity", // قايمة النواقص
        "ExpiryReportActivity", // تقرير الصلاحيات
        "RepCommissionsActivity", // عمولات المناديب
    )

    /**
     * **شاشات ممنوع فيها البانر مهما كان** — حتى لو حد ضافها لـ[SHOW_ON] بالغلط.
     *
     * الفاتورة والسند والكشف والطباعة: المستخدم واقف بيكتب فلوس أو بيطبع، والبانر في وشه
     * بيبقى غلط (وقاعدة مينا من النسخة القديمة). والتفعيل والدفع كمان: إعلان جنب شاشة بتقول
     * «فعّل نسختك» بيبقى ملخبط، وسياسة AdMob نفسها بتمنع الإعلانات اللي تتلبّس على المحتوى.
     */
    val NEVER_ON: Set<String> = setOf(
        "NewInvoiceActivity", // كتابة فاتورة
        "InvoiceActivity", // عرض/طباعة فاتورة
        "NewDocumentActivity", // كتابة طلبية/عرض سعر
        "DocumentActivity", // عرض/طباعة مستند
        "VoucherActivity", // سند قبض/دفع
        "PartyActivity", // كشف حساب طرف
        "ItemActivity", // حركة صنف (كشف)
        "ItemEditActivity", // كتابة صنف
        "PartyEditActivity", // كتابة عميل/مورد
        "LabelActivity", // طباعة ليبل
        "PrintingSettingsActivity", // إعدادات الطباعة
        "SettingsActivity", // التفعيل والدفع
        "LicenseMoveActivity", // نقل التفعيل
        "FirstOpenActivity", // أول فتح
        "JoinActivity", // الدخول بكود عضو
        "TeamActivity", // الفريق (مدفوع)
        "PermissionsActivity", // الصلاحيات (مدفوع)
        "ExcelExportActivity", // تصدير
        "BackupActivity", // النسخ الاحتياطي
        "BarcodeScanActivity", // الكاميرا ملء الشاشة
        "DiagnosticsActivity", // التشخيص
    )

    /**
     * **شاشات فيها حفظ** — إعلان التخطي بيتحمّل مسبقًا وقت فتحها (في المجانية بس)، فمفيش أي
     * انتظار لحظة الحفظ.
     *
     * الفاتورة هي أكتر حاجة بتتحفظ، فتحميلها المسبق بيستاهل (قرار مينا، ١ يناير ٢٠٢٧).
     */
    val SAVE_SCREENS: Set<String> = setOf(
        "NewInvoiceActivity", // فاتورة
        "ItemEditActivity", // صنف
        "PartyEditActivity", // عميل/مورد
        "ExpensesActivity", // مصروف
        "VoucherActivity", // سند
    )

    /**
     * **قرار البانر**: يظهر على الشاشة دي؟
     *
     * **مفيش شرط دفع هنا بقرار مينا**: البانر في المجانية والمدفوعة. اللي بيتقفل بالدفع هو
     * إعلان التخطي ([interstitialAllowed]).
     */
    fun bannerAllowed(screen: String): Boolean {
        if (screen.isEmpty()) return false
        if (screen in NEVER_ON) return false
        return screen in SHOW_ON
    }

    /**
     * **قرار إعلان التخطي بعد الحفظ**: يظهر دلوقتي؟
     *
     * `paid = true` ⇒ `false` دايمًا. وبعد كده الفاصل الزمني: آخر إعلان ([lastShownAtMs]، صفر
     * يعني مفيش إعلان قبل كده) لازم يكون فات عليه [INTERSTITIAL_GAP_MS] على الأقل.
     * لو ساعة التليفون رجعت لورا (`now < last`) بنعتبره فاصل مش عدّى — ما بنكافئش رجوع الساعة.
     */
    fun interstitialAllowed(paid: Boolean, lastShownAtMs: Long, nowMs: Long): Boolean {
        if (paid) return false
        if (lastShownAtMs <= 0L) return true
        val since = nowMs - lastShownAtMs
        if (since < 0L) return false
        return since >= INTERSTITIAL_GAP_MS
    }
}
