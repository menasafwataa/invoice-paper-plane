package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * **صور مستند** (قرار مينا، ١ يناير ٢٠٢٧): كاميرا أو معرض، والصور ملفات على القرص مش BLOB.
 *
 * الشاشة بتشتغل لأي حاجة ليها معرّف (فاتورة · صنف · عميل · مورد) — بتاخد `doc_id` وخلاص،
 * فمش محتاجة تعديل في شاشة تانية عشان تشتغل. اللي بيفتحها بيبعت المعرّف والعنوان.
 *
 * اللي بتعمله:
 * - **كاميرا**: بتصوّر في `cache/share/` (المجلد الوحيد اللي الـFileProvider بيدي منه رابط)،
 *   وبعدين الملف بيتقري ويتحفظ في مجلد صور التطبيق عن طريق [Photos].
 * - **معرض**: نفس المسار — قراءة، تصغير لو أكبر من السقف، حفظ.
 * - **مصغّرات** مع الحجم، ومسح صورة واحدة (الصف والملف).
 * - **السقف بيظهر على الشاشة** («٣ من ٥») — مفيش رفض مفاجئ بعد ما يصور.
 */
class PhotosActivity : ChildActivity() {

    companion object {
        const val EXTRA_DOC_ID = "doc_id"
        const val EXTRA_TITLE = "title"
        private const val REQ_CAMERA = 7301
        private const val REQ_PICK = 7302
    }

