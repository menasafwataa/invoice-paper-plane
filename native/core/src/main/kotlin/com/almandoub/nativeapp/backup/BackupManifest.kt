package com.almandoub.nativeapp.backup

import org.json.JSONObject

/**
 * **بيان الملف** (`_manifest` جوه النسخة نفسها): مين عملها وإمتى، وأرقامها كاملة — عدد صفوف
 * ومجموع فلوس لكل جدول، وبصمة الأرقام.
 *
 * الملف بيثبت نفسه: الاستعادة بتقرا البيان وتقارنه بأرقام الملف من قراءة مستقلة، فملف ناقص أو
 * متعدّل بيترفض **قبل** ما يلمس قاعدة الجهاز، بدل ما يمسح الشغل ويقول «تم».
 */
data class BackupManifest(
    val format: Int = FORMAT,
    val createdAt: String,
    val appVersion: String,
    val schemaVersion: Int,
    val device: String,
    val bytes: Long,
    val exportMs: Long,
    val numbers: BackupNumbers.Numbers,
    val note: String? = null,
    /** البصمة **المكتوبة في الملف** — بتتقارن بأرقام البيان، فأي تعديل في الأرقام بيبان. */
    val claimedFingerprint: String? = null,
) {
    /** بصمة الأرقام اللي جوه البيان نفسه. */
    val fingerprint: String get() = numbers.fingerprint()

    fun toJson(): JSONObject = JSONObject().apply {
        put("format", format)
        put("created_at", createdAt)
        put("app_version", appVersion)
        put("schema_version", schemaVersion)
        put("device", device)
        put("bytes", bytes)
        put("export_ms", exportMs)
        put("fingerprint", fingerprint)
        put("numbers", numbers.toJson())
        if (note.isNullOrBlank()) put("note", JSONObject.NULL) else put("note", note)
    }

    companion object {
        const val FORMAT = 1

        /** المفتاح اللي البيان بيتكتب بيه **جوه `_meta`**. مش جدول، فمش بيتعدّ ولا بيترجع. */
        const val KEY = "manifest"

        /** ملفات كتبتها نسخة وسيطة كان البيان فيها مفتاح لوحده — بنقراها برضه. */
        const val LEGACY_KEY = "_manifest"

        fun fromJson(o: JSONObject?): BackupManifest? {
            if (o == null) return null
            val created = o.optString("created_at", "")
            val numbers = o.optJSONObject("numbers")
            if (created.isEmpty() || numbers == null) return null
            return BackupManifest(
                format = o.optInt("format", 0),
                createdAt = created,
                appVersion = o.optString("app_version", ""),
                schemaVersion = o.optInt("schema_version", 0),
                device = o.optString("device", ""),
                bytes = o.optLong("bytes", 0),
                exportMs = o.optLong("export_ms", 0),
                numbers = BackupNumbers.Numbers.fromJson(numbers),
                note = if (o.isNull("note")) null else o.optString("note", "").ifBlank { null },
                claimedFingerprint = o.optString("fingerprint", "").ifBlank { null },
            )
        }
    }
}
