package com.almandoub.nativeapp

import android.content.Context
import java.io.File

/**
 * **سجل الأخطاء على الجهاز** (#143). قاعدة الويب (`src/lib/crash-log.ts`): كل خطأ بيتسجّل على
 * الجهاز، **آخر ٢٠** بس، ومعاه نوعه ووقته والرسالة والـstack — والسجل **محلي بحت**: ما بيتبعتش
 * لأي مكان، وبيتعرض في التشخيص، وبيتشال بزرار.
 *
 * ليه على الجهاز؟ لأن السؤال اللي بيتكرر «البرنامج عمل حاجة غريبة» مالوش إجابة من غير أثر.
 * الملف في `filesDir` (مش في القاعدة) — عشان التسجيل ما يفشلش لو القاعدة نفسها هي اللي وقعت،
 * وما يغيّرش أي رقم في الشغل.
 */
object CrashLog {
    private const val FILE = "crash-log.txt"
    private const val MAX = 20
    private const val MESSAGE_LIMIT = 500
    private const val STACK_LIMIT = 2_000

    private fun file(ctx: Context) = File(ctx.applicationContext.filesDir, FILE)

    /** بيسجّل خطأ واحد. أي فشل في التسجيل نفسه بيتشال في صمت — التسجيل ما يوقعش البرنامج. */
    @Synchronized
    fun record(ctx: Context, kind: String, message: String, stack: String? = null) {
        try {
            val row = org.json.JSONObject().apply {
                put("at", System.currentTimeMillis())
                put("kind", kind)
                put("message", message.take(MESSAGE_LIMIT))
                if (!stack.isNullOrBlank()) put("stack", stack.take(STACK_LIMIT))
            }
            val f = file(ctx)
            val old = if (f.exists()) f.readLines().filter { it.isNotBlank() } else emptyList()
            val kept = (old + row.toString()).takeLast(MAX)
            f.writeText(kept.joinToString("\n"))
        } catch (ignored: Throwable) {
        }
    }

    /** آخر الأخطاء، الأحدث الأول. */
    fun read(ctx: Context): List<org.json.JSONObject> {
        val f = file(ctx)
        if (!f.exists()) return emptyList()
        return try {
            f.readLines().filter { it.isNotBlank() }.mapNotNull {
                try {
                    org.json.JSONObject(it)
                } catch (e: Throwable) {
                    null
                }
            }.reversed()
        } catch (e: Throwable) {
            emptyList()
        }
    }

    /** نص واحد للنسخ — اللي مينا بيبعته، وفيه كل حاجة من غير ما حد يسأل «كان في أنهي شاشة». */
    fun text(ctx: Context): String {
        val rows = read(ctx)
        if (rows.isEmpty()) return "مفيش أخطاء مسجّلة"
        val sb = StringBuilder()
        for (r in rows) {
            sb.append(stamp(r.optLong("at"))).append(" · ").append(kindText(r.optString("kind")))
            sb.append('\n').append(r.optString("message"))
            val st = r.optString("stack")
            if (st.isNotBlank()) sb.append('\n').append(st)
            sb.append("\n\n")
        }
        return sb.toString().trim()
    }

    fun clear(ctx: Context) {
        try {
            file(ctx).delete()
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **أي خطأ مش متعالج بيتسجّل قبل ما البرنامج يقع**: بنسجّله وبعدين بنسلّمه للمعالج القديم —
     * البرنامج بيقع زي ما هو، بس بقى في أثر.
     */
    fun install(ctx: Context) {
        val app = ctx.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                record(app, "crash", "${error.javaClass.simpleName}: ${error.message ?: ""}", error.stackTraceToString())
            } catch (ignored: Throwable) {
            }
            previous?.uncaughtException(thread, error)
        }
    }

    fun stamp(at: Long): String = try {
        java.time.Instant.ofEpochMilli(at)
            .atZone(java.time.ZoneId.systemDefault())
            .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"))
    } catch (e: Throwable) {
        at.toString()
    }

    private fun kindText(kind: String): String = when (kind) {
        "crash" -> "البرنامج وقع"
        "save" -> "فشل حفظ"
        "boundary" -> "شاشة وقعت"
        else -> kind
    }
}
