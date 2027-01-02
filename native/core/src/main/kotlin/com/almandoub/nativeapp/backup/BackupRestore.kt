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
 * والنسخة اللي على الجهاز قبل الاستعادة بتتاخد في ملف مؤقت ([safetyCopy]) عشان لو التحقق بعدها
 * فشل، الرجوع يبقى ممكن بضغطة بدل ما يبقى كلام.
 */
class BackupRestore(private val store: BackupStore, private val tmpDir: File) {

    companion object {
        /** جداول البرنامج القديم اللي النسخة الجديدة مش بتكتبها — علامة إن الملف قديم. */
        private val OLD_APP_TABLES = setOf(
            "app_settings", "first_open", "orders", "notifications",
            "product_categories", "promotions", "branches", "product_stock",
        )

        /**
         * **اسم عربي للسطر اللي جاي من [BackupNumbers]** (عيب ٥٤): السطر ده مش اسم جدول — ده
         * `"price_lists: الجهاز 1 · الملف 0"` كامل، فـ`tableLabel(السطر)` بترجّع السطر زي ما هو
         * بالإنجليزي. بنترجم الجزء اللي قبل النقطتين بس ونسيب الأرقام زي ما هي.
         */
        internal fun named(line: String): String {
            val at = line.indexOf(':')
            if (at <= 0) return BackupReport.tableLabel(line)
            return BackupReport.tableLabel(line.substring(0, at)) + ":" + line.substring(at + 1)
        }
    }

    data class Inspection(
        val ok: Boolean,
        val manifest: BackupManifest?,
        val file: BackupNumbers.Numbers,
        val problems: List<String>,
        val ms: Long,
        val bytes: Long,
        val appSettings: org.json.JSONObject? = null,
        /** **تحذيرات مش رفض**: ملف قديم مفيهوش بيان، أو ملف البرنامج القديم قال إنه ناقص. */
        val warnings: List<String> = emptyList(),
        /** الملف من نسخة قديمة (مفيش بيان) — البيان اتبنى من محتواه. */
        val legacyFile: Boolean = false,
    )

