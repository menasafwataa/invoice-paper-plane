package com.almandoub.nativeapp.printing

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.almandoub.nativeapp.ChildActivity
import com.almandoub.nativeapp.StoreInfo
import com.almandoub.nativeapp.Tokens

/**
 * **إعدادات الطباعة**: الطابعة والورق والنسخ واللوجو والاختبار — كل حاجة بدوسة، وكل اختيار
 * بيتحفظ على الجهاز في وقته (مفيش زرار حفظ، ومفيش نت).
 */
class PrintingSettingsActivity : ChildActivity() {

    private val permissionRequest = 41
    private val logoRequest = 42
    private var usbReceiver: BroadcastReceiver? = null
    private var testProgress: TextView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        askBluetooth()
        build()
    }

    override fun onResume() {
        super.onResume()
        build()
    }

    override fun onDestroy() {
        usbReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (ignored: Throwable) {
            }
        }
        usbReceiver = null
        super.onDestroy()
    }

    private fun askBluetooth() {
        if (Build.VERSION.SDK_INT >= 31 &&
            checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT), permissionRequest)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == permissionRequest) build()
    }

    private fun build() {
        val config = PrinterStore.config(this)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(20, 20, 20, 96)
        }
        col.addView(Tokens.numberView(this, "الطباعة").apply { setPadding(0, 0, 0, 6) })
        col.addView(
            Tokens.captionView(this, "دوسة الطباعة بتروح على الطابعة على طول — من غير شاشة طباعة أندرويد.").apply {
                setPadding(0, 0, 0, 10)
            }
        )

        col.addView(printerCard(config))
        col.addView(paperCard(config))
        col.addView(shapeCard(config))
        col.addView(testCard(config))
        setContentView(ScrollView(this).apply { addView(col) })
    }

    // ---------------------------------------------------------------- الطابعة

    private fun printerCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "الطابعة"))
        val chosen = when {
            config.address.isBlank() -> "لسه ما اخترتش طابعة"
            config.name.isNotBlank() -> config.name + " · " + Tokens.ltr(config.address)
            else -> Tokens.ltr(config.address)
        }
        card.addView(
            TextView(this).apply {
                text = chosen
                textSize = 15f
                setTextColor(if (config.address.isBlank()) Tokens.negative else Tokens.positive)
                setPadding(0, 2, 0, 8)
            }
        )
        for (t in Transport.values()) {
            val selected = config.transport == t
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + t.label, primary = selected).apply {
                    setOnClickListener {
                        // تغيير النوع بيفضي العنوان، عشان ما نبعتش لماك بلوتوث على الشبكة
                        PrinterStore.save(this@PrintingSettingsActivity, config.copy(transport = t, address = "", name = ""))
                        build()
                    }
                }
            )
        }
        when (config.transport) {
            Transport.BLUETOOTH -> bluetoothBlock(card, config)
            Transport.NETWORK -> networkBlock(card, config)
            Transport.USB -> usbBlock(card, config)
        }
        return card
    }

    private fun bluetoothBlock(card: LinearLayout, config: PrinterConfig) {
        val adapter = try {
            (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        } catch (e: Throwable) {
            null
        }
        val allowed = Build.VERSION.SDK_INT < 31 ||
            checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        if (adapter == null) {
            card.addView(Tokens.captionView(this, "التليفون مش بيدعم البلوتوث."))
            return
        }
        if (!allowed) {
            card.addView(Tokens.captionView(this, "محتاج إذن البلوتوث عشان يشوف الطابعات المقترنة."))
            card.addView(Tokens.action(this, "اسمح بالبلوتوث").apply { setOnClickListener { askBluetooth() } })
            return
        }
        if (!adapter.isEnabled) {
            card.addView(Tokens.captionView(this, "البلوتوث مقفول."))
            card.addView(Tokens.action(this, "افتح البلوتوث").apply {
                setOnClickListener { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
            })
            return
        }
        val bonded = try {
            adapter.bondedDevices.toList()
        } catch (e: Throwable) {
            emptyList()
        }
        card.addView(Tokens.labelView(this, "الطابعات المقترنة"))
        if (bonded.isEmpty()) {
            card.addView(Tokens.captionView(this, "مفيش أجهزة مقترنة. اقترن بالطابعة من إعدادات بلوتوث الموبايل الأول."))
        }
        for (device in bonded) {
            val name = device.name ?: "جهاز"
            val mac = device.address
            val selected = config.address.equals(mac, ignoreCase = true)
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + name + " · " + Tokens.ltr(mac), primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(address = mac, name = name) }
                        Toast.makeText(this@PrintingSettingsActivity, "الطابعة اتظبطت: $name", Toast.LENGTH_SHORT).show()
                        build()
                    }
                }
            )
        }
        card.addView(Tokens.action(this, "اقترن بطابعة جديدة").apply {
            setOnClickListener { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
        })
        card.addView(Tokens.captionView(this, "الاقتران بيحصل من بلوتوث الموبايل مرة واحدة، وبعدها بتختارها هنا."))
    }

    private fun networkBlock(card: LinearLayout, config: PrinterConfig) {
        card.addView(Tokens.labelView(this, "عنوان الطابعة على الشبكة"))
        val field = Tokens.field(this, "192.168.1.50 أو 192.168.1.50:9100").apply {
            setText(config.address)
            textSize = 15f
        }
        card.addView(field)
        card.addView(Tokens.action(this, "احفظ العنوان").apply {
            setOnClickListener {
                val value = field.text.toString().trim()
                PrinterStore.update(this@PrintingSettingsActivity) { it.copy(address = value, name = value) }
                Toast.makeText(this@PrintingSettingsActivity, "اتحفظ", Toast.LENGTH_SHORT).show()
                build()
            }
        })
        card.addView(Tokens.captionView(this, "المنفذ الافتراضي ٩١٠٠ — لو الطابعة على منفذ تاني اكتبه بعد النقطتين."))
    }

    private fun usbBlock(card: LinearLayout, config: PrinterConfig) {
        val devices = UsbPrinters.list(this)
        card.addView(Tokens.labelView(this, "طابعات USB الموصولة"))
        if (devices.isEmpty()) {
            card.addView(Tokens.captionView(this, "مفيش طابعة USB موصولة. وصّل الكابل وجرب تاني."))
            return
        }
        for (device in devices) {
            val selected = config.address == device.key
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + device.label, primary = selected).apply {
                    setOnClickListener { pickUsb(device) }
                }
            )
        }
    }

    private fun pickUsb(device: UsbPrinters.Device) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.action != UsbPrinters.ACTION_PERMISSION) return
                val granted = intent.getBooleanExtra(android.hardware.usb.UsbManager.EXTRA_PERMISSION_GRANTED, false)
                if (granted) {
                    PrinterStore.update(this@PrintingSettingsActivity) { it.copy(address = device.key, name = device.label) }
                    Toast.makeText(this@PrintingSettingsActivity, "الطابعة اتظبطت", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this@PrintingSettingsActivity, "من غير إذن الـUSB مش هيقدر يطبع", Toast.LENGTH_LONG).show()
                }
                build()
            }
        }
        usbReceiver = receiver
        UsbPrinters.request(this, device, receiver)
    }

    // ---------------------------------------------------------------- الورق والشكل

    private fun paperCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "عرض الورق"))
        for (w in PaperWidth.values()) {
            val selected = config.width == w
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + w.label + " — " + w.cols + " حرف", primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(width = w) }
                        build()
                    }
                }
            )
        }
        card.addView(Tokens.captionView(this, "٨٠ مم = ٥٧٦ نقطة (XP-P323B) · ٥٨ مم = ٣٨٤ نقطة."))
        return card
    }

    private fun shapeCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "عدد النسخ"))
        val copies = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (n in 1..3) {
            copies.addView(
                Tokens.action(this, if (config.copiesSafe == n) "✓ $n" else "$n", primary = config.copiesSafe == n).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(copies = n) }
                        build()
                    }
                },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
            )
        }
        card.addView(copies)

        card.addView(Tokens.labelView(this, "اللوجو").apply { setPadding(0, 10, 0, 0) })
        card.addView(
            Tokens.action(
                this,
                if (config.logo) "✓ اللوجو فوق الإيصال" else "اللوجو مقفول",
                primary = config.logo,
            ).apply {
                setOnClickListener {
                    PrinterStore.update(this@PrintingSettingsActivity) { it.copy(logo = !it.logo) }
                    build()
                }
            }
        )
        card.addView(Tokens.action(this, if (LogoStore.has(this)) "تغيير صورة اللوجو" else "اختار صورة اللوجو").apply {
            setOnClickListener { pickLogo() }
        })
        if (LogoStore.has(this)) {
            card.addView(Tokens.action(this, "شيل اللوجو").apply {
                setOnClickListener {
                    LogoStore.clear(this@PrintingSettingsActivity)
                    build()
                }
            })
        }
        card.addView(Tokens.captionView(this, "صورة المحل بتتحفظ على التليفون، فبتطبع من غير نت."))

        card.addView(Tokens.labelView(this, "شكل العربي").apply { setPadding(0, 10, 0, 0) })
        for (mode in ArabicMode.values()) {
            val selected = config.arabic == mode
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + mode.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(arabic = mode) }
                        build()
                    }
                }
            )
        }
        if (config.arabic == ArabicMode.CODE_PAGE) {
            card.addView(
                Tokens.action(
                    this,
                    if (config.textArabic) "✓ الطابعة بتوصل الحروف العربية" else "الطابعة مش بتوصل الحروف العربية",
                    primary = config.textArabic,
                ).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(textArabic = !it.textArabic) }
                        build()
                    }
                }
            )
            card.addView(
                Tokens.captionView(
                    this,
                    "صفحة الحروف (CP864) فيها الحروف منفصلة وناقصة أ · إ · ئ — لو الورقة بتطلع مقطّعة اختار «صورة».",
                )
            )
        }
        return card
    }

    private fun testCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "اختبار"))
        val progress = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            setPadding(0, 4, 0, 4)
        }
        testProgress = progress
        card.addView(Tokens.action(this, "طباعة تجريبية", primary = true).apply {
            setOnClickListener { testPrint(progress) }
        })
        card.addView(progress)
        card.addView(
            Tokens.captionView(this, "لو مفيش طابعة متظبطة، اختارها الأول من فوق — الاختبار بيطبع نفس الورقة بالظبط.")
        )
        return card
    }

    private fun testPrint(progress: TextView) {
        if (!PrinterStore.configured(this)) {
            progress.text = "اختار الطابعة الأول."
            progress.setTextColor(Tokens.negative)
            return
        }
        progress.setTextColor(Tokens.textSecondary)
        progress.text = "بيبعت للطابعة…"
        val doc = Receipts.test(StoreInfo.name(this), StoreInfo.phone(this), PrinterStore.config(this).logo)
        PrintService.print(
            this,
            doc,
            onProgress = { percent -> progress.text = "بيبعت للطابعة… $percent٪" },
            onResult = { result ->
                progress.text = if (result.ok) "اتطبعت ✓ — شوف الورقة" else result.message
                progress.setTextColor(if (result.ok) Tokens.positive else Tokens.negative)
            },
        )
    }

    private fun pickLogo() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
        }
        try {
            startActivityForResult(intent, logoRequest)
        } catch (e: Throwable) {
            Toast.makeText(this, "مفيش تطبيق صور على الجهاز", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == logoRequest && resultCode == Activity.RESULT_OK) {
            val uri: Uri? = data?.data
            if (uri == null) return
            val ok = LogoStore.save(this, uri)
            Toast.makeText(this, if (ok) "اللوجو اتحفظ" else "الملف ده مش صورة", Toast.LENGTH_SHORT).show()
            if (ok) {
                PrinterStore.update(this) { it.copy(logo = true) }
                build()
            }
        }
    }
}
