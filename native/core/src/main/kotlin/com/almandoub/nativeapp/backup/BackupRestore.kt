package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Sql
import java.io.File
import java.time.Instant

/**
 * **الاستعادة بتحقق قبلها وبعدها.**
 *
 * - قبل: الملف بيقرا ويتقارن ببيانه هو. ملف ناقص أو متعدّل بيترفض هنا، وما بيلمسش قاعدة الجهاز
 *   خالص — دي البوابة اللي بتوقف «استرجعت فمسحت الشغل».
 * - بعد: بعد ما القاعدة تتبدّل، بنقرا اللي نزل فعلًا ونقارنه بالبيان: عدد كل جدول ومجموع كل عمود
 *   فلوس. الفرق بيطلع بالاسم والرقمين، مش «تم» وهي مش تم.
 *
 * والنسخة اللي على الجهاز قبل الاستعادة بتتاخد في ملف ([safetyCopy]) عشان لو التحقق بعدها
 * فشل، الرجوع يبقى ممكن بضغطة بدل ما يبقى كلام. الملف ده بيتحط في مساحة **دائمة** (`filesDir`،
 * مش `cacheDir` — أندرويد بيمسح الكاش تحت ضغط المساحة) و**ما بيتمسحش بعد استعادة ناجحة**:
 * آخر [KEEP_SAFETY] نسخ بتتساب ([pruneSafetyCopies]).
 */
class BackupRestore(private val store: BackupStore, private val tmpDir: File) {

    companion object {
        /** **آخر ٣ نسخ أمان بتتساب** — الرجوع بعد يوم أو بعد أسبوع لازم يبقى ممكن. */
        const val KEEP_SAFETY = 3

        /** بداية اسم ملف نسخة الأمان — التنضيف بيمشي عليه. */
        const val SAFETY_PREFIX = "almandoub-before-restore-"

        /**
         * **آخر [keep] نسخ أمان بس**، والباقي بيتشال (الأقدم الأول).
         * الترتيب بتاريخ الملف مش باسمه: الاسم فيه `nanoTime` مش رقم بيتقرا أبجديًا.
         */
        fun pruneSafetyCopies(dir: File, keep: Int = KEEP_SAFETY): List<File> {
            val all = dir.listFiles { f -> f.isFile && f.name.startsWith(SAFETY_PREFIX) }
                ?.sortedByDescending { it.lastModified() } ?: return emptyList()
            for (f in all.drop(keep)) f.delete()
            return all.take(keep)
        }

        /**
         * **الملف اللي وصل للوجهة لازم يكون بنفس طول اللي اتكتب** — وإلا الكتابة اتقطعت
         * والملف الناقص بيتشال بدل ما يفضل بنفس اسم النسخة الصح.
         */
        fun destinationComplete(expected: Long, actual: Long): Boolean = expected > 0 && expected == actual
    }

    data class Inspection(
        val ok: Boolean,
        val manifest: BackupManifest?,
        val file: BackupNumbers.Numbers,
        val problems: List<String>,
        val ms: Long,
        val bytes: Long,
        val appSettings: org.json.JSONObject? = null,
    )

    /** بوابة ما قبل الاستعادة: الملف مقابل بيانه، ومقابل اللي على الجهاز لو بنسترجع فوق بيانات موجودة. */
    fun inspect(file: File, device: BackupNumbers.Numbers? = null): Inspection {
        val read = try {
            BackupFile.read(file)
        } catch (e: Throwable) {
            // ملف ناقص (تحميل قطع، واتساب قصّ الملف، تخزين تلف) — بيتقال بالاسم، ومش بيتكتب حاجة.
            return Inspection(
                false, null, BackupNumbers.Numbers(emptyMap(), emptyMap()),
                listOf("الملف مش مقروء — ناقص أو تالف (${e.javaClass.simpleName}: ${e.message})"),
                0, file.length(),
            )
        }
        val problems = ArrayList<String>()
        val m = read.manifest
        if (m == null) {
            problems.add("الملف مش نسخة من المندوب — مفيهوش بيان الأرقام (_meta.manifest)")
        } else {
            if (m.claimedFingerprint != null && m.claimedFingerprint != m.numbers.fingerprint()) {
                problems.add("بيان الملف متعدّل — بصمته مش مطابقة لأرقامه")
            }
            val diff = BackupNumbers.diff(m.numbers, read.numbers)
            if (diff.isNotEmpty()) {
                problems.add("الملف ناقص أو متعدّل عن بيانه: " + diff.joinToString(" · "))
            }
            if (m.format > BackupManifest.FORMAT) {
                problems.add("الملف من نسخة أحدث من البرنامج (شكل ${m.format})")
            }
        }
        // **استعادة فوق بيانات موجودة**: الملف لازم يشيل كل اللي على الجهاز. الملف اللي نسي
        // جدول (مخزون أو بنود) سليم في ذاته — والبيان بيقول الحقيقة — فالمقارنة دي هي اللي بتمسكه.
        if (device != null && device.totalRows > 0) {
            val lost = BackupNumbers.lostFrom(read.numbers, device)
            if (lost.isNotEmpty()) {
                problems.add("الملف مش شايل جداول موجودة على الجهاز: " + lost.joinToString(" · "))
            }
        }
        if (read.numbers.totalRows == 0) problems.add("الملف مفيهوش ولا صف")
        return Inspection(problems.isEmpty(), m, read.numbers, problems, read.ms, file.length(), read.appSettings)
    }

