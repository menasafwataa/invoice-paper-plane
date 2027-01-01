package com.almandoub.nativeapp

import android.app.Activity
import android.text.InputType
import android.widget.Toast
import com.almandoub.nativeapp.backup.BackupPassword

/**
 * **سؤال كلمة سر النسخة الاحتياطية** — مرة عند أول نسخة، وبتتحفظ مشفّرة على الجهاز.
 *
 * الكلمة هي المفتاح الحقيقي للملف: من غيرها مفيش حد يقرا النسخة (ولا إحنا)، ومعاها النسخة
 * بتتفك على أي تليفون. عشان كده أول مرة بنقترح كلمة سهلة ونقول للمستخدم صريح إنها لازم تتحفظ.
 */
object BackupPasswordPrompt {

    /** يضمن وجود كلمة سر للجلسة: المحفوظة، أو يسأل المستخدم ويحفظها. */
    fun ensure(activity: Activity, onReady: (String) -> Unit) {
        val saved = BackupPasswordStore.saved(activity)
        if (!saved.isNullOrBlank()) {
            BackupPassword.set(saved)
            onReady(saved)
            return
        }
        askNew(activity, onReady)
    }

    /** يطلب الكلمة (بالمحفوظة كبداية) — للاستعادة من ملف جاي من تليفون تاني. */
    fun askExisting(activity: Activity, onReady: (String) -> Unit) {
        val saved = BackupPasswordStore.saved(activity)
        if (!saved.isNullOrBlank()) {
            BackupPassword.set(saved)
            onReady(saved)
            return
        }
        val field = Tokens.field(activity, "كلمة سر النسخة", InputType.TYPE_CLASS_TEXT)
        Tokens.dialog(activity)
            .setTitle("كلمة سر النسخة")
            .setMessage("النسخة دي مشفّرة. اكتب كلمة السر اللي اتكتبت وقت ما اتعملت — من غيرها مفيش حد يفتحها.")
            .setView(field)
            .setCancelable(false)
            .setPositiveButton("افتح") { _, _ ->
                val pass = field.text?.toString().orEmpty().trim()
                if (pass.isEmpty()) {
                    toast(activity, "محتاج كلمة السر عشان أفتح النسخة.")
                    return@setPositiveButton
                }
                BackupPassword.set(pass)
                onReady(pass)
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun askNew(activity: Activity, onReady: (String) -> Unit) {
        // **الكلمة بيكتبها هو** (قرار مينا): مفيش كلمة من عندنا ولا مقترحة، عشان ما تبقاش كلمة
        // محدش شافها ولا يعرفها. والتحذير بالنص اللي طلبه.
        val field = Tokens.field(activity, "كلمة السر (٨ حروف على الأقل)", InputType.TYPE_CLASS_TEXT)
        Tokens.dialog(activity)
            .setTitle("كلمة سر النسخة الاحتياطية")
            .setMessage(
                "النسخة دي مش هتتفتح من غير الكلمة دي. لو ضيّعتها، ضيّعت النسخة.\n" +
                    "هي اللي بتفتح النسخة على أي تليفون تاني، وبتتحفظ على جهازك فمش هتتسأل عليها تاني هنا.",
            )
            .setView(field)
            .setCancelable(false)
            .setPositiveButton("احفظ") { _, _ ->
                val pass = field.text?.toString().orEmpty().trim()
                val problem = BackupPasswordStore.problem(pass)
                if (problem != null) {
                    toast(activity, problem)
                    return@setPositiveButton
                }
                if (BackupPasswordStore.save(activity, pass)) {
                    BackupPassword.set(pass)
                    onReady(pass)
                } else {
                    toast(activity, "مش قادر أحفظ الكلمة على الجهاز — جرّب تاني.")
                }
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun toast(activity: Activity, message: String) {
        try {
            Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
        } catch (ignored: Throwable) {}
    }
}
