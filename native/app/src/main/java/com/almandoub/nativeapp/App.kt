package com.almandoub.nativeapp

import android.app.Application

/**
 * نقطة البداية: بتركّب **سجل الأخطاء** (#143) قبل أي شاشة، فأي وقع في أي مكان بيسيب أثر على
 * الجهاز بدل ما يختفي. مفيش أي حاجة تانية هنا — البرنامج كله بيعيش في الشاشات.
 */
open class App : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashLog.install(this)
    }
}
