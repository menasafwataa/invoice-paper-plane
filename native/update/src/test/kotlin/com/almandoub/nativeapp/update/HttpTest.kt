package com.almandoub.nativeapp.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.net.Socket

/**
 * اختبار الشبكة على سيرفر محلي حقيقي: نفس الكود اللي بيروح لـGitHub بيتنادى هنا على
 * 127.0.0.1 — بيغطي الحالة الطبيعية، 404، التحويل (redirect)، والسيرفر المقفول.
 */
class HttpTest {

    private val sockets = ArrayList<ServerSocket>()

    private fun serve(handler: (String) -> String): Int {
        val ss = ServerSocket(0)
        sockets.add(ss)
        Thread {
            try {
                while (!ss.isClosed) {
                    val client: Socket = ss.accept()
                    client.use { c ->
                        val reader = c.getInputStream().bufferedReader()
                        val line = reader.readLine() ?: return@use
                        while (true) {
                            val h = reader.readLine()
                            if (h == null || h.isEmpty()) break
                        }
                        val body = handler(line).toByteArray(Charsets.UTF_8)
                        val out = c.getOutputStream()
                        out.write(body)
                        out.flush()
                    }
                }
            } catch (e: Exception) {
                // السوكيت اتقفل في آخر الاختبار
            }
        }.apply { isDaemon = true }.start()
        return ss.localPort
    }

    private fun response(status: String, body: String, extra: String = ""): String =
        "HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${body.toByteArray(Charsets.UTF_8).size}\r\nConnection: close\r\n$extra\r\n$body"

    @org.junit.After
    fun closeAll() {
        for (s in sockets) try {
            s.close()
        } catch (e: Exception) {
        }
    }

    @Test
    fun readsTheBodyOfA200() {
        val port = serve { response("200 OK", """{"versionCode":34}""") }
        val r = Http.getText("http://127.0.0.1:$port/native-version.json")
        assertTrue(r is Fetch.Ok)
        assertEquals("""{"versionCode":34}""", (r as Fetch.Ok).body)
    }

    @Test
    fun a404ComesBackAsAStatusNotAnException() {
        val port = serve { response("404 Not Found", "no") }
        val r = Http.getText("http://127.0.0.1:$port/x.json")
        assertTrue(r is Fetch.Status)
        assertEquals(404, (r as Fetch.Status).code)
    }

    @Test
    fun followsTheRedirectToTheRealFile() {
        val targetPort = serve { response("200 OK", """{"versionCode":34,"apk":"https://x/a.apk"}""") }
        val port = serve {
            response("302 Found", "", "Location: http://127.0.0.1:$targetPort/real.json\r\n")
        }
        val r = Http.getText("http://127.0.0.1:$port/native-version.json")
        assertTrue(r is Fetch.Ok)
        assertEquals("""{"versionCode":34,"apk":"https://x/a.apk"}""", (r as Fetch.Ok).body)
        assertTrue((r as Fetch.Ok).url.contains("/real.json"))
    }

    @Test
    fun aClosedPortIsAFailureWithAMessage() {
        val port = ServerSocket(0).use { it.localPort }
        val r = Http.getText("http://127.0.0.1:$port/x.json", connectMs = 1500, readMs = 1500)
        assertTrue(r is Fetch.Failed)
        assertTrue((r as Fetch.Failed).message.isNotEmpty())
    }
}
