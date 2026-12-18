package com.almandoub.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

/**
 * المنبّه اليومي: بيطلع إشعار بعدد العملاء اللي عليهم آجل — **وما بيفتحش البرنامج**.
 *
 * **محتاج تجربة على جهاز حقيقي** (مفيش محاكي في البناء): لازم يتجرّب على موبايل حقيقي، ومعاه إعادة
 * تشغيل الموبايل، عشان نتأكد إن الجدولة بتعيد نفسها بعد الريستارت.
 *
 * مفيش إشعار فاضي: العدد صفر = مفيش إشعار. ومفيش فتح لواتساب من هنا — الدوس بيفتح القايمة وبس.
 */
public class ReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "daily-reminders";
    private static final int NOTIFICATION_ID = 4713;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        SharedPreferences p = ctx.getSharedPreferences(RemindersPlugin.PREFS, Context.MODE_PRIVATE);
        int count = p.getInt("count", 0);
        // الجدولة بتعيد نفسها: `setInexactRepeating` بيكرر لوحده، وبنعيدها هنا كمان لو النظام لغاها.
        RemindersPlugin.rescheduleFromPrefs(ctx);
        if (count <= 0) return;
        if (!RemindersPlugin.canNotify(ctx)) return;

        // البرنامج هيقرا العلامة دي أول ما يتفتح ويفتح «تذكيرات النهاردة».
        p.edit().putBoolean("open", true).apply();

        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "تذكيرات النهاردة", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("عملاء عليهم آجل مستحق — مرة واحدة في اليوم");
            nm.createNotificationChannel(ch);
        }

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent tap = PendingIntent.getActivity(ctx, NOTIFICATION_ID, open, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(ctx, CHANNEL)
            : new Notification.Builder(ctx);
        b.setContentTitle("تذكيرات النهاردة")
            .setContentText(count + " عميل عليهم آجل مستحق")
            .setSmallIcon(ctx.getApplicationInfo().icon)
            .setAutoCancel(true)
            .setContentIntent(tap);
        nm.notify(NOTIFICATION_ID, b.build());
    }
}
