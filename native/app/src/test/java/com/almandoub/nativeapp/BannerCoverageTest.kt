package com.almandoub.nativeapp

import android.content.pm.PackageManager
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **البانر في كل شاشة، مجانية ومدفوعة** (قرار مينا ٢ يناير ٢٠٢٧: «البنر يظهر في كل الشاشات
 * حتى في المدفوعة»).
 *
 * التست بيمشي على **كل شاشة معلنة في المانيfest** (مش قايمة مكتوبة بإيدينا، عشان أي شاشة جديدة
 * تدخل تلقائيًا تحت الحكم) وبيتأكد من تلات حاجات:
 * ١) قرار البانر بيقول «آه» لكل واحدة.
 * ٢) الشاشة قادرة تحطه: يا وارثة [ChildActivity] (بتحطه في `setContentView`)، يا من الاتنين
 *    اللي بيحطوه بأنفسهم ([MainActivity] و[FirstOpenActivity]).
 * ٣) الشاشة فعلًا فيها حاوية البانر بعد ما تتفتح — مش بس على الورق.
 *
 * وقرار الدفع: **مالوش أي باراميتر دفع**، والتست بيتأكد من ده بالـreflection — أي حد يضيف شرط
 * «لو مدفوع اخفي البانر» هيقع عنده التست فورًا.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BannerCoverageTest {

    private fun declaredActivities(): List<String> {
        val ctx = RuntimeEnvironment.getApplication()
        val info = ctx.packageManager.getPackageInfo(
            ctx.packageName,
            PackageManager.GET_ACTIVITIES,
        )
        // **شاشات البرنامج بس**: المانيfest فيه كمان أنشطة مكتبة الإعلانات
        // (`com.google.android.gms.ads.*`) — دي مش شاشاتنا ومش بتتحط فيها بانرات.
        val pkg = ctx.packageName
        return (info.activities ?: emptyArray()).mapNotNull { it.name }
            .filter { it.startsWith(pkg + ".") }
            .sorted()
    }

    @Test
    fun every_declared_screen_says_yes_to_the_banner() {
        val screens = declaredActivities()
        assertTrue("مفيش شاشات في المانيfest", screens.size >= 40)
        // **الاستثناء المقصود بس**: كتابة الفاتورة والكاميرا. أي شاشة تانية ترفض البانر = عيب.
        val refused = screens.filter { !Ads.bannerAllowed(it.substringAfterLast('.')) }
            .map { it.substringAfterLast('.') }
        assertEquals("شاشات مرفوضة غير الاستثناء", Ads.NO_BANNER.toList().sorted(), refused.sorted())
    }

    @Test
    fun every_declared_screen_can_actually_carry_a_banner() {
        // الشاشة اللي مش وارثة ChildActivity لازم تكون من الاتنين اللي بيحطوا الحاوية بأنفسهم.
        val selfManaged = setOf(
            "com.almandoub.nativeapp.MainActivity",
            "com.almandoub.nativeapp.FirstOpenActivity",
        )
        val orphans = ArrayList<String>()
        for (name in declaredActivities()) {
            if (name in selfManaged) continue
            if (name.substringAfterLast('.') in Ads.NO_BANNER) continue
            val cls = try { Class.forName(name) } catch (e: Throwable) { orphans.add("$name (مش موجود)"); continue }
            if (!ChildActivity::class.java.isAssignableFrom(cls)) orphans.add(name)
        }
        assertTrue("شاشات مفيهاش حاوية بانر: $orphans", orphans.isEmpty())
    }

    @Test
    fun the_banner_has_no_paid_switch_in_its_api() {
        // `bannerAllowed(screen)` و`slot(activity, screen)` — مفيش باراميتر دفع، ومفيش نسخة تانية
        // من الدالة بتاخد حالة التفعيل. لو حد ضاف واحدة، التست ده هو اللي هيمسكه.
        val decide = Ads::class.java.methods.filter { it.name == "bannerAllowed" }
        assertEquals("عدد نسخ bannerAllowed", 1, decide.size)
        assertEquals("باراميترات bannerAllowed", 1, decide[0].parameterTypes.size)

        val slots = AdsBanner::class.java.methods.filter { it.name == "slot" }
        assertEquals("عدد نسخ slot", 1, slots.size)
        assertEquals("باراميترات slot", 2, slots[0].parameterTypes.size)
    }

    @Test
    fun an_opened_screen_has_the_banner_container_under_its_content() {
        // شاشة بسيطة من غير قاعدة بيانات: الحاوية موجودة، والمحتوى بياخد باقي الطول، والبانر
        // تحتيه (مفيش تراكب على أي زرار).
        val controller = Robolectric.buildActivity(CalculatorActivity::class.java).setup()
        val activity = controller.get()
        val root = activity.window.decorView.findViewById<ViewGroup>(android.R.id.content)
        assertNotNull("مفيش محتوى", root)
        val column = root.getChildAt(0) as? LinearLayout
        assertNotNull("الجذر مش عمود (يعني مفيش حاوية بانر)", column)
        assertEquals("العمود لازم محتوى + بانر", 2, column!!.childCount)
        val content = column.getChildAt(0)
        val slot = column.getChildAt(1) as LinearLayout
        assertEquals("حاوية البانر لازم تاخد وزن ١", 1f, (content.layoutParams as LinearLayout.LayoutParams).weight, 0.001f)
        assertEquals("ارتفاع المحتوى لازم يكون 0 + وزن", 0, (content.layoutParams as LinearLayout.LayoutParams).height)
        assertEquals("حاوية البانر مش تحت المحتوى", View.GONE, slot.visibility)
        controller.pause().stop().destroy()
    }
}
