package com.almandoub.nativeapp

import java.io.File

/**
 * **صور المستندات** (قرار مينا، ١ يناير ٢٠٢٧): ملفات على القرص، **مش BLOB في القاعدة**.
 *
 * ليه: صورة فاتورة ٢-٣ ميجا. لو دخلت جدول، كل قراءة صف بتسحبها في الرام، والنسخة الاحتياطية
 * بتكبر بمئات الميجا، والاستيراد بيقع على تليفون ضعيف. الملف على القرص بيتقرا لما الشاشة
 * تطلبه بس، والقاعدة بتشيل **قايمة** صغيرة (اسم الملف وحجمه وتاريخه).
 *
 * القاعدة اللي بتحكم:
 * - الصورة لازم تكون **JPEG أو PNG** بالبصمة (أول بايتات)، مش بالامتداد — امتداد مزوّر
 *   ما يخليش ملف تنفيذي يتخزن ويترجع للشاشة كصورة.
 * - سقف الحجم لكل صورة، وسقف عدد لكل مستند (الشاشتين بيعرضوا سلايدر، مش أرشيف).
 * - حذف المستند بيشيل صوره من القرص — مفيش ملفات يتيمة بتاكل مساحة التليفون.
 */
class Photos(private val sql: Sql, private val dir: File, private val fixedSeal: PhotoSeal? = null) {

    companion object {
        /** سقف الصورة الواحدة — ٥ ميجا بعد التصغير في الشاشة. */
        const val MAX_BYTES = 5 * 1024 * 1024

        /** سقف عدد الصور للمستند الواحد. */
        const val MAX_PER_DOC = 5

        const val TABLE = "doc_photos"

        /** البصمات المقبولة: JPEG (`FF D8 FF`) وPNG (`89 50 4E 47`). */
        fun kindOf(bytes: ByteArray): String? {
            if (bytes.size < 8) return null
            if (bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()) return "jpg"
            if (bytes[0] == 0x89.toByte() && bytes[1] == 'P'.code.toByte() &&
                bytes[2] == 'N'.code.toByte() && bytes[3] == 'G'.code.toByte()
            ) return "png"
            return null
        }

        /**
         * **مسار الصورة لازم يفضل جوه مجلد الصور** (٢ يناير ٢٠٢٧).
         *
         * المسار ده بييجي من القاعدة، والقاعدة بتترجع من نسخة احتياطية — يعني ملف ممكن حد
         * يعدّله. مسار زي `../../databases/almandoub.db` كان بيخلّي `File(dir, file)` يطلع بره
         * مجلد الصور: قراءة أي ملف في التطبيق، و**مسح أي ملف** عند حذف المستند.
         *
         * المسموح: نسبي، مفيش `..` ولا شرطة عكسية ولا حرف تحكم، ومفيش جزء فاضي.
         */
        fun isSafeRelative(relative: String): Boolean {
            val p = relative.trim()
            if (p.isEmpty() || p.length > 200) return false
            if (p.startsWith("/") || p.startsWith("\\")) return false
            if (p.contains('\\') || p.contains("..") || p.contains("//")) return false
            if (p.any { it.code < 0x20 }) return false
            return p.split('/').all { it.isNotEmpty() && it != "." }
        }

        /** اسم ملف بديل بيرجع لما المسار مش آمن — ملف مش موجود، فمفيش قراءة ولا مسح. */
        private const val UNSAFE = ".unsafe-path"

        /**
         * **مزوّد مفتاح التشفير** — التطبيق بيحطه مرة واحدة عند بدء التشغيل (`AlmandoubApp`)،
         * وبيتادى منه أول مرة تحتاج مفتاح. لو مش موجود: الصور تتكتب خام (زي الأول) —
         * والتستات بتشتغل كده.
         */
        @Volatile
        var sealProvider: (() -> PhotoSeal?)? = null
    }

    /** المفتاح المستخدم فعلًا: اللي التست حتّه، أو مزوّد التطبيق، أو من غير تشفير. */
    private fun sealOrNull(): PhotoSeal? = fixedSeal ?: sealProvider?.invoke()

    data class Photo(
        val id: String,
        val docId: String,
        /** مسار نسبي جوه مجلد الصور: `<docId>/<id>.<ext>`. */
        val file: String,
        val bytes: Long,
        val createdMs: Long,
        val createdBy: String,
    ) {
        val exists: Boolean get() = file.isNotBlank()
    }

