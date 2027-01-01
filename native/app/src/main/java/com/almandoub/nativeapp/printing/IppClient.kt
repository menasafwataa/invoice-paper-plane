package com.almandoub.nativeapp.printing

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL

/**
 * **طباعة ورقة A4 على الشبكة** — من غير إنترنت ومن غير أي خدمة سحابية: التليفون بيكلم الطابعة
 * على نفس الواي فاي.
 *
 * - **IPP** (منفذ ٦٣١): بروتوكول الطباعة القياسي (RFC 8010/8011). بنبعت عملية `Print-Job` ومعاها
 *   الورقة PDF. ده اللي طابعات المكتب (HP · إبسون · كانون · براذر) بتفهمه.
 * - **Raw 9100**: لو الطابعة بتقبل PDF/PCL على منفذ الطباعة الخام، بنبعت الـPDF زي ما هو.
 */
object IppClient {

    private const val IPP_PRINT_JOB = 0x0002
    private const val IPP_GET_PRINTER_ATTRIBUTES = 0x000B
    private const val TAG_OPERATION_ATTRIBUTES = 0x01
    private const val TAG_END_OF_ATTRIBUTES = 0x03
    private const val TAG_CHARSET = 0x47
    private const val TAG_NATURAL_LANGUAGE = 0x48
    private const val TAG_URI = 0x45
    private const val TAG_NAME = 0x42
    private const val TAG_MIME = 0x49

    /** نتيجة الإرسال: المسار اللي نجح ورسالة عربي للمندوب. */
    /**
     * نتيجة الإرسال. [confirmed] = **فيه دليل إن ورق طلع**: `true` بس لما الطابعة ترد على
     * عملية IPP/IPPS بنجاح. المسار الخام (منفذ ٩١٠٠) بيكتب بايتات على سوكيت — الكتابة بتنجح
     * حتى لو الطابعة مش فاهمة PDF، فالشاشة ما تقولش «اتطبعت» عليه.
     */
    data class Sent(
        val ok: Boolean,
        val message: String,
        val via: String = "",
        val confirmed: Boolean = false,
    )

