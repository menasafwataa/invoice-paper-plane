package com.almandoub.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * التذكير اليومي بعملاء عليهم آجل — الجانب الأندرويدي.
 *
 * **محتاج تجربة على جهاز حقيقي**: المنبّه والإشعار مالهمش أي تغطية في التستات (مفيش محاكي أندرويد
 * في البناء)، فالتأكيد الوحيد إنه بيوصل: تسطيب على موبايل، تظبيط الساعة، والاستنى.
 *
 * ثلاث قواعد ثابتة هنا:
 *  - **ما بيفتحش البرنامج**: المنبّه بيطلع إشعار بس، والدوس عليه هو اللي بيفتح «تذكيرات النهاردة».
 *  - **مفيش إشعار فاضي**: العدد المحفوظ صفر = مفيش إشعار خالص.
 *  - **ما بيتفتحش واتساب من الإشعار**: الإشعار بيوصل للقايمة وبس.
 */
@CapacitorPlugin(name = "Reminders")
public class RemindersPlugin extends Plugin {
    static final String PREFS = "reminders";
    private static final int ALARM_ID = 4711;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** يظبط منبّه يومي على الساعة المطلوبة. `setInexactRepeating` مش محتاج إذن منبّهات دقيق. */
    static void schedule(Context ctx, int hour) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = pending(ctx);
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.set(java.util.Calendar.HOUR_OF_DAY, hour);
        c.set(java.util.Calendar.MINUTE, 0);
        c.set(java.util.Calendar.SECOND, 0);
        c.set(java.util.Calendar.MILLISECOND, 0);
        if (c.getTimeInMillis() <= System.currentTimeMillis()) {
            c.add(java.util.Calendar.DAY_OF_YEAR, 1);
        }
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, c.getTimeInMillis(), AlarmManager.INTERVAL_DAY, pi);
        prefs(ctx).edit().putInt("hour", hour).putBoolean("scheduled", true).apply();
    }

    static void cancel(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pending(ctx));
        prefs(ctx).edit().putBoolean("scheduled", false).apply();
    }

    private static PendingIntent pending(Context ctx) {
        Intent i = new Intent(ctx, ReminderReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, ALARM_ID, i, flags);
    }

    /** يظبط المنبّه ويحفظ العدد اللي الإشعار هيقوله. */
    @PluginMethod
    public void schedule(PluginCall call) {
        Integer hour = call.getInt("hour", 10);
        Integer count = call.getInt("count", 0);
        Context ctx = getContext();
        prefs(ctx).edit().putInt("count", count == null ? 0 : count).apply();
        if (!canNotify(ctx)) {
            cancel(ctx);
            JSObject ret = new JSObject();
            ret.put("scheduled", false);
            ret.put("permission", false);
            call.resolve(ret);
            return;
        }
        schedule(ctx, hour == null ? 10 : hour);
        JSObject ret = new JSObject();
        ret.put("scheduled", true);
        ret.put("permission", true);
        call.resolve(ret);
    }

    /** العدد بس، من غير ما نلمس المنبّه — الشاشة بتحسبه كل ما تفتح. */
    @PluginMethod
    public void setCount(PluginCall call) {
        Integer count = call.getInt("count", 0);
        prefs(getContext()).edit().putInt("count", count == null ? 0 : count).apply();
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancel(getContext());
        call.resolve();
    }

    /** هل البرنامج اتفتح من الإشعار؟ بيترجع مرة واحدة وبعدها بيتصفّر. */
    @PluginMethod
    public void consumeOpen(PluginCall call) {
        SharedPreferences p = prefs(getContext());
        boolean open = p.getBoolean("open", false);
        if (open) p.edit().putBoolean("open", false).apply();
        JSObject ret = new JSObject();
        ret.put("open", open);
        call.resolve(ret);
    }

    static boolean canNotify(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    /** المنبّه شغال ولا لأ — للتشخيص في الشاشة. */
    @PluginMethod
    public void status(PluginCall call) {
        SharedPreferences p = prefs(getContext());
        JSObject ret = new JSObject();
        ret.put("scheduled", p.getBoolean("scheduled", false));
        ret.put("hour", p.getInt("hour", 10));
        ret.put("count", p.getInt("count", 0));
        ret.put("permission", canNotify(getContext()));
        call.resolve(ret);
    }

    /** مستخدمة من الشاشة بعد ما تطلب الإذن. */
    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !canNotify(getContext())) {
            getActivity().requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 4712);
        }
        JSObject ret = new JSObject();
        ret.put("permission", canNotify(getContext()));
        call.resolve(ret);
    }

    /** بعد إعادة تشغيل الموبايل: نعيد الجدولة من الإعدادات المحفوظة. */
    static void rescheduleFromPrefs(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.getBoolean("scheduled", false)) return;
        if (!canNotify(ctx)) return;
        schedule(ctx, p.getInt("hour", 10));
    }

    static long nowForLog() {
        return SystemClock.elapsedRealtime();
    }
}
