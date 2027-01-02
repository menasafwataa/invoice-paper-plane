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

        /** طلب شاشة الأمر الصوتي — بيرجع نص [VoiceOrderCodec] ببنود الطلب. */
        const val REQ_VOICE_ORDER = 4243
    }

    /** اللي هيستقبل الباركود بعد ما الكاميرا ترجع. */
    private var onBarcodeScanned: ((String) -> Unit)? = null

    /** اللي هيستقبل بنود الطلب الصوتي بعد ما المستخدم يوافق عليها. */
    private var onVoiceOrder: ((String) -> Unit)? = null

    /** حاوية بانر الإعلان على الشاشة دي — `null` لو الشاشة مش من شاشات الإعلان ([Ads]). */
    private var adSlot: android.widget.LinearLayout? = null

    /**
     * **مفتاح الشاشة في قرار الإعلانات**: اسم الكلاس (`PartiesActivity` مثلاً)، والقايمة
     * المسموحة في [Ads.SHOW_ON]. أي شاشة جديدة = من غير إعلان لحد ما تتضاف بقرار.
     */
    protected open val adsScreen: String get() = javaClass.simpleName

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

    /**
     * **الأمر الصوتي من الشاشات**: بتحكم التفعيل والإصدار، تفتح شاشة السماع، والبنود اللي
     * المستخدم وافق عليها بترجع لـ`onOrder` — **مافيش حاجة بتتحفظ من الكلام لوحدها**.
     */
    protected fun voiceOrderInto(onOrder: (String) -> Unit) {
        // **قبل أي مايك وقبل أي تعرّف**: لو الجهاز قديم أو الميزة مش مفعّلة، الشاشة ما بتفتحش خالص.
        val block = VoiceGate.block(this)
        if (block != null) {
            Tokens.dialog(this)
                .setTitle(block.title)
                .setMessage(block.message + "\nتقدر تكتب الأصناف والكميات بإيدك — ده شغال في النسخة المجانية.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        onVoiceOrder = onOrder
        startActivityForResult(Intent(this, VoiceOrderActivity::class.java), REQ_VOICE_ORDER)
    }

    /** رسالة منع الأمر الصوتي — نفس الحكم اللي الشاشة بتستعمله ([VoiceGate]). */
    internal fun voiceGate(): String? = VoiceGate.blocked(this)

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_VOICE_ORDER) {
            val callback = onVoiceOrder
            onVoiceOrder = null
            if (resultCode != RESULT_OK) return
            val order = data?.getStringExtra(VoiceOrderActivity.EXTRA_ORDER)
            if (!order.isNullOrBlank()) callback?.invoke(order)
            return
        }
        if (requestCode != REQ_BARCODE_SCAN) return
        val callback = onBarcodeScanned
        onBarcodeScanned = null
        if (resultCode != RESULT_OK) return
        val code = data?.getStringExtra(BarcodeScanActivity.EXTRA_CODE)?.trim().orEmpty()
        if (code.isNotEmpty()) callback?.invoke(code)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **إعلان التخطي**: تحميل مسبق على شاشات الحفظ، في الخلفية (المجانية بس، وبفاصل زمني —
        // القرار في [Ads]). التحميل هنا معناه إن لحظة الحفظ مفيش أي انتظار.
        if (adsScreen in Ads.SAVE_SCREENS) AdsInterstitial.prepare(this, adsScreen)
        // سهم رجوع بس، **من غير أيقونة**: أيقونة أندرويد الافتراضية (الروبوت) كانت أول حاجة
        // بتظهر في شريط العنوان.
        actionBar?.setDisplayShowHomeEnabled(false)
        actionBar?.setDisplayHomeAsUpEnabled(true)
    }

    override fun setContentView(view: android.view.View?) {
        if (view == null) {
            super.setContentView(view)
            return
        }
        // **بانر الإعلان تحت المحتوى** ([AdsBanner]): المحتوى بياخد باقي الطول، والبانر تحتيه.
        // الشاشات اللي مش من شاشات الإعلان بتتعرض زي ما هي بالظبط — من غير أي حاوية زيادة.
        val slot = AdsBanner.slot(this, adsScreen)
        adSlot = slot
        if (slot == null) {
            super.setContentView(view)
        } else {
            val column = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                addView(
                    view,
                    android.widget.LinearLayout.LayoutParams(
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f,
                    ),
                )
                addView(slot)
            }
            super.setContentView(column)
            // الحاوية بتبدأ مخفية، والإعلان بيوصل (أو ما يجيش) في الخلفية — الشاشة ما بتستناش.
            AdsBanner.fill(this, slot, adsScreen)
        }
        // خط الثيم على المحتوى بس (مش على الإعلان).
        Fonts.applyAll(view)
    }

    override fun onDestroy() {
        // **البانر بيتدمر مع الشاشة** — مفيش Activity بتفضل ماسكة في الذاكرة.
        AdsBanner.release(adSlot)
        adSlot = null
        super.onDestroy()
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }
}
