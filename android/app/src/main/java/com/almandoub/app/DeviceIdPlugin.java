package com.almandoub.app;

import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * هوية الجهاز اللي كود التفعيل بيتقفل عليها.
 *
 * بنقرأ SSAID (Android ID): رقم بيديه النظام لكل تطبيق على الجهاز، بيفضل ثابت طول ما التطبيق متسطب
 * وبيتغير لو الجهاز اتعمله فورمات أو التطبيق اتشال واتسطب من جديد — وده بالظبط اللي عايزينه: الكود
 * ميتنقلش لجهاز تاني، ولو اتعمل فورمات بنطلبه من جديد.
 *
 * الرقم نفسه مبيتبعتش لأي حتة: البرنامج بياخد منه بصمة (هاش) ويعرضها للعميل يبعتها.
 */
@CapacitorPlugin(name = "DeviceId")
public class DeviceIdPlugin extends Plugin {
    @PluginMethod
    public void get(PluginCall call) {
        String id = "";
        try {
            id = Settings.Secure.getString(getActivity().getContentResolver(), Settings.Secure.ANDROID_ID);
        } catch (Exception ignored) {
            // A device without the setting falls back to an empty id, and the app uses its own stored one.
        }
        JSObject ret = new JSObject();
        ret.put("id", id == null ? "" : id);
        call.resolve(ret);
    }
}
