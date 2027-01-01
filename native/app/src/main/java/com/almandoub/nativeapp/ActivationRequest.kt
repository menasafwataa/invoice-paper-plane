package com.almandoub.nativeapp

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.net.URLEncoder

/**
 * **طلب تفعيل بدوسة واحدة**: الرسالة بتتكتب جاهزة، والعميل يبعتها من واتساب.
 *
 * مفيش سيرفر ومفيش إنترنت في المانيفست: ده intent لتطبيق واتساب (أو قائمة المشاركة لو واتساب
 * مش متسطّب). الرسالة فيها البصمة واسم المحل ورقم العميل — نفس اللي بنحتاجه عشان نطلّع الكود.
 */
object ActivationRequest {

    /**
     * **رقم دعم المندوب على واتساب** — أرقام لاتينية من غير + ومن غير مسافات.
     * ده نفس الرقم اللي بياخد الدعم واللي العملاء بيكتبوا عليه، مش خط تاني.
     */
    const val SUPPORT_WHATSAPP = "201227525066"

    /** نص الرسالة — دالة نقيّة عشان تتختبر من غير شاشة. */
    fun message(shopName: String, phone: String, fingerprint: String): String {
        val name = shopName.trim().ifBlank { "—" }
        val tel = phone.trim().ifBlank { "—" }
        return buildString {
            appendLine("طلب تفعيل · المندوب")
            appendLine("البصمة: $fingerprint")
            appendLine("المحل: $name")
            appendLine("الموبايل: $tel")
            append("لما تدفع، الكود بيرجعلك على نفس الشات ده.")
        }
    }

    sealed class Outcome {
        /** اتبعتت لواتساب على رقم الدعم. */
        object WhatsApp : Outcome()
        /** واتساب مش موجود (أو مفيش رقم دعم): فتحنا قائمة المشاركة. */
        object Share : Outcome()
        /** مفيش تطبيق يقبل الرسالة أصلًا. */
        object Nothing : Outcome()
    }

    fun send(ctx: Context, shopName: String, phone: String, fingerprint: String): Outcome {
        val text = message(shopName, phone, fingerprint)
        if (SUPPORT_WHATSAPP.isNotBlank()) {
            try {
                val url = "https://wa.me/$SUPPORT_WHATSAPP?text=" + URLEncoder.encode(text, "UTF-8")
                val i = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                i.setPackage("com.whatsapp")
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(i)
                return Outcome.WhatsApp
            } catch (e: Throwable) {
                // واتساب مش متسطّب أو الرقم مش صالح — بنكمّل لقائمة المشاركة
            }
        }
        return try {
            val i = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(Intent.createChooser(i, "ابعت طلب التفعيل").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            Outcome.Share
        } catch (e: Throwable) {
            Outcome.Nothing
        }
    }
}
