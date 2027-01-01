package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * **مفيش حرف هندسي كأيقونة في الشاشات** (١ يناير ٢٠٢٧).
 *
 * «العهدة» (◉) و«المخازن» (▧) و«الشيكات» (◫) كانوا حروف من خط الجهاز، والتليفون اللي خطه
 * مالوش الشكل ده بيرسم مكانها دايرة/مربع/مستطيل فاضي — نفس الحكاية في شريط التنقل
 * (▣ ◫ ▤ ◔) وفي بلاطات (▦ ▥ ◈ ◎ ◍ ⋯) وفي التقارير (☰ ☺ ☷ ▼ ▣ ▬ ◷). كله بقى أيقونات
 * vector في `res/drawable`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], qualifiers = "ar-rEG-w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeIconsTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    /** **الحروف الممنوعة كأيقونة**: أشكال هندسية · خطوط صناديق · رموز رياضية · زائد عريض. */
    private val banned: List<CharRange> = listOf(
        '\u25A0'..'\u25FF', // ◉ ◫ ▤ ▦ ▥ ▣ ▬ ◔ ◷ ▲ ▼
        '\u2500'..'\u257F', // خطوط صناديق
        '\u2B00'..'\u2BFF',
        '\u22EF'..'\u22EF', // ⋯
        '\uFF0B'..'\uFF0B', // ＋
        '\u2190'..'\u21FF', // ← → ⇩ ⇧
    )

    /** ✓ و ⚠ علامات في نص، مش أيقونات — مسموحة. */
    private fun isBanned(ch: Char): Boolean =
        ch != '\u2713' && ch != '\u26A0' && banned.any { ch in it }

    private fun settle(times: Int = 40) {
        repeat(times) {
            try { Thread.sleep(60) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun home(): Activity {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        store.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        store.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 10.0, qty = 5.0))
        return Robolectric.buildActivity(MainActivity::class.java).setup().get()
    }

    private fun views(activity: Activity): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View?) {
            if (v == null) return
            out.add(v)
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    private fun glyphsOn(activity: Activity): List<String> =
        views(activity).filterIsInstance<TextView>()
            .map { it.text?.toString().orEmpty() }
            .filter { t -> t.any { isBanned(it) } }

    /** **الرئيسية**: البلاطات وشريط التنقل — مفيش حرف هندسي، والأيقونات صور. */
    @Test
    fun the_home_screen_has_no_geometric_glyphs() {
        val screen = home()
        settle()
        val bad = glyphsOn(screen)
        assertTrue("حروف هندسية لسه في الرئيسية: $bad", bad.isEmpty())

        val described = views(screen).filterIsInstance<ImageView>().map { it.contentDescription?.toString().orEmpty() }
        for (tile in listOf("الشيكات", "المخازن", "العهدة", "الرئيسية", "الحسابات", "المخزون", "التقارير")) {
            assertTrue("أيقونة «$tile» مش صورة: $described", described.contains(tile))
        }
    }

    /** **التقارير**: كل قسم وسطر أيقونته صورة. */
    @Test
    fun the_reports_screen_has_no_geometric_glyphs() {
        AndroidDb.reset(ctx)
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        val screen = Robolectric.buildActivity(ReportsActivity::class.java).setup().get()
        settle()
        val bad = glyphsOn(screen)
        assertTrue("حروف هندسية لسه في التقارير: $bad", bad.isEmpty())
    }

    /** **قالب الورق**: أسهم الترتيب بقت أيقونات. */
    @Test
    fun the_template_screen_has_no_geometric_glyphs() {
        AndroidDb.reset(ctx)
        AndroidDb.get(ctx).setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        val screen = Robolectric.buildActivity(TemplateActivity::class.java).setup().get()
        settle()
        val bad = glyphsOn(screen)
        assertTrue("حروف هندسية لسه في القالب: $bad", bad.isEmpty())
    }

    /**
     * **حارس المصادر**: مفيش حرف هندسي جوه نص في أي شاشة (`res/drawable` بس اللي بيرسم).
     * بيتخطى نفسه لو المصادر مش موجودة في بيئة التشغيل.
     */
    @Test
    fun no_screen_source_uses_a_geometric_glyph_as_an_icon() {
        val root = File("src/main/java/com/almandoub/nativeapp")
        Assume.assumeTrue("مصادر الشاشات مش موجودة في التشغيل ده", root.isDirectory)
        val bad = ArrayList<String>()
        root.listFiles { f -> f.extension == "kt" }?.sortedBy { it.name }?.forEach { file ->
            file.readLines().forEachIndexed { i, raw ->
                val line = raw.substringBefore("//").trimStart()
                if (line.startsWith("*") || line.startsWith("/*")) return@forEachIndexed
                if (line.any { isBanned(it) }) bad.add("${file.name}:${i + 1}  $line")
            }
        }
        assertTrue("حروف هندسية في الكود:\n" + bad.joinToString("\n"), bad.isEmpty())
    }

    /**
     * **أيقونات من ستايل واحد**: مفيش أيقونة من `android.R.drawable` (أيقونات النظام الملوّنة
     * القديمة) في أي شاشة — كل الأيقونات من `res/drawable/ic_*` بتاعتنا بنفس سُمك الخط.
     */
    @Test
    fun screens_use_only_the_app_icon_set() {
        val root = File("src/main/java/com/almandoub/nativeapp")
        Assume.assumeTrue("مصادر الشاشات مش موجودة في التشغيل ده", root.isDirectory)
        val bad = ArrayList<String>()
        root.listFiles { f -> f.extension == "kt" }?.sortedBy { it.name }?.forEach { file ->
            file.readLines().forEachIndexed { i, raw ->
                val line = raw.substringBefore("//")
                if (line.contains("android.R.drawable.")) bad.add("${file.name}:${i + 1}  ${line.trim()}")
            }
        }
        assertTrue("أيقونات من برّه ستايل التطبيق:\n" + bad.joinToString("\n"), bad.isEmpty())
    }

    /**
     * **زرار «فاتورة جديدة» صورة مش حرف**: «+» بحرف خط بيتغيّر شكله من جهاز لجهاز،
     * والزائد المرسوم ثابت. والرئيسية مفيهاش حرف `+` سايب في أي نص.
     */
    @Test
    fun the_new_invoice_button_is_an_image_not_a_plus_glyph() {
        val screen = home()
        settle()
        val fab = views(screen).filterIsInstance<ImageView>()
            .firstOrNull { it.contentDescription?.toString() == "فاتورة جديدة" }
        assertTrue("زرار «فاتورة جديدة» مش صورة", fab != null)
        assertTrue("الزرار من غير أيقونة", fab!!.drawable != null)
        val texts = views(screen).filterIsInstance<TextView>().map { it.text?.toString()?.trim().orEmpty() }
        assertTrue("لسه فيه حرف + سايب في الرئيسية", texts.none { it == "+" })
    }

    /**
     * **زراير حذف السطر**: أيقونة إكس من `res/drawable`، مش حرف `×` جوه زرار.
     * شاشة الفاتورة (`NewInvoiceActivity`) لسه فيها سطرين بحرف `×` — شغل وكيل تاني،
     * مش من حقّي أعدّله، فمستثناة هنا بالاسم ومسجّلة في التقرير.
     */
    @Test
    fun row_delete_buttons_use_an_icon_not_a_glyph() {
        val root = File("src/main/java/com/almandoub/nativeapp")
        Assume.assumeTrue("مصادر الشاشات مش موجودة في التشغيل ده", root.isDirectory)
        val notMine = setOf("NewInvoiceActivity.kt")
        val bad = ArrayList<String>()
        root.listFiles { f -> f.extension == "kt" }?.sortedBy { it.name }?.forEach { file ->
            if (file.name in notMine) return@forEach
            file.readLines().forEachIndexed { i, raw ->
                val line = raw.substringBefore("//")
                if (line.contains("Tokens.action(this, \"×\")") || line.contains("Tokens.chip(this, \"×\")")) {
                    bad.add("${file.name}:${i + 1}  ${line.trim()}")
                }
            }
        }
        assertTrue("حرف × لسه بيتحط كأيقونة:\n" + bad.joinToString("\n"), bad.isEmpty())
    }

    /** **صورة الرئيسية** للباني — بتتكتب في `/downloads/shot-home-icons.png`. */
    @Test
    fun shoot_the_home_screen() {
        val screen = home()
        settle()
        val view: View = screen.window.decorView
        val width = 1080
        val height = 1800
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, width, height)
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(android.graphics.Color.WHITE)
        view.draw(canvas)
        val out = File("/downloads/shot-home-icons.png")
        out.parentFile?.mkdirs()
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("SHOT " + out.path + " " + out.length())
        assertTrue("الصورة اتكتبت", out.length() > 0)
    }
}
