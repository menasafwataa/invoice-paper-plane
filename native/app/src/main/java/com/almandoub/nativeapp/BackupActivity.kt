package com.almandoub.nativeapp

import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.backup.BackupManifest
import com.almandoub.nativeapp.backup.BackupAppSettings
import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupReport
import com.almandoub.nativeapp.backup.BackupRestore
import com.almandoub.nativeapp.backup.BackupWriter
import java.io.File

/**
 * **شاشة النسخة الاحتياطية والاستعادة.**
 *
 * المبدأ اللي الشاشة دي مبنية عليه: مفيش «تم» من غير أرقام. النسخة بتتكتب، بتتقري تاني، وبتتقارن
 * بأرقام القاعدة قبل ما تتسلّم — والاستعادة بتترفض قبل ما تلمس القاعدة لو الملف ناقص، ولو الأرقام
 * بعدها مش مطابقة بترجع النسخة اللي كانت على الجهاز تلقائيًا.
 *
 * كل الشغل على خيط منفصل (مفيش تجميد للشاشة)، والنصوص كلها عربي RTL زي باقي البرنامج.
 */
class BackupActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private lateinit var col: LinearLayout

    /**
     * **نسخ الأمان بتتحط في مساحة دائمة** (`filesDir`) مش الكاش: أندرويد بيمسح `cacheDir`
     * تحت ضغط المساحة، والنسخة اللي بيترجع بيها ما ينفعش تختفي لوحدها.
     */
    private val safetyDir: File
        get() = File(filesDir, "safety").apply { if (!exists()) mkdirs() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            db = AndroidDb.get(this)
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun build() {
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 96)
        }
        val scroll = ScrollView(this); scroll.addView(col)

        val top = card()
        top.addView(title("النسخة الاحتياطية"))
        status = small("النسخة بتطلع ملف واحد فيه كل حاجة، والأرقام بتتكتب جواه.")
        top.addView(status)
        val make = Tokens.action(this, "اعمل نسخة احتياطية", primary = true)
        make.setOnClickListener { askWhereToSave() }
        top.addView(make)
        val restore = Tokens.action(this, "استرجع من ملف")
        restore.setOnClickListener { askWhichFile() }
        top.addView(restore)

        // **«احفظ الفواتير»**: البرنامج اللي مينا جاي منه. الكود كان جاهز ومتست بس مش موصول
        // بأي زرار — فالمستخدم ما كانش يقدر يستورد بياناته. الاستيراد بيكتب فوق اللي على
        // الجهاز، فبنأكد قبل ما نبدأ، وبناخد نسخة أمان الأول.
        val hafez = Tokens.action(this, "استورد من احفظ الفواتير")
        hafez.setOnClickListener { confirmHafez() }
        top.addView(hafez)
        col.addView(top)

        val data = card()
        data.addView(title("اللي على الجهاز دلوقتي"))
        val device = deviceNumbers()
        if (device == null) {
            data.addView(small("مفيش بيانات على الجهاز."))
        } else {
            data.addView(row("إجمالي الصفوف", BackupReport.count(device.totalRows)))
            for (line in BackupReport.tableLines(device, 12)) data.addView(small(line))
        }
        val check = db.importCheckLine()
        if (!check.isNullOrBlank()) data.addView(small(check))
        col.addView(data)

        // **نسخ اللي قبل الاستعادة**: بتفضل على الجهاز (آخر ٣)، والزرار ده بيرجّعها بضغطة —
        // من غير ما المستخدم يدوّر على ملف في مدير الملفات.
        val safetyCopies = BackupRestore.pruneSafetyCopies(safetyDir)
        if (safetyCopies.isNotEmpty()) {
            val safetyCard = card()
            safetyCard.addView(title("النسخ اللي قبل الاستعادة"))
            safetyCard.addView(
                small("اللي كان على الجهاز قبل كل استعادة — آخر ٣ نسخ. لو اكتشفت بعد يوم إن رقم غلط، ارجع من هنا."),
            )
            for (f in safetyCopies) {
                val label = java.text.SimpleDateFormat("dd-MM-yyyy HH:mm", java.util.Locale.US)
                    .format(java.util.Date(f.lastModified()))
                safetyCard.addView(
                    Tokens.action(this, "رجّع نسخة $label").apply {
                        setOnClickListener { confirmSafetyRestore(f, label) }
                    },
                )
            }
            col.addView(safetyCard)
        }

        body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        col.addView(body)

        setContentView(scroll)
    }

    // ---------- نسخة ----------

    private fun askWhereToSave() {
        val name = "sales-backup-" + java.text.SimpleDateFormat("yyyy-MM-dd'T'HH-mm-ss", java.util.Locale.US)
            .format(java.util.Date()) + ".json.gz"
        val i = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/gzip"
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(i, 71)
    }

    private fun writeBackupTo(uri: android.net.Uri) {
        status.text = "بيكتب النسخة…"
        Thread {
            val tmp = File(cacheDir, "almandoub-backup-out-${System.nanoTime()}.json.gz")
            try {
                val started = System.currentTimeMillis()
                db.setBackupAppSettings(AppSettingsBackup.capture(this))
                val written = withReadOnlySql { sql ->
                    BackupWriter(db, cacheDir, versionName(), "android", sql).writeToFile(tmp)
                }
                if (!written.ok) {
                    show("النسخة ما طلعتش سليمة — مش هتتسلّم", written.problems.map { "⚠ $it" })
                    return@Thread
                }
                // **الوجهة بتتمسح لو الكتابة اتقطعت**: الملف الناقص ما يفضلش بنفس اسم النسخة
                // الصح، وإلا المستخدم يفتكره نسخة سليمة ويكتشف بعدين إنه من غير نسخة.
                val expected = tmp.length()
                val copied = try {
                    val out = contentResolver.openOutputStream(uri)
                        ?: throw IllegalStateException("مش قادر يكتب الملف في المكان اللي اخترته")
                    out.use { o -> tmp.inputStream().use { it.copyTo(o, 1 shl 16) } }
                } catch (e: Throwable) {
                    val gone = deleteDestination(uri)
                    throw IllegalStateException(
                        "الكتابة على المكان اللي اخترته اتقطعت" +
                            (if (gone) " — والملف الناقص اتمسح" else " — امسح الملف الناقص اللي هناك"),
                        e,
                    )
                }
                if (!BackupRestore.destinationComplete(expected, copied)) {
                    val gone = deleteDestination(uri)
                    throw IllegalStateException(
                        "الملف اللي وصل للمكان اللي اخترته مش كامل ($copied من $expected بايت)" +
                            (if (gone) " — واتمسح" else " — امسحه بنفسك"),
                    )
                }
                val total = System.currentTimeMillis() - started
                val lines = ArrayList<String>()
                lines.add("الملف: " + BackupReport.summary(written.numbers))
                lines.add("حجم الملف: " + String.format(java.util.Locale.US, "%.1f", written.bytes / 1024.0 / 1024.0) + " ميجا")
                lines.add("الكتابة " + BackupReport.duration(written.exportMs) + " · التحقق " + BackupReport.duration(written.verifyMs))
                lines.addAll(BackupReport.tableLines(written.numbers))
                show(
                    "✓ النسخة اتحفظت — كل الأرقام مطابقة (في " + BackupReport.duration(total) + ")",
                    lines,
                )
            } catch (e: Throwable) {
                show("النسخة فشلت", listOf("${e.javaClass.simpleName}: ${e.message}"))
            } finally {
                tmp.delete()
            }
        }.start()
    }

    // ---------- استعادة ----------

    /** تأكيد قبل الكتابة فوق البيانات — الاستيراد بيستبدل اللي على الجهاز. */
    private fun confirmHafez() {
        val before = try { deviceNumbers() } catch (e: Throwable) { null }
        val now = if (before == null) "الجهاز فاضي حاليًا." else
            "اللي على الجهاز دلوقتي: " + BackupReport.count(before.totalRows) + " صف."
        Tokens.dialog(this)
            .setTitle("استيراد من احفظ الفواتير")
            .setMessage(
                "ده هيستبدل البيانات اللي على الجهاز. نسخة أمان بتتاخد الأول. تكمل؟\n\n" + now,
            )
            .setPositiveButton("كمّل") { _, _ -> pickHafezFile() }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun pickHafezFile() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            // **مفيش شرط امتداد**: النوع بيتحدد من أول بايتات الملف (gzip ولا SQLite).
            type = "*/*"
        }
        startActivityForResult(i, 73)
    }

    /**
     * **استيراد «احفظ الفواتير»** — نفس مبدأ الاستعادة: نسخة أمان، قاعدة مرحلة، تبديل مرة
     * واحدة، وأرقام بتتعرض في الآخر. ولو أي حاجة وقعت، اللي كان على الجهاز بيرجع.
     */
    private fun importHafezFrom(uri: android.net.Uri) {
        status.text = "بيقرا الملف…"
        Thread {
            var safety: File? = null
            val src = File(cacheDir, "hafez-in-${System.nanoTime()}.db")
            try {
                contentResolver.openInputStream(uri)?.use { input ->
                    src.outputStream().use { input.copyTo(it, 1 shl 16) }
                } ?: throw IllegalStateException("مش قادر أقرا الملف")

                val head = ByteArray(15)
                val got = src.inputStream().use { it.read(head) }
                val isSqlite = got == 15 && String(head, Charsets.US_ASCII) == "SQLite format 3"

                // **نسخة أمان الأول** — نفس اللي بتعمله الاستعادة.
                safety = BackupRestore(db, safetyDir).safetyCopy()
                val started = System.currentTimeMillis()
                runOnUiThread { status.text = "بيستورد…" }

                if (!isSqlite) {
                    // ملف نسخة احتياطية مندوب → نفس مسار الاستعادة بالتحقق الكامل.
                    runOnUiThread { status.text = "الملف ده نسخة احتياطية — بيروح لمسار الاستعادة" }
                    try { src.delete() } catch (ignored: Throwable) {}
                    restoreFrom(uri)
                    return@Thread
                } else {
                    val stats = AndroidDb.importHafezStaged(
                        this,
                        src,
                        onProgress = { line -> runOnUiThread { status.text = "بيستورد… $line" } },
                    )
                    db = AndroidDb.get(this)
                    val secs = (System.currentTimeMillis() - started) / 1000.0
                    val after = deviceNumbers()
                    val lines = ArrayList<String>()
                    lines.add("فاتورة: " + stats.invoices + " · بند: " + stats.items + " · سند: " + stats.payments)
                    lines.add("الصفوف على الجهاز: " + BackupReport.count(after?.totalRows ?: 0))
                    lines.add("الوقت: " + String.format(java.util.Locale.US, "%.1f", secs) + " ثانية")
                    // **تحقق بعد الاستيراد**: لو مفيش فواتير خالص على الجهاز، الاستيراد ما جابش
                    // حاجة — بنرجّع النسخة اللي كانت قبل ما نلمسها.
                    if ((after?.totalRows ?: 0) <= 0L) {
                        safety?.let { back ->
                            AndroidDb.importStaged(this, back.inputStream())
                            db = AndroidDb.get(this)
                        }
                        show("الاستيراد ما جابش بيانات — رجّعت اللي كان على الجهاز", lines)
                        return@Thread
                    }
                    show("✓ استيراد احفظ الفواتير تم", lines)
                }
                build()
            } catch (e: Throwable) {
                val back = safety
                if (back != null) {
                    try {
                        AndroidDb.importStaged(this, back.inputStream())
                        db = AndroidDb.get(this)
                    } catch (ignored: Throwable) {}
                }
                show(
                    "الاستيراد وقف" + (if (back != null) " — رجّعت اللي كان على الجهاز" else ""),
                    listOf((e.message ?: e.javaClass.simpleName)),
                )
            } finally {
                try { src.delete() } catch (ignored: Throwable) {}
                BackupRestore.pruneSafetyCopies(safetyDir)
            }
        }
    }

    /**
     * **رجوع لنسخة أمان**: نفس بوابة الاستعادة بالحرف (`restoreFile`)، بس من ملف على الجهاز —
     * ونسخة أمان من اللي عليه دلوقتي بتتاخد الأول، فالرجوع نفسه بيرجع.
     */
    private fun confirmSafetyRestore(file: File, label: String) {
        val before = try { deviceNumbers() } catch (e: Throwable) { null }
        val now = if (before == null) "الجهاز فاضي حاليًا."
        else "اللي على الجهاز دلوقتي: " + BackupReport.count(before.totalRows) + " صف."
        Tokens.dialog(this)
            .setTitle("رجوع لنسخة " + label)
            .setMessage("هيترجع اللي كان على الجهاز قبل الاستعادة. نسخة أمان من اللي عليه دلوقتي بتتاخد الأول.\n\n" + now)
            .setPositiveButton("كمّل") { _, _ ->
                status.text = "بيرجع النسخة…"
                Thread { restoreFile(file, deleteAfter = false) }.start()
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun askWhichFile() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        startActivityForResult(i, 72)
    }

    private fun restoreFrom(uri: android.net.Uri) {
        status.text = "بيقرا الملف…"
        Thread {
            val file = File(cacheDir, "almandoub-restore-in-${System.nanoTime()}.json.gz")
            try {
                contentResolver.openInputStream(uri)?.use { input ->
                    file.outputStream().use { input.copyTo(it, 1 shl 16) }
                } ?: throw IllegalStateException("مش قادر أقرا الملف")
            } catch (e: Throwable) {
                show("الاستعادة فشلت — القاعدة القديمة زي ما هي", listOf("${e.javaClass.simpleName}: ${e.message}"))
                file.delete()
                return@Thread
            }
            restoreFile(file, deleteAfter = true)
        }.start()
    }

    /**
     * **مسار الاستعادة نفسه** لأي ملف على الجهاز: بوابة ← نسخة أمان ← قاعدة مرحلة ← تحقق ← رجوع.
     * [deleteAfter] بيفرّق بين ملف اتنسخ من اللي المستخدم اختاره (بيتشال) ونسخة أمان محفوظة (بتفضل).
     */
    private fun restoreFile(file: File, deleteAfter: Boolean) {
        var safety: File? = null
        try {
            // ١) البوابة: الملف مقابل بيانه، ومقابل اللي على الجهاز. مفيش كتابة قبل كده.
            val before = deviceNumbers()
            val restore = BackupRestore(db, safetyDir)
            val inspection = restore.inspect(file, before)
            if (!inspection.ok) {
                show("الاستعادة اترفضت — القاعدة ما اتلمستش", inspection.problems.map { "⚠ $it" })
                return
            }
            val manifest = inspection.manifest
            if (manifest == null) {
                show("الاستعادة اترفضت — الملف مفيهوش بيان أرقام", listOf("الملف مش نسخة من المندوب"))
                return
            }
            inspection.appSettings?.let { BackupAppSettings.decode(it) }
            val appSettingsBefore = AppSettingsBackup.capture(this)
            db.setBackupAppSettings(appSettingsBefore)
            runOnUiThread { status.text = "بيسترجع…" }

            // ٢) نسخة أمان من اللي على الجهاز، عشان الرجوع يبقى ممكن لو الأرقام ما طابقتش.
            safety = restore.safetyCopy()

            // ٣) الاستعادة على قاعدة مرحلة والتبديل مرة واحدة (مسار AndroidDb المُختبر).
            val stats = AndroidDb.importStaged(
                this,
                file.inputStream(),
                onProgress = { p ->
                    runOnUiThread { status.text = "بيسترجع… " + p.table + ": " + BackupReport.count(p.rows) }
                },
            )
            db = AndroidDb.get(this)

            // ٤) التحقق بعد الاستعادة: كل جدول وكل مجموع فلوس.
            val landing = withReadOnlySql { sql -> BackupRestore(db, safetyDir).verifyLanded(manifest, sql) }
            if (landing.ok) {
                try {
                    val settings = inspection.appSettings
                    if (settings != null) AppSettingsBackup.restore(this, settings)
                } catch (settingsError: Throwable) {
                    val back = safety
                    if (back != null) {
                        AndroidDb.importStaged(this, back.inputStream())
                        db = AndroidDb.get(this)
                    }
                    try { AppSettingsBackup.restore(this, appSettingsBefore) } catch (ignored: Throwable) {}
                    show(
                        "الاستعادة فشلت أثناء إعدادات المحل — رجّعت النسخة السابقة",
                        listOf("${settingsError.javaClass.simpleName}: ${settingsError.message}"),
                    )
                    return
                }
                val lines = ArrayList<String>()
                lines.add("الملف: " + BackupReport.summary(landing.expected))
                lines.add("نزل: " + BackupReport.count(stats.rows) + " صف في " + BackupReport.duration(stats.ms))
                lines.add("التحقق " + BackupReport.duration(landing.ms))
                // **نسخة اللي قبل الاستعادة بتفضل على الجهاز**: لو رقم غلط اتكشف بعد يوم،
                // الرجوع يبقى بضغطة — آخر ٣ نسخ بتتساب.
                safety?.let { lines.add("نسخة اللي قبل الاستعادة: " + it.name + " (على الجهاز)") }
                lines.addAll(BackupReport.tableLines(landing.stored))
                show("✓ الاستعادة تمت — كل الأرقام مطابقة للبيان", lines)
            } else {
                // ٥) الأرقام مش مطابقة: بترجع النسخة اللي كانت قبل الاستعادة.
                runOnUiThread { status.text = "الأرقام مش مطابقة — بيرجّع النسخة القديمة…" }
                val back = safety
                if (back != null) {
                    AndroidDb.importStaged(this, back.inputStream())
                    db = AndroidDb.get(this)
                }
                try { AppSettingsBackup.restore(this, appSettingsBefore) } catch (ignored: Throwable) {}
                show(
                    if (back != null) "⚠ الأرقام ما طابقتش — رجّعت البيانات اللي كانت على الجهاز"
                    else "⚠ الأرقام ما طابقتش — والجهاز كان فاضي قبلها",
                    landing.problems.map { "⚠ $it" },
                )
            }
        } catch (e: Throwable) {
            show("الاستعادة فشلت — القاعدة القديمة زي ما هي", listOf("${e.javaClass.simpleName}: ${e.message}"))
        } finally {
            if (deleteAfter) file.delete()
            // **نسخة الأمان ما بتتمسحش بعد استعادة ناجحة** — بس الأقدم من آخر ٣ بيتشال.
            BackupRestore.pruneSafetyCopies(safetyDir)
        }
    }

    @Deprecated("Activity result without AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        when (requestCode) {
            71 -> writeBackupTo(uri)
            72 -> restoreFrom(uri)
            73 -> importHafezFrom(uri)
        }
    }

    // ---------- أدوات ----------

    /**
     * **مسح الوجهة لما الكتابة تفشل**: عبر `DocumentsContract` الأول (ده اللي بيشتغل مع
     * «احفظ في»)، وبعده المسح العادي. بترجع `true` لو الملف الناقص اتشال فعلًا.
     */
    private fun deleteDestination(uri: android.net.Uri): Boolean {
        try {
            if (android.provider.DocumentsContract.deleteDocument(contentResolver, uri)) return true
        } catch (ignored: Throwable) {
        }
        return try {
            contentResolver.delete(uri, null, null) > 0
        } catch (ignored: Throwable) {
            false
        }
    }

    private fun versionName(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"
    } catch (e: Throwable) { "?" }

    /** أرقام الجداول اللي الشاشات بتقرا منها — للمقارنة قبل النسخة وبعد الاستعادة. */
    private fun deviceNumbers(): BackupNumbers.Numbers? = withReadOnlySql { sql ->
        if (sql == null) null else BackupNumbers.fromSql(sql)
    }

    /**
     * **وصول للقاعدة للقراءة فقط** للمقارنة. مفتوح على نفس ملف القاعدة اللي التطبيق شغال عليه،
     * ومتقفل بعد الاستخدام. لو ما فتحش (قاعدة قديمة/تالفة) بنكمل من غير المقارنة دي — التحقق
     * من الملف نفسه بيفضل شغال.
     */
    private fun <T> withReadOnlySql(block: (Sql?) -> T): T {
        val file = getDatabasePath("almandoub-native.db")
        if (!file.exists()) return block(null)
        val raw = try {
            SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY)
        } catch (e: Throwable) {
            return block(null)
        }
        return try {
            block(AndroidSql(raw))
        } finally {
            try { raw.close() } catch (ignored: Throwable) {}
        }
    }

    private fun show(headline: String, lines: List<String>) {
        runOnUiThread {
            status.text = headline
            body.removeAllViews()
            val card = card()
            card.addView(title("التقرير"))
            for (l in lines) card.addView(small(l))
            body.addView(card)
        }
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        background = Tokens.plate(this@BackupActivity, Tokens.cream1, Tokens.border)
        setPadding(20, 12, 20, 22)
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { setMargins(0, 10, 0, 6) }
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 19f
        setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"
        textSize = 16f
        setTextColor(Tokens.textPrimary)
        setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textMuted)
        setPadding(0, 8, 0, 4)
    }
}