    data class Landing(
        val ok: Boolean,
        /** أرقام البيان اللي المفروض نزلت. */
        val expected: BackupNumbers.Numbers,
        /** أرقام الجهاز من قراءة القاعدة (القطع الأصلية) — يعني نفس الملف اللي دخل. */
        val stored: BackupNumbers.Numbers,
        /** أرقام الجداول اللي الشاشات بتقرا منها (لو فيه وصول للقاعدة). */
        val projected: BackupNumbers.Numbers?,
        val importCheck: String?,
        val problems: List<String>,
        val ms: Long,
    )

    /**
     * بوابة ما بعد الاستعادة: اللي نزل على الجهاز مقابل البيان.
     * [sql] لو متاح (فتح القاعدة للقراءة فقط) بيتقارن كل جدول وكل مجموع فلوس.
     */
    fun verifyLanded(manifest: BackupManifest, sql: Sql? = null): Landing {
        val started = System.currentTimeMillis()
        val problems = ArrayList<String>()

        val stored = try {
            val tmp = File(tmpDir, "almandoub-verify-${System.nanoTime()}.json.gz")
            try {
                tmp.outputStream().use { store.exportBackup(it) }
                BackupFile.read(tmp).numbers
            } finally {
                tmp.delete()
            }
        } catch (e: Throwable) {
            problems.add("مش قادر أقرا اللي نزل على الجهاز: ${e.message}")
            BackupNumbers.Numbers(emptyMap(), emptyMap())
        }
        val storedDiff = BackupNumbers.diff(manifest.numbers, stored)
        if (storedDiff.isNotEmpty()) {
            problems.add("اللي على الجهاز مش هو اللي في الملف: " + storedDiff.joinToString(" · "))
        }

        val projected = if (sql != null) BackupNumbers.fromSql(sql) else null
        if (projected != null) {
            val diff = BackupNumbers.diffProjected(manifest.numbers, projected)
            if (diff.isNotEmpty()) {
                problems.add("جداول الجهاز مش مطابقة: " + diff.joinToString(" · "))
            }
        }

        return Landing(
            ok = problems.isEmpty(),
            expected = manifest.numbers,
            stored = stored,
            projected = projected,
            importCheck = store.importCheckLine(),
            problems = problems,
            ms = System.currentTimeMillis() - started,
        )
    }

    /**
     * **نسخة أمان قبل الاستعادة**: اللي على الجهاز دلوقتي في ملف. لو التحقق بعد الاستعادة فشل،
     * المستخدم بيرجع بيه. فاضية/مش موجودة يعني مفيش بيانات أصلًا.
     */
    fun safetyCopy(): File? {
        if (!store.hasData()) return null
        tmpDir.mkdirs()
        val file = File(tmpDir, SAFETY_PREFIX + System.nanoTime() + ".json.gz")
        val numbers = BackupFile.read(
            file.also { target ->
                val body = File(tmpDir, "almandoub-before-body-${System.nanoTime()}.json.gz")
                try {
                    body.outputStream().use { store.exportBackup(it) }
                    val manifest = BackupManifest(
                        createdAt = Instant.now().toString(),
                        appVersion = "before-restore",
                        schemaVersion = BackupStore.SCHEMA_VERSION,
                        device = "android",
                        bytes = body.length(),
                        exportMs = 0,
                        numbers = BackupFile.read(body).numbers,
                        note = "نسخة أمان اتاخدت قبل استعادة",
                    )
                    BackupFile.withManifest(body, target, manifest)
                } finally {
                    body.delete()
                }
            },
        )
        return if (numbers.numbers.totalRows > 0) file else { file.delete(); null }
    }

}
