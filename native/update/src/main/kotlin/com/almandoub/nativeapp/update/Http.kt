package com.almandoub.nativeapp.update

import java.net.HttpURLConnection
import java.net.URL

/** نتيجة طلب نصي صغير (ملف القناة أو قايمة الإصدارات). */
sealed class Fetch {
    data class Ok(val body: String, val url: String) : Fetch()
    data class Status(val code: Int, val url: String) : Fetch()
    data class Failed(val message: String) : Fetch()
}

/**
 * قراءة نص صغير من الشبكة. بيتنادى من خيط خلفي بس — مفيش أي طلب على خيط الشاشة،
 * والمهلة محدودة عشان الزرار ما يعلّقش.
 */
object Http {
    const val USER_AGENT = "AlmandoubNative (Android)"

    fun getText(
        url: String,
        headers: Map<String, String> = emptyMap(),
        connectMs: Int = 8000,
        readMs: Int = 12000,
        maxBytes: Int = 300_000,
    ): Fetch {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = true
                connectTimeout = connectMs
                readTimeout = readMs
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Cache-Control", "no-cache")
                for ((k, v) in headers) setRequestProperty(k, v)
            }
            val code = conn.responseCode
            if (code != 200) {
                return Fetch.Status(code, conn.url?.toString() ?: url)
            }
            val body = conn.inputStream.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                while (out.size() < maxBytes) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    out.write(buf, 0, n)
                }
                out.toString("UTF-8")
            }
            Fetch.Ok(body, conn.url?.toString() ?: url)
        } catch (e: Exception) {
            Fetch.Failed(e.javaClass.simpleName + ": " + (e.message ?: ""))
        } finally {
            conn?.disconnect()
        }
    }
}
