package com.almandoub.nativeapp.printing

import android.Manifest
import com.almandoub.nativeapp.CrashLog
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * **«ابحث عن طابعة»** — بيدور في نفس الوقت على:
 * 1. **بلوتوث كلاسيكي**: الأجهزة المقترنة + اللي حوالين التليفون (زي ما بيعمل بلوتوث الموبايل).
 * 2. **بلوتوث BLE**: الطابعات اللي مش بتظهر في الأجهزة المقترنة أصلًا.
 * 3. **الشبكة المحلية**: أي جهاز على نفس الواي فاي بيفتح منفذ الطباعة ٩١٠٠.
 *
 * كل طابعة بتظهر باسمها ونوعها ولغتها المتوقعة ([PrinterGuess])، وبعد ما المندوب يختارها بيتحفظ
 * لها بروفايل. مفيش أي حاجة على النت: كل ده على الشبكة المحلية والبلوتوث بس.
 */
class PrinterFinder(private val context: Context) {

    data class Found(
        val name: String,
        val address: String,
        val transport: Transport,
        val kind: PrinterKind,
        val language: PrinterLanguage,
        val dots: Int,
        /** حرارية للإيصالات، أو طابعة ورق A4/A5 (منفذ IPP ٦٣١ مفتوح أو اسم طابعة مكتب). */
        val device: DeviceClass = DeviceClass.THERMAL,
    ) {
        val typeLabel: String
            get() = when (transport) {
                Transport.BLUETOOTH -> "بلوتوث"
                Transport.BLE -> "BLE"
                Transport.NETWORK -> "شبكة"
                Transport.USB -> "USB"
            } + " · " + if (device == DeviceClass.SHEET) "ورق A4/A5" else kind.label
    }

    private val seen = Collections.synchronizedSet(HashSet<String>())
    private val running = AtomicBoolean(false)
    private val pending = AtomicInteger(0)
    private var receiver: BroadcastReceiver? = null
    private var adapter: BluetoothAdapter? = null
    private var bleCallback: ScanCallback? = null

    /** إيه الإذن الناقص؟ لو رجع نص، الشاشة بتطلبه من المندوب. */
    fun missingPermission(): String? {
        if (Build.VERSION.SDK_INT >= 31) {
            val scan = context.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
            val connect = context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
            if (!scan || !connect) return "محتاج إذن البلوتوث عشان يدور على الطابعات."
            return null
        }
        if (context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            return "أندرويد القديم محتاج إذن الموقع عشان يدور على طابعات البلوتوث."
        }
        return null
    }

    /**
     * يبدأ البحث. [onFound] بتتنادى لكل طابعة جديدة، و[onDone] مرة واحدة في الآخر بعدد اللي لقاه.
     * الدوال بتتنادى من خيوط الخلفية — الشاشة هي اللي بترجعها للخيط الرئيسي.
     */
    fun start(onFound: (Found) -> Unit, onDone: (Int) -> Unit) {
        if (!running.compareAndSet(false, true)) return
        seen.clear()
        var found = 0
        val report = { f: Found ->
            if (running.get() && seen.add(f.transport.name + "|" + f.address.uppercase())) {
                found++
                onFound(f)
            }
        }
        val sources = ArrayList<() -> Unit>()

        val bluetooth = bluetoothAdapter()
        if (bluetooth != null && missingPermission() == null && bluetooth.isEnabled) {
            sources.add { classic(bluetooth, report) }
            sources.add { ble(bluetooth, report) }
        }
        sources.add { network(report) }

        pending.set(sources.size)
        for (source in sources) {
            Thread({
                try {
                    source()
                } catch (ignored: Throwable) {
                } finally {
                    if (pending.decrementAndGet() == 0) {
                        running.set(false)
                        onDone(found)
                    }
                }
            }, "almandoub-print-find").start()
        }
        if (sources.isEmpty()) {
            running.set(false)
            onDone(0)
        }
    }

