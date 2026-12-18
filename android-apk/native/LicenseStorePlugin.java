package com.almandoub.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * مكان دائم لترخيص النسخة المدفوعة، بره تخزين الـ WebView.
 *
 * الترخيص كان بيتحفظ في localStorage بس، وده تخزين جوه الـ WebView: أي حاجة تصفّره (تثبيت جديد فوق
 * نسخة مشالة، مسح للتخزين، كتابة فشلت) بتضيّع التفعيل والبرنامج يطلب الكود تاني. الـ SharedPreferences
 * بتاعة التطبيق نفسه، بتفضل مع تحديث الـ APK، ومش محتاجة نت.
 *
 * اللي بيتحفظ هو الترخيص زي ما هو (كود + تاريخ + رقم + بصمة)؛ التحقق منه بيفضل على الجهاز في
 * src/lib/license.ts، ومفيش أي بيانات عملاء هنا.
 */
@CapacitorPlugin(name = "LicenseStore")
public class LicenseStorePlugin extends Plugin {

    private static final String STORE = "almandoub-license";
    private static final String KEY = "license";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    /**
     * المفتاح بيتبعت من الجافاسكريبت (مسكوت = "license"): الترخيص نفسه، أو "seen-at" — آخر وقت
     * شافه البرنامج، اللي بيمنع ساعة الموبايل ترجع لورا وتخلّي كود منتهي يفضل شغّال.
     */
    private static String keyOf(PluginCall call) {
        String key = call.getString("key", KEY);
        return key == null || key.isEmpty() ? KEY : key;
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("value", prefs().getString(keyOf(call), ""));
        call.resolve(ret);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value", "");
        prefs().edit().putString(keyOf(call), value == null ? "" : value).apply();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().remove(keyOf(call)).apply();
        call.resolve();
    }
}
