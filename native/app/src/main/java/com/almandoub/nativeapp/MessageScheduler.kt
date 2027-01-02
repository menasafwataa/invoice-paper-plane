package com.almandoub.nativeapp

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * **تنبيه الرسائل المجدولة**: البرنامج بيصحّي نفسه في ميعاد الرسالة ويطلّع إشعار.
 * الإشعار بيفتح شاشة الرسائل، ومنها دوسة واحدة تفتح واتساب بالنص.
 */
object MessageScheduler {

    const val CHANNEL_ID = "scheduled_messages"
    private const val REQUEST = 4401

    fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "رسائل مجدولة", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "تنبيه بالرسائل اللي ميعادها جه"
            },
        )
    }

    /**
     * **هل ينفع نطلّع إشعار؟** من أندرويد ١٣ الإشعار محتاج إذن وقت التشغيل. من غير الإذن
     * `notify` بترجع عادي ومن غير خطأ ومن غير ما يظهر أي حاجة، فالرسالة بتفوت في السكوت.
     */
    fun canNotify(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    /**
     * بيسجّل تنبيه عند أقرب رسالة مستنية. لو مفيش، بيلغي التنبيه.
     * `afterMs`: آخر ميعاد اتنبّه عليه خلاص، عشان المنبّه ما يرجعش لنفس الرسالة تاني.
     */
    fun reschedule(ctx: Context, afterMs: Long? = null) {
        val next = try {
            AndroidDb.get(ctx).nextMessageDueMs(afterMs)
        } catch (e: Throwable) {
            null
        }
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pi = alarmIntent(ctx)
        if (next == null) {
            am.cancel(pi)
            return
        }
        val at = maxOf(next, System.currentTimeMillis() + 1000)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                // من غير صلاحية المنبّه الدقيق: أقرب نافذة، والتنبيه لسه بيوصل.
                am.setWindow(AlarmManager.RTC_WAKEUP, at, 60_000L, pi)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        } catch (e: Throwable) {
            am.set(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    private fun alarmIntent(ctx: Context): PendingIntent {
        val intent = Intent(ctx, MessageAlarmReceiver::class.java)
        var flags = PendingIntent.FLAG_UPDATE_CURRENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags = flags or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(ctx, REQUEST, intent, flags)
    }

    /**
     * إشعار بعدد الرسائل اللي ميعادها جه. بيرجّع `true` لو الإشعار خرج فعلًا، و`false` لو
     * الإشعار مقفول (إذن مش متاخد): ساعتها الرسالة بتفضل مستنية في الشاشة، والبرنامج بيقول
     * للمستخدم إن الإشعارات مقفولة بدل ما التنبيه يفوت في السكوت.
     */
    fun notifyDue(ctx: Context, count: Int): Boolean {
        if (count <= 0) return false
        if (!canNotify(ctx)) return false
        ensureChannel(ctx)
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return false
        val open = PendingIntent.getActivity(
            ctx, REQUEST, Intent(ctx, MessagesActivity::class.java),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(ctx, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(ctx)
        }
        builder.setContentTitle("رسائل مستحقة")
            .setContentText(if (count == 1) "في رسالة ميعادها جه — افتح واتساب وابعت." else "في $count رسائل ميعادها جه.")
            .setSmallIcon(R.drawable.ic_bell)
            .setAutoCancel(true)
            .setContentIntent(open)
        nm.notify(REQUEST, builder.build())
        return true
    }
}

/** بيتنادى في ميعاد الرسالة: بيطلّع الإشعار ويسجّل اللي بعده. */
class MessageAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        runOffMainThread(context) { app -> deliver(app) }
    }

    companion object {
        /**
         * **الشغل نفسه**: فتح القاعدة تقيل (٢٠٤ مللي على بيانات مينا الحقيقية وأكتر على تليفون
         * ضعيف)، والريسيفر بيشتغل على الـmain — يعني كل منبّه كان بيفتح القاعدة على خيط الواجهة.
         * الدالة دي بتتنادى من خيط ورا (شوف `runOffMainThread`)، والاختبار بيناديها على طول.
         */
        fun deliver(context: Context) {
            val app = context.applicationContext
            val due = try {
                AndroidDb.get(app).dueMessages()
            } catch (e: Throwable) {
                emptyList()
            }
            MessageScheduler.notifyDue(app, due.size)
            // **ما نرجعش لنفس الرسالة**: بنكمّل من بعد آخر ميعاد اتنبّه عليه.
            MessageScheduler.reschedule(app, afterMs = due.maxOfOrNull { it.dueMs })
        }
    }
}

/**
 * **بعد إعادة تشغيل التليفون**: أندرويد بيمسح المنبّهات، فبنعيد جدولة أقرب رسالة مستنية.
 * مالوش أي صلاحية غير إنه يقرا الرسائل المتأخرة من قاعدة التطبيق ويكتب منبّه واحد.
 */
class MessageBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            runOffMainThread(context) { app -> rescheduleNow(app) }
        }
    }

    companion object {
        /** نفس شغل الريسيفر من غير بث، عشان الاختبار ينادي نفس المسار على طول. */
        fun rescheduleNow(context: Context) {
            MessageScheduler.reschedule(context.applicationContext)
        }
    }
}

/**
 * **مفيش شغل تقيل على الخيط الرئيسي في ريسيفر**: بناخد `goAsync` عشان النظام يفضل مستني للبث،
 * والشغل يمشي على خيط ورا، و`finish` بيتنادى في `finally` مهما حصل (النظام بيقتل الريسيفر بعد
 * ١٠ ثواني لو ما رجعش، والتنظيف في `finally` هو اللي بيمنع ده).
 *
 * في الاختبار بننادي `onReceive` مباشرة من غير بث حقيقي، و`goAsync` بترجّع null ساعتها،
 * فالنداء محمي من غير ما يغيّر أي حاجة في الشغل نفسه.
 */
private fun BroadcastReceiver.runOffMainThread(context: Context, work: (Context) -> Unit) {
    val app = context.applicationContext
    val pending = try {
        goAsync()
    } catch (e: Throwable) {
        null
    }
    Thread({
        try {
            work(app)
        } catch (ignored: Throwable) {
        } finally {
            try {
                pending?.finish()
            } catch (ignored: Throwable) {
            }
        }
    }, "scheduled-messages").apply { isDaemon = true }.start()
}
