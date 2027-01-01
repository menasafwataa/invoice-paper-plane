package com.almandoub.nativeapp.printing

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import java.io.IOException
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.UUID

/** خطأ في الطباعة برسالة عربي مفهومة للمندوب — مفيش كود خطأ إنجليزي بيطلع على الشاشة. */
class PrinterException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** **مسار واحد للطابعة**: بلوتوث كلاسيكي (SPP) أو شبكة (IP:9100) أو USB. */
interface PrinterTransport {
    fun open()

    fun write(bytes: ByteArray)

    fun close()
}

/**
 * **بلوتوث كلاسيكي SPP** — نفس المسار اللي الطابعات الحرارية المحمولة بتتكلم بيه (XP-P323B وغيرها):
 * مقترنة من إعدادات بلوتوث الموبايل، والتطبيق بيفتح سوكت وبيبعت بايتات.
 *
 * مفيش أي شاشة طباعة من أندرويد في النص: دوسة الطباعة بتوصل للطابعة على طول.
 */
class BluetoothTransport(private val context: Context, private val mac: String) : PrinterTransport {

    private var socket: android.bluetooth.BluetoothSocket? = null
    private var out: OutputStream? = null

    override fun open() {
        val adapter = try {
            (context.getSystemService(Context.BLUETOOTH_SERVICE) as? android.bluetooth.BluetoothManager)?.adapter
        } catch (e: Throwable) {
            null
        } ?: throw PrinterException("التليفون مش بيدعم البلوتوث.")
        if (!adapter.isEnabled) {
            throw PrinterException("البلوتوث مقفول. افتح البلوتوث من الشاشة اللي فوق وجرب تاني.")
        }
        if (Build.VERSION.SDK_INT >= 31 &&
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            throw PrinterException("البرنامج محتاج إذن البلوتوث عشان يوصل للطابعة. اقبل الإذن وجرب تاني.")
        }
        val device = try {
            adapter.getRemoteDevice(mac)
        } catch (e: IllegalArgumentException) {
            throw PrinterException("عنوان الطابعة مش صحيح: $mac")
        }
        try {
            adapter.cancelDiscovery()
        } catch (ignored: Throwable) {
        }
        val opened = try {
            // **RFCOMM المؤمّن** (بيربط على مفتاح الاقتران) هو الأساس.
            device.createRfcommSocketToServiceRecord(SPP)
        } catch (e: IOException) {
            // **fallback غير آمن لطابعة مقترنة بس** (١ يناير ٢٠٢٧): قبل كده كان بيرجع له لأي
            // جهاز، فأي جهاز بلوتوث جنب المندوب يقدر يدّعي إنه الطابعة وياخد الفواتير.
            if (device.bondState != android.bluetooth.BluetoothDevice.BOND_BONDED) {
                throw PrinterException(
                    "الطابعة مش مقترنة من بلوتوث الموبايل. اقترنها الأول من إعدادات البلوتوث وجرّب تاني.",
                    e,
                )
            }
            device.createInsecureRfcommSocketToServiceRecord(SPP)
        }
        try {
            opened.connect()
        } catch (e: IOException) {
            try {
                opened.close()
            } catch (ignored: Throwable) {
            }
            throw PrinterException(
                "مش قادر أوصل بالطابعة. اتأكد إنها شغالة وجنبك ومقترنة من بلوتوث الموبايل، وجرب تاني.",
                e,
            )
        }
        socket = opened
        out = opened.outputStream
    }

    override fun write(bytes: ByteArray) {
        val stream = out ?: throw PrinterException("الطابعة مش متوصلة.")
        try {
            stream.write(bytes)
            stream.flush()
        } catch (e: IOException) {
            throw PrinterException("الاتصال بالطابعة اتقطع في نص الطباعة. اتأكد إنها لسه شغالة وجرب تاني.", e)
        }
    }

    override fun close() {
        try {
            out?.close()
        } catch (ignored: Throwable) {
        }
        try {
            socket?.close()
        } catch (ignored: Throwable) {
        }
        out = null
        socket = null
    }

    companion object {
        val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    }
}

/** **طابعة شبكة**: نفس منفذ الطباعة الخام ٩١٠٠ اللي طابعات الكاشير بتفتحه. */
class NetworkTransport(private val host: String, private val port: Int) : PrinterTransport {

    private var socket: Socket? = null
    private var out: OutputStream? = null

    override fun open() {
        if (host.isBlank()) throw PrinterException("اكتب IP الطابعة الأول.")
        val s = Socket()
        try {
            s.tcpNoDelay = true
            s.connect(InetSocketAddress(host, port), 5000)
            s.soTimeout = 5000
        } catch (e: IOException) {
            try {
                s.close()
            } catch (ignored: Throwable) {
            }
            throw PrinterException(
                "مش قادر أوصل بالطابعة على الشبكة ($host:$port). اتأكد إنها على نفس الواي فاي وإن الـIP صح.",
                e,
            )
        }
        socket = s
        out = s.getOutputStream()
    }

    override fun write(bytes: ByteArray) {
        val stream = out ?: throw PrinterException("الطابعة مش متوصلة.")
        try {
            stream.write(bytes)
            stream.flush()
        } catch (e: IOException) {
            throw PrinterException("الاتصال بالطابعة اتقطع في نص الطباعة. جرب تاني.", e)
        }
    }

