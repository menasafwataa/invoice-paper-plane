package com.almandoub.app;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.MessageDigest;

/**
 * شهادة توقيع النسخة اللي شغّالة، عشان البرنامج يعرف نسخته الأصلية من نسخة مقلّدة.
 *
 * المقلّد بياخد الـAPK ويوقّعه بمفتاحه، فالتوقيع بيتغيّر والكود ما بيتغيّرش. الرد هنا هو SHA-256
 * للشهادة بصيغة keytool (حروف كبيرة ومفصولة بـ«:»)، والمقارنة في src/lib/app-signature.ts.
 *
 * الرد "" لما الحاجة مش معروفة (نسخة قديمة، أو أندرويد رفض): الشاشة بتتعامل معاها «مش معروف»،
 * مش «مقلّد» — القفل مش بيتفتح بالشك.
 */
@CapacitorPlugin(name = "AppSignature")
public class AppSignaturePlugin extends Plugin {

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("sha256", signatureOf(getContext().getPackageName()));
        call.resolve(ret);
    }

    private String signatureOf(String pkg) {
        try {
            PackageManager pm = getContext().getPackageManager();
            Signature[] signs;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo == null) return "";
                // التوقيع الحالي للنسخة (مش تاريخ التوقيعات القديمة).
                signs = info.signingInfo.hasMultipleSigners()
                        ? info.signingInfo.getApkContentsSigners()
                        : info.signingInfo.getSigningCertificateHistory();
            } else {
                @SuppressWarnings("deprecation")
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                signs = info.signatures;
            }
            if (signs == null || signs.length == 0) return "";
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(signs[0].toByteArray());
            StringBuilder out = new StringBuilder(digest.length * 3);
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) out.append(':');
                out.append(String.format("%02X", digest[i]));
            }
            return out.toString();
        } catch (Throwable t) {
            // أي حاجة تمنع القراءة معناها «مش معروف»، مش «مقلّد».
            return "";
        }
    }
}
