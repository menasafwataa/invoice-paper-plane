package com.almandoub.nativeapp.printing

import android.Manifest
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.util.UUID

/**
 * **بلوتوث BLE (GATT)** — الطابعات المحمولة اللي بتبلوتوث Low Energy بس، ومش بتظهر في الأجهزة
 * المقترنة، ولا بتتكلم على منفذ SPP.
 *
 * الطريقة: بنوصل بالجهاز، بنقرا خدماته (services)، وبنلاقي **الخاصية القابلة للكتابة** لوحدنا —
 * مش بنفترض UUID واحد، لأن كل مصنّع بيعمل حاجة. لو فيه خدمة من الخدمات المعروفة للطابعات بنفضّلها،
 * وإلا أول خاصية بتقبل كتابة. وبعدين البايتات بتتبعت على قطع بحجم MTU (‏MTU-3).
 *
 * مفيش أي حاجة على النت: كل ده بين التليفون والطابعة على البلوتوث.
 */
class BleTransport(private val context: Context, private val mac: String) : PrinterTransport {

    private var gatt: BluetoothGatt? = null
    private var characteristic: BluetoothGattCharacteristic? = null
    private var mtu = DEFAULT_MTU

    private val lock = Object()
    private var connected = false
    private var servicesReady = false
    private var writeFinished = false
    private var writeStatus = 0
    private var failure: String? = null

    override fun open() {
        val adapter = try {
            (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        } catch (e: Throwable) {
            null
        } ?: throw PrinterException("التليفون مش بيدعم البلوتوث.")
        if (!adapter.isEnabled) {
            throw PrinterException("البلوتوث مقفول. افتح البلوتوث وجرب تاني.")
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
        synchronized(lock) {
            connected = false
            servicesReady = false
            failure = null
        }
        val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                synchronized(lock) {
                    if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                        connected = true
                    } else {
                        connected = false
                        if (failure == null) failure = "الاتصال بالطابعة اتقطع."
                    }
                    lock.notifyAll()
                }
            }

            override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                synchronized(lock) {
                    servicesReady = true
                    if (status != BluetoothGatt.GATT_SUCCESS) failure = "الطابعة ما رجّعتش خدماتها."
                    lock.notifyAll()
                }
            }

            override fun onMtuChanged(g: BluetoothGatt, newMtu: Int, status: Int) {
                synchronized(lock) {
                    if (status == BluetoothGatt.GATT_SUCCESS && newMtu > 23) mtu = newMtu
                    lock.notifyAll()
                }
            }

