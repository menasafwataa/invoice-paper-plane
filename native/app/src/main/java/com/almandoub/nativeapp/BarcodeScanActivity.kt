package com.almandoub.nativeapp

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.Executors

/**
 * **مسح الباركود بالكاميرا** — كله على الجهاز: الكاميرا بتقرا، وZXing (جوّه التطبيق) بيفكّ الباركود،
 * ومفيش أي حاجة بتروح على النت. أول باركود يتقرا الشاشة بتقفل وترجّع النص للي فتحها.
 *
 * **السرعة**: التحليل بيشتغل على خيط لوحده وبياخد آخر صورة بس (`KEEP_ONLY_LATEST`)، فالطابور
 * ما بيتكوّمش على الموبايلات الضعيفة، والشاشة بتقفل أول ما الباركود يتقرا — مش بعد ما المستخدم
 * يدوس تأكيد.
 *
 * **الإذن**: لو الكاميرا مرفوضة، الرسالة بتقول لمينا يفتحها من إعدادات الموبايل بالاسم، والبديل
 * (يكتب الباركود بنفسه) موجود في الشاشة اللي فتحت المسح.
 */
class BarcodeScanActivity : ChildActivity(), LifecycleOwner {

    companion object {
        const val EXTRA_CODE = "code"
        private const val REQ_CAMERA = 71
    }

    /** كاميرا إكس بتحتاج مالك دورة حياة، والشاشات هنا `Activity` عادي فبنلفّها بنفسنا. */
    private val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry

    private val executor = Executors.newSingleThreadExecutor()
    private val reader = MultiFormatReader()

