package com.almandoub.nativeapp

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * **الأمر الصوتي** (قرار مينا، ١ يناير ٢٠٢٧): «صنف شاي كمية ٣ سعر ٢٥» بالكلام بدل ما المستخدم
 * يدور على كل صنف ويكتب الكمية والسعر.
 *
 * القواعد اللي الشاشة دي ماشية عليها:
 * - **أوفلاين**: التعرّف بيشتغل على التليفون (`EXTRA_PREFER_OFFLINE` و«ar-EG»). مفيش أي كلام
 *   بيتبعت لسيرفر، ولو التليفون مش فيه حزمة العربي أوفلاين **بنقوله للمستخدم صريح** إزاي ينزّلها
 *   — مفيش تحويل للسيرفر من غير ما نقول.
 * - **مدفوعة**: بتمر على [VoiceGate] زي الباركود بالظبط، والزرار بيفضل ظاهر في المجاني.
 * - **إذن الميكروفون وقت الاستخدام** بس (أول ما يدوس المايك)، ولو رفض ما فيش حاجة بتتقفل:
 *   يقدر يكتب الطلب في الخانة ويقراه.
 * - **مافيش حفظ من الكلام**: الشاشة بتعرض اللي فهمته (كل بند بكميته وسعره) والمستخدم بيعدّل
 *   ويوافق، وبعدها بس بترجع البنود لشاشة الفاتورة.
 *
 * الشاشة بترجّع [EXTRA_ORDER] — نص واحد من [VoiceOrderCodec] تقراه الفاتورة.
 */
class VoiceOrderActivity : ChildActivity() {

    companion object {
        const val EXTRA_ORDER = "voice_order"

        /** اللغة اللي بنسمع بيها: مصري. */
        private const val LANGUAGE = "ar-EG"

        private const val REQ_MIC = 73

        /** ثوابت الإصدارات الجديدة — أرقامها ثابتة في أندرويد، وبنستخدمها بالرقم عشان تشتغل على ٨. */
        private const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
        private const val ERROR_LANGUAGE_UNAVAILABLE = 13
    }

    private lateinit var heard: EditText
    private lateinit var status: TextView
    private lateinit var listenBtn: Button
    private lateinit var applyBtn: Button
    private lateinit var resultBox: LinearLayout

    private var recognizer: SpeechRecognizer? = null
    private var listening = false
    private var store: BackupStore? = null
    private var order: VoiceOrder? = null
    private val editors = ArrayList<LineEditor>()

    /** بند على الشاشة: الحقول اللي المستخدم بيعدّل فيها قبل ما يوافق. */
    private class LineEditor(
        val productId: String,
        val name: String,
        val unit: String?,
        val qty: EditText,
        val price: EditText,
        var removed: Boolean = false,
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **مدفوعة + أندرويد ١٢ وفوق**: لو الشرط مش متحقق، الشاشة ما بتترسمش أصلًا (ولا المايك
        // بيتطلب ولا أي تعرّف بيبدأ).
        val block = VoiceGate.block(this)
        if (block != null) {
            Tokens.dialog(this)
                .setTitle(block.title)
                .setMessage(block.message)
                .setPositiveButton("تمام") { _, _ -> finish() }
                .show()
            return
        }
        buildUi()
        AndroidDb.getAsync(this) { s -> store = s }
    }

    /** رسالة المنع لو الأمر الصوتي مش مفعّل — الاختبار بيسأل نفس الدالة اللي الشاشة بتسألها. */
    internal fun gate(): String? = VoiceGate.blocked(this)

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        root.addView(TextView(this).apply {
            text = "الأمر الصوتي"
            textSize = Tokens.title
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, dp(6))
        })
        root.addView(TextView(this).apply {
            text = "دوس المايك وقول الطلب. مثال: «صنف شاي كمية ٣ سعر ٢٥». " +
                "البرنامج بيسمع على التليفون من غير نت، وبيعرض اللي فهمه قبل ما يضيف أي حاجة."
            textSize = Tokens.small
            setTextColor(Tokens.textSecondary)
            setPadding(0, 0, 0, dp(10))
        })

