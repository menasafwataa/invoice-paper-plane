package com.almandoub.nativeapp.update

import android.content.Context

/**
 * حالة التحديث محفوظة على الجهاز (SharedPreferences): التنزيل الجاري، والنسخة اللي نزلت،
 * ونتيجة آخر تثبيت. عشان لو الشاشة اتقفلت أو التطبيق اتقفل، الحالة ما تضيعش.
 */
class UpdateStore(context: Context) {
    private val prefs = context.applicationContext
        .getSharedPreferences("almandoub-update", Context.MODE_PRIVATE)

    var downloadId: Long
        get() = prefs.getLong("download_id", -1L)
        set(v) = prefs.edit().putLong("download_id", v).apply()

    var pendingCode: Long
        get() = prefs.getLong("pending_code", -1L)
        set(v) = prefs.edit().putLong("pending_code", v).apply()

    var pendingName: String
        get() = prefs.getString("pending_name", "") ?: ""
        set(v) = prefs.edit().putString("pending_name", v).apply()

    var pendingSha: String
        get() = prefs.getString("pending_sha", "") ?: ""
        set(v) = prefs.edit().putString("pending_sha", v).apply()

    var pendingPath: String
        get() = prefs.getString("pending_path", "") ?: ""
        set(v) = prefs.edit().putString("pending_path", v).apply()

    /** آخر حالة تثبيت من النظام (`PackageInstaller.STATUS_*`)، و-1 يعني مفيش محاولة. */
    var installStatus: Int
        get() = prefs.getInt("install_status", -1)
        set(v) = prefs.edit().putInt("install_status", v).apply()

    var installMessage: String
        get() = prefs.getString("install_message", "") ?: ""
        set(v) = prefs.edit().putString("install_message", v).apply()

    fun clearPending() {
        prefs.edit()
            .remove("download_id").remove("pending_code").remove("pending_name")
            .remove("pending_sha").remove("pending_path")
            .apply()
    }

    fun clearInstallResult() {
        prefs.edit().remove("install_status").remove("install_message").apply()
    }
}
