package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent

/**
 * **بوابة العضوية** (٢ يناير ٢٠٢٧): الجهاز المربوط بعضو اتشال أو اتقفل ما بيفتحش أي شاشة.
 *
 * القفل في مكانين بس، والاتنين بيغطّوا كل الشاشات:
 * - [ChildActivity.onCreate] — كل الشاشات الفرعية وارثاها.
 * - [MainActivity.onCreate] — الرئيسية (مش وارثة [ChildActivity]).
 *
 * الشاشة الوحيدة اللي بتفتح هي [MemberClosedActivity]: رسالة + زرار «خد نسخة من بياناتك».
 * **مفيش حذف ولا مسح**: الحالة بتتقرا من القاعدة، والقاعدة زي ما هي.
 */
object MemberGate {

    /**
     * الشاشة دي لازم تتقفل؟ لو أيوه: بتفتح [MemberClosedActivity] وبتقفل الشاشة، وبترجّع `true`
     * عشان اللي بينادي يوقف.
     */
    fun closed(activity: Activity): Boolean {
        // شاشة بتقفل خلاص أو هي شاشة العضوية نفسها: مفيش نداء تاني (النداء بقى في onCreate وonResume).
        if (activity.isFinishing || activity is MemberClosedActivity) return false
        val state = try {
            // **القاعدة لازم تكون مفتوحة** وإلا الحالة بترجع NOT_LINKED على شكّ. أول شاشة بعد
            // تشغيل البرنامج بتفتح القاعدة أصلًا في `buildUi` بعد سطرين، فبنفتحها هنا بدري —
            // نفس الفتحة الواحدة (singleton) مش فتحة زيادة.
            if (AndroidDb.peek() == null) AndroidDb.get(activity)
            StoreInfo.memberState(activity)
        } catch (e: Throwable) {
            // القاعدة ما فتحتش أو حصل خطأ قراءة: ما بنقفلش البرنامج على شكّ.
            MemberState.NOT_LINKED
        }
        if (!state.closesTheApp) return false
        activity.startActivity(
            Intent(activity, MemberClosedActivity::class.java).apply {
                putExtra(MemberClosedActivity.EXTRA_STATE, state.name)
                // **شاشة واحدة بس**: أي شاشة كانت مفتوحة بتتقفل، والشاشة دي بتفضل لوحدها.
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            },
        )
        activity.finish()
        return true
    }
}
