package com.almandoub.nativeapp

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.net.URLEncoder

/**
 * **«كلّم المطور»** (قرار مينا، ١ يناير ٢٠٢٧): زرار واحد بيفتح واتساب على رقم الدعم، وبرسالة
 * جاهزة فيها **اسم البرنامج والإصدار** — أول سؤال في أي شكوى «إيه نسختك؟»، والرسالة بترد عليه
 * قبل ما يتكتب حرف.
 *
 * الرقم هو نفسه اللي في [ActivationRequest.SUPPORT_WHATSAPP] — مصدر واحد، مفيش خط تاني.
 */
object DeveloperContact {

    const val APP_NAME = "المندوب"

    /** نص الرسالة — دالة نقيّة عشان تتختبر من غير شاشة. */
    fun message(appName: String, version: String): String {
        val v = version.trim().ifBlank { "—" }
        return "مساء الخير، عندي سؤال/مشكلة في $appName — نسخة $v."
    }

    /** رابط واتساب بالرسالة الجاهزة (مشفّرة عشان العربي والمسافات يعدّوا في الـURL). */
    fun url(appName: String, version: String): String =
        "https://wa.me/" + ActivationRequest.SUPPORT_WHATSAPP +
            "?text=" + URLEncoder.encode(message(appName, version), "UTF-8")

    /** إصدار البرنامج على الجهاز (`versionName` من الحزمة) — فاضي لو مش معروف. */
    fun version(ctx: Context): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: ""
    } catch (e: Throwable) {
        ""
    }

    /** بيفتح واتساب؛ لو مش متسطّب بيفتح قائمة المشاركة بنفس النص. */
    fun open(ctx: Context): Boolean {
        val text = message(APP_NAME, version(ctx))
        try {
            val i = Intent(Intent.ACTION_VIEW, Uri.parse(url(APP_NAME, version(ctx))))
            i.setPackage("com.whatsapp")
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
            return true
        } catch (e: Throwable) {
            // واتساب مش متسطّب — المشاركة العادية بتعمل نفس الشغل
        }
        return try {
            val share = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(Intent.createChooser(share, "كلّم المطور").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (e: Throwable) {
            false
        }
    }
}
