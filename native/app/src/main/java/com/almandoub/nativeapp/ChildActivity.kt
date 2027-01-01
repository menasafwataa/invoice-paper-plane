package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.MenuItem

/**
 * **كل شاشة فرعية ليها سهم رجوع ظاهر**: قاعدة مينا إن الرجوع يرجّعه للشاشة اللي قبلها.
 * الشاشات كانت بتفتح على الرئيسية وعاملة زي ما هي، بس مفيش أي حاجة على الشاشة تقول
 * إزاي تخرج — فالسهم ده هو المخرج الواضح، والزرار الخلفي بيعمل نفس الحاجة.
 */
open class ChildActivity : Activity() {

    companion object {
        /** طلب شاشة المسح — واحد لكل الشاشات، والرد بيروح للدالة اللي طلبت. */
        const val REQ_BARCODE_SCAN = 4242
    }

    /** اللي هيستقبل الباركود بعد ما الكاميرا ترجع. */
    private var onBarcodeScanned: ((String) -> Unit)? = null

    /**
     * **حكم المسح في مكان واحد**: رسالة المنع لو الميزة مش مفعّلة، أو `null` لو مسموح.
     * (المسح بالكاميرا ميزة مدفوعة، والزرار بيفضل ظاهر في المجاني — قاعدة مينا.)
     */
    internal fun scanGate(): String? =
        // **نفس بوابة المدفوع** (١ يناير ٢٠٢٧): قبل كده كان بينادي `PaidFeatures.blocked` على طول،
        // فماسح الباركود كان الميزة الوحيدة اللي بتتخطّى فحص «النسخة أصلية».
        ScanGate.blocked(this)

    /**
     * **مسح من غير زرار لوحده**: أيقونة الكاميرا جوّه خانة البحث بتنادي الدالة دي — بتحكم
     * التفعيل، تفتح الكاميرا، والنص اللي بيتقرا بيرجع لـ`onCode` (يتحط في الخانة ويفلتر).
     */
    protected fun scanBarcodeInto(onCode: (String) -> Unit) {
        val blocked = scanGate()
        if (blocked != null) {
            Tokens.dialog(this)
                .setTitle("ميزة مدفوعة")
                .setMessage("$blocked\nتقدر تكتب الباركود أو اسم الصنف في خانة البحث — ده شغال في النسخة المجانية.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        onBarcodeScanned = onCode
        startActivityForResult(Intent(this, BarcodeScanActivity::class.java), REQ_BARCODE_SCAN)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_BARCODE_SCAN) return
        val callback = onBarcodeScanned
        onBarcodeScanned = null
        if (resultCode != RESULT_OK) return
        val code = data?.getStringExtra(BarcodeScanActivity.EXTRA_CODE)?.trim().orEmpty()
        if (code.isNotEmpty()) callback?.invoke(code)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // سهم رجوع بس، **من غير أيقونة**: أيقونة أندرويد الافتراضية (الروبوت) كانت أول حاجة
        // بتظهر في شريط العنوان.
        actionBar?.setDisplayShowHomeEnabled(false)
        actionBar?.setDisplayHomeAsUpEnabled(true)
    }

    override fun setContentView(view: android.view.View?) {
        super.setContentView(view)
        // خط الثيم على كل نص في الشاشة
        view?.let { Fonts.applyAll(it) }
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }
}
