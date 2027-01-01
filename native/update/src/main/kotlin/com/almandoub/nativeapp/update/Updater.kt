package com.almandoub.nativeapp.update

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import java.io.File
import java.util.concurrent.Executors

/**
 * **محرّك التحديث**: التحقق، التنزيل، الفحص، والتثبيت.
 *
 * قواعد مينا اللي الكود ده ملتزم بيها:
 * - مفيش أي حاجة بتحصل لوحدها: مفيش تحقق عند الفتح، مفيش سيرفر. الشبكة بتتفتح بس لما
 *   المستخدم يدوس «تحقق من التحديث».
 * - مفيش حاجة بتعلّق الشاشة: كل خطوة شبكة أو ملف بتشتغل على خيط خلفي، والشاشة بتستقبل
 *   الحالة على خيط الواجهة.
 * - التنزيل بـ`DownloadManager` بتاع النظام: بيكمّل لو الشاشة اتقفلت أو التطبيق اتقفل،
 *   وبيفضل فيه إشعار تقدّم من النظام نفسه.
 */
object Updater {

    sealed class State {
        object Idle : State()
        object Checking : State()
        data class UpToDate(val current: String) : State()
        data class Available(val offer: UpdateOffer) : State()
        /** `percent` = -1 لما الحجم لسه مش معروف. */
        data class Downloading(val percent: Int) : State()
        object Verifying : State()
        data class NeedsPermission(val offer: UpdateOffer?) : State()
        data class Ready(val offer: UpdateOffer?) : State()
        object Installing : State()
        data class Failed(val message: String) : State()
    }

    interface Listener {
        fun onState(state: State)
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { r ->
        Thread(r, "almandoub-update").apply { isDaemon = true }
    }

    @Volatile private var app: Context? = null
    @Volatile private var listener: Listener? = null
    @Volatile private var checking = false
    @Volatile private var polling = false

    /** النسخة المثبّتة — اللي بتتعرض على الشاشة وبيتقارن بيها. */
    fun currentVersion(context: Context): BuildId = ApkCheck.installed(context)

    fun attach(context: Context, l: Listener) {
        app = context.applicationContext
        listener = l
        resume()
    }

    fun detach(l: Listener) {
        if (listener === l) listener = null
    }

    /** لما الشاشة تفتح تاني: كمّل من الحالة المحفوظة (تنزيل شغّال، ملف جاهز، ولا حاجة). */
    fun resume() {
        val ctx = app ?: return
        io.execute {
            val store = UpdateStore(ctx)
            val id = store.downloadId
            if (id > 0) {
                val dl = query(ctx, id)
                if (dl != null && dl.status == DownloadManager.STATUS_SUCCESSFUL) {
                    finishDownload(ctx, store)
                    return@execute
                }
                if (dl != null && dl.status != DownloadManager.STATUS_FAILED) {
                    emit(State.Downloading(percent(dl)))
                    poll(ctx)
                    return@execute
                }
                store.clearPending()
            }
            val path = store.pendingPath
            if (path.isNotEmpty() && File(path).exists()) {
                emit(State.Ready(offerOf(store)))
                return@execute
            }
            emit(State.Idle)
        }
    }

    /** «تحقق من التحديث» — طلب واحد صغير، وكل اللي بعده على الخيط الخلفي. */
    fun check(context: Context) {
        app = context.applicationContext
        if (checking) return
        checking = true
        emit(State.Checking)
        val ctx = context.applicationContext
        io.execute {
            try {
                val installed = ApkCheck.installed(ctx)
                when (val r = Checker.check(installed)) {
                    is Checker.Result.Found -> emit(State.Available(r.offer))
                    is Checker.Result.UpToDate -> emit(State.UpToDate(installed.versionName + " (" + installed.versionCode + ")"))
                    is Checker.Result.Unavailable -> emit(State.Failed(r.reason))
                }
            } catch (e: Exception) {
                emit(State.Failed("التحقق فشل: " + (e.message ?: e.javaClass.simpleName)))
            } finally {
                checking = false
            }
        }
    }

    /** «تنزيل وتحديث»: تنزيل على خيط النظام، وبعده فحص وتثبيت. */
    fun downloadAndInstall(context: Context, offer: UpdateOffer) {
        app = context.applicationContext
        val ctx = context.applicationContext
        if (!Installer.canInstall(ctx)) {
            emit(State.NeedsPermission(offer))
            return
        }
        io.execute { enqueue(ctx, offer) }
    }

    /** «ثبّت التحديث» للملف اللي نزل واتفحص. */
    fun installPending(context: Context) {
        app = context.applicationContext
        val ctx = context.applicationContext
        io.execute {
            val store = UpdateStore(ctx)
            val file = File(store.pendingPath)
            if (!file.exists()) {
                store.clearPending()
                emit(State.Failed("ملف التحديث مش موجود. دوس «تحقق من التحديث» تاني."))
                return@execute
            }
            startInstall(ctx, file, offerOf(store))
        }
    }

    // ——— التنفيذ (كله على الخيط الخلفي) ———

