package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Sql
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.time.Instant

/**
 * **تصدير نسخة بتثبت نفسها**: تصدير الجسم من القاعدة، قراءة أرقامه من الملف نفسه، مقارنتها بأرقام
 * القاعدة (لو وصلنا لها)، كتابة البيان جوه الملف، ثم قراءة الملف النهائي مرة تانية والتأكد إن أرقامه
 * هي هي — وبعد كده بيتسلّم للمستخدم.
 *
 * الترتيب ده مقصود: الأرقام اللي بتتكتب في البيان بتيجي من **الملف** مش من القاعدة، فلو التصدير
 * نسي جدول، البيان بيقول الحقيقة (الجدول مش موجود) والمقارنة بالقاعدة بتمسكه قبل ما المستخدم
 * يفتكر إنه معاه نسخة. ولو الملف اتكتب ناقص على القرص، القراءة التانية بتمسكه.
 */
class BackupWriter(
    private val store: BackupStore,
    private val tmpDir: File,
    private val appVersion: String,
    private val device: String = "android",
    /** وصول للقاعدة للمقارنة (اختياري): من غيره الملف بيتحقق من نفسه بس. */
    private val sql: Sql? = null,
) {

    data class Written(
        val manifest: BackupManifest,
        val numbers: BackupNumbers.Numbers,
        val bytes: Long,
        val exportMs: Long,
        val verifyMs: Long,
        val writeMs: Long,
        /** مشاكل حقيقية: الملف مش شايل اللي على الجهاز، أو اللي اتكتب مش اللي اتقرا. */
        val problems: List<String>,
    ) {
        val ok: Boolean get() = problems.isEmpty()
    }

    /** يكتب النسخة على [out] (مخرج المستخدم: مشاركة أو حفظ في مكان). */
    fun write(out: OutputStream): Written {
        val full = newTemp("full")
        try {
            val written = writeToFile(full)
            if (written.ok) full.inputStream().use { it.copyTo(out, 1 shl 16) }
            return written
        } finally {
            full.delete()
        }
    }

    /** يكتب النسخة في [target] — ولازم تتأكد من [Written.ok] قبل ما تعتبرها نسخة. */
    fun writeToFile(target: File): Written {
        val body = newTemp("body")
        try {
            val exportStart = System.currentTimeMillis()
            body.outputStream().use { store.exportBackup(it) }
            val exportMs = System.currentTimeMillis() - exportStart

            // أرقام الملف نفسه — مش من القاعدة.
            val numbers = BackupFile.read(body).numbers
            val problems = ArrayList<String>()

            // **النسخة لازم تشيل كل اللي على الجهاز**: عدد أقل أو عمود فلوس اتصفّر = مشكلة، مش نسخة.
            if (sql != null) {
                val missing = BackupNumbers.missingFrom(numbers, BackupNumbers.fromSql(sql))
                if (missing.isNotEmpty()) {
                    problems.add("النسخة مش شايلة اللي على الجهاز: " + missing.joinToString(" · "))
                }
            }

            val manifest = BackupManifest(
                createdAt = Instant.now().toString(),
                appVersion = appVersion,
                schemaVersion = BackupStore.SCHEMA_VERSION,
                device = device,
                bytes = body.length(),
                exportMs = exportMs,
                numbers = numbers,
            )
            val writeMs = BackupFile.withManifest(body, target, manifest)

            // قراءة تانية للملف النهائي: البيان لازم يطابق اللي جواه.
            val verifyStart = System.currentTimeMillis()
            val back = BackupFile.read(target)
            val diff = BackupNumbers.diff(numbers, back.numbers)
            if (diff.isNotEmpty()) problems.add("الملف اللي اتكتب أرقامه مختلفة عن اللي اتقرا: " + diff.joinToString(" · "))
            if (back.manifest == null) problems.add("الملف اللي اتكتب مفيهوش بيان (_manifest)")
            else if (back.manifest.fingerprint != manifest.fingerprint ||
                (back.manifest.claimedFingerprint ?: manifest.fingerprint) != manifest.fingerprint
            ) {
                problems.add("بصمة البيان مش مطابقة لأرقام الملف")
            }
            val verifyMs = System.currentTimeMillis() - verifyStart

            return Written(manifest, back.numbers, target.length(), exportMs, verifyMs, writeMs, problems)
        } finally {
            body.delete()
        }
    }

    private fun newTemp(kind: String): File {
        tmpDir.mkdirs()
        val f = File(tmpDir, "almandoub-backup-$kind-${System.nanoTime()}.json.gz")
        f.deleteOnExit()
        return f
    }
}
