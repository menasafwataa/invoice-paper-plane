package com.almandoub.nativeapp.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfferTest {

    private val manifestUrl = "https://menasafwataa.github.io/Almandoub-app/native-version.json"

    @Test
    fun readsTheChannelFile() {
        val json = """
            {
              "versionCode": 34,
              "versionName": "1.5.5",
              "apk": "apk/almandoub-native-1.5.5-vc34.apk",
              "sha256": "SHA256:0A1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F9",
              "size": 10485760,
              "notes": "أول نسخة فيها التحديث من جوه البرنامج"
            }
        """.trimIndent()
        val offer = Manifests.parse(json, manifestUrl)
        assertNotNull(offer)
        offer!!
        assertEquals(34L, offer.versionCode)
        assertEquals("1.5.5", offer.versionName)
        assertEquals("1.5.5 (34)", offer.label())
        // المسار النسبي بيتقرا بالنسبة لمكان الملف.
        assertEquals("https://menasafwataa.github.io/Almandoub-app/apk/almandoub-native-1.5.5-vc34.apk", offer.apkUrl)
        // البصمة بتتطبّع لحروف صغيرة من غير البادئة.
        assertEquals("0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9", offer.sha256)
        assertEquals(10485760L, offer.size)
        assertTrue(offer.notes!!.contains("التحديث"))
    }

    @Test
    fun acceptsNumbersWrittenAsTextAndTakesTheCodeFromTheName() {
        val json = """{"versionCode":"34","versionName":"1.5.5","apk":"https://example.com/a.apk"}"""
        val offer = Manifests.parse(json, manifestUrl)!!
        assertEquals(34L, offer.versionCode)

        val noCode = """{"versionName":"1.5.5 (vc34)","apk":"https://example.com/a.apk"}"""
        assertEquals(34L, Manifests.parse(noCode, manifestUrl)!!.versionCode)
    }

    @Test
    fun rejectsAFileWithoutAnApkUrl() {
        assertNull(Manifests.parse("""{"versionCode":34,"versionName":"1.5.5"}""", manifestUrl))
        assertNull(Manifests.parse("not json at all", manifestUrl))
        assertNull(Manifests.parse("""{"apk":"   "}""", manifestUrl))
    }

    @Test
    fun aBrokenShaIsTreatedAsMissingNotAsAMismatch() {
        val json = """{"versionCode":34,"apk":"https://example.com/a.apk","sha256":"abc123"}"""
        assertNull(Manifests.parse(json, manifestUrl)!!.sha256)
    }

    // ——— إصدارات GitHub (الخطة التانية) ———

    private val releasesJson = """
        [
          {
            "tag_name": "vc481-release",
            "name": "آخر نسخة مبنية",
            "draft": false,
            "body": "نسخة الويب",
            "assets": [{"name":"app-release.apk","size":11457031,"digest":"sha256:aa","browser_download_url":"https://github.com/x/app-release.apk"}]
          },
          {
            "tag_name": "native-vc34",
            "name": "المندوب native 1.5.5 (vc34)",
            "draft": false,
            "body": "أول نسخة native",
            "assets": [
              {"name":"notes.txt","size":10,"browser_download_url":"https://github.com/x/notes.txt"},
              {"name":"app-release.apk","size":10485760,"digest":"sha256:0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9","browser_download_url":"https://github.com/x/native-vc34/app-release.apk"}
            ]
          },
          {
            "tag_name": "native-vc35",
            "name": "مسودة",
            "draft": true,
            "assets": [{"name":"app-release.apk","browser_download_url":"https://github.com/x/draft.apk"}]
          }
        ]
    """.trimIndent()

    @Test
    fun onlyNativeTagsAreReleasesForThisApp() {
        val offers = Releases.parse(releasesJson)
        assertEquals(1, offers.size)
        assertEquals(34L, offers[0].versionCode)
        assertEquals("1.5.5", offers[0].versionName)
        assertEquals("https://github.com/x/native-vc34/app-release.apk", offers[0].apkUrl)
        // البصمة جاية من GitHub بصيغة sha256:… وبتتطبّع لحروف صغيرة من غير البادئة.
        assertEquals("0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9", offers[0].sha256)
    }

    @Test
    fun picksTheNewestNativeReleaseAboveTheInstalledOne() {
        val offers = Releases.parse(releasesJson)
        assertNotNull(Releases.best(offers, BuildId(33, "1.5.4")))
        assertEquals(34L, Releases.best(offers, BuildId(33, "1.5.4"))!!.versionCode)
        // نفس النسخة المثبتة = مفيش تحديث.
        assertNull(Releases.best(offers, BuildId(34, "1.5.5")))
        assertNull(Releases.best(offers, BuildId(40, "1.6.0")))
        assertNull(Releases.best(emptyList(), BuildId(33, "1.5.4")))
    }

    @Test
    fun aReleaseWithoutAnApkIsNotAnOffer() {
        val json = """[{"tag_name":"native-vc36","assets":[{"name":"notes.txt","browser_download_url":"https://x/n.txt"}]}]"""
        assertTrue(Releases.parse(json).isEmpty())
    }
}
