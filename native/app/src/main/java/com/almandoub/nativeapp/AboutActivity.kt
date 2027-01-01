package com.almandoub.nativeapp

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.URLEncoder

/**
 * **عن البرنامج · الدعم الفني · سياسة الخصوصية** (قرار مينا ١ يناير ٢٠٢٧).
 *
 * الشاشة دي مقصود إنها **ما تقرا ولا تكتب أي بيانات**: مفيش فيها رقم من دفتره، ولا بتلمس القاعدة.
 * كل اللي فيها نص ثابت ورقم الدعم. عشان كده مالهاش علاقة بالنسخة الاحتياطية — مفيش فيها حاجة تتحفظ.
 *
 * **الخصوصية بالنص اللي هو فعلًا بيحصل**: البرنامج بيشتغل من غير إنترنت ومن غير سيرفر، والبيانات
 * على الجهاز، والنسخة الاحتياطية ملف بيمسكه هو. مفيش تحليلات ولا إعلانات ولا إرسال لأي مكان.
 */
class AboutActivity : ChildActivity() {

    private companion object {
        /** صفحة السياسة اللي على النت — هي نفسها اللي على أمازون واللي جوجل بلاي بيطلبها. */
        const val PRIVACY_URL = "https://menasafwataa.github.io/Almandoub-app/privacy.html"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 16, 24, 96)
        }
        setContentView(ScrollView(this).apply {
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(col)
        })

        col.addView(title("عن البرنامج"))
        col.addView(card {
            it.addView(row("المندوب", strong = true))
            it.addView(small("نسخة native — فواتير وسندات وحسابات، شغّالة من غير إنترنت."))
            it.addView(row("الإصدار: " + versionName()))
            it.addView(small("بياناتك على الجهاز ده، والنسخة الاحتياطية ملف بتعمله إنت وتحفظه فين ما تحب."))
        })

        col.addView(title("الدعم الفني"))
        col.addView(card {
            val number = ActivationRequest.SUPPORT_WHATSAPP
            it.addView(small("لو حصلت مشكلة أو عندك سؤال، ابعت على واتساب الدعم — الرسالة بتتفتح جاهزة."))
            it.addView(row("الرقم: " + Tokens.ltr("+" + number), strong = true))
            val send = Tokens.action(this@AboutActivity, "كلّم الدعم على واتساب", primary = true)
            send.setOnClickListener { openSupport() }
            it.addView(send)
        })

        col.addView(title("سياسة الخصوصية"))
        col.addView(card {
            it.addView(small("• مفيش سيرفر ومفيش حساب على النت: البرنامج بيشتغل على الجهاز لوحده."))
            it.addView(small("• كل اللي بتدخله — فواتير وسندات وأطراف وأصناف — بيتخزن في قاعدة على تليفونك."))
            // **الإعلانات بالنص اللي بيحصل فعلًا** (١ يناير ٢٠٢٧): مفيش ادعاء «مفيش إعلانات»،
            // وبنقول إن AdMob بيجمع معرّف الإعلان لو الإعلانات اتفعّلت، وبنحيل لسياسة جوجل.
            it.addView(small("• الإعلانات: البرنامج بيستخدم Google AdMob لما تكون الإعلانات مفعّلة في نسختك. AdMob بيجمع معرّف الإعلان وبيانات استخدام الجهاز حسب سياسة خصوصية جوجل، والنسخة المدفوعة بتشيل الإعلانات."))
            it.addView(small("• سياسة جوجل للإعلانات: policies.google.com/technologies/ads"))
            it.addView(small("• النسخة اللي على جهازك دلوقتي مش بتعرض إعلانات."))
            it.addView(small("• مفيش تحليلات استخدام ولا بيع بيانات لأي حد."))
            it.addView(small("• النسخة الاحتياطية ملف بيعمله البرنامج بطلب منك، وبيفضل في مكانه اللي إنت اخترته — إحنا مش بنبعته لأي مكان."))
            it.addView(small("• الصور واللوجو اللي تختارهم بيفضلوا على الجهاز جوه ملف البرنامج."))
            it.addView(small("• لو مسحت البرنامج، البيانات اللي على الجهاز بتروح معاه — عشان كده خد نسخة احتياطية."))
            it.addView(small("• رقم الدعم بيتفتح بس لما إنت تدوس «كلّم الدعم»، والرسالة إنت اللي بتبعتها."))
            // **اللينك اللي جوجل بلاي بيطلبه**: صفحة على النت، مش نص جوّه التطبيق.
            val policy = Tokens.action(this@AboutActivity, "افتح سياسة الخصوصية على النت")
            policy.setOnClickListener { openUrl(PRIVACY_URL) }
            it.addView(policy)
            it.addView(small(PRIVACY_URL))
        })
    }

    /** **صفحة سياسة الخصوصية على النت** — نفس الصفحة اللي متسجلة على أمازون وجوجل بلاي. */
    private fun openUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: ActivityNotFoundException) {
            android.widget.Toast.makeText(this, "مفيش متصفح على الجهاز — اللينك مكتوب تحت", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    /** نسخة البرنامج زي ما هي على الجهاز — لو القراية فشلت بنكتب «غير معروف» بدل ما نكدب. */
    private fun versionName(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "غير معروف"
    } catch (e: Throwable) {
        "غير معروف"
    }

    private fun openSupport() {
        val number = ActivationRequest.SUPPORT_WHATSAPP
        if (number.isBlank()) return
        val text = "السلام عليكم، محتاج مساعدة في برنامج المندوب. الإصدار: " + versionName()
        try {
            val url = "https://wa.me/" + number + "?text=" + URLEncoder.encode(text, "UTF-8")
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: ActivityNotFoundException) {
            // **مفيش واتساب**: بنفتح قائمة المشاركة بدل ما الشاشة تدي إحساس إن حاجة اتبعتت.
            val share = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text + "\n" + "+" + number)
            }
            try {
                startActivity(Intent.createChooser(share, "ابعت للدعم"))
            } catch (ignored: Throwable) {
                android.widget.Toast.makeText(this, "مفيش تطبيق يقدر يبعت الرسالة", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun card(build: (LinearLayout) -> Unit): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = Tokens.plate(this@AboutActivity, Tokens.cream1, Tokens.border)
            setPadding(20, 12, 20, 18)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins(0, 8, 0, 6) }
        }
        build(box)
        return box
    }

    private fun title(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 18f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Tokens.textPrimary)
        setPadding(4, 18, 4, 6)
    }

    private fun row(text: String, strong: Boolean = false): TextView = TextView(this).apply {
        this.text = text
        textSize = if (strong) 16f else 15f
        setTextColor(Tokens.textPrimary)
        if (strong) setTypeface(typeface, Typeface.BOLD)
        setPadding(4, 6, 4, 2)
    }

    private fun small(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 13f
        setTextColor(Tokens.textSecondary)
        setPadding(4, 2, 4, 4)
    }
}
