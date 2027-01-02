package com.almandoub.nativeapp

import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.backup.BackupCrypto
import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupLimits
import com.almandoub.nativeapp.backup.BackupManifest
import com.almandoub.nativeapp.backup.BackupAppSettings
import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupReport
import com.almandoub.nativeapp.backup.BackupRestore
import com.almandoub.nativeapp.backup.BackupWriter
import com.almandoub.nativeapp.backup.copyBounded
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة** (١ يناير ٢٠٢٧): الاستعادة بتكتب فوق شغل صاحب الحساب، والصلاحية `backup`
        // مقفولة على المندوب والمشرف — والشاشة كانت بتفتح لأي دور.
        StoreInfo.refusalForPermission(this, "backup")?.let {
            setContentView(TextView(this).apply { text = it; textSize = 16f; setPadding(24, 48, 24, 24) })
            return
        }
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
        // **خمس أزرار بالترتيب اللي مينا حدده** (٢ يناير ٢٠٢٧): إكسل داخل وخارج، النسخة الاحتياطية
        // داخل وخارج، وأي برنامج حسابات تاني. **مفيش تبويبات** — كل حاجة على شاشة واحدة، وكل
        // زرار بيقول هو بيعمل إيه من غير ما المستخدم يفتح تبويب عشان يعرف.
        top.addView(Tokens.action(this, "استرداد إكسل").apply {
            setOnClickListener { startActivity(Intent(this@BackupActivity, ImportActivity::class.java)) }
        })
        top.addView(Tokens.action(this, "تصدير إكسل").apply {
            setOnClickListener { startActivity(Intent(this@BackupActivity, ExcelExportActivity::class.java)) }
        })
        val restore = Tokens.action(this, "استيراد نسخة احتياطية")
        restore.setOnClickListener { askWhichFile() }
        top.addView(restore)
        val make = Tokens.action(this, "نسخة احتياطية", primary = true)
        make.setOnClickListener { askWhereToSave() }
        top.addView(make)
        // **«استورد من برنامج تاني»**: اسم برنامج منافس كان مكتوب على الزرار، ومينا طلب اسم عام —
        // الاستيراد بيقبل ملف من أي برنامج حسابات، مش من برنامج واحد. الاستيراد بيكتب فوق اللي
        // على الجهاز، فبنأكد قبل ما نبدأ، وبناخد نسخة أمان الأول.
        val other = Tokens.action(this, "استورد من برنامج تاني")
        other.setOnClickListener { confirmHafez() }
        top.addView(other)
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

        // **الصور الناقصة** (عيب ٢١): النسخة الاحتياطية فيها **قايمة** الصور بس مش الصور نفسها.
        // من غير السطر ده، المستخدم يستعيد على تليفون تاني ويلاقي مربعات فاضية ومش عارف ليه.
        val photosCard = Tokens.card(this)
        photosCard.addView(title("صور المستندات"))
        val photosLine = small("بنتحقق…")
        photosCard.addView(photosLine)
        col.addView(photosCard)
        Thread {
            val missing = try { Photos(db.sql, File(filesDir, "photos")).missing() } catch (e: Throwable) { null }
            runOnUiThread {
                photosLine.text = when {
                    missing == null -> "مش قادر أقرا صور المستندات دلوقتي."
                    missing.isEmpty() -> "كل صور المستندات موجودة على الجهاز."
                    else -> "صور ناقصة: ${missing.size} صورة في ${missing.map { it.docId }.distinct().size} " +
                        "مستندات — النسخة الاحتياطية فيها قايمة الصور بس، مش الصور نفسها."
                }
            }
        }.apply { name = "photos-missing"; isDaemon = true }.start()

        // **النسخة التلقائية** (ob-96): بتتعمل لوحدها جوه التطبيق ومحدش كان شايفها.
        // الشاشة بتقول آخر نسخة، وتنبّه أسبوعي، وبتعرض آخر فشل، وبتفتح المجلد على طول.
        val auto = Tokens.card(this)
        auto.addView(title("النسخة التلقائية"))
        auto.addView(row("آخر نسخة", AutoBackupFiles.lastBackupLabel(this)))
        val todayCairo = java.time.LocalDate.now(BackupStore.CAIRO).toString()
        if (AutoBackupFiles.weeklyReminderDue(this, todayCairo)) {
            auto.addView(
                small("خد نسخة بره التليفون — درايف أو واتساب. النسخة اللي جوه التطبيق بتروح معاه."),
            )
        }
        auto.addView(
            small(
                "النسخة دي بتتعمل لوحدها كل يوم جوه التطبيق. **بتروح مع التطبيق**: لو اتشال أو " +
                    "التليفون ضاع مش هتلاقيها — النسخة اللي على درايف هي اللي بترجّع الشغل بعد إعادة التركيب.",
            ),
        )
        AutoBackupFiles.lastError(this)?.let { auto.addView(small("آخر محاولة فشلت: $it")) }
        val newest = try {
            AutoBackupFiles.existing(this).maxByOrNull { it.lastModified() }
        } catch (e: Throwable) {
            null
        }
        if (newest != null) {
            auto.addView(Tokens.action(this, "استعادة أحدث نسخة تلقائية").apply {
                setOnClickListener { restoreLocal(newest) }
            })
        } else {
            auto.addView(small("لسه مفيش نسخة تلقائية على الجهاز."))
        }
        col.addView(auto)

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
        // **كلمة السر الأول** (١ يناير ٢٠٢٧): النسخة بتتشفّر بيها، ومفيش نسخة بتطلع غير مشفّرة.
        BackupPasswordPrompt.ensure(this) { writeBackupNow(uri) }
    }

    private fun writeBackupNow(uri: android.net.Uri) {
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
                contentResolver.openOutputStream(uri)?.use { out ->
                    tmp.inputStream().use { it.copyTo(out, 1 shl 16) }
                } ?: throw IllegalStateException("مش قادر يكتب الملف في المكان اللي اخترته")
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
            .setTitle("استيراد من برنامج تاني")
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
                    // **سقف حجم**: الملف جاي من بره، ومن غير السقف ملف كبير بيملّي تخزين التطبيق.
                    src.outputStream().use { out -> input.copyBounded(out, BackupLimits.MAX_FILE_BYTES, "الملف") }
                } ?: throw IllegalStateException("مش قادر أقرا الملف")

                val head = ByteArray(15)
                val got = src.inputStream().use { it.read(head) }
                val isSqlite = got == 15 && String(head, Charsets.US_ASCII) == "SQLite format 3"

                // **نسخة أمان الأول** — نفس اللي بتعمله الاستعادة.
                safety = BackupRestore(db, cacheDir).safetyCopy()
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
                        safety?.let { back -> db = BackupOpen.rollback(this, back) }
                        show("الاستيراد ما جابش بيانات — رجّعت اللي كان على الجهاز", lines)
                        return@Thread
                    }
                    show("✓ الاستيراد من برنامج تاني تم", lines)
                }
                build()
            } catch (e: Throwable) {
                val back = safety
                if (back != null) {
                    try {
                        db = BackupOpen.rollback(this, back)
                    } catch (ignored: Throwable) {}
                }
                show(
                    "الاستيراد وقف" + (if (back != null) " — رجّعت اللي كان على الجهاز" else ""),
                    listOf((e.message ?: e.javaClass.simpleName)),
                )
            } finally {
                try { src.delete() } catch (ignored: Throwable) {}
                // **نسخة الأمان ما تفضلش في الكاش** (١ يناير ٢٠٢٧): دي نسخة كاملة من كل البيانات.
                try { safety?.delete() } catch (ignored: Throwable) {}
            }
        }
    }

    private fun askWhichFile() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        startActivityForResult(i, 72)
    }

    private fun restoreFrom(uri: android.net.Uri) {
        // **كلمة السر الأول** (لو فيه واحدة محفوظة، من غير سؤال): ملف النسخة ممكن يكون مشفّر.
        BackupPasswordPrompt.askExisting(this) { pass ->
            com.almandoub.nativeapp.backup.BackupPassword.set(pass)
            restoreNow(uri)
        }
    }

    /**
     * **استعادة من ملف جوه التطبيق** (ob-96): مجلد النسخ التلقائية مش ظاهر في منتقي الملفات،
     * فالمستخدم ما كانش يقدر يرجّع النسخة الوحيدة اللي البرنامج بيعملها لوحده.
     */
    private fun restoreLocal(file: File) {
        BackupPasswordPrompt.askExisting(this) { pass ->
            com.almandoub.nativeapp.backup.BackupPassword.set(pass)
            restoreNow(android.net.Uri.fromFile(file), localFile = file)
        }
    }

    private fun restoreNow(uri: android.net.Uri, localFile: File? = null) {
        status.text = "بيقرا الملف…"
        Thread {
            val file = File(cacheDir, "almandoub-restore-in-${System.nanoTime()}.json.gz")
            var safety: File? = null
            try {
                // **مصدر الملف**: من المنتقي (Uri) أو من مجلد النسخ التلقائية (ملف على القرص).
                (localFile?.inputStream() ?: contentResolver.openInputStream(uri))?.use { input ->
                    file.outputStream().use { out -> input.copyBounded(out, BackupLimits.MAX_FILE_BYTES, "الملف") }
                } ?: throw IllegalStateException("مش قادر أقرا الملف")

                // ١) البوابة: الملف مقابل بيانه، ومقابل اللي على الجهاز. مفيش كتابة قبل كده.
                val before = deviceNumbers()
                val restore = BackupRestore(db, cacheDir)
                val inspection = restore.inspect(file, before)
                if (!inspection.ok) {
                    show("الاستعادة اترفضت — القاعدة ما اتلمستش", inspection.problems.map { "⚠ $it" })
                    return@Thread
                }
                val manifest = inspection.manifest
                if (manifest == null) {
                    show("الاستعادة اترفضت — الملف مفيهوش بيان أرقام", listOf("الملف مش نسخة من المندوب"))
                    return@Thread
                }
                inspection.appSettings?.let { BackupAppSettings.decode(it) }
                val appSettingsBefore = AppSettingsBackup.capture(this)
                db.setBackupAppSettings(appSettingsBefore)
                runOnUiThread { status.text = "بيسترجع…" }

                // ٢) نسخة أمان من اللي على الجهاز، عشان الرجوع يبقى ممكن لو الأرقام ما طابقتش.
                safety = restore.safetyCopy()

                // ٣) الاستعادة على قاعدة مرحلة والتبديل مرة واحدة (مسار AndroidDb المُختبر).
                // **الملف مشفّر**: بنفكّه الأول (أو بنقراه زي ما هو لو نسخة قديمة غير مشفّرة).
                val stats = BackupOpen.withPlain(file) { plain ->
                    AndroidDb.importStaged(
                        this,
                        plain.inputStream(),
                        onProgress = { p ->
                            runOnUiThread { status.text = "بيسترجع… " + p.table + ": " + BackupReport.count(p.rows) }
                        },
                    )
                }
                db = AndroidDb.get(this)

                // ٤) التحقق بعد الاستعادة: كل جدول وكل مجموع فلوس.
                val landing = withReadOnlySql { sql -> BackupRestore(db, cacheDir).verifyLanded(manifest, sql) }
                if (landing.ok) {
                    try {
                        val settings = inspection.appSettings
                        if (settings != null) AppSettingsBackup.restore(this, settings)
                    } catch (settingsError: Throwable) {
                        val back = safety
                        if (back != null) {
                            db = BackupOpen.rollback(this, back)
                        }
                        try { AppSettingsBackup.restore(this, appSettingsBefore) } catch (ignored: Throwable) {}
                        show(
                            "الاستعادة فشلت أثناء إعدادات المحل — رجّعت النسخة السابقة",
                            listOf("${settingsError.javaClass.simpleName}: ${settingsError.message}"),
                        )
                        return@Thread
                    }
                    val lines = ArrayList<String>()
                    lines.add("الملف: " + BackupReport.summary(landing.expected))
                    lines.add("نزل: " + BackupReport.count(stats.rows) + " صف في " + BackupReport.duration(stats.ms))
                    lines.add("التحقق " + BackupReport.duration(landing.ms))
                    lines.addAll(BackupReport.tableLines(landing.stored))
                    show("✓ الاستعادة تمت — كل الأرقام مطابقة للبيان", lines)
                } else {
                    // ٥) الأرقام مش مطابقة: بترجع النسخة اللي كانت قبل الاستعادة.
                    runOnUiThread { status.text = "الأرقام مش مطابقة — بيرجّع النسخة القديمة…" }
                    val back = safety
                    if (back != null) {
                        db = BackupOpen.rollback(this, back)
                    }
                    try { AppSettingsBackup.restore(this, appSettingsBefore) } catch (ignored: Throwable) {}
                    show(
                        if (back != null) "⚠ الأرقام ما طابقتش — رجّعت البيانات اللي كانت على الجهاز"
                        else "⚠ الأرقام ما طابقتش — والجهاز كان فاضي قبلها",
                        landing.problems.map { "⚠ $it" },
                    )
                }
            } catch (e: Throwable) {
                // **كلمة السر مش مظبوطة** (١ يناير ٢٠٢٧): الملف اتعمل على تليفون تاني بكلمة تانية.
                // قبل كده كنا بنقول «الاستعادة وقفت» وخلاص — والملف ما كانش بيتفتح أبدًا.
                if (e is BackupCrypto.WrongPassword || e is BackupFile.PasswordRequired) {
                    com.almandoub.nativeapp.backup.BackupPassword.clear()
                    runOnUiThread {
                        BackupPasswordPrompt.askPassword(
                            this,
                            "كلمة السر مش مظبوطة",
                            "النسخة دي اتعملت بكلمة سر تانية. اكتب الكلمة اللي اتعملت بيها — من غيرها مفيش حد يفتحها.",
                        ) { retry ->
                            if (retry == null) return@askPassword
                            com.almandoub.nativeapp.backup.BackupPassword.set(retry)
                            restoreNow(uri)
                        }
                    }
                    return@Thread
                }
                show("الاستعادة فشلت — القاعدة القديمة زي ما هي", listOf("${e.javaClass.simpleName}: ${e.message}"))
            } finally {
                file.delete()
                safety?.delete()
            }
        }.start()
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
        // **الفتح بمفتاح الجهاز**: القاعدة مشفّرة (SQLCipher)، وSQLite العادي مش بيفتحها.
        // والمقبض الموحّد بيدي SQLite عادي في التستات — فمقارنة الأرقام بعد الاستعادة
        // بتتستّ فعلاً بدل ما تتخطى.
        val handle = try {
            EncryptedDb.openReadOnlyHandle(this, file)
        } catch (e: Throwable) {
            return block(null)
        }
        return try {
            block(handle.sql)
        } finally {
            try { handle.close() } catch (ignored: Throwable) {}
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