    override fun close() {
        try {
            out?.close()
        } catch (ignored: Throwable) {
        }
        try {
            socket?.close()
        } catch (ignored: Throwable) {
        }
        out = null
        socket = null
    }
}

/** **طابعة USB**: الجهاز الموصّل بالكابل، والبايتات بتروح على منفذ الـbulk بتاعه. */
class UsbTransport(
    private val context: Context,
    private val vendorId: Int,
    private val productId: Int,
) : PrinterTransport {

    private var connection: UsbDeviceConnection? = null
    private var endpoint: UsbEndpoint? = null
    private var iface: UsbInterface? = null

    override fun open() {
        val manager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
            ?: throw PrinterException("التليفون مش بيدعم USB.")
        val device = manager.deviceList.values.firstOrNull {
            it.vendorId == vendorId && it.productId == productId
        } ?: throw PrinterException("الطابعة USB مش موصولة. وصّل الكابل وجرب تاني.")
        if (!manager.hasPermission(device)) {
            throw PrinterException("محتاج إذن الـUSB للطابعة. افتح إعدادات الطباعة واختار الطابعة تاني.")
        }
        val iface = device.getInterface(0)
        var out: UsbEndpoint? = null
        for (i in 0 until iface.endpointCount) {
            val e = iface.getEndpoint(i)
            if (e.type == UsbConstants.USB_ENDPOINT_XFER_BULK && e.direction == UsbConstants.USB_DIR_OUT) {
                out = e
                break
            }
        }
        if (out == null) throw PrinterException("الطابعة دي مش بتستقبل بيانات على USB.")
        val conn = manager.openDevice(device) ?: throw PrinterException("مش قادر أفتح الطابعة USB.")
        if (!conn.claimInterface(iface, true)) {
            conn.close()
            throw PrinterException("الطابعة USB مشغولة بتطبيق تاني.")
        }
        this.connection = conn
        this.endpoint = out
        this.iface = iface
    }

    override fun write(bytes: ByteArray) {
        val conn = connection ?: throw PrinterException("الطابعة مش متوصلة.")
        val ep = endpoint ?: throw PrinterException("الطابعة مش متوصلة.")
        var sent = 0
        while (sent < bytes.size) {
            val chunk = minOf(8192, bytes.size - sent)
            val part = ByteArray(chunk)
            System.arraycopy(bytes, sent, part, 0, chunk)
            val n = conn.bulkTransfer(ep, part, chunk, 5000)
            // **n = ٠ مش نجاح**: بعض الأجهزة بترجع ٠ لما المهلة تعدّي من غير ما ترجع خطأ. قبل كده
            // كانت الحلقة بتلف للأبد و`sent` ما بيتحركش — والطباعة كلها على خيط واحد، فبتعلّق
            // كل طبعة بعدها والشريط بيفضل «بيبعت للطابعة…» للأبد. صفر = فشل، برسالة مفهومة.
            if (n <= 0) {
                throw PrinterException("الطابعة ما استلمتش الورقة (مهلة). اتأكد إنها متوصلة وشغالة وجرب تاني.")
            }
            sent += n
        }
    }

    override fun close() {
        try {
            iface?.let { connection?.releaseInterface(it) }
        } catch (ignored: Throwable) {
        }
        try {
            connection?.close()
        } catch (ignored: Throwable) {
        }
        connection = null
        endpoint = null
        iface = null
    }
}

/** **طابعات USB الموصولة**: عرضها للمندوب وطلب الإذن بتاعها. */
object UsbPrinters {

    const val ACTION_PERMISSION = "com.almandoub.nativeapp.USB_PERMISSION"

    data class Device(val name: String, val vendorId: Int, val productId: Int) {
        val key: String get() = "$vendorId:$productId"
        val label: String get() = "$name ($vendorId:$productId)"
    }

    fun list(context: Context): List<Device> {
        val manager = context.getSystemService(Context.USB_SERVICE) as? UsbManager ?: return emptyList()
        return manager.deviceList.values.map { Device(it.productName ?: "طابعة USB", it.vendorId, it.productId) }
    }

    fun parse(key: String): Device? {
        val parts = key.split(':')
        if (parts.size != 2) return null
        val v = parts[0].toIntOrNull() ?: return null
        val p = parts[1].toIntOrNull() ?: return null
        return Device("USB", v, p)
    }

    /** بيطلب إذن الجهاز؛ الرد بيوصل على [receiver] بـ[ACTION_PERMISSION]. */
    fun request(context: Context, device: Device, receiver: BroadcastReceiver) {
        val manager = context.getSystemService(Context.USB_SERVICE) as? UsbManager ?: return
        val usbDevice: UsbDevice = manager.deviceList.values.firstOrNull {
            it.vendorId == device.vendorId && it.productId == device.productId
        } ?: return
        // **أندرويد ١٣+ بيمنع تسجيل ريسيفر مش معلن للتصدير لإجراء مش من النظام**، والإجراء ده
        // إجراء البرنامج نفسه — التسجيل القديم كان بيرمي SecurityException وقت اختيار الطابعة
        // (البرنامج بيقفل في وش المستخدم على أندرويد ١٤). نفس نمط `PrinterFinder`.
        val filter = IntentFilter(ACTION_PERMISSION)
        if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(receiver, filter)
        }
        val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        val intent = Intent(ACTION_PERMISSION).setPackage(context.packageName)
        val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
        manager.requestPermission(usbDevice, pending)
    }
}