    /**
     * الأنواع اللي بتتقرا: باركود المنتجات (Code 128/39/93 · EAN · UPC · ITF · Codabar)
     * وكمان QR — كلهم من غير نت ومن غير ما نطلب من مينا يختار نوع.
     */
    private val hints: Map<DecodeHintType, Any> = mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(
            BarcodeFormat.CODE_128,
            BarcodeFormat.CODE_39,
            BarcodeFormat.CODE_93,
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_A,
            BarcodeFormat.UPC_E,
            BarcodeFormat.ITF,
            BarcodeFormat.CODABAR,
            BarcodeFormat.QR_CODE,
            BarcodeFormat.DATA_MATRIX,
        ),
    )

    private lateinit var previewView: PreviewView
    private lateinit var hint: TextView
    private var provider: ProcessCameraProvider? = null
    private var done = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        registry.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        // **الميزة مدفوعة**: لو حد فتح الشاشة دي من غير تفعيل، الكاميرا ما بتفتحش خالص
        // (الزرار في الشاشات التانية بيمنع قبل كده، ودي حماية تانية لنفس القاعدة).
        val blocked = gate()
        if (blocked != null) {
            Tokens.dialog(this)
                .setTitle("ميزة مدفوعة")
                .setMessage(blocked)
                .setPositiveButton("تمام") { _, _ -> finish() }
                .show()
            return
        }
        buildUi()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
        }
    }

    /** رسالة المنع لو المسح مش مفعّل — الاختبار بيسأل نفس الدالة اللي الشاشة بتسألها. */
    internal fun gate(): String? =
        // **نفس بوابة المدفوع** — بتمر على فحص «النسخة أصلية» زي أي ميزة تانية.
        ScanGate.blocked(this)

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_CAMERA) return
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else {
            refused()
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = FrameLayout(this)
        previewView = PreviewView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        root.addView(previewView)

        hint = TextView(this).apply {
            text = "وجّه الكاميرا على الباركود — أول باركود يتقرا بيتضاف على طول"
            textSize = 14f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#CC10433F"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP,
            )
        }
        root.addView(hint)

        root.addView(Tokens.action(this, "إلغاء").apply {
            setOnClickListener { finish() }
            layoutParams = FrameLayout.LayoutParams(dp(140), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
                .apply { bottomMargin = dp(36) }
        })
        setContentView(root)
    }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            if (isFinishing || isDestroyed) return@addListener
            try {
                val p = future.get()
                provider = p
                bind(p)
            } catch (e: Throwable) {
                failed("تعذر فتح الكاميرا على الجهاز ده — اقفل الشاشة دي وابحث عن الصنف بالاسم أو اكتب الباركود بنفسك.")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun bind(p: ProcessCameraProvider) {
        val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
        val analysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
        analysis.setAnalyzer(executor) { image -> analyze(image) }
        try {
            p.unbindAll()
            p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
        } catch (e: Throwable) {
            failed("الكاميرا مش متاحة دلوقتي — لو تطبيق تاني شغال بيها اقفله وحاول تاني، أو اكتب الباركود بنفسك.")
        }
    }

    /** كل صورة: نفكّها ونقفلها. أول قراءة صح بتوقف التحليل وترجّع النص. */
    private fun analyze(image: ImageProxy) {
        try {
            if (done) return
            val text = decode(image)
            if (!text.isNullOrBlank()) {
                done = true
                runOnUiThread { deliver(text) }
            }
        } catch (ignored: Throwable) {
            // صورة مش واضحة أو فك الترميز فشل — الصورة اللي بعدها أرخص من رسالة خطأ.
        } finally {
            image.close()
        }
    }

    private fun decode(image: ImageProxy): String? {
        val plane = image.planes.firstOrNull() ?: return null
        val width = image.width
        val height = image.height
        if (width <= 0 || height <= 0) return null
        val buffer = plane.buffer
        val rowStride = plane.rowStride
        val pixelStride = plane.pixelStride
        val data = ByteArray(width * height)
        buffer.rewind()
        if (pixelStride == 1 && rowStride == width) {
            val n = minOf(data.size, buffer.remaining())
            if (n < data.size) return null
            buffer.get(data, 0, n)
        } else {
            // الصفوف بتيجي بحشو في آخرها على أجهزة كتير: بنقرا صف صف ونشيل الحشو.
            val row = ByteArray(rowStride)
            var out = 0
            for (y in 0 until height) {
                val n = minOf(rowStride, buffer.remaining())
                if (n <= 0) return null
                buffer.get(row, 0, n)
                var x = 0
                var i = 0
                while (x < width && i < n) {
                    data[out + x] = row[i]
                    x++
                    i += pixelStride
                }
                out += width
            }
        }
        val frame = Barcode.rotateYuv(data, width, height, image.imageInfo.rotationDegrees)
        val source = PlanarYUVLuminanceSource(
            frame.data, frame.width, frame.height, 0, 0, frame.width, frame.height, false,
        )
        return try {
            reader.decode(BinaryBitmap(HybridBinarizer(source)), hints).text
        } catch (e: Throwable) {
            null
        }
    }

    private fun deliver(code: String) {
        if (isFinishing) return
        val text = code.trim()
        if (text.isEmpty()) return
        setResult(RESULT_OK, Intent().putExtra(EXTRA_CODE, text))
        finish()
    }

    private fun failed(message: String) {
        if (isFinishing) return
        Tokens.dialog(this)
            .setTitle("مش قادر أفتح الكاميرا")
            .setMessage(message)
            .setPositiveButton("تمام") { _, _ -> finish() }
            .show()
    }

    /** **الكاميرا مرفوضة**: الرسالة بتقول الخطوات بالاسم، وفيها طريق مباشر للإعدادات. */
    private fun refused() {
        Tokens.dialog(this)
            .setTitle("الكاميرا مرفوضة")
            .setMessage(
                "البرنامج محتاج إذن الكاميرا عشان يمسح الباركود.\n" +
                    "من إعدادات الموبايل: التطبيقات ثم المندوب ثم الصلاحيات ثم الكاميرا ثم السماح.\n" +
                    "أو اقفل الشاشة دي واكتب الباركود بنفسك في خانة الصنف — كل حاجة تانية شغالة عادي.",
            )
            .setNegativeButton("تمام") { _, _ -> finish() }
            .setPositiveButton("افتح الإعدادات") { _, _ ->
                try {
                    startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)),
                    )
                } catch (ignored: Throwable) {
                }
                finish()
            }
            .show()
    }

    override fun onStart() {
        super.onStart()
        registry.handleLifecycleEvent(Lifecycle.Event.ON_START)
    }

    override fun onResume() {
        super.onResume()
        registry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
    }

    override fun onPause() {
        registry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        super.onPause()
    }

    override fun onStop() {
        registry.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        super.onStop()
    }

    override fun onDestroy() {
        registry.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        try {
            provider?.unbindAll()
        } catch (ignored: Throwable) {
        }
        executor.shutdown()
        super.onDestroy()
    }
}
