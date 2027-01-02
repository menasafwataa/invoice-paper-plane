package com.almandoub.nativeapp

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الإدخال بالصوت** (٢ يناير ٢٠٢٧): تسمع جملة مصرية زي «عشرين كرتونة ملوخية بسعر مية وعشرين»،
 * تقراها ([VoiceOrderParser])، وتعرض **شاشة تأكيد** فيها الصنف والكمية والسعر للمراجعة —
 * والسطر يدخل الفاتورة بعد ما المستخدم يوافق، مش تلقائي.
 *
 * **محتاج إنترنت** (قرار مينا، ٢ يناير ٢٠٢٧): `SpeechRecognizer` بيسأل خدمة جوجل، فمن غير نت
 * بنقول للمستخدم كده صريح بدل ما الزرار يفضل يلف. السطر ده مكتوب على الشاشة **قبل** ما يدوس.
 *
 * **مدفوع**: البوابة ([PaidGate]) بتتكلم لوحدها — الزرار ظاهر في المجانية وبيقول «محتاجة تفعيل».
 */
class VoiceOrderActivity : ChildActivity() {

    private lateinit var status: TextView
    private lateinit var listenButton: android.widget.Button
    private lateinit var resultBox: LinearLayout
    private var productField: EditText? = null
    private var qtyField: EditText? = null
    private var priceField: EditText? = null
    private var heard: String = ""
    private var recognizer: SpeechRecognizer? = null
    private var listening = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.cream1)
            setPadding(dp(16), dp(16), dp(16), dp(24))
        }
        root.addView(TextView(this).apply {
            text = "الإدخال بالصوت"
            textSize = 22f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@VoiceOrderActivity, Fonts.BOLD))
        })
        // **السطر اللي بيقول إنه محتاج نت** — قبل الدوس، مش بعده.
        root.addView(TextView(this).apply {
            text = "بيشتغل بالإنترنت — قول الطلب بصوتك: «عشرين كرتونة ملوخية بسعر مية وعشرين»."
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(6), 0, dp(14))
        })

        status = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textSecondary)
            setPadding(0, dp(4), 0, dp(10))
        }
        root.addView(status)

        listenButton = Tokens.action(this, "🎤 اتكلم", primary = true)
        listenButton.setOnClickListener { startListening() }
        root.addView(listenButton)

        resultBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(0, dp(14), 0, 0)
        }
        root.addView(resultBox)

        setContentView(ScrollView(this).apply { addView(root) })
        paintState()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** الحالة الأولية: نت؟ إذن؟ بوابة الدفع؟ — كل واحدة ليها كلامها. */
    private fun paintState() {
        val paid = try { PaidGate.check(this, PaidFeature.VOICE_ORDER) } catch (e: Throwable) { false }
        if (!paid) {
            status.text = "الإدخال بالصوت محتاج تفعيل النسخة المدفوعة."
            listenButton.isEnabled = false
            return
        }
        if (!online()) {
            status.text = "الإدخال بالصوت محتاج إنترنت — شغّل النت وجرّب تاني."
            listenButton.isEnabled = true
            return
        }
        status.text = "دوس «اتكلم» وقول الطلب."
        listenButton.isEnabled = true
    }

    private fun online(): Boolean = try {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork)
        caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    } catch (e: Throwable) {
        false
    }

    private fun startListening() {
        if (!online()) {
            status.text = "الإدخال بالصوت محتاج إنترنت — شغّل النت وجرّب تاني."
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            // **الإذن بشرح**: المايك بيتفتح وقت التسجيل بس، والصوت بيتبعت لخدمة التعرف.
            Tokens.dialog(this)
                .setTitle("إذن المايك")
                .setMessage("عشان تقول الطلب بصوتك، البرنامج محتاج يفتح المايك وقت التسجيل بس. الصوت بيتبعت لخدمة التعرف على الكلام (جوجل) وبيرجع نص — مفيش تسجيل بيتحفظ.")
                .setPositiveButton("تمام، اسمح") { _, _ -> requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC) }
                .setNegativeButton("مش دلوقتي", null)
                .show()
            return
        }
        listen()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_MIC) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) listen()
        else status.text = "من غير إذن المايك مفيش إدخال بالصوت. تقدر تسمحه من إعدادات التطبيق."
    }

    private fun listen() {
        if (listening) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            status.text = "التعرف على الكلام مش متاح على الجهاز ده."
            return
        }
        listening = true
        listenButton.isEnabled = false
        status.text = "بسمعك…"
        val r = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                listening = false
                listenButton.isEnabled = true
                status.text = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                        "مسمعتش حاجة واضحة — جرّب تاني وقول الطلب أقرب للمايك."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                        "النت فصل — الإدخال بالصوت محتاج إنترنت."
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                        "إذن المايك مرفوض. اسمحه من إعدادات التطبيق."
                    else -> "حصلت مشكلة في السمع (كود $error) — جرّب تاني."
                }
            }
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onResults(results: Bundle?) {
                listening = false
                listenButton.isEnabled = true
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                if (text.isBlank()) {
                    status.text = "مسمعتش حاجة — جرّب تاني."
                    return
                }
                heard = text
                status.text = "سمعت: $text"
                showConfirm(VoiceOrderParser.parse(text))
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            // **مصري** — ولو الجهاز مش لاقيه بيرجع للعربي القياسي.
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-EG")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "ar-EG")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        try {
            r.startListening(intent)
        } catch (e: Throwable) {
            listening = false
            listenButton.isEnabled = true
            status.text = "مش قادر أفتح المايك: ${e.message}"
        }
    }

    /** **شاشة التأكيد**: اللي اتقرا بيتعرض في خانات المستخدم يصحّحها، وبعدها «ضيف للفاتورة». */
    private fun showConfirm(p: VoiceOrderParser.Parsed) {
        resultBox.removeAllViews()
        resultBox.visibility = View.VISIBLE
        fun label(t: String) = TextView(this).apply {
            text = t
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            setPadding(0, dp(8), 0, dp(2))
        }
        resultBox.addView(label("الصنف"))
        productField = Tokens.field(this).apply { setText(p.product) }
        resultBox.addView(productField)
        resultBox.addView(label("الكمية"))
        // **الخانة بتتحرّر برقم خام** (٢ يناير ٢٠٢٧): الفواصل والرمز بيمنعوا التحويل لرقم،
        // فالسطر كان بيتحفظ بسعر البرنامج مش بسعر اللي المستخدم شافه.
        qtyField = Tokens.field(this).apply { setText(p.qty?.let { Tokens.editNumber(it) } ?: "1") }
        resultBox.addView(qtyField)
        resultBox.addView(label("السعر"))
        priceField = Tokens.field(this).apply { setText(p.price?.let { Tokens.editNumber(it) } ?: "") }
        resultBox.addView(priceField)

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(14), 0, 0)
        }
        row.addView(Tokens.action(this, "ضيف للفاتورة", primary = true).apply {
            setOnClickListener { sendLine() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        row.addView(Tokens.action(this, "إلغاء").apply {
            setOnClickListener { resultBox.visibility = View.GONE }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        resultBox.addView(row)
        resultBox.addView(TextView(this).apply {
            text = "السطر بيدخل الفاتورة للمراجعة — مفيش حفظ من هنا."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            gravity = Gravity.START
            setPadding(0, dp(8), 0, 0)
        })
    }

    private fun sendLine() {
        val name = productField?.text?.toString()?.trim().orEmpty()
        if (name.isEmpty()) {
            status.text = "اكتب اسم الصنف الأول."
            return
        }
        // **القراءة بنفس دالة العرض**: `Tokens.parseNumber` بتشيل الفواصل والرمز والعزل،
        // وبتفهم الأرقام العربية (٢٠ = 20) — `toDoubleOrNull` كانت بترجّع null فالسطر يمشي
        // بسعر البرنامج بدل سعر الخانة.
        val qty = Tokens.parseNumber(qtyField?.text) ?: 1.0
        val price = Tokens.parseNumber(priceField?.text)
        val json = org.json.JSONObject().apply {
            put("name", name)
            put("qty", qty)
            if (price != null) put("price", price)
            put("heard", heard)
        }
        setResult(RESULT_OK, Intent().putExtra(EXTRA_LINE, json.toString()))
        finish()
    }

    override fun onDestroy() {
        try { recognizer?.destroy() } catch (ignored: Throwable) {}
        recognizer = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_LINE = "voice_line"
        private const val REQ_MIC = 7311
    }
}
