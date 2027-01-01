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
        // **في كلمة محفوظة بس مش قادرين نقراها**: ما بنسألش عن كلمة جديدة، لأن الكتابة فوقها
        // بتقفل النسخ القديمة بكلمة تانية.
        if (BackupPasswordStore.lastKeystoreTimedOut) {
            retry(activity) { ensure(activity, onReady) }
            return
        }
        askNew(activity, onReady)
    }

    /** رسالة واحدة لما التخزين المحمي يتأخر — بتعيد المحاولة بدل ما تطلب كلمة جديدة. */
    private fun retry(activity: Activity, onRetry: () -> Unit) {
        Tokens.dialog(activity)
            .setTitle("مش قادر أقرا كلمة السر دلوقتي")
            .setMessage(BackupPasswordStore.TIMEOUT_MESSAGE)
            .setPositiveButton("جرّب تاني") { _, _ -> onRetry() }
            .setNegativeButton("تمام", null)
            .show()
    }

    /**
     * **كلمة السر عند الاستعادة**: المحفوظة على الجهاز لو موجودة (استعادة على نفس التليفون ما
     * بتسألش)، وإلا بيسأل — **بس من غير ما يدّعي إن الملف مشفّر**: الملف القديم غير المشفّر
     * بيتقرا من غير كلمة، فالخانة الفاضية مسموحة. (١ يناير ٢٠٢٧)
     */
    fun askExisting(activity: Activity, onReady: (String) -> Unit) {
        val saved = BackupPasswordStore.saved(activity)
        if (!saved.isNullOrBlank()) {
            BackupPassword.set(saved)
            onReady(saved)
            return
        }
        // الاستعادة: لو فيه كلمة محفوظة ما اتقريتش، ما بنفتحش خانة فاضية (الخانة الفاضية معناها
        // «نسخة قديمة مش مشفّرة»، والملف مشفّر بكلمة موجودة).
        if (BackupPasswordStore.lastKeystoreTimedOut) {
            retry(activity) { askExisting(activity, onReady) }
            return
        }
        askPassword(
            activity,
            "كلمة سر النسخة",
            "لو النسخة دي مشفّرة، اكتب كلمة السر اللي اتكتبت وقت ما اتعملت. " +
                "ولو نسخة قديمة مش مشفّرة، سيب الخانة فاضية واضغط «افتح».",
        ) { pass ->
            BackupPassword.set(pass)
            onReady(pass ?: "")
        }
    }

    /**
     * **يسأل الكلمة دايمًا** (مش بيستخدم المحفوظة) — لما الفك يفشل، أو لما نعرف إن الملف مشفّر
     * ومحتاج كلمة من تليفون تاني. بيرجّع `null` لو المستخدم لغى.
     */
    fun askPassword(
        activity: Activity,
        title: String,
        message: String,
        onReady: (String?) -> Unit,
    ) {
        val field = Tokens.field(activity, "كلمة السر", InputType.TYPE_CLASS_TEXT)
        Tokens.dialog(activity)
            .setTitle(title)
            .setMessage(message)
            .setView(field)
            .setCancelable(true)
            .setPositiveButton("افتح") { _, _ ->
                val pass = field.text?.toString().orEmpty().trim()
                onReady(pass.ifEmpty { null })
            }
            .setNegativeButton("إلغاء") { _, _ -> onReady(null) }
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
