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


    /**
     * **نتيجة كاملة للتشخيص**: كود حالة IPP · نص الحالة اللي رجّعته الطابعة · كود HTTP ·
     * المسار اللي اشتغل. كده لو الطباعة فشلت بنعرف السبب من الطابعة نفسها مش بالتخمين.
     */
    data class Sent(
        val ok: Boolean,
        val message: String,
        val via: String = "",
        val statusCode: Int = -1,
        val statusText: String = "",
        val httpCode: Int = 0,
        val printerMessage: String = "",
    )

    /**
     * بيبعت الـPDF للطابعة: IPP الأول، ولو فشل بيدوس على Raw 9100 (لو الطابعة بتقبل PDF).
     */
    fun send(host: String, port: Int, pdf: ByteArray, jobName: String): Sent {
        val ipp = try {
            val result = diagnose(host, port, pdf, jobName)
            if (result.ok) return result
            result
        } catch (e: IOException) {
            Sent(
                ok = false,
                message = "مش قادر أوصل للطابعة على $host:$port — اتأكد إنها على نفس الواي فاي.",
                via = "IPP",
            )
        }
        // مسار تاني: الطباعة الخام
        return try {
            Socket().use { socket ->
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress(host, 9100), 5000)
                socket.soTimeout = 10000
                socket.getOutputStream().use { out ->
                    out.write(pdf)
                    out.flush()
                }
            }
            Sent(true, "اتبعتت للطابعة على المنفذ ٩١٠٠", "RAW", statusCode = ipp.statusCode, statusText = ipp.statusText)
        } catch (e: IOException) {
            Sent(
                ok = false,
                message = ipp.message + " وجربت المنفذ ٩١٠٠ كمان: مش متاح.",
                via = "RAW",
                statusCode = ipp.statusCode,
                statusText = ipp.statusText,
                httpCode = ipp.httpCode,
                printerMessage = ipp.printerMessage,
            )
        }
    }

    /** IPP Print-Job مع قراءة كود الحالة ونص الطابعة — ده اللي التشخيص بيستخدمه. */
    fun diagnose(host: String, port: Int, pdf: ByteArray, jobName: String): Sent {
        val printerUri = "ipp://$host:$port/ipp/print"
        val body = IppMessage.request(printerUri, jobName, pdf)
        val connection = (URL("http://$host:$port/ipp/print").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 5000
            readTimeout = 20000
            setRequestProperty("Content-Type", "application/ipp")
            setFixedLengthStreamingMode(body.size)
        }
        try {
            connection.outputStream.use { it.write(body) }
            val http = connection.responseCode
            if (http !in 200..299) {
                return Sent(
                    ok = false,
                    message = "الطابعة ردّت على IPP بكود HTTP $http — يمكن المنفذ ٦٣١ مش IPP أو محتاج إذن.",
                    via = "IPP",
                    httpCode = http,
                )
            }
            val response = connection.inputStream.use { it.readBytes() }
            val code = IppMessage.statusCode(response)
            val text = IppMessage.attribute(response, "status-message")
            val reasons = IppMessage.attribute(response, "job-state-reasons")
            val detail = if (reasons.isNotBlank()) reasons else text
            return Sent(
                ok = code == 0,
                message = if (code == 0) "اتطبعت على الطابعة" else IppMessage.explain(code) + (if (detail.isNotBlank()) " — الطابعة قالت: " + detail else ""),
                via = "IPP",
                statusCode = code,
                statusText = text,
                httpCode = http,
                printerMessage = detail,
            )
        } finally {
            connection.disconnect()
        }
    }

}
