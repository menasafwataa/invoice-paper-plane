package com.almandoub.nativeapp

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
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

    /** بيسجّل تنبيه عند أقرب رسالة مستنية. لو مفيش، بيلغي التنبيه. */
    fun reschedule(ctx: Context) {
        val next = try {
            AndroidDb.get(ctx).nextMessageDueMs()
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

    /** إشعار بعدد الرسائل اللي ميعادها جه. */
    fun notifyDue(ctx: Context, count: Int) {
        if (count <= 0) return
        ensureChannel(ctx)
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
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
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setAutoCancel(true)
            .setContentIntent(open)
        nm.notify(REQUEST, builder.build())
    }
}

/** بيتنادى في ميعاد الرسالة: بيطلّع الإشعار ويسجّل اللي بعده. */
class MessageAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val due = try {
            AndroidDb.get(context).dueMessages()
        } catch (e: Throwable) {
            emptyList()
        }
        MessageScheduler.notifyDue(context, due.size)
        MessageScheduler.reschedule(context)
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
            MessageScheduler.reschedule(context)
        }
    }
}
