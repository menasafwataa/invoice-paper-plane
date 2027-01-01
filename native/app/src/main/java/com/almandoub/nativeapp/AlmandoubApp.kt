package com.almandoub.nativeapp

import android.app.Activity
import android.app.Application
import android.os.Bundle

/**
 * **بدء التشغيل**: نقطة واحدة بتحط إعدادات الأمان اللي لازم تبقى على كل شاشة وكل ملف.
 *
 * ١) **[ScreenGuard] على كل شاشة**: `FLAG_SECURE` بيتحط وقت الإنشاء ووقت الرجوع للشاشة، فمفيش
 *    سكرين شوت ولا صورة في «الشاشات الأخيرة» — من غير ما نلمس كل شاشة لوحدها.
 * ٢) **كلمة سر النسخة الاحتياطية** من التخزين المشفّر ([BackupPasswordStore]).
 * ٣) **تنظيف الملفات المؤقتة** القديمة ([TempFiles]) — نسخ الأمان وملفات Excel وقواعد الاستيراد.
 * ٤) **تحميل مكتبة تشفير القاعدة** في الخلفية ([EncryptedDb]) عشان أول فتح ما يستناش.
 */
class AlmandoubApp : App() {

    override fun onCreate() {
        super.onCreate()

        try {
            registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
                    ScreenGuard.secure(activity)
                }

                override fun onActivityStarted(activity: Activity) {}
                override fun onActivityResumed(activity: Activity) {
                    ScreenGuard.secure(activity)
                }

                override fun onActivityPaused(activity: Activity) {}
                override fun onActivityStopped(activity: Activity) {}
                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
                override fun onActivityDestroyed(activity: Activity) {}
            })
        } catch (ignored: Throwable) {}

        try { BackupPasswordStore.ensureProvider(this) } catch (ignored: Throwable) {}
        TempFiles.sweepAsync(this)

        try {
            Thread { EncryptedDb.loadLibraries(this) }.apply { name = "sqlcipher-load"; isDaemon = true }.start()
        } catch (ignored: Throwable) {}
    }
}
