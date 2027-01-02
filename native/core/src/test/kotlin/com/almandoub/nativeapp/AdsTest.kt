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
 * التستات بتحرس قرار مينا (٢ يناير ٢٠٢٧):
 * ١) **البانر في كل شاشة** — المجانية والمدفوعة زي بعض، من غير أي استثناء.
 * ٢) **إعلان التخطي في المجانية بس**، وبفاصل زمني بين إعلانين.
 *
 * وفيه تستين على الملفات نفسها: معرّف AdMob في `Ads.kt` لازم يطابق اللي في المانيفست،
 * والاعتماد لازم يفضل على الحزمة الخفيفة (ميزانية حجم الـAPK).
 */
class AdsTest {

    // ——— ١) البانر: كل الشاشات، مجانية ومدفوعة ———

    @Test
    fun every_screen_shows_the_banner_including_the_ones_that_used_to_be_banned() {
        // قرار مينا ٢ يناير ٢٠٢٧: «البنر يظهر في كل الشاشات حتى في المدفوعة».
        // الشاشات دي كانت في قايمة الممنوع، وبقت بتعرض البانر زي غيرها.
        for (screen in listOf(
            "MainActivity",
            "PartiesActivity",
            "InventoryActivity",
            "InvoiceActivity",
            "VoucherActivity",
            "PartyActivity",
            "ItemActivity",
            "LabelActivity",
            "PrintingSettingsActivity",
            "SettingsActivity",
            "FirstOpenActivity",
            "BackupActivity",
            "TeamActivity",
            "AboutActivity",
            "SecurityActivity",
        )) {
            assertTrue("شاشة $screen", Ads.bannerAllowed(screen))
        }
        // **الاستثناءين الوحيدين** (قرار مينا ٢ يناير ٢٠٢٧): كتابة الفاتورة والكاميرا.
        for (screen in Ads.NO_BANNER) {
            assertFalse("شاشة $screen لازم تكون مستثناة", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_banner_has_no_paid_switch_at_all() {
        // القرار مالوش أي باراميتر دفع: `bannerAllowed(screen)` بس. أي محاولة تربطه بالتفعيل
        // لازم تتغير في `Ads.kt` والاختبارات دي، مش في شاشة لوحدها.
        assertTrue("المدفوع", Ads.bannerAllowed("MainActivity"))
        assertTrue("المدفوع", Ads.bannerAllowed("InvoiceActivity"))
        assertTrue("المدفوع", Ads.bannerAllowed("VouchersActivity"))
    }

    @Test
    fun an_empty_screen_name_gets_nothing() {
        assertFalse(Ads.bannerAllowed(""))
    }

    @Test
    fun the_only_two_exceptions_are_the_invoice_writer_and_the_camera() {
        // قرار مينا ٢ يناير ٢٠٢٧: البانر في كل شاشة ما عدا اتنين بس.
        assertEquals(
            setOf("NewInvoiceActivity", "BarcodeScanActivity"),
            Ads.NO_BANNER,
        )
        for (screen in Ads.NO_BANNER) assertFalse("شاشة $screen", Ads.bannerAllowed(screen))
        // وكل اللي كان ممنوع قبل كده بقى مسموح
        for (screen in listOf("InvoiceActivity", "VoucherActivity", "SettingsActivity", "LabelActivity")) {
            assertTrue("شاشة $screen", Ads.bannerAllowed(screen))
        }
    }

    @Test
    fun the_saving_screen_keys_are_class_names_without_packages() {
        // الشاشات بتنادي `javaClass.simpleName` — أي نقطة في القايمة معناها مفتاح مش هيتطابق أبدًا.
        for (screen in Ads.SAVE_SCREENS) {
            assertFalse("المفتاح $screen فيه نقطة — مستحيل يطابق simpleName", screen.contains('.'))
            assertTrue("المفتاح $screen فاضي", screen.isNotBlank())
        }
        assertTrue("قايمة شاشات الحفظ فاضية", Ads.SAVE_SCREENS.isNotEmpty())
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
