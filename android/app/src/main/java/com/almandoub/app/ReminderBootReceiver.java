package com.almandoub.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * إعادة تشغيل الموبايل بتلغي كل المنبّهات. من غير ده التذكير بيموت بعد أول ريستارت — وده كان
 * هيخلي الميزة تنفع يوم واحد بس.
 *
 * **محتاج تجربة على جهاز حقيقي**: الريستارت ما ينفعش يتجرب في التستات.
 */
public class ReminderBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent == null ? "" : String.valueOf(intent.getAction());
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || "android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            RemindersPlugin.rescheduleFromPrefs(ctx);
        }
    }
}
