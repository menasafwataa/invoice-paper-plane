package com.almandoub.nativeapp

import android.app.Activity
import android.app.Application
import android.os.Bundle

/**
 * **بدء التشغيل**: نقطة واحدة بتحط إعدادات الأمان اللي لازم تبقى على كل شاشة وكل ملف.
 *
 * ١) **[ScreenGuard] على كل شاشة**: `FLAG_SECURE` بيتحط وقت الإنشاء ووقت الرجوع للشاشة — **بس لو
 *    المستخدم شغّل مفتاح «منع تصوير الشاشة» بنفسه من الإعدادات**. الافتراضي مقفول: السكرين شوت
 *    شغال عادي (قرار مينا، ١ يناير ٢٠٢٧). بيتنادى من مكان واحد بدل ما نلمس كل شاشة لوحدها.
 * ٢) **كلمة سر النسخة الاحتياطية** من التخزين المشفّر ([BackupPasswordStore]).
 * ٣) **تنظيف الملفات المؤقتة** القديمة ([TempFiles]) — نسخ الأمان وملفات Excel وقواعد الاستيراد.
 * ٤) **تحميل مكتبة تشفير القاعدة** في الخلفية ([EncryptedDb]) عشان أول فتح ما يستناش.
 */
class AlmandoubApp : App() {

    /**
     * **القفل بعد مدة** — بيتفحص مع أي شاشة بترجع للواجهة. الشاشات المستثناة: شاشة القفل نفسها
     * (وإلا هتفتح جوه نفسها) وأول فتح (لسه مفيش رقم)، وأي شاشة بتظهر فوق شاشة القفل.
     */
    private fun lockIfDue(activity: Activity) {
        try {
            val name = activity.javaClass.simpleName
            if (name == "LockActivity" || name == "FirstOpenActivity") return
            if (!PinStore.hasPin(activity)) return
            if (PinStore.shouldLock(activity)) {
                activity.startActivity(android.content.Intent(activity, LockActivity::class.java))
                return
            }
            // الشاشة دي نشاط — بترجّع عدّاد القفل.
            PinStore.touch(activity)
        } catch (ignored: Throwable) {
        }
    }

    /** **النسخة التلقائية اليومية** — مرة واحدة في اليوم، على خيط خلفي، بعد ما القاعدة تفتح. */
    private fun autoBackupOnce(activity: Activity) {
        try {
            val today = java.time.LocalDate.now(BackupStore.CAIRO).toString()
            if (!AutoBackup.due(AutoBackupFiles.lastDay(activity), today)) return
            val app = applicationContext
            Thread({
                try {
                    val db = AndroidDb.get(app)
                    AutoBackupFiles.runIfDue(app, db, today)
                    // **فهرس البحث في الخلفية** (ob-108): مش عند أول حرف يكتبه المستخدم.
                    ItemIndexWarmer.warmAsync(db)
                } catch (ignored: Throwable) {
                }
            }, "almandoub-auto-backup").start()
        } catch (ignored: Throwable) {
        }
    }

    override fun onCreate() {
        super.onCreate()

        // **إخفاء المبالغ**: القيمة بتتحمّل مرة واحدة هنا، و[Tokens.money] هي اللي بتقراها.
        try {
            Amounts.load(this)
        } catch (ignored: Throwable) {
        }

        try {
            registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
                    ScreenGuard.secure(activity)
                }

                override fun onActivityStarted(activity: Activity) {}
                override fun onActivityResumed(activity: Activity) {
                    ScreenGuard.secure(activity)
                    // **القفل على كل الشاشات** (٢ يناير ٢٠٢٧): الفحص في `MainActivity` بس كان
                    // معناه إن اللي سايب البرنامج على شاشة الفاتورة ما بيتقفلش عليه أبدًا.
                    lockIfDue(activity)
                    autoBackupOnce(activity)
                }

                override fun onActivityPaused(activity: Activity) {}
                override fun onActivityStopped(activity: Activity) {}
                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
                override fun onActivityDestroyed(activity: Activity) {}
            })
        } catch (ignored: Throwable) {}

        try { BackupPasswordStore.ensureProvider(this) } catch (ignored: Throwable) {}
        TempFiles.sweepAsync(this)

        // **مفتاح صور المستندات** (٢ يناير ٢٠٢٧): مزوّد بيتنادى أول مرة تحتاج صورة، ومفتاحه
        // مشتق من مفتاح القاعدة اللي في الـKeystore ([PhotoKey]). الحط هنا رخيص (لامبدا)،
        // والحساب الفعلي بيحصل بره الـmain thread.
        try { Photos.sealProvider = { PhotoKey.seal(this) } } catch (ignored: Throwable) {}

        // **الإعلانات (AdMob)**: تهيئة الـSDK مرة واحدة في عمر العملية، وعلى خيط خلفي — فالفتح
        // ما بيستناش جوجل ولا بيلمس الـKeystore. **الجهاز المدفوع ما بيحمّلش الـSDK خالص**
        // ([AdsBanner.warmUp] بتخرج قبل التهيئة لو الترخيص مفعّل)، والباقي كله في [Ads].
        try { AdsBanner.warmUp(this) } catch (ignored: Throwable) {}

        // **تشفير القاعدة في الخلفية قبل ما أي شاشة تفتحها**: أول فتحة بعد التحديث بتعمل ترقية
        // (نسخ مشفّر + تحقق + مسح الأصل) وبتاخد جزء من الثانية — لو حصلت على الخيط الرئيسي
        // الشاشة بتجمّد. هنا بتحصل والشاشة الأولى لسه بتترسم.
        try {
            Thread {
                try {
                    // **الدور وتوفر التخزين المحمي مرة واحدة هنا** (`D11`): قبل كده كان كل فحص
                    // صلاحية بيفتح الـKeystore على الخيط الرئيسي. التهيئة دي بتخلي النداءات
                    // اللي بعدها من الذاكرة.
                    try {
                        StoreInfo.warmRole(this)
                        SecureStore.available(this)
                    } catch (ignored: Throwable) {
                    }
                    EncryptedDb.loadLibraries(this)
                    // نفس رقم الشكل اللي في AndroidDb (DB_VERSION) — القفل في EncryptedDb بيمنع
                    // أي تعارض لو شاشة فتحت القاعدة في نفس اللحظة.
                    EncryptedDb.open(this, TempFiles.DB_NAME, AndroidDb.DB_VERSION).close()
                    // **تشغير الصور القديمة مرة واحدة** (٢ يناير ٢٠٢٧): الصور اللي اتكتبت قبل
                    // التشفير بتتشفّر هنا في الخلفية — ملف مؤقت وإعادة تسمية، فمفيش صورة نصف
                    // مكتوبة، واللي بيفشل يتأجّل للمرة الجاية.
                    try {
                        val store = AndroidDb.get(this)
                        Photos(store.sql, java.io.File(filesDir, "photos")).sealExisting()
                    } catch (ignored: Throwable) {
                    }
                } catch (ignored: Throwable) {
                    // الفتح الفعلي هيقول الخطأ للمستخدم لو الترقية فشلت — القاعدة القديمة زي ما هي.
                }
            }.apply { name = "db-encrypt-warmup"; isDaemon = true }.start()
        } catch (ignored: Throwable) {}
    }
}
