package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * **قرار الإعلانات**: إيه يظهر، فين، وامتى.
 *
 * التستات بتحرس قرار مينا (١ يناير ٢٠٢٧):
 * ١) **البانر في كل النسخ** — المجانية والمدفوعة — على الشاشات الرئيسية بس.
 * ٢) **إعلان التخطي في المجانية بس**، وبفاصل زمني بين إعلانين.
 * ٣) **ممنوع في الفواتير والكشوف والطباعة والتفعيل**.
 *
 * وفيه تستين على الملفات نفسها: معرّف AdMob في `Ads.kt` لازم يطابق اللي في المانيفست،
 * والاعتماد لازم يفضل على الحزمة الخفيفة (ميزانية حجم الـAPK).
 */
class AdsTest {

    // ——— ١) البانر: كل النسخ، الشاشات الرئيسية بس ———

    @Test
    fun the_main_screens_show_a_banner() {
        for (screen in listOf(
            "MainActivity",
            "PartiesActivity",
            "InventoryActivity",
            "ReportsActivity",
            "VouchersActivity",
            "DocumentsActivity",
        )) {
            assertTrue("شاشة $screen", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_banner_has_no_paid_switch_any_more() {
        // قرار مينا: البانر بيفضل بعد التفعيل. القرار هنا مالوش أي باراميتر دفع — أي محاولة
        // ترجّعه لازم تتغير في `Ads.kt` والتستات دي، مش في شاشة لوحدها.
        for (screen in Ads.SHOW_ON) {
            assertTrue("شاشة $screen", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun a_screen_nobody_decided_about_gets_no_banner() {
        // أي شاشة جديدة (أو اسم غلط) = من غير إعلان. الغلط هنا يبقى إعلان ناقص مش إعلان زيادة.
        assertFalse(Ads.bannerAllowed("SomeNewActivity"))
        assertFalse(Ads.bannerAllowed("mainactivity"))
        assertFalse(Ads.bannerAllowed(""))
    }

    @Test
    fun the_screen_keys_are_class_names_without_packages() {
        // الشاشات بتنادي `javaClass.simpleName` — أي نقطة في القايمة معناها مفتاح مش هيتطابق أبدًا.
        for (screen in Ads.SHOW_ON + Ads.NEVER_ON + Ads.SAVE_SCREENS) {
            assertFalse("المفتاح $screen فيه نقطة — مستحيل يطابق simpleName", screen.contains('.'))
            assertTrue("المفتاح $screen فاضي", screen.isNotBlank())
        }
    }

    // ——— ٢) ممنوع في الفواتير والكشوف والطباعة والتفعيل ———

    @Test
    fun invoices_statements_and_printing_never_show_ads() {
        for (screen in listOf(
            "NewInvoiceActivity",
            "InvoiceActivity",
            "NewDocumentActivity",
            "DocumentActivity",
            "VoucherActivity",
            "PartyActivity",
            "ItemActivity",
            "LabelActivity",
            "PrintingSettingsActivity",
        )) {
            assertFalse("شاشة $screen ممنوع فيها البانر", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_activation_and_backup_screens_never_show_ads() {
        for (screen in listOf(
            "SettingsActivity",
            "LicenseMoveActivity",
            "FirstOpenActivity",
            "TeamActivity",
            "BackupActivity",
            "BarcodeScanActivity",
        )) {
            assertFalse("شاشة $screen ممنوع فيها البانر", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_banned_list_can_never_leak_into_the_shown_list() {
        // حتى لو حد ضاف شاشة ممنوعة للقايمة المسموحة بالغلط، الممنوع بيفضل ممنوع.
        assertTrue("قايمة الممنوع فاضية", Ads.NEVER_ON.isNotEmpty())
        for (screen in Ads.NEVER_ON) {
            assertFalse("$screen في القايمتين", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_saving_screens_are_known_screens() {
        // كل شاشة بيتحمّل فيها إعلان التخطي لازم تكون معروفة في القوايم — مفيش شاشة معلّقة.
        assertTrue("قايمة شاشات الحفظ فاضية", Ads.SAVE_SCREENS.isNotEmpty())
        for (screen in Ads.SAVE_SCREENS) {
            assertTrue("$screen مش في أي قايمة", screen in Ads.SHOW_ON || screen in Ads.NEVER_ON)
        }
        // **شاشات الكتابة** (مش القوايم) ممنوعة من البانر: المستخدم واقف بيكتب فلوس.
        // `ExpensesActivity` استثناء مقصود: هي قايمة المصروفات وفيها زرار «مصروف جديد»، فالبانر
        // عليها مسموح — والإعلان التخطي بيظهر بعد الحفظ برضه.
        for (screen in listOf(
            "NewInvoiceActivity",
            "ItemEditActivity",
            "PartyEditActivity",
            "VoucherActivity",
        )) {
            assertTrue("$screen لازم تكون في الممنوع", screen in Ads.NEVER_ON)
            assertFalse("$screen فيها بانر", Ads.bannerAllowed(screen))
        }
    }

    // ——— ٣) إعلان التخطي: المجانية بس، وبفاصل ———

    @Test
    fun a_paid_device_never_gets_an_interstitial() {
        val long = 10L * 60 * 60 * 1000 // آخر إعلان من ١٠ ساعات
        assertFalse(Ads.interstitialAllowed(paid = true, lastShownAtMs = 0L, nowMs = long))
        assertFalse(Ads.interstitialAllowed(paid = true, lastShownAtMs = long / 2, nowMs = long))
    }

    @Test
    fun the_first_save_on_a_free_device_may_show_an_interstitial() {
        assertTrue(Ads.interstitialAllowed(paid = false, lastShownAtMs = 0L, nowMs = 1_000L))
    }

    @Test
    fun two_saves_in_a_row_do_not_show_two_interstitials() {
        val t = 1_000_000L
        // حفظة تانية بعد ثانية واحدة: مفيش إعلان.
        assertFalse(Ads.interstitialAllowed(paid = false, lastShownAtMs = t, nowMs = t + 1_000))
        // وبعد دقيقة برضه مفيش.
        assertFalse(Ads.interstitialAllowed(paid = false, lastShownAtMs = t, nowMs = t + 60_000))
        // بعد الفاصل بالظبط: يبقى مسموح.
        assertTrue(
            Ads.interstitialAllowed(paid = false, lastShownAtMs = t, nowMs = t + Ads.INTERSTITIAL_GAP_MS),
        )
    }

    @Test
    fun a_clock_that_went_backwards_does_not_open_ads_early() {
        val t = 1_000_000L
        assertFalse(Ads.interstitialAllowed(paid = false, lastShownAtMs = t, nowMs = t - 5_000))
    }

    @Test
    fun the_gap_is_a_sane_interval() {
        // مش ثانية (يبقى إعلان بعد كل حفظة) ومش ساعة (يبقى مفيش دخل). القيمة الحالية ٣ دقايق.
        assertTrue("الفاصل قصير أوي", Ads.INTERSTITIAL_GAP_MS >= 60_000L)
        assertTrue("الفاصل طويل أوي", Ads.INTERSTITIAL_GAP_MS <= 30 * 60_000L)
    }

    @Test
    fun the_privacy_line_says_what_actually_happens() {
        // النص اللي بيتقال للمستخدم لازم يوصف اللي البرنامج بيعمله فعلًا: AdMob، بانر، تخطي بعد
        // الحفظ، وتحكم من إعدادات الجهاز. لو القرار اتغير، النص بيتغير هنا والتست بيمسكه.
        val line = Ads.PRIVACY_LINE
        assertTrue("مفيش ذكر AdMob", line.contains("AdMob"))
        assertTrue("مفيش ذكر البانر", line.contains("البانر"))
        assertTrue("مفيش ذكر إعلان التخطي", line.contains("التخطي"))
        assertTrue("مفيش ذكر إعدادات الإعلانات", line.contains("إعدادات الإعلانات"))
    }

    // ——— ٤) المعرّفات والملفات ———

    @Test
    fun the_ids_have_the_admob_shape() {
        // معرّف التطبيق بـ`~` ووحدات الإعلان بـ`/`. عكسهم = الـSDK بيرمي استثناء وقت التشغيل.
        assertTrue(
            "معرّف التطبيق: ${Ads.APP_ID}",
            Regex("""^ca-app-pub-\d{16}~\d{10}$""").matches(Ads.APP_ID),
        )
        assertTrue(
            "وحدة البانر: ${Ads.BANNER_UNIT_ID}",
            Regex("""^ca-app-pub-\d{16}/\d{10}$""").matches(Ads.BANNER_UNIT_ID),
        )
        assertTrue(
            "وحدة التخطي: ${Ads.INTERSTITIAL_UNIT_ID}",
            Regex("""^ca-app-pub-\d{16}/\d{10}$""").matches(Ads.INTERSTITIAL_UNIT_ID),
        )
        assertTrue("وحدة البانر = وحدة التخطي", Ads.BANNER_UNIT_ID != Ads.INTERSTITIAL_UNIT_ID)
    }

    @Test
    fun the_manifest_app_id_matches_ads_kt() {
        val manifest = find("app/src/main/AndroidManifest.xml")
        assumeTrue("المانيفست مش موجود من مكان تشغيل التست", manifest != null)
        val text = manifest!!.readText()
        val match = Regex(
            """com\.google\.android\.gms\.ads\.APPLICATION_ID"\s*\n?\s*android:value="([^"]+)"""",
        ).find(text)
        assertTrue("المانيفست مش فيه معرّف AdMob للتطبيق", match != null)
        assertEquals(
            "معرّف AdMob في المانيفست مختلف عن Ads.APP_ID — الـSDK هيرفض يشتغل",
            Ads.APP_ID,
            match!!.groupValues[1],
        )
    }

    @Test
    fun the_app_depends_on_the_lite_ads_sdk_only() {
        val gradle = find("app/build.gradle.kts")
        assumeTrue("build.gradle.kts مش موجود من مكان تشغيل التست", gradle != null)
        val text = gradle!!.readText()
        assertTrue("مفيش اعتماد على SDK الإعلانات", text.contains("play-services-ads-lite"))
        assertFalse(
            "الحزمة الكاملة play-services-ads بتضيف ~٤٫٦ ميجا — البانر مش محتاجها",
            Regex("""play-services-ads:\d""").containsMatchIn(text),
        )
    }

    /** بيدوّر على ملف من مكان تشغيل التست لفوق (`core` ⇒ جذر `native`). */
    private fun find(relative: String): File? {
        var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
        repeat(5) {
            val here = dir ?: return null
            val candidate = File(here, relative)
            if (candidate.isFile) return candidate
            dir = here.parentFile
        }
        return null
    }
}
