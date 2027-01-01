package com.almandoub.nativeapp.update

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * نسخة معروضة للتحديث: مين النسخة، ملفها فين، وبصمتها.
 * كل الحقول اللي جاية من الشبكة اختيارية إلا رابط الملف — أي حاجة ناقصة بتتعامل
 * كأنها مش موجودة، مش كأنها صفر.
 */
data class UpdateOffer(
    val versionCode: Long?,
    val versionName: String?,
    val apkUrl: String,
    val sha256: String? = null,
    val size: Long? = null,
    val notes: String? = null,
    val from: String = "",
) {
    /** اللي بيتعرض على الشاشة: `1.5.5 (34)`. */
    fun label(): String {
        val name = versionName?.trim().orEmpty()
        val code = versionCode?.toString().orEmpty()
        return when {
            name.isNotEmpty() && code.isNotEmpty() -> "$name ($code)"
            name.isNotEmpty() -> name
            code.isNotEmpty() -> "($code)"
            else -> ""
        }
    }
}

/** قراءة ملف القناة (`native-version.json`). */
object Manifests {

    fun parse(json: String, baseUrl: String): UpdateOffer? {
        val o = try {
            JSONObject(json)
        } catch (e: Exception) {
            return null
        }
        val raw = firstText(o, "apk", "apkUrl", "url")
        if (raw.isNullOrBlank()) return null
        return UpdateOffer(
            versionCode = number(o, "versionCode") ?: VersionRules.codeFrom(firstText(o, "versionName", "version")),
            versionName = firstText(o, "versionName", "version"),
            apkUrl = absolute(raw, baseUrl),
            sha256 = Sha256.normalize(firstText(o, "sha256", "digest")),
            size = number(o, "size"),
            notes = firstText(o, "notes", "changes"),
            from = baseUrl,
        )
    }

    private fun firstText(o: JSONObject, vararg keys: String): String? {
        for (k in keys) {
            val v = o.opt(k)
            if (v != null && v != JSONObject.NULL) {
                val s = v.toString().trim()
                if (s.isNotEmpty()) return s
            }
        }
        return null
    }

    private fun number(o: JSONObject, key: String): Long? {
        val v = o.opt(key) ?: return null
        if (v == JSONObject.NULL) return null
        return when (v) {
            is Number -> v.toLong()
            else -> v.toString().trim().toLongOrNull()
        }
    }

    /** مسار نسبي في الملف بيتقرا بالنسبة لمكان الملف نفسه. */
    fun absolute(ref: String, baseUrl: String): String {
        if (ref.startsWith("http://") || ref.startsWith("https://")) return ref
        return try {
            URI(baseUrl).resolve(ref).toString()
        } catch (e: Exception) {
            ref
        }
    }
}

/** قراءة إصدارات GitHub (خطة تانية لما ملف القناة مش موجود). */
object Releases {

    fun parse(json: String, tagPrefix: String = Channel.TAG_PREFIX): List<UpdateOffer> {
        val arr = try {
            JSONArray(json)
        } catch (e: Exception) {
            return emptyList()
        }
        val out = ArrayList<UpdateOffer>(arr.length())
        for (i in 0 until arr.length()) {
            val r = arr.optJSONObject(i) ?: continue
            if (r.optBoolean("draft", false)) continue
            val tag = r.optString("tag_name", "")
            if (!tag.startsWith(tagPrefix, ignoreCase = true)) continue
            val name = r.optString("name", "")
            val asset = pickApk(r.optJSONArray("assets")) ?: continue
            out.add(
                UpdateOffer(
                    versionCode = VersionRules.codeFrom(tag) ?: VersionRules.codeFrom(name),
                    versionName = versionNameOf(name),
                    apkUrl = asset.first,
                    sha256 = Sha256.normalize(asset.second),
                    size = asset.third,
                    notes = r.optString("body", "").trim().ifEmpty { null },
                    from = tag,
                )
            )
        }
        return out
    }

    /** اسم النسخة من اسم الإصدار: `1.5.5 (vc34)` → `1.5.5`. */
    private fun versionNameOf(name: String): String? {
        val m = Regex("""(\d+(?:\.\d+){1,3})""").find(name) ?: return null
        return m.groupValues[1]
    }

    /** (رابط، بصمة، حجم) لأول ملف APK مناسب: اسم التطبيق أولاً، وبعده أي ملف native، وبعده أي APK. */
    private fun pickApk(assets: JSONArray?): Triple<String, String?, Long?>? {
        if (assets == null || assets.length() == 0) return null
        var fallback: Triple<String, String?, Long?>? = null
        for (i in 0 until assets.length()) {
            val a = assets.optJSONObject(i) ?: continue
            val name = a.optString("name", "")
            val url = a.optString("browser_download_url", "")
            if (url.isBlank() || !name.endsWith(".apk", ignoreCase = true)) continue
            val hit = Triple(url, a.optString("digest", ""), a.optLong("size", 0L).takeIf { it > 0 })
            if (name.equals(Channel.APK_ASSET, ignoreCase = true)) return hit
            if (name.contains("native", ignoreCase = true)) return hit
            if (fallback == null) fallback = hit
        }
        return fallback
    }

    /** أحدث نسخة فعلاً أحدث من المثبَّت. */
    fun best(offers: List<UpdateOffer>, installed: BuildId): UpdateOffer? =
        offers
            .filter { it.apkUrl.isNotBlank() }
            .filter { VersionRules.isNewer(it.versionCode, it.versionName, installed) }
            .maxWithOrNull(
                compareBy<UpdateOffer> { it.versionCode ?: -1L }
                    .thenComparator { a, b -> VersionRules.compareNames(a.versionName, b.versionName) }
            )
}
