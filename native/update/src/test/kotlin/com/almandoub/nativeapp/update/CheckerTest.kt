package com.almandoub.nativeapp.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckerTest {

    private val installed = BuildId(33, "1.5.4")

    private fun checker(
        manifest: Fetch,
        releases: Fetch? = null,
        calls: MutableList<String> = ArrayList(),
    ): (BuildId) -> Checker.Result = { id ->
        Checker.check(id) { url, _ ->
            calls.add(url)
            if (url == Channel.MANIFEST_URL) manifest else releases ?: Fetch.Status(404, url)
        }
    }

    private val newerManifest = Fetch.Ok(
        """{"versionCode":34,"versionName":"1.5.5","apk":"https://x/a.apk"}""",
        Channel.MANIFEST_URL,
    )

    @Test
    fun aNewerBuildInTheChannelFileIsFound() {
        val r = checker(newerManifest)(installed)
        assertTrue(r is Checker.Result.Found)
        assertEquals(34L, (r as Checker.Result.Found).offer.versionCode)
    }

    @Test
    fun theSameBuildIsUpToDate() {
        val same = Fetch.Ok("""{"versionCode":33,"versionName":"1.5.4","apk":"https://x/a.apk"}""", Channel.MANIFEST_URL)
        assertEquals(Checker.Result.UpToDate, checker(same)(installed))
    }

    @Test
    fun theChannelFileWinsEvenIfAReleaseIsNewer() {
        // الملف هو المصدر الرسمي: لو بيقول مفيش أحدث، مش بنروح نقلب في الإصدارات.
        val same = Fetch.Ok("""{"versionCode":33,"versionName":"1.5.4","apk":"https://x/a.apk"}""", Channel.MANIFEST_URL)
        val calls = ArrayList<String>()
        val r = checker(same, Fetch.Ok(releasesJson, Channel.RELEASES_URL), calls)(installed)
        assertEquals(Checker.Result.UpToDate, r)
        assertEquals(1, calls.size)
    }

    private val releasesJson = """
        [{"tag_name":"native-vc34","name":"1.5.5 (vc34)","assets":[
          {"name":"app-release.apk","size":10,"digest":"sha256:aa","browser_download_url":"https://x/native.apk"}]}]
    """.trimIndent()

    @Test
    fun withoutAChannelFileTheReleasesAreUsed() {
        val r = checker(Fetch.Status(404, Channel.MANIFEST_URL), Fetch.Ok(releasesJson, Channel.RELEASES_URL))(installed)
        assertTrue(r is Checker.Result.Found)
        assertEquals("https://x/native.apk", (r as Checker.Result.Found).offer.apkUrl)
    }

    @Test
    fun noNativeReleaseAtAllIsNotTheSameAsUpToDate() {
        // «مفيش نسخة منشورة» رسالة مختلفة عن «إنت على آخر نسخة» — الكذب هنا بيخلّي
        // المستخدم يفتكر إنه محدّث وهو مش محدّث.
        val r = checker(Fetch.Status(404, Channel.MANIFEST_URL), Fetch.Ok("[]", Channel.RELEASES_URL))(installed)
        assertEquals(Checker.Result.Unavailable(Checker.NO_CHANNEL), r)
    }

    @Test
    fun offlineIsReportedAsOfflineAndTheSecondSourceIsNotTried() {
        val calls = ArrayList<String>()
        val r = checker(Fetch.Failed("UnknownHostException"), Fetch.Ok(releasesJson, Channel.RELEASES_URL), calls)(installed)
        assertEquals(Checker.Result.Unavailable(Checker.OFFLINE), r)
        assertEquals(1, calls.size)
    }

    @Test
    fun gitHubRateLimitHasItsOwnMessage() {
        val r = checker(Fetch.Status(404, Channel.MANIFEST_URL), Fetch.Status(403, Channel.RELEASES_URL))(installed)
        assertEquals(Checker.Result.Unavailable(Checker.RATE_LIMITED), r)
    }

    @Test
    fun aBrokenChannelFileFallsBackToTheReleases() {
        val broken = Fetch.Ok("<html>404</html>", Channel.MANIFEST_URL)
        val r = checker(broken, Fetch.Ok(releasesJson, Channel.RELEASES_URL))(installed)
        assertTrue(r is Checker.Result.Found)
    }

    @Test
    fun bothSourcesDownIsAnErrorNotAFalseAllClear() {
        val r = checker(Fetch.Status(500, Channel.MANIFEST_URL), Fetch.Status(502, Channel.RELEASES_URL))(installed)
        assertEquals(Checker.Result.Unavailable(Checker.BAD_ANSWER), r)
    }
}
