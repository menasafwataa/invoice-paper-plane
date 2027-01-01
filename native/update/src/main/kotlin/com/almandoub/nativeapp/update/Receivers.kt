package com.almandoub.nativeapp.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

/**
 * نتيجة جلسة التثبيت من النظام.
 *
 * `STATUS_PENDING_USER_ACTION` معناها إن أندرويد عايز تأكيد المستخدم — بنفتح شاشة التأكيد
 * اللي النظام باعتها. مفيش طريقة تتخطى التأكيد ده إلا لو التطبيق تطبيق نظام.
 */
class InstallResultReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        UpdateStore(context).apply {
            installStatus = status
            installMessage = message
        }
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = confirmIntent(intent) ?: return
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(confirm)
            } catch (e: Exception) {
                // مفيش شاشة تأكيد — الحالة محفوظة، والشاشة هتقول للمستخدم يعيد المحاولة.
            }
        }
        if (status == PackageInstaller.STATUS_SUCCESS) {
            UpdateStore(context).clearPending()
        }
    }

    @Suppress("DEPRECATION")
    private fun confirmIntent(intent: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }
}

/**
 * بعد ما النسخة الجديدة تتثبت، النظام بيبعت `MY_PACKAGE_REPLACED` للنسخة الجديدة نفسها —
 * بنفتح البرنامج تاني عشان مين ما يقعدش يدور على الأيقونة.
 */
class AppReplacedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        UpdateStore(context).apply {
            clearPending()
            clearInstallResult()
        }
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        try {
            context.startActivity(launch)
        } catch (e: Exception) {
            // النظام ممكن يمنع فتح شاشة من خلفية — المستخدم بيفتح البرنامج عادي.
        }
    }
}
