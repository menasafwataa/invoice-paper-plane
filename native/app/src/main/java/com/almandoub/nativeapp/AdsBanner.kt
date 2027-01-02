package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * **بانر AdMob أسفل الشاشة** — التنفيذ بس. القرار كله في [Ads]، والترخيص في [LicenseStore].
 *
 * القواعد اللي التنفيذ ده بيلتزم بيها:
 *
 * ١) **البانر في كل النسخ** (قرار مينا، ١ يناير ٢٠٢٧): المجانية والمدفوعة. اللي بيتقفل بالدفع
 *    هو إعلان التخطي ([AdsInterstitial]) مش البانر.
 *
 * ٢) **مفيش نت؟ الإعلان بيسكت.** مفيش شاشة تحميل، مفيش حوار، مفيش زرار بيتقفل. الحاوية بتبدأ
 *    **مخفية** وبتبان بس لما الإعلان يوصل فعلًا (`onAdLoaded`)، ولو فشل بترجع مخفية **بارتفاع
 *    صفر** — يعني مساحة فاضية وخلاص، والشاشة ما بتتحركش.
 *
 * ٣) **مفيش ANR**: قراءة الترخيص بتلمس الـKeystore (ممكن تاخد جزء من الثانية)، فبتحصل على خيط
 *    خلفي واحد دايم، وإنشاء البانر نفسه على الـmain thread بس بعد ما القرار يخلص. الـ
 *    `MobileAds.initialize` بيتنادى مرة واحدة من [AlmandoubApp] على خيط خلفي.
 *
 * ٤) **مفيش تسريب**: مفيش أي `Activity` محفوظ في `object`. البانر عايش جوّه شجرة الشاشة،
 *    وبيتدمر (`destroy()`) في [release] اللي الشاشة بتناديها في `onDestroy`.
 */
object AdsBanner {

    /** الـSDK اتهيّأ (أو حاول وملقاش جوجل بلاي سيرفسز) — مرة واحدة في عمر العملية. */
    private val started = AtomicBoolean(false)

    /**
     * خيط واحد لكل شغل الإعلانات: قراءة الترخيص + إنشاء البانر. `daemon` عشان ما يمسكش
     * العملية لو التطبيق قفل.
     */
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "almandoub-ads").apply { isDaemon = true }
    }

    /**
     * **تهيئة مرة واحدة** — بتنادى من [AlmandoubApp] عند فتح البرنامج.
     *
     * بتشتغل على الخيط الخلفي عشان الفتح ما يستناش جوجل، وبتتعمل مرة واحدة في عمر العملية.
     */
    fun warmUp(context: Context) {
        val app = context.applicationContext
        worker.execute { startOnce(app) }
    }

    private fun startOnce(context: Context) {
        if (started.get()) return
        if (!started.compareAndSet(false, true)) return
        try {
            MobileAds.initialize(context) { }
        } catch (t: Throwable) {
            // موبايل من غير Google Play services: مفيش إعلانات، ومفيش رسالة للمستخدم.
        }
    }

    /**
     * **حاوية البانر** اللي بتتحط تحت محتوى الشاشة.
     *
     * بترجع `null` لو الشاشة مش معروفة (اسم فاضي) — وساعتها الشاشة بتتعرض زي ما هي بالظبط
     * (مفيش حاوية أصلًا، مش حاوية مخفية). القرار هنا رخيص ومحلي (اسم الشاشة بس)، ومفيهوش
     * أي شرط دفع: البانر في المدفوعة والمجانية زي بعض.
     */
    fun slot(activity: Activity, screen: String): LinearLayout? {
        if (!Ads.bannerAllowed(screen)) return null
        return LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Tokens.bg)
            // مخفية لحد ما الإعلان يوصل: مفيش مساحة محجوزة على الفاضي.
            visibility = View.GONE
        }
    }

    /**
     * **يملأ الحاوية** لو الجهاز مجاني والبانر مسموح على الشاشة دي.
     *
     * كل حاجة هنا async: الشاشة بتتعرض الأول، والإعلان بيوصل بعدين. أي فشل = سكوت.
     */
    fun fill(activity: Activity, slot: LinearLayout, screen: String) {
        val app = activity.applicationContext
        worker.execute {
            // لو التهيئة ما اتعملتش (مثلاً الشاشة اتفتحت قبل ما الـApplication يخلص)، بتتعمل هنا.
            startOnce(app)
            // البانر في المجانية والمدفوعة — القرار على الشاشة بس ([Ads.bannerAllowed]).
            if (!Ads.bannerAllowed(screen)) return@execute
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (slot.childCount > 0) return@runOnUiThread
                try {
                    slot.addView(build(activity, slot))
                } catch (t: Throwable) {
                    // أي غلط في الـSDK = الشاشة تكمل من غيره.
                    slot.visibility = View.GONE
                }
            }
        }
    }

    /** بانر واحد جاهز للطلب. */
    private fun build(activity: Activity, slot: LinearLayout): AdView {
        val adView = AdView(activity)
        adView.adUnitId = Ads.BANNER_UNIT_ID
        adView.setAdSize(AdSize.BANNER)
        adView.adListener = object : AdListener() {
            override fun onAdLoaded() {
                slot.visibility = View.VISIBLE
            }

            override fun onAdFailedToLoad(error: LoadAdError) {
                // مفيش نت، ولا مفيش مخزون إعلانات، ولا جوجل بلاي سيرفسز: الشاشة تكمل عادي.
                slot.visibility = View.GONE
                slot.removeAllViews()
                try {
                    adView.destroy()
                } catch (t: Throwable) {
                }
            }
        }
        adView.loadAd(AdRequest.Builder().build())
        return adView
    }

    /**
     * **تنضيف عند قفل الشاشة** — البانر بيتمسح من الشجرة وبيتدمر، فالـActivity بتتقفل من غير
     * ما الـSDK يفضل ماسكها في الذاكرة.
     */
    fun release(slot: LinearLayout?) {
        if (slot == null) return
        for (i in 0 until slot.childCount) {
            val child = slot.getChildAt(i)
            if (child is AdView) {
                try {
                    child.destroy()
                } catch (t: Throwable) {
                }
            }
        }
        slot.removeAllViews()
    }
}
