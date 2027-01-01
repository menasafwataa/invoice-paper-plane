package com.almandoub.nativeapp.update

import java.io.File
import java.security.MessageDigest

/** بصمة SHA-256 للملف اللي اتنزّل — بتتقارن بالبصمة المعلنة قبل أي تثبيت. */
object Sha256 {

    private val HEX = "0123456789abcdef".toCharArray()

    fun hex(bytes: ByteArray): String {
        val out = CharArray(bytes.size * 2)
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xff
            out[i * 2] = HEX[v ushr 4]
            out[i * 2 + 1] = HEX[v and 0x0f]
        }
        return String(out)
    }

    fun ofFile(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return hex(md.digest())
    }

    /** بصمة معلنة مش موجودة = مفيش فحص (مش خطأ). بصمة موجودة لازم تتطابق. */
    fun matches(expected: String?, actual: String): Boolean {
        val e = expected?.trim()?.lowercase().orEmpty()
        if (e.isEmpty()) return true
        return e == actual.trim().lowercase()
    }

    /** البصمة المعلنة لازم تكون 64 خانة سداسية عشرية، وإلا بتتشاف كأنها مش موجودة. */
    fun normalize(expected: String?): String? {
        val e = expected?.trim()?.lowercase()?.removePrefix("sha256:")?.trim().orEmpty()
        if (e.length != 64) return null
        if (!e.all { it in '0'..'9' || it in 'a'..'f' }) return null
        return e
    }
}