    private fun enqueue(ctx: Context, offer: UpdateOffer) {
        // دوسة تانية على الزرار وهي بتنزّل: بنكمّل نفس التنزيل بدل ما نبدأ واحد تاني.
        val store = UpdateStore(ctx)
        if (store.downloadId > 0) {
            val running = query(ctx, store.downloadId)
            if (running != null && running.status != DownloadManager.STATUS_SUCCESSFUL &&
                running.status != DownloadManager.STATUS_FAILED
            ) {
                poll(ctx)
                return
            }
        }
        val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        if (dm == null) {
            emit(State.Failed("مدير التنزيل مش متاح على الجهاز."))
            return
        }
        val external = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        if (external == null) {
            emit(State.Failed("التخزين الخارجي مش متاح — مش قادر أنزّل التحديث."))
            return
        }
        val name = "app-" + (offer.versionCode ?: System.currentTimeMillis()) + ".apk"
        val target = File(File(external, "update"), name)
        try {
            if (target.exists()) target.delete()
        } catch (e: Exception) {
            // مش مشكلة: التنزيل نفسه هيفشل ويقول السبب.
        }
        try {
            val request = DownloadManager.Request(Uri.parse(offer.apkUrl))
                .setTitle("تحديث المندوب")
                .setDescription(offer.label())
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, "update/" + name)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
            val id = dm.enqueue(request)
            UpdateStore(ctx).apply {
                downloadId = id
                pendingCode = offer.versionCode ?: -1L
                pendingName = offer.versionName ?: ""
                pendingSha = offer.sha256 ?: ""
                pendingPath = target.absolutePath
                clearInstallResult()
            }
            emit(State.Downloading(0))
            poll(ctx)
        } catch (e: Exception) {
            emit(State.Failed("مش قادر أبدأ التنزيل: " + (e.message ?: e.javaClass.simpleName)))
        }
    }

    private fun poll(ctx: Context) {
        if (polling) return
        polling = true
        io.execute {
            try {
                while (true) {
                    val store = UpdateStore(ctx)
                    val id = store.downloadId
                    if (id <= 0) break
                    val dl = query(ctx, id) ?: break
                    when (dl.status) {
                        DownloadManager.STATUS_SUCCESSFUL -> {
                            emit(State.Verifying)
                            finishDownload(ctx, store)
                            break
                        }
                        DownloadManager.STATUS_FAILED -> {
                            store.clearPending()
                            emit(State.Failed(failureText(dl.reason)))
                            break
                        }
                        else -> {
                            emit(State.Downloading(percent(dl)))
                            Thread.sleep(500)
                        }
                    }
                }
            } catch (e: InterruptedException) {
                // الشاشة اتقفلت أو التطبيق بيقفل — الحالة محفوظة والتنزيل بيكمّل في النظام.
            } finally {
                polling = false
            }
        }
    }

    private fun finishDownload(ctx: Context, store: UpdateStore) {
        val file = File(store.pendingPath)
        val offer = offerOf(store)
        when (val v = ApkCheck.verify(ctx, file, offer)) {
            is ApkCheck.Result.Ok -> {
                emit(State.Ready(offer))
                startInstall(ctx, file, offer)
            }
            is ApkCheck.Result.Bad -> {
                try {
                    file.delete()
                } catch (ignored: Exception) {
                }
                store.clearPending()
                emit(State.Failed(v.reason))
            }
        }
    }

    private fun startInstall(ctx: Context, file: File, offer: UpdateOffer?) {
        if (!Installer.canInstall(ctx)) {
            emit(State.NeedsPermission(offer))
            return
        }
        emit(State.Installing)
        val error = Installer.start(ctx, file)
        if (error != null) {
            // جلسة التثبيت فشلت — بنجرّب منبّه التثبيت العادي قبل ما نقول للمستخدم إنها فشلت.
            if (!Installer.openWithSystemInstaller(ctx, file)) {
                emit(State.Failed("التثبيت ما بدأش (" + error + "). جرّب تاني، ولو فضل كده ابعت الرسالة دي."))
            }
        }
    }

    private fun offerOf(store: UpdateStore): UpdateOffer = UpdateOffer(
        versionCode = store.pendingCode.takeIf { it > 0 },
        versionName = store.pendingName.ifEmpty { null },
        apkUrl = "",
        sha256 = store.pendingSha.ifEmpty { null },
    )

    // ——— قراءة حالة التنزيل من النظام ———

    private data class Dl(val status: Int, val soFar: Long, val total: Long, val reason: Int)

    private fun query(ctx: Context, id: Long): Dl? {
        val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return null
        val cursor = try {
            dm.query(DownloadManager.Query().setFilterById(id))
        } catch (e: Exception) {
            return null
        } ?: return null
        cursor.use { c ->
            if (!c.moveToFirst()) return null
            return Dl(
                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                soFar = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
                reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
            )
        }
    }

    private fun percent(dl: Dl): Int =
        if (dl.total > 0) ((dl.soFar * 100) / dl.total).toInt().coerceIn(0, 100) else -1

    private fun failureText(reason: Int): String = when (reason) {
        DownloadManager.ERROR_INSUFFICIENT_SPACE -> "مفيش مساحة على الجهاز للنسخة الجديدة."
        DownloadManager.ERROR_HTTP_DATA_ERROR, DownloadManager.ERROR_UNHANDLED_HTTP_CODE ->
            "النت قطع والتنزيل وقف. جرّب تاني."
        DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "الملف موجود بالفعل — جرّب تاني."
        else -> "التنزيل وقف (" + reason + "). جرّب تاني."
    }

    private fun emit(state: State) {
        main.post {
            try {
                listener?.onState(state)
            } catch (e: Exception) {
                // الشاشة اتقفلت في نص الطريق — مفيش حاجة نعملها.
            }
        }
    }
}
