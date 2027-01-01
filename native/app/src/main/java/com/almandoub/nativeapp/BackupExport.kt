package com.almandoub.nativeapp

import android.content.Context
import android.net.Uri
import com.almandoub.nativeapp.backup.BackupPassword
import com.almandoub.nativeapp.backup.BackupWriter
import java.io.File

/**
 * **كل مسار بيطلّع نسخة احتياطية برّه الجهاز لازم يعدّي من هنا**.
 *
 * كان فيه مسارين: شاشة النسخة (`BackupActivity`) اللي بتشفّر، وزرار النسخة في الرئيسية اللي
 * بيكتب `db.exportBackup(out)` **على الطوابع** في المكان اللي المستخدم يختاره — يعني ملف gzip
 * عادي فيه كل العملاء والأرصدة بيتحط على درايف/واتساب من غير كلمة سر. (١ يناير ٢٠٢٧.)
 *
 * هنا: التصدير بيتعمل في ملف مؤقت مشفّر (نفس [BackupWriter] اللي بيتحقق من الأرقام)، وبعدها
 * بيتنقل للمكان اللي المستخدم اختاره، والملف المؤقت بيتمسح في كل الحالات.
 */
object BackupExport {

    /** يكتب نسخة مشفّرة ومتحقّقة على [uri]. بيرجّع الملف اللي اتكتب (لو محتاج تعرض أرقامه). */
    fun toUri(context: Context, db: BackupStore, uri: Uri): BackupWriter.Written {
        val app = context.applicationContext
        // **كلمة السر الأول**: مفيش نسخة بتطلع من غيرها.
        if (!BackupPassword.available()) {
            throw IllegalStateException("محتاج كلمة سر النسخة الاحتياطية الأول")
        }
        val tmp = File(app.cacheDir, "almandoub-backup-out-${System.nanoTime()}.json.gz")
        try {
            val written = BackupWriter(db, app.cacheDir, versionName(app), "android").writeToFile(tmp)
            if (!written.ok) throw IllegalStateException(written.problems.joinToString(" · "))
            app.contentResolver.openOutputStream(uri)?.use { out ->
                tmp.inputStream().use { it.copyTo(out, 1 shl 16) }
            } ?: throw IllegalStateException("مش قادر يكتب الملف في المكان اللي اخترته")
            return written
        } finally {
            // **ما يفضلش أي ملف نسخة في الكاش** — لا مشفّر ولا خام.
            try { tmp.delete() } catch (ignored: Throwable) {}
        }
    }

    private fun versionName(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "?"
    } catch (e: Throwable) {
        "?"
    }
}
