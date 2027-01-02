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
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.almandoub.nativeapp.ChildActivity
import com.almandoub.nativeapp.StoreInfo
import com.almandoub.nativeapp.Tokens

/**
 * **إعدادات الطباعة**: الطابعة وبروفايلها والورق والنسخ واللوجو والاختبار — كل حاجة بدوسة، وكل
 * اختيار بيتحفظ على الجهاز في وقته (مفيش زرار حفظ، ومفيش نت).
 *
 * من يناير ٢٠٢٧ بقى فيها:
 * - **ابحث عن طابعة**: بلوتوث كلاسيكي + BLE + شبكة، بأسماء الطابعات ونوعها.
 * - **بروفايل لكل طابعة**: اللغة · عرض الورق بالنقاط · الترميز · السرعة · الكثافة · قلب الصورة.
 * - **تشخيص**: طباعة تجريبية فيها عربي وإنجليزي وأرقام ومربع، ومعاها اللي المندوب يعمله لو
 *   الورقة طلعت فاضية أو مقلوبة.
 */
class PrintingSettingsActivity : ChildActivity() {

    private val permissionRequest = 41
    private val scanPermissionRequest = 43
    private val logoRequest = 42
    private var usbReceiver: BroadcastReceiver? = null
    private var finder: PrinterFinder? = null
    private val found = ArrayList<PrinterFinder.Found>()
    private var searching = false
    private var searchNote = ""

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
        finder?.stop()
        finder = null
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
        if (Build.VERSION.SDK_INT >= 31) {
            val needed = ArrayList<String>()
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_SCAN)
            }
            if (needed.isNotEmpty()) requestPermissions(needed.toTypedArray(), permissionRequest)
        } else if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            // أندرويد القديم بيطلب الموقع عشان البحث عن أجهزة البلوتوث
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION), scanPermissionRequest)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != permissionRequest && requestCode != scanPermissionRequest) return
        // **ممنوع الفشل بسكوت** (٢ يناير ٢٠٢٧): لو الإذن اترفض، المستخدم لازم يعرف السبب
        // ويعرف إزاي يفتحه من إعدادات التطبيق — بدل ما البحث يفضل ما يلاقيش حاجة.
        val denied = grantResults.any { it != android.content.pm.PackageManager.PERMISSION_GRANTED }
        if (denied) {
            Tokens.dialog(this)
                .setTitle("محتاج إذن البلوتوث")
                .setMessage(
                    "عشان البرنامج يلاقي الطابعة، لازم تسمح له بالبلوتوث. " +
                        "من إعدادات التطبيق: الصلاحيات ← الأجهزة القريبة/البلوتوث ← اسمح."
                )
                .setPositiveButton("افتح الإعدادات") { _, _ ->
                    try {
                        startActivity(
                            android.content.Intent(
                                android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                android.net.Uri.parse("package:" + packageName),
                            )
                        )
                    } catch (ignored: Throwable) {
                    }
                }
                .setNegativeButton("تمام", null)
                .show()
        }
        build()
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
        col.addView(sheetCard(config))
        col.addView(profileCard(config))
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
        if (config.address.isNotBlank()) {
            card.addView(
                Tokens.captionView(
                    this,
                    config.language.label + " · " + config.dotsSafe + " نقطة · " + config.encoding.label,
                )
            )
        }

        // ---------------- البحث التلقائي
        card.addView(Tokens.action(this, if (searching) "بيدور على طابعات…" else "ابحث عن طابعة", primary = true).apply {
            isEnabled = !searching
            setOnClickListener { startSearch() }
        })
        if (searchNote.isNotBlank()) {
            card.addView(Tokens.captionView(this, searchNote))
        }
        if (found.isNotEmpty()) {
            card.addView(Tokens.labelView(this, "الطابعات اللي لقاها").apply { setPadding(0, 8, 0, 0) })
            for (f in found) {
                val selected = config.address.equals(f.address, ignoreCase = true) && config.transport == f.transport
                card.addView(
                    Tokens.action(
                        this,
                        (if (selected) "✓ " else "") + f.name + " · " + f.typeLabel + " · " + Tokens.ltr(f.address),
                        primary = selected,
                    ).apply { setOnClickListener { pick(f) } }
                )
            }
        }
        card.addView(
            Tokens.captionView(
                this,
                "البحث بيدور على بلوتوث عادي وBLE وعلى الشبكة المحلية في نفس الوقت — من غير إنترنت.",
            )
        )

        // ---------------- النوع اليدوي
        card.addView(Tokens.labelView(this, "أو اختار النوع بنفسك").apply { setPadding(0, 10, 0, 0) })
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
            Transport.BLE -> bleBlock(card, config)
            Transport.NETWORK -> networkBlock(card, config)
            Transport.USB -> usbBlock(card, config)
        }

        // ---------------- الطابعات المحفوظة
        val saved = PrinterStore.profiles(this).filter { it.key != config.key }
        if (saved.isNotEmpty()) {
            card.addView(Tokens.labelView(this, "طابعاتك المحفوظة").apply { setPadding(0, 10, 0, 0) })
            for (p in saved) {
                card.addView(
                    Tokens.action(this, p.name.ifBlank { p.address } + " · " + p.language.label + " · " + p.dotsSafe + " نقطة").apply {
                        setOnClickListener {
                            PrinterStore.save(this@PrintingSettingsActivity, p)
                            build()
                        }
                    }
                )
            }
        }
        return card
    }

    private fun startSearch() {
        val finder = PrinterFinder(this)
        this.finder?.stop()
        this.finder = finder
        found.clear()
        searching = true
        searchNote = "بيدور… (بلوتوث · BLE · شبكة)"
        build()
        val permission = finder.missingPermission()
        if (permission != null) {
            searching = false
            searchNote = permission
            build()
            askBluetooth()
            return
        }
        finder.start(
            onFound = { f ->
                runOnUiThread {
                    found.add(f)
                    searchNote = "لقى " + found.size + " طابعة…"
                    build()
                }
            },
            onDone = { count ->
                runOnUiThread {
                    searching = false
                    searchNote = when {
                        count > 0 -> "لقى $count طابعة — دوس على اللي عندك."
                        else -> "مفيش طابعة ظهرت. اتأكد إنها شغالة وجنبك، أو اكتب عنوانها تحت."
                    }
                    build()
                }
            },
        )
    }

    private fun pick(f: PrinterFinder.Found) {
        val config = PrinterStore.config(this)
        // **العرض ما يتغيّرش إلا لو الاسم قاله صريح** — قبل كده كل طابعة ما عرفهاش الكود كانت
        // بترجع ٣٨٤، فمجرد ما المندوب يدوس على نتيجتها في البحث البروفايل بيتحوّل ٥٨ مم.
        val explicit = PrinterGuess.widthFromName(f.name)
        val width = when (explicit) {
            384 -> PaperWidth.MM58
            512 -> PaperWidth.MM76
            576 -> PaperWidth.MM80
            else -> config.width
        }
        val custom = if (explicit == null) config.dots else 0
        val profile = config.copy(
            transport = f.transport,
            address = f.address,
            name = f.name,
            language = f.language,
            width = width,
            dots = custom,
            device = f.device,
        )
        PrinterStore.save(this, profile)
        Toast.makeText(this, "الطابعة اتظبطت: " + f.name, Toast.LENGTH_SHORT).show()
        build()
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
                        PrinterStore.update(this@PrintingSettingsActivity) {
                            it.copy(address = mac, name = name, language = PrinterGuess.kindOf(name).language)
                        }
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

    private fun bleBlock(card: LinearLayout, config: PrinterConfig) {
        card.addView(Tokens.labelView(this, "عنوان طابعة BLE"))
        card.addView(
            Tokens.captionView(
                this,
                "طابعات BLE مش بتظهر في الأجهزة المقترنة. دوس «ابحث عن طابعة» فوق، أو اكتب عنوانها هنا.",
            )
        )
        val field = Tokens.field(this, "AA:BB:CC:DD:EE:FF").apply {
            setText(config.address)
            textSize = 15f
        }
        card.addView(field)
        card.addView(Tokens.action(this, "احفظ العنوان").apply {
            setOnClickListener {
                val value = field.text.toString().trim().uppercase()
                PrinterStore.update(this@PrintingSettingsActivity) { it.copy(address = value, name = "طابعة BLE") }
                Toast.makeText(this@PrintingSettingsActivity, "اتحفظ", Toast.LENGTH_SHORT).show()
                build()
            }
        })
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
        // **الريسيفر القديم بيتفك قبل الجديد**: الاتنين مسجلين على نفس الإجراء، فلو ما اتفكّش
        // كل اختيار طابعة بيسيب ريسيفر شغّال (والاتنين بيردوا على نفس الإذن).
        usbReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (ignored: Throwable) {
            }
        }
        usbReceiver = receiver
        UsbPrinters.request(this, device, receiver)
    }

    // ---------------------------------------------------------------- البروفايل

    private fun profileCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "بروفايل الطابعة"))
        card.addView(
            Tokens.captionView(
                this,
                "الإعدادات دي بتتحفظ لكل طابعة لوحدها — لو عندك أكتر من طابعة، كل واحدة بلغتها وورقها.",
            )
        )

        // اللغة
        card.addView(Tokens.labelView(this, "لغة الطابعة").apply { setPadding(0, 8, 0, 0) })
        for (language in PrinterLanguage.values()) {
            val selected = config.language == language
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + language.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(language = language) }
                        build()
                    }
                }
            )
        }
        card.addView(Tokens.captionView(this, config.language.note))

        // عرض الورق
        card.addView(Tokens.labelView(this, "عرض الورق").apply { setPadding(0, 10, 0, 0) })
        for (w in PaperWidth.values()) {
            val selected = config.width == w && config.dots == 0
            card.addView(
                Tokens.action(
                    this,
                    (if (selected) "✓ " else "") + w.label + " — " + w.dots + " نقطة · " + w.cols + " حرف",
                    primary = selected,
                ).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(width = w, dots = 0) }
                        build()
                    }
                }
            )
        }
        card.addView(Tokens.captionView(this, "٥٨ مم = ٣٨٤ · ٧٦ مم = ٥١٢ · ٨٠ مم = ٥٧٦ نقطة (XP-P323B)."))

        val dotsField = Tokens.field(this, "عرض مخصص بالنقاط — مثال: 696", InputType.TYPE_CLASS_NUMBER).apply {
            setText(if (config.dots > 0) config.dots.toString() else "")
            textSize = 15f
        }
        card.addView(dotsField)
        card.addView(Tokens.action(this, "احفظ العرض المخصص").apply {
            setOnClickListener {
                val value = dotsField.text.toString().trim().toIntOrNull() ?: 0
                PrinterStore.update(this@PrintingSettingsActivity) {
                    it.copy(dots = if (value in 32..1024) value else 0)
                }
                Toast.makeText(this@PrintingSettingsActivity, "اتحفظ: " + PrinterStore.config(this@PrintingSettingsActivity).dotsSafe + " نقطة", Toast.LENGTH_SHORT).show()
                build()
            }
        })
        card.addView(Tokens.captionView(this, "الحالي: " + config.dotsSafe + " نقطة."))

        // الترميز
        card.addView(Tokens.labelView(this, "ترميز النص").apply { setPadding(0, 10, 0, 0) })
        for (encoding in TextEncoding.values()) {
            val selected = config.encoding == encoding
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + encoding.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(encoding = encoding) }
                        build()
                    }
                }
            )
        }

        // **السرعة والكثافة**: بيتعرضوا بس للغات اللي فيها الأمر فعلًا. مفتاح بيتحفظ في البروفايل
        // وما بيوصلش للطابعة أسوأ من مفيش مفتاح — المندوب بيفتكر إنه غيّر حاجة والورق زي ما هو.
        val speedOn = PrintPayload.honoursSpeed(config.language)
        val densityOn = PrintPayload.honoursDensity(config.language)
        if (speedOn) {
            card.addView(Tokens.labelView(this, "السرعة").apply { setPadding(0, 10, 0, 0) })
            for (speed in PrintSpeed.values()) {
                val selected = config.speed == speed
                card.addView(
                    Tokens.action(this, (if (selected) "✓ " else "") + speed.label, primary = selected).apply {
                        setOnClickListener {
                            PrinterStore.update(this@PrintingSettingsActivity) { it.copy(speed = speed) }
                            build()
                        }
                    }
                )
            }
        }
        if (densityOn) {
            card.addView(Tokens.labelView(this, "الكثافة").apply { setPadding(0, 10, 0, 0) })
            for (density in PrintDensity.values()) {
                val selected = config.density == density
                card.addView(
                    Tokens.action(this, (if (selected) "✓ " else "") + density.label, primary = selected).apply {
                        setOnClickListener {
                            PrinterStore.update(this@PrintingSettingsActivity) { it.copy(density = density) }
                            build()
                        }
                    }
                )
            }
        }
        if (!speedOn || !densityOn) {
            val hidden = if (!speedOn && !densityOn) "السرعة والكثافة" else if (!speedOn) "السرعة" else "الكثافة"
            card.addView(
                Tokens.captionView(
                    this,
                    "$hidden مش في ${config.language.label} — الأمر ده مش موجود في اللغة دي، فالطابعة هي اللي بتحدده.",
                )
            )
        }

        card.addView(
            Tokens.action(
                this,
                if (config.upsideDown) "✓ اقلب الصورة ١٨٠°" else "اقلب الصورة ١٨٠°",
                primary = config.upsideDown,
            ).apply {
                setOnClickListener {
                    PrinterStore.update(this@PrintingSettingsActivity) { it.copy(upsideDown = !it.upsideDown) }
                    build()
                }
            }
        )
        card.addView(Tokens.captionView(this, "لو الطابعة بتطلع الورقة مقلوبة، شغّل ده — مش بيأثر على أي حاجة تانية."))

        // درج الكاش: مفتاح لكل بروفايل، مقفول افتراضيًا — الأمر بيتبعت بس لما المندوب يطلبه.
        if (PrintPayload.honoursDrawer(config.language)) {
            card.addView(
                Tokens.action(
                    this,
                    if (config.cashDrawer) "✓ فتح درج الكاش مع الفاتورة" else "فتح درج الكاش مع الفاتورة",
                    primary = config.cashDrawer,
                ).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(cashDrawer = !it.cashDrawer) }
                        build()
                    }
                }
            )
            card.addView(
                Tokens.captionView(
                    this,
                    "مقفول افتراضيًا. شغّله بس لو الدرج موصول بالطابعة — الأمر (ESC p 0 25 250) بيتبعت مع كل فاتورة.",
                )
            )
        }

        // ——— طابعة مدمجة في الهاند هيل (Sunmi · iMin): الكشف بس، الطباعة على المسارات المضمونة ———
        val builtIn = BuiltInPrinter.status(
            android.os.Build.MANUFACTURER,
            android.os.Build.BRAND,
            android.os.Build.DEVICE,
            android.os.Build.MODEL,
        )
        if (builtIn.builtIn) {
            card.addView(Tokens.labelView(this, "طابعة مدمجة في الجهاز").apply { setPadding(0, 12, 0, 0) })
            card.addView(Tokens.captionView(this, builtIn.note))
        }

        // ——— جدول الموديلات: ماركة/موديل ← البروتوكول وعرض الورق والكثافة ———
        card.addView(Tokens.labelView(this, "موديل الطابعة").apply { setPadding(0, 12, 0, 0) })
        card.addView(
            Tokens.captionView(
                this,
                "اختار موديلك مرة واحدة: البروتوكول وعرض الورق والكثافة بيتظبطوا مع بعض. مش لاقيه؟ اختار «مش عارف».",
            )
        )
        val unknown = PrinterModels.UNKNOWN
        card.addView(
            Tokens.action(
                this,
                (if (PrinterModels.matches(config, unknown)) "✓ " else "") + unknown.brand + " · ESC/POS · ٥٨ مم",
                primary = PrinterModels.matches(config, unknown),
            ).apply {
                setOnClickListener {
                    PrinterStore.update(this@PrintingSettingsActivity) { PrinterModels.apply(it, unknown) }
                    build()
                }
            }
        )
        for ((brand, models) in PrinterModels.byBrand()) {
            card.addView(Tokens.captionView(this, brand))
            for (m in models) {
                val on = PrinterModels.matches(config, m)
                card.addView(
                    Tokens.action(
                        this,
                        (if (on) "✓ " else "") + m.name + " · " + m.width.label + (if (m.dots > 0) " (" + m.dots + " نقطة)" else ""),
                        primary = on,
                    ).apply {
                        setOnClickListener {
                            PrinterStore.update(this@PrintingSettingsActivity) { PrinterModels.apply(it, m) }
                            build()
                        }
                    }
                )
            }
        }

        // النسخ واللوجو والعربي
        card.addView(Tokens.labelView(this, "عدد النسخ").apply { setPadding(0, 10, 0, 0) })
        val copies = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (n in 1..5) {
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
                    "صفحة الحروف فيها الحروف منفصلة وناقصة أ · إ · ئ — لو الورقة بتطلع مقطّعة اختار «صورة».",
                )
            )
        }
        return card
    }

    // ---------------------------------------------------------------- ورق A4

    /**
     * **ورق A4/A5**: نوع تاني جانب الطابعة الحرارية. بيطبع من نفس ورقة `Paper` (فاتورة · سند ·
     * كشف) بس على ورق مكتب: على الشبكة بـIPP مباشرة، أو على USB بشاشة الطباعة.
     */
    private fun sheetCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "نوع الطابعة"))
        for (device in DeviceClass.values()) {
            val selected = config.device == device
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + device.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(device = device) }
                        build()
                    }
                }
            )
        }
        if (config.device == DeviceClass.THERMAL) {
            card.addView(Tokens.captionView(this, "الإيصالات الحراري هي الافتراضي — الإعدادات تحت بتاعتها."))
            return card
        }
        card.addView(Tokens.captionView(this, "الورقة بتتطبع من نفس «ورقة A4» بتاعة البرنامج: نفس السطور والأرقام واللوجو."))

        card.addView(Tokens.labelView(this, "مقاس الورق").apply { setPadding(0, 8, 0, 0) })
        for (size in SheetSize.values()) {
            val selected = config.sheetSize == size
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + size.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(sheetSize = size) }
                        build()
                    }
                }
            )
        }

        card.addView(Tokens.labelView(this, "الاتجاه").apply { setPadding(0, 8, 0, 0) })
        for (orientation in SheetOrientation.values()) {
            val selected = config.sheetOrientation == orientation
            card.addView(
                Tokens.action(this, (if (selected) "✓ " else "") + orientation.label, primary = selected).apply {
                    setOnClickListener {
                        PrinterStore.update(this@PrintingSettingsActivity) { it.copy(sheetOrientation = orientation) }
                        build()
                    }
                }
            )
        }

        card.addView(Tokens.labelView(this, "الهامش (مم)").apply { setPadding(0, 8, 0, 0) })
        val margin = Tokens.field(this, "12", InputType.TYPE_CLASS_NUMBER).apply {
            setText(config.marginMm.toString())
            textSize = 15f
        }
        card.addView(margin)
        card.addView(Tokens.action(this, "احفظ الهامش").apply {
            setOnClickListener {
                val value = margin.text.toString().trim().toIntOrNull() ?: 12
                PrinterStore.update(this@PrintingSettingsActivity) { it.copy(marginMm = value.coerceIn(0, 40)) }
                build()
            }
        })
        card.addView(Tokens.captionView(this, "الصفحة: " + Sheet.page(config).widthPt + "×" + Sheet.page(config).heightPt + " نقطة."))

        card.addView(Tokens.action(this, "طباعة A4 تجريبية", primary = true).apply {
            setOnClickListener {
                val html = """
                    <html dir="rtl"><head><meta charset="utf-8">
                    <style>
                      body { font-family: sans-serif; font-size: 13px; }
                      h2 { margin: 0 0 6px 0; }
                      .box { border: 2px solid #000; height: 120px; margin: 10px 0; }
                    </style></head><body>
                    <h2>${StoreInfo.name(this@PrintingSettingsActivity)}</h2>
                    <div>طباعة تجريبية — ورقة ${config.sheetSize.label}</div>
                    <div>العربية: فاتورة تجريبية · English: printer test · 1234567890</div>
                    <div class="box"></div>
                    <div>لو المربع طالع كامل مش مقطوع، المقاس والهوامش مظبوطين.</div>
                    </body></html>
                """.trimIndent()
                SheetAction.print(this@PrintingSettingsActivity, html, "a4-test")
            }
        })
        card.addView(Tokens.captionView(this, "لو الطابعة على الشبكة بيتبعت لها PDF على طول (IPP ٦٣١، ولو مش متاح ٩١٠٠). على USB بتظهر شاشة الطباعة."))
        // **تحذير صريح** (١ يناير ٢٠٢٧): الطباعة على الواي فاي مش متشفّرة (إلا لو الطابعة قبلت
        // IPPS)، فأي حد على نفس الشبكة يقدر يلتقط الفواتير والكشوف.
        card.addView(Tokens.captionView(this, "⚠ الطباعة على الواي فاي مش متشفّرة: أي حد على نفس الشبكة ممكن يلتقط اللي بيتطبع. للفواتير الحسّاسة استخدم USB أو البلوتوث."))
        return card
    }

    // ---------------------------------------------------------------- التشخيص

    private fun testCard(config: PrinterConfig): LinearLayout {
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "اختبار وتشخيص"))
        val progress = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            setPadding(0, 4, 0, 4)
        }
        card.addView(Tokens.action(this, "طباعة تجريبية", primary = true).apply {
            setOnClickListener { testPrint(progress) }
        })
        card.addView(progress)
        card.addView(
            Tokens.captionView(
                this,
                "الورقة فيها: عربي · إنجليزي · أرقام · مربع. المربع بيوريك العرض والاتجاه في نظرة.",
            )
        )
        card.addView(Tokens.labelView(this, "لو حاجة طلعت غلط").apply { setPadding(0, 8, 0, 0) })
        card.addView(Tokens.captionView(this, "· الورقة فاضية؟ جرّب «أغمق»، وبعدين غيّر لغة الطابعة (ESC/POS ثم Star ثم ZPL/CPCL/براذر)."))
        card.addView(Tokens.captionView(this, "· الكلام مقلوب أو المربع فوق؟ شغّل «اقلب الصورة ١٨٠°»."))
        card.addView(Tokens.captionView(this, "· المربع مقطوع من الجناب؟ غيّر عرض الورق أو اكتب العرض بالنقاط."))
        card.addView(Tokens.captionView(this, "· حروف عربية مقطّعة؟ خلي «شكل العربي» = صورة."))
        card.addView(Tokens.captionView(this, "· طلعت رموز غريبة بدل الكلام؟ اللغة أو الترميز مش بتاع الطابعة."))
        card.addView(Tokens.captionView(this, "اللغة الحالية: " + config.language.label + " · " + config.dotsSafe + " نقطة."))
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
                progress.text = (SheetPrintCopy.thermalToastFor(result.ok, result.confirmed) ?: result.message) +
                    if (result.ok && !result.confirmed) " — شوف الورقة" else ""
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