        listenBtn = Tokens.action(this, "🎤 اسمع", primary = true).apply {
            setOnClickListener { askMic() }
        }
        root.addView(listenBtn)

        status = TextView(this).apply {
            textSize = Tokens.small
            setTextColor(Tokens.textSecondary)
            setPadding(0, dp(6), 0, dp(6))
        }
        root.addView(status)

        heard = Tokens.field(this, "الكلام اللي اتسمع — تقدر تعدّله").apply {
            textSize = 14f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 2
            maxLines = 4
        }
        root.addView(heard)

        root.addView(Tokens.action(this, "اقرا الطلب").apply {
            setOnClickListener { parseNow() }
        })

        resultBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(resultBox)

        applyBtn = Tokens.action(this, "أضف للفاتورة", primary = true).apply {
            visibility = View.GONE
            setOnClickListener { applyOrder() }
        }
        root.addView(applyBtn)

        root.addView(TextView(this).apply {
            text = "الكلام بيتقرا على التليفون بس — مفيش حاجة بتطلع على النت. " +
                "ولو التليفون مش فيه حزمة العربي أوفلاين، البرنامج بيقولك تنزّلها من الإعدادات، " +
                "وتقدر تكتب الطلب في الخانة فوق بدل الكلام."
            textSize = Tokens.micro
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(12), 0, dp(4))
        })

        setContentView(ScrollView(this).apply { addView(root) })
    }

    // ————————————————— الإذن —————————————————

    private fun askMic() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            startListening()
            return
        }
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_MIC) return
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startListening()
        } else {
            micRefused()
        }
    }

    /** **الميكروفون مرفوض**: الخطوات بالاسم وطريق للإعدادات، والشاشة بتفضل شغالة بالكتابة. */
    private fun micRefused() {
        status.text = "من غير إذن الميكروفون مفيش سماع — تقدر تكتب الطلب في الخانة فوق."
        Tokens.dialog(this)
            .setTitle("الميكروفون مرفوض")
            .setMessage(
                "البرنامج محتاج إذن الميكروفون عشان يسمع الطلب.\n" +
                    "من إعدادات الموبايل: التطبيقات ← المندوب ← الصلاحيات ← الميكروفون ← السماح.\n" +
                    "أو اكتب الطلب في الخانة اللي فوق ودوس «اقرا الطلب» — ده شغال عادي.",
            )
            .setNegativeButton("تمام", null)
            .setPositiveButton("افتح الإعدادات") { _, _ ->
                try {
                    startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)),
                    )
                } catch (ignored: Throwable) {
                }
            }
            .show()
    }

    // ————————————————— السماع (أوفلاين) —————————————————

    private fun startListening() {
        if (listening) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            offlineHelp(
                "التليفون مفيش فيه خدمة تعرّف صوتي جاهزة، فالبرنامج مش قادر يسمع دلوقتي.\n" +
                    "تقدر تكتب الطلب في الخانة اللي فوق ودوس «اقرا الطلب» — كل حاجة تانية شغالة عادي.",
            )
            return
        }
        val engine = createRecognizer()
        if (engine == null) {
            // **مفيش تعرّف على الجهاز**: ما بنروحش للسيرفر — بنقول للمستخدم ينزّل حزمة العربي.
            offlineHelp(
                "التليفون مش فيه تعرّف صوتي على الجهاز (أوفلاين).\n" +
                    "نزّل حزمة العربي من: الإعدادات ← النظام ← اللغات والإدخال ← الإدخال الصوتي على الجهاز ← تنزيل اللغات ← العربية (مصر).\n" +
                    "وفي الوقت ده تقدر تكتب الطلب في الخانة اللي فوق ودوس «اقرا الطلب».",
            )
            return
        }
        recognizer?.destroy()
        recognizer = engine
        engine.setRecognitionListener(listener)
        listening = true
        listenBtn.isEnabled = false
        status.text = "اتكلم…"
        try {
            engine.startListening(recognizerIntent())
        } catch (e: Throwable) {
            stopListeningUi()
            offlineHelp("مش قادر أفتح الميكروفون — اقفل أي تطبيق تاني شغال بيه وجرّب تاني، أو اكتب الطلب في الخانة.")
        }
    }

    /**
     * **التعرّف اللي على الجهاز نفسه بس** (`createOnDeviceSpeechRecognizer`) — ده **مضمون أوفلاين**،
     * مش مجرد تفضيل. الشاشة ما بتفتحش أصلًا تحت أندرويد ١٢ (شوف [VoiceGate])، ولو الجهاز مفيهوش
     * خدمة تعرّف على الجهاز **ما بنستخدمش المحرك اللي بيروح على النت** — بنقول للمستخدم ينزّل
     * الحزمة (قاعدة المندوب: محلي بالكامل).
     */
    private fun createRecognizer(): SpeechRecognizer? = try {
        if (SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
        } else {
            null
        }
    } catch (e: Throwable) {
        null
    }

    private fun recognizerIntent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, LANGUAGE)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, LANGUAGE)
        putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, LANGUAGE)
        // **أوفلاين**: قاعدة المندوب إن البرنامج محلي بالكامل.
        putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
        // المستخدم بيقول جملة قصيرة؛ السكوت نص ثانية معناه خلص.
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
    }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            status.text = "اتكلم…"
        }

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rmsdB: Float) {}

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {
            status.text = "بكتب اللي سمعته…"
        }

        override fun onError(error: Int) {
            stopListeningUi()
            explain(error)
        }

        override fun onResults(results: Bundle?) {
            stopListeningUi()
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
            if (text.isNullOrBlank()) {
                status.text = "مسمعتش كلام — دوس المايك تاني، أو اكتب الطلب في الخانة."
                return
            }
            heard.setText(text)
            parseNow()
        }

        override fun onPartialResults(partialResults: Bundle?) {
            val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
            if (!text.isNullOrBlank()) status.text = text
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    private fun stopListeningUi() {
        listening = false
        listenBtn.isEnabled = true
        try {
            recognizer?.stopListening()
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **أخطاء السماع**. أي خطأ معناه إن التعرّف الأوفلاين مش جاهز — بنقوله للمستخدم بالخطوات،
     * **وما بنحوّلش للسيرفر من غير ما نقول** (قاعدة المندوب: محلي بالكامل).
     */
    private fun explain(error: Int) {
        when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> micRefused()
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                status.text = "مسمعتش كلام واضح — دوس المايك تاني، أو اكتب الطلب في الخانة."
            }
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                status.text = "البرنامج لسه بيسمع — استنى ثانية وجرّب تاني."
            }
            SpeechRecognizer.ERROR_NETWORK,
            SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
            SpeechRecognizer.ERROR_SERVER,
            SpeechRecognizer.ERROR_CLIENT,
            ERROR_LANGUAGE_NOT_SUPPORTED,
            ERROR_LANGUAGE_UNAVAILABLE,
            -> offlineHelp(
                "التليفون مش لاقي حزمة العربي الأوفلاين اللي البرنامج بيسمع بيها.\n" +
                    "نزّلها مرة واحدة من إعدادات الموبايل:\n" +
                    "الإعدادات ← النظام ← اللغات والإدخال ← الإدخال الصوتي على الجهاز ← تنزيل اللغات ← العربية (مصر).\n" +
                    "وبعدها ارجع دوس المايك. والبرنامج مش بيبعت كلامك على النت عشان يسمعك.",
            )
            else -> offlineHelp(
                "حصلت مشكلة وأنا بسمع. جرّب دوس المايك تاني، أو اكتب الطلب في الخانة اللي فوق.",
            )
        }
    }

    /** رسالة الأوفلاين: الخطوات + طريق مباشر لإعدادات الإدخال الصوتي. */
    private fun offlineHelp(message: String) {
        Tokens.dialog(this)
            .setTitle("السماع محتاج حزمة اللغة")
            .setMessage(message)
            .setNegativeButton("تمام", null)
            .setPositiveButton("إعدادات الصوت") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS))
                } catch (ignored: Throwable) {
                    try {
                        startActivity(Intent(Settings.ACTION_SETTINGS))
                    } catch (ignoredToo: Throwable) {
                    }
                }
            }
            .show()
    }

    // ————————————————— القراءة والعرض —————————————————

    private fun parseNow() {
        val text = heard.text.toString().trim()
        if (text.isEmpty()) {
            status.text = "اكتب الطلب أو دوس المايك الأول."
            return
        }
        val open = store
        if (open == null) {
            status.text = "البرنامج لسه بيفتح — جرّب تاني بعد لحظة."
            AndroidDb.getAsync(this) { s -> store = s }
            return
        }
        status.text = "بقرا الطلب…"
        // البحث في المخزن والعملاء بيتشغّل بره الـmain thread: عنده ٥٤ ألف بند.
        Thread {
            val parsed = try {
                read(open, text)
            } catch (e: Throwable) {
                null
            }
            runOnUiThread {
                if (parsed == null) status.text = "حصلت مشكلة وأنا بقرا الطلب — جرّب تاني." else show(parsed)
            }
        }.start()
    }

    /** بيدوّر على الأصناف والعملاء اللي في الكلام، وبيسلّم الباقي للمحلل. */
    private fun read(open: BackupStore, text: String): VoiceOrder {
        val products = LinkedHashMap<String, VoiceProduct>()
        val parties = LinkedHashMap<String, VoiceParty>()
        for (word in VoiceOrderParser.contentWords(text)) {
            for (row in open.itemsPage(0, 12, word)) products.getOrPut(row.id) { VoiceProduct(row.id, row.name) }
            for (party in open.partiesPage(0, 8, "customer", word)) parties.getOrPut(party.id) { VoiceParty(party.id, party.name) }
        }
        val order = VoiceOrderParser.parse(text, parties.values.toList(), products.values.toList())
        // **الوحدة اللي اتقالت** بتتطابق مع وحدات الصنف؛ اللي مش موجودة بتتقال للمستخدم.
        val questions = ArrayList(order.questions)
        val lines = order.lines.map { line ->
            val spoken = line.unit ?: return@map line
            val level = open.units(line.productId)
                .firstOrNull { VoiceOrderParser.nameKey(it.name) == VoiceOrderParser.nameKey(spoken) }
            if (level == null) {
                questions.add("«" + line.name + "» مالهاش وحدة اسمها «" + spoken + "» — هتتضاف بالوحدة الأساسية.")
                line.copy(unit = null)
            } else {
                line.copy(unit = level.name)
            }
        }
        return order.copy(lines = lines, questions = questions)
    }

    private fun show(parsed: VoiceOrder) {
        order = parsed
        editors.clear()
        resultBox.removeAllViews()
        status.text = ""

        val customer = parsed.customerName ?: parsed.customerSpoken
        if (customer != null) {
            val note = if (parsed.customerName == null) " (مش مسجل — هيتكتب في خانة العميل)" else ""
            resultBox.addView(label("العميل: " + customer + note, Tokens.textPrimary))
        }
        parsed.payment?.let { resultBox.addView(label("الدفع: " + it.label, Tokens.textPrimary)) }

        for (line in parsed.lines) resultBox.addView(lineCard(line))

        for (question in parsed.questions) {
            resultBox.addView(label("• " + question, Tokens.warningDark))
        }

        if (parsed.lines.isEmpty()) {
            applyBtn.visibility = View.GONE
            status.text = "مفيش بنود مفهومة — جرّب تقول الطلب تاني، أو اكتبه بصيغة: صنف شاي كمية ٣ سعر ٢٥."
        } else {
            applyBtn.visibility = View.VISIBLE
            applyBtn.text = "أضف " + parsed.lines.size + " صنف للفاتورة"
        }
    }

    private fun label(text: String, color: Int): TextView = TextView(this).apply {
        this.text = text
        textSize = Tokens.small
        setTextColor(color)
        setPadding(dp(2), dp(4), dp(2), dp(2))
    }

    /** كارت البند: الاسم والوحدة، والكمية والسعر اللي المستخدم بيعدّلهم قبل الموافقة. */
    private fun lineCard(line: VoiceLine): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(8), dp(6), dp(8), dp(6))
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
        }
        top.addView(TextView(this).apply {
            text = line.name
            textSize = Tokens.rowTitle
            setTextColor(Tokens.textPrimary)
            maxLines = 2
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        line.unit?.takeIf { it.isNotBlank() }?.let {
            top.addView(Tokens.chip(this, it), LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        val qty = Tokens.field(this, "كمية").apply {
            textSize = 13f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            gravity = Gravity.CENTER
            setText(Paper.qtyText(line.qty))
        }
        val price = Tokens.field(this, "سعر").apply {
            textSize = 13f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            gravity = Gravity.CENTER
            // السعر اللي ما اتقالش بيفضل فاضي = «سعر الصنف من البرنامج».
            line.price?.let { setText(Paper.amount(it)) }
        }
        val remove = Tokens.action(this, "✕").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(4), 0, dp(4))
        }
        top.addView(qty, LinearLayout.LayoutParams(dp(70), ViewGroup.LayoutParams.WRAP_CONTENT))
        top.addView(price, LinearLayout.LayoutParams(dp(88), ViewGroup.LayoutParams.WRAP_CONTENT))
        top.addView(remove, LinearLayout.LayoutParams(dp(44), ViewGroup.LayoutParams.WRAP_CONTENT))
        card.addView(top)

        if (!line.qtySpoken) {
            card.addView(label("الكمية ما اتقالتش — واحد. غيّرها لو مش صح.", Tokens.textMuted))
        }
        if (line.price == null) {
            card.addView(label("السعر هيتحسب من سعر الصنف في البرنامج.", Tokens.textMuted))
        }
        Tokens.cardify(card)

        val editor = LineEditor(line.productId, line.name, line.unit, qty, price)
        editors.add(editor)
        remove.setOnClickListener {
            editor.removed = true
            card.visibility = View.GONE
            val left = editors.count { !it.removed }
            applyBtn.text = "أضف " + left + " صنف للفاتورة"
            if (left == 0) applyBtn.visibility = View.GONE
        }
        return card
    }

    /** **الموافقة**: اللي على الشاشة (بعد تعديل المستخدم) هو اللي بيروح للفاتورة. */
    private fun applyOrder() {
        val base = order ?: return
        val lines = ArrayList<VoiceLine>()
        for (editor in editors) {
            if (editor.removed) continue
            val qty = Tokens.parseNumber(editor.qty.text) ?: 1.0
            if (qty <= 0.0) continue
            lines.add(
                VoiceLine(
                    productId = editor.productId,
                    name = editor.name,
                    qty = qty,
                    price = Tokens.parseNumber(editor.price.text),
                    qtySpoken = true,
                    unit = editor.unit,
                ),
            )
        }
        if (lines.isEmpty()) {
            status.text = "مفيش صنف هيتضاف — الكميات كلها صفر أو اتشالت."
            return
        }
        setResult(RESULT_OK, Intent().putExtra(EXTRA_ORDER, VoiceOrderCodec.encode(base.copy(lines = lines))))
        finish()
    }

    override fun onPause() {
        super.onPause()
        // الشاشة مش في المقدمة: بنقفل السماع (الميكروفون ما يفضلش شغال في الخلفية).
        if (listening) {
            stopListeningUi()
            status.text = "السماع وقف — دوس المايك تاني."
        }
    }

    override fun onDestroy() {
        try {
            recognizer?.destroy()
        } catch (ignored: Throwable) {
        }
        recognizer = null
        super.onDestroy()
    }
}