    fun stop() {
        running.set(false)
        try {
            receiver?.let { context.unregisterReceiver(it) }
        } catch (ignored: Throwable) {
        }
        receiver = null
        try {
            adapter?.cancelDiscovery()
        } catch (ignored: Throwable) {
        }
        try {
            bleCallback?.let { cb ->
                bluetoothAdapter()?.bluetoothLeScanner?.stopScan(cb)
            }
        } catch (ignored: Throwable) {
        }
        bleCallback = null
    }

    // ---------------------------------------------------------------- بلوتوث كلاسيكي

    private fun classic(bluetooth: BluetoothAdapter, report: (Found) -> Unit) {
        adapter = bluetooth
        try {
            for (device in bluetooth.bondedDevices ?: emptySet<BluetoothDevice>()) {
                reportOf(device.name ?: "", device.address, Transport.BLUETOOTH, report)
            }
        } catch (ignored: Throwable) {
        }
        val filter = IntentFilter().apply {
            addAction(BluetoothDevice.ACTION_FOUND)
            addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
        }
        var finished = false
        val rec = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                if (intent.action == BluetoothAdapter.ACTION_DISCOVERY_FINISHED) {
                    finished = true
                    return
                }
                if (intent.action == BluetoothDevice.ACTION_FOUND) {
                    @Suppress("DEPRECATION")
                    val device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE) as? BluetoothDevice
                    val name = device?.name ?: intent.getStringExtra(BluetoothDevice.EXTRA_NAME) ?: ""
                    if (device != null && name.isNotBlank()) {
                        reportOf(name, device.address, Transport.BLUETOOTH, report)
                    }
                }
            }
        }
        receiver = rec
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                context.registerReceiver(rec, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                context.registerReceiver(rec, filter)
            }
            bluetooth.startDiscovery()
        } catch (e: Throwable) {
            // **ممنوع البلع** (٢ يناير ٢٠٢٧): لو بدء البحث فشل، السبب بيتسجل — الشاشة بتقول
            // للمستخدم إن مفيش طابعات، واللوج هو اللي بيقول ليه.
            android.util.Log.e("AlMandoub", "بدء البحث عن الطابعات فشل", e)
            CrashLog.record(context, "error", "بدء البحث فشل: " + e.message, e.stackTraceToString())
        }
        // أندرويد بيوقف الاكتشاف لوحده بعد حوالي ١٢ ثانية — بنستنى الإشارة بدل ما نقفل الزرار
        // ١٢ ثانية كاملة (المندوب بيفتكر البرنامج اتجمّد)، وبنقف على طول لو البحث اتلغى.
        var waited = 0
        while (waited < 12_000 && !finished && running.get()) {
            try {
                Thread.sleep(200)
            } catch (ignored: InterruptedException) {
            }
            waited += 200
        }
        try {
            context.unregisterReceiver(rec)
        } catch (ignored: Throwable) {
        }
        // **ما نمسحش الحقل إلا لو لسه هو**: لو المستخدم بدأ بحث جديد في خلال الاستنى، الحقل بقى
        // فيه الريسيفر الجديد — والمسح هنا كان بيضيّعه فالبحث التاني يفضل بالأجهزة المقترنة بس.
        if (receiver === rec) receiver = null
        try {
            bluetooth.cancelDiscovery()
        } catch (ignored: Throwable) {
        }
    }

    // ---------------------------------------------------------------- BLE

    private fun ble(bluetooth: BluetoothAdapter, report: (Found) -> Unit) {
        val scanner = bluetooth.bluetoothLeScanner ?: return
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val name = result.device?.name
                    ?: result.scanRecord?.deviceName
                    ?: ""
                val services = result.scanRecord?.serviceUuids?.map { it.uuid } ?: emptyList()
                val printerService = services.any { it in BleTransport.KNOWN_PRINTER_SERVICES }
                if (name.isBlank() && !printerService) return
                reportOf(
                    name.ifBlank { "طابعة BLE" },
                    result.device.address,
                    Transport.BLE,
                    report,
                )
            }

            override fun onBatchScanResults(results: MutableList<ScanResult>) {
                results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
            }

            override fun onScanFailed(errorCode: Int) {
                // مفيش BLE على الجهاز أو مقفول — الشبكة والكلاسيكي بيكملوا عادي.
                // **بس بنسجّل الكود** (٢ يناير ٢٠٢٧): من غيره «الطابعة مش بتظهر» بيفضل تخمين.
                android.util.Log.e("AlMandoub", "مسح BLE فشل — كود $errorCode", null)
                CrashLog.record(
                    context, "error",
                    "مسح BLE فشل — كود " + errorCode + " (" + bleErrorText(errorCode) + ")", null,
                )
            }
        }
        bleCallback = callback
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        try {
            scanner.startScan(null, settings, callback)
        } catch (ignored: Throwable) {
            return
        }
        try {
            Thread.sleep(10_000)
        } catch (ignored: InterruptedException) {
        }
        try {
            scanner.stopScan(callback)
        } catch (ignored: Throwable) {
        }
        bleCallback = null
    }

    // ---------------------------------------------------------------- الشبكة

    private fun network(report: (Found) -> Unit) {
        val local = localIpv4() ?: return
        val prefix = local.substringBeforeLast('.', "")
        if (prefix.isBlank()) return
        val self = local.substringAfterLast('.').toIntOrNull()
        val pool = Executors.newFixedThreadPool(24)
        for (i in 1..254) {
            if (i == self) continue
            val host = "$prefix.$i"
            pool.execute {
                if (!running.get()) return@execute
                // **تحقق حقيقي قبل ما نقول «طابعة»**: منفذ مفتوح لوحده مش دليل — راوتر أو NAS
                // بيفتح ٦٣١/٩١٠٠، وكان بيتسجل «طابعة ورق» والطباعة تروح له. ٦٣١ لازم يرد IPP
                // (Get-Printer-Attributes)، و٩١٠٠ لازم يرد استعلام حالة ESC/POS.
                if (reachable(host, 631) && IppClient.isIppPrinter(host, 631)) {
                    reportOf("طابعة ورق $host", host, Transport.NETWORK, report, true)
                    return@execute
                }
                if (reachable(host, 9100) && IppClient.isRawPrinter(host, 9100)) {
                    reportOf("طابعة شبكة $host", host, Transport.NETWORK, report, false)
                }
            }
        }
        pool.shutdown()
        try {
            pool.awaitTermination(12, java.util.concurrent.TimeUnit.SECONDS)
        } catch (ignored: InterruptedException) {
        }
    }

    private fun reachable(host: String, port: Int): Boolean = try {
        Socket().use { socket ->
            socket.tcpNoDelay = true
            socket.connect(InetSocketAddress(host, port), 300)
        }
        true
    } catch (e: Throwable) {
        false
    }

    private fun localIpv4(): String? {
        return try {
            for (nic in Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nic.isUp || nic.isLoopback) continue
                for (address in Collections.list(nic.inetAddresses)) {
                    if (address is java.net.Inet4Address && address.isSiteLocalAddress && !address.isLoopbackAddress) {
                        return address.hostAddress
                    }
                }
            }
            null
        } catch (e: Throwable) {
            null
        }
    }

    // ---------------------------------------------------------------- مشترك

    private fun reportOf(
        name: String,
        address: String,
        transport: Transport,
        report: (Found) -> Unit,
        ippOpen: Boolean = false,
    ) {
        val kind = PrinterGuess.kindOf(name)
        val device = PrinterGuess.deviceOf(name, ippOpen)
        report(
            Found(
                name = name,
                address = address,
                transport = transport,
                kind = kind,
                language = kind.language,
                dots = PrinterGuess.dotsOf(name, kind),
                device = device,
            )
        )
    }

    /** كود خطأ مسح BLE بالنص — عشان اللوج يبقى مفهوم من غير ما حد يفتح التوثيق. */
    private fun bleErrorText(code: Int): String = when (code) {
        1 -> "فشل داخلي"
        2 -> "التطبيق مسجّلش"
        3 -> "مسح شغال بالفعل"
        4 -> "مفيش صلاحية"
        5 -> "مسح مش مسموح (شاشة مقفولة أو وضع توفير)"
        6 -> "مسح بمعدل عالي مش مدعوم"
        else -> "كود غير معروف"
    }

    private fun bluetoothAdapter(): BluetoothAdapter? = try {
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    } catch (e: Throwable) {
        null
    }
}