            override fun onCharacteristicWrite(
                g: BluetoothGatt,
                ch: BluetoothGattCharacteristic,
                status: Int,
            ) {
                synchronized(lock) {
                    writeFinished = true
                    writeStatus = status
                    lock.notifyAll()
                }
            }
        }
        val g = try {
            device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
        } catch (e: Throwable) {
            throw PrinterException("مش قادر أبدأ اتصال BLE بالطابعة. اتأكد إنها شغالة وجنبك.", e)
        } ?: throw PrinterException("مش قادر أبدأ اتصال BLE بالطابعة.")
        gatt = g
        waitFor(12_000) { connected || failure != null }
        if (!connected) {
            close()
            throw PrinterException(
                "مش قادر أوصل بالطابعة على BLE. اتأكد إنها شغالة وجنبك ومش متوصلة بتليفون تاني، وجرب تاني.",
            )
        }
        if (!g.discoverServices()) {
            close()
            throw PrinterException("مش قادر أقرا خدمات الطابعة على BLE. جرب تاني.")
        }
        waitFor(8_000) { servicesReady }
        characteristic = pickWritable(g.services)
            ?: run {
                close()
                throw PrinterException(
                    "الطابعة دي مش بتقبل بيانات على BLE. جرّب توصلها من «بلوتوث» العادي في إعدادات الطباعة.",
                )
            }
        // طلب MTU أكبر بيسرّع الإرسال بكتير؛ لو الطابعة رفضت بنكمل بالحجم الافتراضي.
        try {
            if (Build.VERSION.SDK_INT >= 21) g.requestMtu(REQUESTED_MTU)
        } catch (ignored: Throwable) {
        }
    }

    override fun write(bytes: ByteArray) {
        val g = gatt ?: throw PrinterException("الطابعة مش متوصلة.")
        val ch = characteristic ?: throw PrinterException("الطابعة مش متوصلة.")
        val chunkSize = (mtu - 3).coerceIn(20, 512)
        var offset = 0
        while (offset < bytes.size) {
            val size = minOf(chunkSize, bytes.size - offset)
            writeOnce(g, ch, bytes.copyOfRange(offset, offset + size))
            offset += size
        }
    }

    private fun writeOnce(g: BluetoothGatt, ch: BluetoothGattCharacteristic, data: ByteArray) {
        val canWrite = (ch.properties and BluetoothGattCharacteristic.PROPERTY_WRITE) != 0
        val writeType = if (canWrite) {
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        } else {
            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        }
        synchronized(lock) {
            writeFinished = false
            writeStatus = BluetoothGatt.GATT_SUCCESS
        }
        val started = if (Build.VERSION.SDK_INT >= 33) {
            g.writeCharacteristic(ch, data, writeType) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            ch.writeType = writeType
            @Suppress("DEPRECATION")
            ch.value = data
            @Suppress("DEPRECATION")
            g.writeCharacteristic(ch)
        }
        if (!started) {
            throw PrinterException("الطابعة ما قبلتش البيانات على BLE. جرب تاني أو اختار «بلوتوث» العادي.")
        }
        if (writeType == BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) {
            // من غير تأكيد من الطابعة: نستنى لحظة صغيرة عشان ما نغرقش الـbuffer
            try {
                Thread.sleep(8)
            } catch (ignored: InterruptedException) {
            }
            return
        }
        waitFor(6_000) { writeFinished }
        if (!writeFinished || writeStatus != BluetoothGatt.GATT_SUCCESS) {
            throw PrinterException("الطابعة ما استلمتش جزء من الورقة على BLE. قرب منها وجرب تاني.")
        }
    }

    override fun close() {
        try {
            gatt?.disconnect()
        } catch (ignored: Throwable) {
        }
        try {
            gatt?.close()
        } catch (ignored: Throwable) {
        }
        gatt = null
        characteristic = null
    }

    /** بيدور على أول خاصية بتقبل كتابة، ويفضّل خدمات الطابعات المعروفة. */
    private fun pickWritable(services: List<BluetoothGattService>?): BluetoothGattCharacteristic? {
        if (services == null) return null
        val writable = { ch: BluetoothGattCharacteristic ->
            (ch.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or
                BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0
        }
        for (service in services) {
            if (service.uuid !in KNOWN_PRINTER_SERVICES) continue
            service.characteristics.firstOrNull(writable)?.let { return it }
        }
        return services.asSequence()
            .flatMap { it.characteristics.asSequence() }
            .firstOrNull(writable)
    }

    private fun waitFor(timeoutMs: Long, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        synchronized(lock) {
            while (!condition()) {
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) return
                try {
                    lock.wait(left)
                } catch (e: InterruptedException) {
                    return
                }
            }
        }
    }

    companion object {
        private const val DEFAULT_MTU = 23
        private const val REQUESTED_MTU = 517

        /**
         * خدمات معروفة للطابعات على BLE:
         * - 18F0: خدمة الطابعات في إبسون/الصيني الشائع.
         * - FF00: كتير من الطابعات المحمولة الرخيصة.
         * - FEE7: طابعات كود بيدج شائعة.
         * - 49535343-…: Microchip transparent UART (بتستخدمها طابعات كتير).
         */
        val KNOWN_PRINTER_SERVICES: Set<UUID> = setOf(
            UUID.fromString("000018f0-0000-1000-8000-00805f9b34fb"),
            UUID.fromString("0000ff00-0000-1000-8000-00805f9b34fb"),
            UUID.fromString("0000fee7-0000-1000-8000-00805f9b34fb"),
            UUID.fromString("49535343-fe7d-4ae5-8fa9-9fafd205e455"),
        )
    }
}
