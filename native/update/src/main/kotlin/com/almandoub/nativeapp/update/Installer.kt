package com.almandoub.nativeapp.update

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File

/**
 * تثبيت النسخة الجديدة **من جوه البرنامج**: التطبيق بيكتب الـAPK في جلسة تثبيت (PackageInstaller)
 * وبيسلّمها للنظام، والنظام بيسأل المستخدم تأكيد واحد بس («تحديث التطبيق؟»).
 *
 * مفيش طريقة تتخطى التأكيد ده إلا لو التطبيق تطبيق نظام أو صاحب الجهاز (device owner) —
 * ده قيد أندرويد نفسه، وكل التطبيقات اللي بتحدّث نفسها بتمشي كده.
 */
object Installer {

    const val ACTION_STATUS = "com.almandoub.nativeapp.update.INSTALL_STATUS"

    /** هل النظام سامح للتطبيق ده إنه يثبّت؟ (شاشة «تثبيت تطبيقات غير معروفة»). */
    fun canInstall(context: Context): Boolean =
        context.packageManager.canRequestPackageInstalls()

    /** يفتح شاشة السماح للتطبيق ده بالتحديد. */
    fun openPermissionSettings(context: Context) {
        val direct = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + context.packageName),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(direct)
            return
        } catch (e: Exception) {
            // بعض الأجهزة مش فيها الشاشة دي — بنفتح إعدادات الأمان.
        }
        try {
            context.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            // مفيش شاشة إعدادات نفتحها — الرسالة على الشاشة بتقول يعمل إيه.
        }
    }

    /**
     * يفتح جلسة تثبيت ويكتب الملف فيها ويسلّمها للنظام.
     * بيرجّع `null` لو بدأت، أو رسالة الخطأ. **بيتنادى من خيط خلفي** (بيكتب ملف ١٠+ ميجا).
     */
    fun start(context: Context, file: File): String? {
        if (!file.exists() || file.length() == 0L) return "الملف مش موجود."
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(file.length())
        }
        var sessionId = -1
        var session: PackageInstaller.Session? = null
        try {
            sessionId = installer.createSession(params)
            session = installer.openSession(sessionId)
            session.openWrite("base.apk", 0, file.length()).use { out ->
                file.inputStream().use { input -> input.copyTo(out, 64 * 1024) }
                session.fsync(out)
            }
            val pending = pendingIntent(context, sessionId)
            session.commit(pending.intentSender)
            return null
        } catch (e: Exception) {
            if (sessionId >= 0) {
                try {
                    installer.abandonSession(sessionId)
                } catch (ignored: Exception) {
                }
            }
            return e.javaClass.simpleName + ": " + (e.message ?: "")
        } finally {
            try {
                session?.close()
            } catch (ignored: Exception) {
            }
        }
    }

    private fun pendingIntent(context: Context, sessionId: Int): PendingIntent {
        val intent = Intent(context, InstallResultReceiver::class.java).setAction(ACTION_STATUS)
        // أندرويد ١٢+ لازم يقول إن الـPendingIntent ده النظام هيحط فيه بيانات.
        val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(context, sessionId, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
    }

    /**
     * خطة الاحتياط: منبّه التثبيت العادي بياخد الملف من مزوّد التطبيق.
     * بتشتغل لو جلسة التثبيت نفسها فشلت على جهاز معيّن.
     */
    fun openWithSystemInstaller(context: Context, file: File): Boolean {
        val uri = Uri.parse("content://" + context.packageName + ".update.apk/" + file.name)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (e: Exception) {
            false
        }
    }
}
