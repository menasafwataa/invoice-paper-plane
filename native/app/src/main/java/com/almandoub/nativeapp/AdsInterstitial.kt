package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import java.util.concurrent.Executors

/**
 * **إعلان التخطي (interstitial) — المجانية بس، وبعد الحفظ، وبفاصل زمني.**
 *
 * قرار مينا (١ يناير ٢٠٢٧): إعلان التخطي يظهر بعد حفظ فاتورة/صنف/عميل/مصروف/سند، في النسخة
 * المجانية بس، ومش بعد كل حفظة — فيه فاصل بين إعلانين ([Ads.INTERSTITIAL_GAP_MS] = ٣ دقايق).
 *
 * المبادئ اللي التنفيذ بيلتزم بيها:
 *
 * ١) **ما بيعطّلش الحفظ أبدًا**: الحفظ بيتم الأول على الجهاز، و[showAfterSave] بتتنادى **بعد**
 *    ما الحفظ ينجح. لو مفيش إعلان محمّل، أو النت قطع، أو الجهاز مدفوع — بترجع في سكوت والشاشة
 *    بتكمل زي ما هي.
 *
 * ٢) **مفيش انتظار على الـmain thread**: قراءة الترخيص والتحميل بيحصلوا في الخلفية وقت فتح
 *    الشاشة ([prepare]). لحظة الحفظ مفيش أي I/O — يا إما الإعلان جاهز فيتعرض، يا إما مش جاهز
 *    وخلاص.
 *
 * ٣) **الفاصل محفوظ على الجهاز** (`SharedPreferences`): بيقعد بين فتحات البرنامج، فمفيش
 *    «إعلان كل حفظة» لو المستخدم قفل وفتح.
 *
 * ٤) **مفيش تسريب**: مفيش `Activity` محفوظ في `object`؛ الإعلان نفسه هو اللي بيتحفظ (بـ
 *    application context)، وبيتمسح بعد ما يعرض أو يفشل.
 */
object AdsInterstitial {

    /** مفاتيح التخزين: وقت آخر إعلان اتفرج عليه. */
    private const val PREFS = "almandoub_ads"
    private const val KEY_LAST_SHOWN = "interstitial_last_shown_ms"

    /** الإعلان الجاهز. `null` = مفيش. */
    @Volatile
    private var loaded: InterstitialAd? = null

    /** الشاشة اللي طلبت التحميل — الإعلان بيتعرض على شاشة الحفظ اللي طلبته بس. */
    @Volatile
    private var loadedFor: String? = null

    /** آخر إعلان اتفرج عليه (في الذاكرة، ومتزامن مع التخزين). */
    @Volatile
    private var lastShownAtMs: Long = 0L

    /**
     * الترخيص **مقروء** ومعروف مجاني؟ (`null` = لسه ما اتقراش، أو مش مقروء يبقى مفيش إعلان).
     * القراءة بتحصل في الخلفية، فالحفظ ما بيستناش الـKeystore.
     */
    @Volatile
    private var knownFree: Boolean? = null

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "almandoub-ads-interstitial").apply { isDaemon = true }
    }

    private val main = Handler(Looper.getMainLooper())

    /**
     * **تحميل مسبق** — بتتنادى من شاشة الحفظ وقت الفتح، في الخلفية.
     *
     * بتخرج في سكوت لو: الجهاز مدفوع، أو الفاصل الزمني لسه ما عدّاش (مش محتاجين إعلان أصلًا)،
     * أو فيه إعلان محمّل بالفعل لنفس الشاشة.
     */
    fun prepare(activity: Activity, screen: String) {
        val app = activity.applicationContext
        worker.execute {
            val paid = paidOrUnknown(app)
            knownFree = !paid
            if (paid) return@execute
            lastShownAtMs = lastShownAt(app)
            if (!Ads.interstitialAllowed(paid = false, lastShownAtMs = lastShownAtMs, nowMs = now())) {
                return@execute
            }
            if (loaded != null && loadedFor == screen) return@execute
            loadedFor = screen
            main.post { load(app) }
        }
    }

    private fun load(context: Context) {
        try {
            InterstitialAd.load(
                context,
                Ads.INTERSTITIAL_UNIT_ID,
                AdRequest.Builder().build(),
                object : InterstitialAdLoadCallback() {
                    override fun onAdLoaded(ad: InterstitialAd) {
                        loaded = ad
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        // مفيش نت أو مفيش مخزون: مفيش إعلان، والحفظ بيكمل عادي.
                        loaded = null
                    }
                },
            )
        } catch (t: Throwable) {
            loaded = null
        }
    }

    /**
     * **بعد الحفظ**: بتعرض الإعلان لو مسموح وجاهز، وبعدها بتنفّذ [then] — سواء اتعرض إعلان أو لأ.
     *
     * بتنادى **بعد** ما الحفظ ينجح، وبتحل محل `finish()` في الشاشة: لو الإعلان اتعرض، الشاشة
     * بتقفل بعد ما المستخدم يقفله (مش تحته)؛ ولو مفيش إعلان، [then] بتتنفّذ على طول في نفس
     * اللحظة — فالحفظ ما بيستناش حاجة. كل الشغل هنا في الذاكرة: مفيش قراءة ترخيص ولا ملفات
     * على الـmain thread.
     */
    fun afterSave(activity: Activity, screen: String, then: () -> Unit) {
        // مش متأكدين إن الجهاز مجاني يبقى مفيش إعلان (اللي دفع ما يشوفش إعلان تخطي أبدًا).
        if (knownFree != true ||
            !Ads.interstitialAllowed(paid = false, lastShownAtMs = lastShownAtMs, nowMs = now())
        ) {
            then()
            return
        }
        val ad = loaded
        if (ad == null || loadedFor != screen || activity.isFinishing || activity.isDestroyed) {
            then()
            return
        }
        loaded = null
        loadedFor = null
        val app = activity.applicationContext
        var finished = false
        val once = {
            if (!finished) {
                finished = true
                then()
            }
        }
        try {
            ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                override fun onAdDismissedFullScreenContent() {
                    // المستخدم شاف الإعلان: الفاصل الجديد بيبدأ من هنا، والوقت بيتحفظ للبرنامج كله.
                    lastShownAtMs = now()
                    val at = lastShownAtMs
                    worker.execute { markShown(app, at) }
                    once()
                }

                override fun onAdFailedToShowFullScreenContent(error: AdError) {
                    // فشل في العرض = المستخدم ما شافش إعلان: ما بنسجّلش وقت، والشاشة تكمل.
                    once()
                }
            }
            ad.show(activity)
        } catch (t: Throwable) {
            once()
        }
    }

    /** وقت آخر إعلان اتفرج عليه (٠ = مفيش). */
    private fun lastShownAt(context: Context): Long = try {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_LAST_SHOWN, 0L)
    } catch (t: Throwable) {
        0L
    }

    private fun markShown(context: Context, at: Long) {
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putLong(KEY_LAST_SHOWN, at)
                .apply()
        } catch (t: Throwable) {
        }
    }

    private fun now(): Long = System.currentTimeMillis()

    /** أي شك في الترخيص = «مدفوع»: اللي دفع ما يشوفش إعلان تخطي أبدًا. */
    private fun paidOrUnknown(context: Context): Boolean = try {
        StoreInfo.isPaid(context)
    } catch (t: Throwable) {
        true
    }
}
