package com.almandoub.nativeapp.printing

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors

/**
 * **تنفيذ الطباعة** — كل الشغل (رسم الورقة، فتح الطابعة، إرسال البايتات) بره الخيط الرئيسي،
 * فالشاشة ما بتتجمّدش ولا بتظهر شاشة تحميل.
 *
 * لو الاتصال اتقطع في الأول أو في النص، بيحاول مرة تانية لوحده (الطابعة المحمولة بتنام بسرعة)،
 * وبعدها بيرجّع رسالة عربي واضحة — مش كود خطأ.
 */
object PrintService {

    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "almandoub-print").apply { priority = Thread.NORM_PRIORITY }
    }
    private val main = Handler(Looper.getMainLooper())

    /**
     * نتيجة الطباعة. [confirmed] = **فيه دليل إن ورق طلع**. مفيش مسار عندنا (بلوتوث · BLE ·
     * شبكة · USB) بيرجّع تأكيد طبعة — الكتابة بتثبت إن البايتات وصلت بس. فالشاشة بتقول
     * «اتبعتت للطابعة» مش «اتطبعت ✓».
     */
    data class Result(
        val ok: Boolean,
        val message: String,
        val bytes: Int = 0,
        val mode: PrintPayload.Mode? = null,
        val confirmed: Boolean = false,
    )

    /**
     * بيطبع الورقة، وبيبلّغ [onProgress] بنسبة الإرسال (٠–١٠٠) على الخيط الرئيسي.
     */
    fun print(
        activity: Activity,
        doc: ReceiptDoc,
        onProgress: ((Int) -> Unit)? = null,
        onResult: (Result) -> Unit,
    ) {
        val context = activity.applicationContext
        val config = PrinterStore.config(context)
        executor.execute {
            val result = runCatching { send(context, doc, config, onProgress) }
                .getOrElse { e ->
                    val message = (e as? PrinterException)?.message
                        ?: "الطباعة ما تمتش: ${e.message ?: e.javaClass.simpleName}"
                    Result(false, message)
                }
            main.post { onResult(result) }
        }
    }

    private fun send(
        context: Context,
        doc: ReceiptDoc,
        config: PrinterConfig,
        onProgress: ((Int) -> Unit)?,
    ): Result {
        if (config.address.isBlank()) {
            return Result(false, "مفيش طابعة متظبطة. اختار الطابعة من إعدادات الطباعة الأول.")
        }
        val logo = if (config.logo) LogoStore.load(context, config.width.dots) else null
        val job = PrintPayload.build(doc, config, ReceiptRasterizer(context, logo))
        if (job.empty) return Result(false, "الورقة فاضية — مفيش حاجة تتطبع.")

        var lastError: PrinterException? = null
        // **كام بايت وصلوا فعلًا في المحاولة اللي فشلت** — ده اللي بيقرر نعيد ولا لأ.
        var sentTotal = 0
        for (attempt in 1..2) {
            val transport = transportFor(context, config)
            try {
                transport.open()
                sentTotal = 0
                for (chunk in job.chunks) {
                    transport.write(chunk)
                    sentTotal += chunk.size
                    val percent = (sentTotal * 100 / job.byteCount).coerceIn(0, 100)
                    onProgress?.let { cb -> main.post { cb(percent) } }
                }
                return Result(true, "اتبعتت للطابعة", job.byteCount, job.mode)
            } catch (e: PrinterException) {
                lastError = e
            } catch (e: Throwable) {
                lastError = PrinterException("الطباعة ما تمتش: ${e.message ?: "خطأ غير متوقع"}", e)
            } finally {
                transport.close()
            }
            // **إعادة تلقائية بس لو الورقة ما بدأتش**: إعادة البعت من أول الـchunks بتبعت
            // `ESC @` تاني، فالعميل بياخد العنوان والبنود الأولانيين مرتين ويحسبها ورقة واحدة.
            // لو اطبع جزء، بنقول للمستخدم يطبع تاني بدل ما نضاعف الورق في سكات.
            if (sentTotal > 0) {
                return Result(
                    false,
                    "الورقة اتقطعت في النص بعد ما طبع جزء منها — اطبع تاني. " + (lastError?.message ?: ""),
                    0,
                    job.mode,
                )
            }
            if (attempt == 1) {
                try {
                    Thread.sleep(400)
                } catch (ignored: InterruptedException) {
                }
            }
        }
        return Result(false, lastError?.message ?: "الطباعة ما تمتش. جرب تاني.", 0, job.mode)
    }

    private fun transportFor(context: Context, config: PrinterConfig): PrinterTransport = when (config.transport) {
        Transport.BLUETOOTH -> BluetoothTransport(context, config.address)
        Transport.BLE -> BleTransport(context, config.address)
        Transport.NETWORK -> NetworkTransport(config.host, config.port)
        Transport.USB -> {
            val device = UsbPrinters.parse(config.address)
                ?: throw PrinterException("طابعة USB مش متظبطة. اختارها من إعدادات الطباعة.")
            UsbTransport(context, device.vendorId, device.productId)
        }
    }
}