    fun ensureTable() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS doc_photos (
                id TEXT PRIMARY KEY, doc_id TEXT, file TEXT, bytes INTEGER, created_ms INTEGER, created_by TEXT
            )""",
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_photo_doc ON doc_photos(doc_id)")
    }

    /** صور مستند واحد — الأحدث الأول. */
    fun list(docId: String): List<Photo> = sql.query(
        "SELECT id, COALESCE(doc_id,''), COALESCE(file,''), COALESCE(bytes,0), COALESCE(created_ms,0), COALESCE(created_by,'')" +
            " FROM doc_photos WHERE doc_id = ? ORDER BY created_ms, id",
        listOf(docId),
    ).map {
        Photo(
            id = it[0] as String,
            docId = it[1] as String? ?: "",
            file = it[2] as String? ?: "",
            bytes = (it[3] as Number).toLong(),
            createdMs = (it[4] as Number).toLong(),
            createdBy = it[5] as String? ?: "",
        )
    }

    /** كل الصور — لعدّاد النسخة الاحتياطية وشاشة «الصور الناقصة». */
    fun all(): List<Photo> = sql.query(
        "SELECT id, COALESCE(doc_id,''), COALESCE(file,''), COALESCE(bytes,0), COALESCE(created_ms,0), COALESCE(created_by,'')" +
            " FROM doc_photos ORDER BY doc_id, created_ms, id",
        emptyList<String>(),
    ).map {
        Photo(
            id = it[0] as String,
            docId = it[1] as String? ?: "",
            file = it[2] as String? ?: "",
            bytes = (it[3] as Number).toLong(),
            createdMs = (it[4] as Number).toLong(),
            createdBy = it[5] as String? ?: "",
        )
    }

    /**
     * **ملف الصورة على القرص — مقفول جوه مجلد الصور** (٢ يناير ٢٠٢٧).
     *
     * المسار بيتحل بـ`canonicalFile` (بيشيل `..` وبيحل أي لينك)، ولو طلع بره المجلد بيرجع
     * ملف بديل مش موجود — فمفيش قراءة ولا مسح لحاجة بره. (المسار بييجي من النسخة الاحتياطية.)
     */
    fun fileOf(photo: Photo): File {
        val root = try { dir.canonicalFile } catch (e: Throwable) { dir.absoluteFile }
        if (!isSafeRelative(photo.file)) return File(root, UNSAFE)
        val candidate = try { File(root, photo.file).canonicalFile } catch (e: Throwable) { return File(root, UNSAFE) }
        val rootPath = root.path + File.separator
        return if (candidate.path.startsWith(rootPath)) candidate else File(root, UNSAFE)
    }

    /**
     * **إضافة صورة**: بترجّع (معرّف الصورة، سبب الرفض). واحدة منهم بس فيها قيمة.
     * الملف بيتكتب الأول (على القرص)، وبعد كده الصف — لو الكتابة فشلت مفيش صف يتيم.
     */
    fun add(docId: String, bytes: ByteArray, by: String = ""): Pair<String?, String?> {
        if (docId.isBlank()) return null to "المستند مش معروف."
        // **معرّف المستند جزء من المسار** — لو فيه `/` أو `..` المسار بيطلع بره مجلد الصور.
        if (!isSafeRelative(docId)) return null to "معرّف المستند مش صالح."
        if (bytes.isEmpty()) return null to "الصورة فاضية."
        if (bytes.size > MAX_BYTES) return null to "الصورة أكبر من ${MAX_BYTES / (1024 * 1024)} ميجا — صغّرها الأول."
        val kind = kindOf(bytes) ?: return null to "ده مش ملف صورة (JPEG أو PNG بس)."
        val existing = list(docId)
        if (existing.size >= MAX_PER_DOC) return null to "المستند ده عليه $MAX_PER_DOC صور — امسح واحدة الأول."
        val id = java.util.UUID.randomUUID().toString()
        val relative = docId + "/" + id + "." + kind
        val target = File(dir, relative)
        // **الصورة بتتكتب مشفّرة** (٢ يناير ٢٠٢٧): الملف ده صورة فاتورة فيها بيانات عميل.
        // لو التطبيق حط مزوّد مفتاح وهو مش راجع مفتاح، ما بنكتبش خام — بنرفض ونقول السبب.
        val s = sealOrNull()
        if (s == null && sealProvider != null) return null to "مفتاح تشفير الصور مش متاح — الصورة ما اتحفظتش."
        val sealed = (s ?: PlainPhotoSeal).seal(bytes) ?: return null to "مش قادر أشفّر الصورة — المفتاح مش متاح."
        return try {
            target.parentFile?.mkdirs()
            target.writeBytes(sealed)
            sql.exec(
                "INSERT INTO doc_photos(id, doc_id, file, bytes, created_ms, created_by) VALUES(?,?,?,?,?,?)",
                listOf(id, docId, relative, bytes.size.toLong(), System.currentTimeMillis(), by),
            )
            id to null
        } catch (e: Throwable) {
            target.delete()
            null to "مش قادر أحفظ الصورة: ${e.message ?: "خطأ في القرص"}"
        }
    }

    /** حذف صورة: الصف والملف مع بعض. */
    fun delete(photoId: String) {
        val photo = sql.query(
            "SELECT id, COALESCE(doc_id,''), COALESCE(file,''), COALESCE(bytes,0), COALESCE(created_ms,0), COALESCE(created_by,'')" +
                " FROM doc_photos WHERE id = ? LIMIT 1",
            listOf(photoId),
        ).firstOrNull() ?: return
        val file = photo[2] as? String ?: ""
        sql.exec("DELETE FROM doc_photos WHERE id = ?", listOf(photoId))
        if (file.isNotBlank() && isSafeRelative(file)) File(dir, file).delete()
    }

    /** **حذف كل صور مستند** — بيتنادى مع حذف المستند نفسه. */
    fun deleteForDoc(docId: String) {
        for (p in list(docId)) {
            sql.exec("DELETE FROM doc_photos WHERE id = ?", listOf(p.id))
            if (p.file.isNotBlank() && isSafeRelative(p.file)) File(dir, p.file).delete()
        }
        val folder = File(dir, docId)
        if (folder.isDirectory && (folder.list()?.isEmpty() ?: false)) folder.delete()
    }

    /**
     * **بايتات الصورة زي ما اتحفظت** (مشفّرة أو خام) — بترجّع الصورة الحقيقية بعد الفك.
     *
     * الصور القديمة (قبل التشفير) لسه بتتقرا زي ما هي؛ المشفّرة بتتفك بمفتاح التطبيق. لو المفتاح
     * مش متاح، بترجّع `null` — **مش بترجّع البايتات المشفّرة كأنها صورة**.
     */
    fun read(photo: Photo): ByteArray? {
        val file = fileOf(photo)
        if (!file.isFile) return null
        val raw = try { file.readBytes() } catch (e: Throwable) { return null }
        if (!AesGcmPhotoSeal.looksSealed(raw)) return raw
        val s = sealOrNull() ?: return null
        return s.open(raw)
    }

    /**
     * **تشغير الصور القديمة مرة واحدة** (٢ يناير ٢٠٢٧): كل ملف لسه خام وبيتأكد إنه صورة فعلًا
     * (JPEG/PNG بالبصمة) بيتشفّر مكانه (ملف مؤقت + إعادة تسمية، فمفيش صورة نصف مكتوبة).
     * بترجّع عدد اللي اتشفّر. ما بتلمسش أي حاجة لو مفيش مفتاح.
     */
    fun sealExisting(): Int {
        val s = sealOrNull() ?: return 0
        var done = 0
        for (p in all()) {
            val file = fileOf(p)
            if (!file.isFile) continue
            val raw = try { file.readBytes() } catch (e: Throwable) { continue }
            if (AesGcmPhotoSeal.looksSealed(raw)) continue
            if (kindOf(raw) == null) continue
            val sealed = s.seal(raw) ?: continue
            try {
                val tmp = File(file.parentFile, file.name + ".sealing")
                tmp.writeBytes(sealed)
                if (tmp.renameTo(file)) done++ else tmp.delete()
            } catch (e: Throwable) {
                // الملف فضل زي ما هو — نحاول تاني المرة الجاية.
            }
        }
        return done
    }

    /** **الصور الناقصة**: اللي في القاعدة والملف مش موجود على القرص (استعادة بلا نسخة صور). */
    fun missing(): List<Photo> = all().filter { !fileOf(it).isFile }
}
