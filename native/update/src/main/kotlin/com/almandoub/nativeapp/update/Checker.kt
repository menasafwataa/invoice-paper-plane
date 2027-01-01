package com.almandoub.nativeapp.update

/**
 * التحقق من وجود نسخة أحدث: ملف القناة الأول (بضع مئات بايت)، وإصدارات GitHub لو الملف مش موجود.
 * كل الشبكة بتدخل عن طريق `get` — فالاختبارات بتحقن ردود جاهزة من غير نت.
 */
object Checker {

    sealed class Result {
        data class Found(val offer: UpdateOffer) : Result()
        object UpToDate : Result()
        data class Unavailable(val reason: String) : Result()
    }

    const val OFFLINE = "مفيش نت. البرنامج شغال عادي — جرّب التحقق لما يكون فيه نت."
    const val NO_CHANNEL = "مفيش نسخة جديدة اتنشرت لسه."
    const val RATE_LIMITED = "GitHub رافض التحقق دلوقتي (طلبات كتير). جرّب بعد شوية."
    const val BAD_ANSWER = "رد التحديث مش مفهوم. جرّب تاني بعد شوية."

    fun check(
        installed: BuildId,
        get: (String, Map<String, String>) -> Fetch = { url, headers -> Http.getText(url, headers) },
    ): Result {
        val manifest = get(Channel.MANIFEST_URL, emptyMap())
        when (manifest) {
            is Fetch.Ok -> {
                val offer = Manifests.parse(manifest.body, manifest.url)
                if (offer != null) {
                    return if (VersionRules.isNewer(offer.versionCode, offer.versionName, installed)) {
                        Result.Found(offer)
                    } else {
                        Result.UpToDate
                    }
                }
                // الملف موجود بس مش مفهوم — بنجرّب الإصدارات بدل ما نقول للمستخدم «آخر نسخة».
            }
            is Fetch.Failed -> return Result.Unavailable(OFFLINE)
            is Fetch.Status -> Unit // 404 غالباً: لسه مفيش ملف قناة — بنجرّب الإصدارات.
        }
        return fromReleases(installed, get)
    }

    private fun fromReleases(
        installed: BuildId,
        get: (String, Map<String, String>) -> Fetch,
    ): Result {
        val res = get(Channel.RELEASES_URL, mapOf("Accept" to "application/vnd.github+json"))
        return when (res) {
            is Fetch.Ok -> {
                val offers = Releases.parse(res.body)
                if (offers.isEmpty()) return Result.Unavailable(NO_CHANNEL)
                val best = Releases.best(offers, installed) ?: return Result.UpToDate
                Result.Found(best)
            }
            is Fetch.Status -> when (res.code) {
                403, 429 -> Result.Unavailable(RATE_LIMITED)
                404 -> Result.Unavailable(NO_CHANNEL)
                else -> Result.Unavailable(BAD_ANSWER)
            }
            is Fetch.Failed -> Result.Unavailable(OFFLINE)
        }
    }
}