    /** بوابة ما قبل الاستعادة: الملف مقابل بيانه، ومقابل اللي على الجهاز لو بنسترجع فوق بيانات موجودة. */
    fun inspect(file: File, device: BackupNumbers.Numbers? = null): Inspection {
        val read = try {
            BackupFile.read(file)
        } catch (e: BackupFile.PasswordRequired) {
            // **ملف مشفّر من غير كلمة سر** — مش ملف تالف. الشاشة هي اللي بتسأل الكلمة.
            throw e
        } catch (e: Throwable) {
            // ملف ناقص (تحميل قطع، واتساب قصّ الملف، تخزين تلف) — بيتقال بالاسم، ومش بيتكتب حاجة.
            return Inspection(
                false, null, BackupNumbers.Numbers(emptyMap(), emptyMap()),
                listOf("الملف مش مقروء — ناقص أو تالف (${e.javaClass.simpleName}: ${e.message})"),
                0, file.length(),
            )
        }
        val problems = ArrayList<String>()
        val warnings = ArrayList<String>()
        val readManifest = read.manifest
        // **ملف من البرنامج القديم** (٢ يناير ٢٠٢٧): مفيش `_meta.manifest` — البيان بيتبنى من
        // جداول الملف نفسه، والاستعادة بتكمّل بنفس التحقق اللي بعدها. مش رفض، بس **بتحذير**.
        // **ملف البرنامج القديم**: مفيش بيان **و**شايل جداول البرنامج القديم اللي البرنامج ده
        // مش بيكتبها (`orders` · `notifications` · `product_stock` …). الشرط التاني مهم: ملف
        // جديد اتولّد من غير بيان (اختبارات · أدوات) لازم يفضل بيتقارن بالحرف، وإلا «نسخة نست
        // المخزون» بتعدّي — `BackupRoundTripTest.file_that_lost_a_table_is_refused...` بيمسك ده.
        val legacy = readManifest == null && read.numbers.rows.keys.any { it in OLD_APP_TABLES }
        val m = readManifest ?: BackupManifest(
            format = BackupManifest.FORMAT,
            createdAt = "",
            appVersion = "",
            schemaVersion = 0,
            device = "",
            bytes = file.length(),
            exportMs = read.ms,
            numbers = read.numbers,
            note = "بيان مبني من محتوى الملف — الملف من نسخة قديمة مفيهوش بيان",
        )
        if (legacy) {
            warnings.add("الملف من نسخة قديمة من البرنامج (مفيهوش بيان الأرقام) — هنستورد اللي فيه.")
        }
        if (read.complete == false || read.missing.isNotEmpty()) {
            val what = if (read.missing.isEmpty()) "بيانات" else read.missing.joinToString(" · ")
            warnings.add("الملف ناقص: $what — اللي مش موجود فيه هيفضل فاضي على الجهاز.")
        }
        if (!legacy) {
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
            // **تثبيت جديد (مفيش ولا فاتورة على الجهاز)**: المقارنة على جداول الشغل بس —
            // الصفوف اللي في `settings`/`roles`/`members` البرنامج بيولّدها بنفسه، وكانت
            // بترفض أي نسخة من برنامج تاني على جهاز جديد. لو على الجهاز فواتير، المقارنة
            // الكاملة بترجع زي ما هي (ما نفتحش باب استبدال شغل موجود بنسخة ناقصة).
            // **المقارنة على كل جدول مش مملوك للبرنامج** (رجوع عن ob-49): أي جدول شغل على الجهاز
            // ومافيش صفوف منه في الملف = شغل هيضيع ⇒ رفض. لو الجهاز مفيهوش فواتير، المقارنة على
            // جداول الشغل بس (صفوف البرنامج نفسه مش شغل).
            val lost = if (device.count("invoices") == 0) {
                BackupNumbers.lostFromBusiness(read.numbers, device)
            } else {
                BackupNumbers.lostFrom(read.numbers, device)
            }
            if (lost.isNotEmpty()) {
                // **ملف من البرنامج القديم ما بيترفضش أبدًا بسبب المقارنة دي** (٢ يناير ٢٠٢٧):
                // ملف مينا فيه ١٠٬٨٣٢ فاتورة بس مفيهوش `price_lists` (الميزة جت بعده) — فجهازه
                // اللي فيه قايمة أسعار واحدة كان بيترفض، والتحذير اللي ظهر كان بيقول «من نسخة
                // قديمة» والاستعادة بتترفض من غير ما حد يعرف ليه. المقارنة بتتحول لـ**تحذير**
                // جوّه نفس دايلوج «نكمّل؟»: المستخدم بيشوف الجداول اللي هتتستبدل وبيوافق.
                // الحماية تفضل للملفات الجديدة (اللي فيها بيان) — دي ملف من نفس البرنامج،
                // ونقص جدول فيه معناه شغل حقيقي هيضيع.
                if (legacy) {
                    warnings.add(
                        "الملف مفيهوش: " + lost.joinToString(" · ") { named(it) } +
                            " — اللي على الجهاز في الجداول دي هيتم استبداله باللي في الملف.",
                    )
                } else {
                    problems.add("الملف مش شايل جداول موجودة على الجهاز: " + lost.joinToString(" · "))
                }
            }
        }
        if (read.numbers.totalRows == 0) problems.add("الملف مفيهوش ولا صف")
        return Inspection(
            problems.isEmpty(), m, read.numbers, problems, read.ms, file.length(), read.appSettings,
            warnings = warnings, legacyFile = legacy,
        )
    }

    /**
     * **اسم عربي للسطر اللي جاي من [BackupNumbers]** (عيب ٥٤): السطر ده مش اسم جدول — ده
     * `"price_lists: الجهاز 1 · الملف 0"` كامل، فـ`tableLabel(السطر)` بترجّع السطر زي ما هو
     * بالإنجليزي. بنترجم الجزء اللي قبل النقطتين بس ونسيب الأرقام زي ما هي.
     */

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
    fun verifyLanded(manifest: BackupManifest, sql: Sql? = null, legacyFile: Boolean = false): Landing {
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
        // **صفوف البرنامج اللي الملف مش شايلها مش فرق** (٢ يناير ٢٠٢٧): ملف مينا القديم كان
        // بيستورد ١٠٬٨٣٢ فاتورة و٥٤٬٢٨٧ بند صح، والتحقق بيرفضه بسبب ٨ أدوار وشركة وسطر سجل
        // البرنامج ولّدهم بنفسه ⇒ رجوع كامل والجهاز على حالته. الملف الجديد شايلهم فبيتقارنوا.
        val storedDiff = BackupNumbers.diff(manifest.numbers, stored, ignoreDeviceOnly = legacyFile)
        if (storedDiff.isNotEmpty()) {
            problems.add("اللي على الجهاز مش هو اللي في الملف: " + storedDiff.joinToString(" · "))
        }

        val projected = if (sql != null) BackupNumbers.fromSql(sql) else null
        if (projected != null) {
            val diff = BackupNumbers.diffProjected(manifest.numbers, projected, ignoreDeviceOnly = legacyFile)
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
        val file = File(tmpDir, "almandoub-before-restore-${System.nanoTime()}.json.gz")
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