    private lateinit var db: BackupStore
    private lateinit var photos: Photos
    private lateinit var list: LinearLayout
    private lateinit var counter: TextView
    private var docId: String = ""
    private var cameraFile: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        docId = intent.getStringExtra(EXTRA_DOC_ID).orEmpty()
        if (docId.isBlank()) {
            finish()
            return
        }
        db = AndroidDb.get(this)
        photos = Photos(db.sql, File(filesDir, "photos"))
        photos.ensureTable()
        title = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "صور المستند"
        setContentView(buildUi())
        refresh()
    }

    private fun buildUi(): ViewGroup {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
        }
        counter = Tokens.labelView(this, "").apply { setPadding(0, 0, 0, dp(8)) }
        root.addView(counter)

        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        buttons.addView(
            Tokens.action(this, "كاميرا", primary = true).apply {
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                setOnClickListener { shoot() }
            },
        )
        buttons.addView(
            Tokens.action(this, "من المعرض").apply {
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                setOnClickListener { pick() }
            },
        )
        root.addView(buttons)

        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        return root
    }

    private fun refresh() {
        val items = photos.list(docId)
        counter.text = "الصور: ${items.size} من ${Photos.MAX_PER_DOC} · كل صورة لحد ${Photos.MAX_BYTES / (1024 * 1024)} ميجا"
        list.removeAllViews()
        if (items.isEmpty()) {
            list.addView(Tokens.captionView(this, "مفيش صور على المستند ده.").apply { setPadding(0, dp(8), 0, 0) })
            return
        }
        for (p in items) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(8), 0, dp(8))
            }
            val thumb = ImageView(this).apply {
                layoutParams = LinearLayout.LayoutParams(dp(84), dp(84))
                scaleType = ImageView.ScaleType.CENTER_CROP
            }
            row.addView(thumb)
            // **الصورة الناقصة** (عيب ٢١): الملف مش على القرص — مربع أبيض ساكت كان بيخلّي
            // المستخدم يفتكر إن الصورة موجودة. بنقولها بالكلام.
            val missingNote = Tokens.captionView(this, "الصورة مش على الجهاز").apply {
                visibility = View.GONE
                setPadding(dp(10), 0, dp(10), 0)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            // **بره الـmain thread**: الصورة مشفّرة على القرص، ففك التشفير + التصغير مش على
            // خيط الواجهة (مينا معياره تحت ثانية لكل حركة).
            loadThumb(p, thumb, missingNote)
            row.addView(missingNote)
            val info = Tokens.captionView(this, "${p.bytes / 1024} كيلو\n${stamp(p.createdMs)}").apply {
                setPadding(dp(10), 0, dp(10), 0)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            row.addView(info)
            row.addView(Tokens.action(this, "امسح").apply { setOnClickListener { confirmDelete(p) } })
            list.addView(row)
        }
    }

    /** مصغّرة على خيط خلفي: فك التشفير + تصغير، وبعدها الصورة على الواجهة. */
    private fun loadThumb(p: Photos.Photo, view: ImageView, note: TextView) {
        Thread {
            val bmp = thumbOf(p)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (bmp != null) {
                    view.setImageBitmap(bmp)
                } else {
                    // **`Photos.read` رجّع null**: الملف مش على الجهاز (استعادة بلا نسخة صور).
                    view.visibility = View.GONE
                    note.visibility = View.VISIBLE
                }
            }
        }.apply { name = "photo-thumb"; isDaemon = true }.start()
    }

    private fun thumbOf(p: Photos.Photo): Bitmap? {
        // **البايتات بتيجي من `Photos.read`** — اللي بيفك التشفير (أو بيرجّع الصورة القديمة).
        val bytes = photos.read(p) ?: return null
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / sample > 240 || bounds.outHeight / sample > 240) sample *= 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        } catch (e: Throwable) {
            null
        }
    }

    private fun confirmDelete(p: Photos.Photo) {
        Tokens.dialog(this)
            .setMessage("هتتشال الصورة من المستند ومن الجهاز. مفيش رجوع.")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("امسح") { _, _ ->
                photos.delete(p.id)
                refresh()
            }
            .show()
    }

    private fun shoot() {
        if (photos.list(docId).size >= Photos.MAX_PER_DOC) {
            Tokens.dialog(this).setMessage("المستند ده عليه ${Photos.MAX_PER_DOC} صور — امسح واحدة الأول.")
                .setPositiveButton("تمام", null).show()
            return
        }
        val dir = File(cacheDir, "share").apply { mkdirs() }
        val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        cameraFile = file
        val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.files", file)
        val i = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            startActivityForResult(i, REQ_CAMERA)
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("مفيش كاميرا متاحة على الجهاز.").setPositiveButton("تمام", null).show()
        }
    }

    private fun pick() {
        if (photos.list(docId).size >= Photos.MAX_PER_DOC) {
            Tokens.dialog(this).setMessage("المستند ده عليه ${Photos.MAX_PER_DOC} صور — امسح واحدة الأول.")
                .setPositiveButton("تمام", null).show()
            return
        }
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
        }
        try {
            startActivityForResult(i, REQ_PICK)
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("مش قادر أفتح المعرض.").setPositiveButton("تمام", null).show()
        }
    }

    @Deprecated("onActivityResult — الشاشة بتستخدم startActivityForResult للتلاقي مع كاميرا النظام")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != Activity.RESULT_OK) return
        when (requestCode) {
            REQ_CAMERA -> {
                val file = cameraFile
                cameraFile = null
                val bytes = try { file?.readBytes() } catch (e: Throwable) { null } ?: return
                file?.delete()
                save(bytes)
            }
            REQ_PICK -> {
                val uri: Uri = data?.data ?: return
                val bytes = try {
                    contentResolver.openInputStream(uri)?.use { it.readBytes() }
                } catch (e: Throwable) {
                    null
                } ?: return
                save(bytes)
            }
        }
    }

    private fun save(raw: ByteArray) {
        // **التصغير والتشفير والحفظ بره الـmain thread** (٢ يناير ٢٠٢٧): صورة ٥ ميجا بتتفك
        // وتتشفّر AES-GCM، فممنوع تعمل ده على خيط الواجهة.
        Thread {
            val bytes = fit(raw)
            if (bytes == null) {
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    Tokens.dialog(this)
                        .setMessage("الصورة أكبر من ${Photos.MAX_BYTES / (1024 * 1024)} ميجا ومش قادر أصغّرها.")
                        .setPositiveButton("تمام", null).show()
                }
                return@Thread
            }
            val (id, error) = photos.add(docId, bytes, "")
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (id == null) {
                    Tokens.dialog(this).setMessage(error ?: "مش قادر أحفظ الصورة.").setPositiveButton("تمام", null).show()
                } else {
                    refresh()
                }
            }
        }.apply { name = "photo-save"; isDaemon = true }.start()
    }

    /** **تصغير قبل الحفظ**: الصورة الكبيرة بتتصغّر لحد ما تدخل تحت السقف — مفيش رفض لمجرد الحجم. */
    private fun fit(raw: ByteArray): ByteArray? {
        if (raw.size <= Photos.MAX_BYTES && Photos.kindOf(raw) != null) return raw
        val bitmap = try { BitmapFactory.decodeByteArray(raw, 0, raw.size) } catch (e: Throwable) { null } ?: return null
        var scale = 1.0
        var out: ByteArray
        repeat(6) {
            val w = (bitmap.width * scale).toInt().coerceAtLeast(1)
            val h = (bitmap.height * scale).toInt().coerceAtLeast(1)
            val scaled = Bitmap.createScaledBitmap(bitmap, w, h, true)
            val stream = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 85, stream)
            out = stream.toByteArray()
            if (out.size <= Photos.MAX_BYTES) return out
            scale *= 0.7
        }
        return null
    }

    private fun stamp(ms: Long): String =
        java.text.SimpleDateFormat("d MMM yyyy · HH:mm", java.util.Locale("ar", "EG"))
            .format(java.util.Date(ms))

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