    /**
     * بيبعت الـPDF للطابعة: IPP الأول، ولو فشل بيدوس على Raw 9100 (لو الطابعة بتقبل PDF).
     */
    fun send(host: String, port: Int, pdf: ByteArray, jobName: String): Sent {
        // **IPPS الأول** (١ يناير ٢٠٢٧): نفس IPP بس فوق TLS على ٦٣١. لو الطابعة بتدعمه، الفاتورة
        // بتروح مشفّرة ومحدش على الواي فاي بيقراها. طابعات كتير بشهادة موقّعة ذاتيًا بترفض،
        // وساعتها بنكمّل على المسار العادي — والتحذير مكتوب في شاشة الطباعة.
        // **مسارات IPPS**: طابعات كتير بتحط الـIPP على `/ipp` أو الجذر مش `/ipp/print`، ومهلة
        // ١٥ ثانية على طابعة بتقبل الاتصال وتسكت كانت بتوقّف الطباعة. مهل قصيرة + تجربة المسارات
        // التلاتة، وبعدها المسار العادي. (١ يناير ٢٠٢٧)
        for (path in IPPS_PATHS) {
            val secureStatus = try {
                printJobSecure(host, port, pdf, jobName, path)
            } catch (e: Throwable) {
                -1
            }
            if (secureStatus == 0) return Sent(true, "اتطبعت على الطابعة (متشفّرة)", "IPPS", confirmed = true)
        }

        val ipp = try {
            val status = printJob(host, port, pdf, jobName)
            if (status == 0) return Sent(true, "اتطبعت على الطابعة", "IPP", confirmed = true)
            Sent(false, "الطابعة رفضت الشغل (IPP $status)", "IPP")
        } catch (e: IOException) {
            Sent(false, "مش قادر أوصل للطابعة على $host:$port — اتأكد إنها على نفس الواي فاي.", "IPP")
        }
        // مسار تاني: الطباعة الخام على منفذ البروفايل.
        // **ما بنقولش «اتطبعت»**: الكتابة على السوكيت بتنجح حتى لو الطابعة مش فاهمة PDF —
        // فالنتيجة ممكن تكون ورق فاضي أو رموز. الرسالة بتقول اتبعتت، والورق هو الحكم.
        return try {
            Socket().use { socket ->
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress(host, port), 5000)
                socket.soTimeout = 10000
                socket.getOutputStream().use { out ->
                    out.write(pdf)
                    out.flush()
                }
            }
            Sent(
                true,
                "اتبعتت على المنفذ $port — اتأكد من الورق. لو مطلعش ورق، الطابعة مش بتقبل PDF على المنفذ ده.",
                "RAW",
                confirmed = false,
            )
        } catch (e: IOException) {
            Sent(false, ipp.message + " وجربت المنفذ $port كمان: مش متاح.", "RAW")
        }
    }

    /** IPP Print-Job. بيرجّع كود الحالة: ٠ = نجح. */
    fun printJob(host: String, port: Int, pdf: ByteArray, jobName: String): Int {
        val printerUri = "ipp://$host:$port/ipp/print"
        val body = request(printerUri, jobName, pdf)
        val connection = (URL("http://$host:$port/ipp/print").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 5000
            readTimeout = 15000
            setRequestProperty("Content-Type", "application/ipp")
            setFixedLengthStreamingMode(body.size)
        }
        try {
            connection.outputStream.use { it.write(body) }
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            val response = connection.inputStream.use { it.readBytes() }
            return statusCode(response)
        } finally {
            connection.disconnect()
        }
    }

    /**
     * **هل ده طابعة IPP فعلًا؟** — `Get-Printer-Attributes` (من غير أي طباعة). بيرجّع true بس
     * لو الجهاز رد رد IPP سليم (كود حالة أقل من 0x0400). راوتر أو NAS بيفتح ٦٣١ ما بيردّش IPP.
     */
    fun isIppPrinter(host: String, port: Int): Boolean {
        val body = getPrinterAttributes("ipp://$host:$port/ipp/print")
        return try {
            val connection = (URL("http://$host:$port/ipp/print").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 600
                readTimeout = 1500
                setRequestProperty("Content-Type", "application/ipp")
                setFixedLengthStreamingMode(body.size)
            }
            try {
                connection.outputStream.use { it.write(body) }
                if (connection.responseCode !in 200..299) {
                    false
                } else {
                    val response = connection.inputStream.use { it.readBytes() }
                    statusCode(response) in 0x0000..0x03FF
                }
            } finally {
                connection.disconnect()
            }
        } catch (e: Throwable) {
            false
        }
    }

    /**
     * **هل ده طابعة على المنفذ الخام؟** — منفذ ٩١٠٠ مفتوح لوحده مش دليل (راوتر أو NAS بيفتحه).
     * بنبعت استعلام حالة ESC/POS (`DLE EOT 1`) — الطابعة الحقيقية بترد بايت، وغيرها بيسكت.
     */
    fun isRawPrinter(host: String, port: Int): Boolean = try {
        Socket().use { socket ->
            socket.tcpNoDelay = true
            socket.connect(InetSocketAddress(host, port), 400)
            socket.soTimeout = 1200
            val out = socket.getOutputStream()
            out.write(byteArrayOf(0x10, 0x04, 0x01))
            out.flush()
            socket.getInputStream().read(ByteArray(1)) > 0
        }
    } catch (e: Throwable) {
        false
    }

    /** جسم طلب Get-Printer-Attributes: رأس IPP + خصائص الطلب، من غير أي مستند. */
    fun getPrinterAttributes(printerUri: String): ByteArray {
        val out = ByteArrayOutputStream(160)
        out.write(byteArrayOf(0x02, 0x00, 0x00, IPP_GET_PRINTER_ATTRIBUTES.toByte(), 0x00, 0x00, 0x00, 0x01))
        out.write(TAG_OPERATION_ATTRIBUTES)
        attribute(out, TAG_CHARSET, "attributes-charset", "utf-8")
        attribute(out, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "ar")
        attribute(out, TAG_URI, "printer-uri", printerUri)
        out.write(TAG_END_OF_ATTRIBUTES)
        return out.toByteArray()
    }

    /** مسارات IPPS اللي بتتجرّب بالترتيب — من الأكثر شيوعًا للأقل. */
    private val IPPS_PATHS = listOf("/ipp/print", "/ipp", "/")

    /** IPP فوق TLS (IPPS). بيرمي استثناء لو الشهادة مش مقبولة — واللي بينادي بيكمّل عادي. */
    fun printJobSecure(host: String, port: Int, pdf: ByteArray, jobName: String, path: String = "/ipp/print"): Int {
        val printerUri = "ipps://$host:$port$path"
        val body = request(printerUri, jobName, pdf)
        val connection = (URL("https://$host:$port$path").openConnection()
            as javax.net.ssl.HttpsURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            // **مهل قصيرة**: لو الطابعة بتقبل الاتصال وتسكت، ما نعلّقش الطباعة ١٥ ثانية.
            connectTimeout = 1200
            readTimeout = 3000
            sslSocketFactory = javax.net.ssl.SSLContext.getDefault().socketFactory
            setRequestProperty("Content-Type", "application/ipp")
            setFixedLengthStreamingMode(body.size)
        }
        try {
            connection.outputStream.use { it.write(body) }
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            val response = connection.inputStream.use { it.readBytes() }
            return statusCode(response)
        } finally {
            connection.disconnect()
        }
    }

    /** كود الحالة في أول ٤ بايت من رد IPP (رقمين، كل واحد بايت). */
    fun statusCode(response: ByteArray): Int {
        if (response.size < 4) return -1
        return ((response[2].toInt() and 0xFF) shl 8) or (response[3].toInt() and 0xFF)
    }

    /** جسم طلب Print-Job: رأس IPP + الـPDF. */
    fun request(printerUri: String, jobName: String, pdf: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(pdf.size + 256)
        // النسخة ٢٫٠ · العملية Print-Job · رقم الطلب
        out.write(byteArrayOf(0x02, 0x00, 0x00, IPP_PRINT_JOB.toByte(), 0x00, 0x00, 0x00, 0x01))
        out.write(TAG_OPERATION_ATTRIBUTES)
        attribute(out, TAG_CHARSET, "attributes-charset", "utf-8")
        attribute(out, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "ar")
        attribute(out, TAG_URI, "printer-uri", printerUri)
        attribute(out, TAG_NAME, "requesting-user-name", "almandoub")
        attribute(out, TAG_NAME, "job-name", jobName.ifBlank { "almandoub" })
        attribute(out, TAG_MIME, "document-format", "application/pdf")
        out.write(TAG_END_OF_ATTRIBUTES)
        out.write(pdf)
        return out.toByteArray()
    }

    private fun attribute(out: ByteArrayOutputStream, tag: Int, name: String, value: String) {
        val nameBytes = name.toByteArray(Charsets.US_ASCII)
        val valueBytes = value.toByteArray(Charsets.UTF_8)
        out.write(tag)
        out.write((nameBytes.size ushr 8) and 0xFF)
        out.write(nameBytes.size and 0xFF)
        out.write(nameBytes)
        out.write((valueBytes.size ushr 8) and 0xFF)
        out.write(valueBytes.size and 0xFF)
        out.write(valueBytes)
    }
}
