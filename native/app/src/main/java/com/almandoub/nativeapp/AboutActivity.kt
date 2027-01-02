package com.almandoub.nativeapp

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.URLEncoder

/**
 * **عن البرنامج · الدعم الفني · سياسة الخصوصية** (قرار مينا ١ يناير ٢٠٢٧).
 *
 * الشاشة دي **قراءة بس**: بتقرا أعداد الجهاز (فواتير · سندات · أصناف · عملاء · موردين · حجم القاعدة)
 * عشان «بيانات الجهاز» و«العداد»، ومفيش فيها أي رقم فلوس ومش بتكتب أي حاجة في القاعدة.
 * عشان كده مالهاش علاقة بالنسخة الاحتياطية — مفيش فيها حاجة تتحفظ.
 *
 * **الخصوصية بالنص اللي هو فعلًا بيحصل**: البرنامج بيشتغل من غير إنترنت ومن غير سيرفر، والبيانات
 * على الجهاز، والنسخة الاحتياطية ملف بيمسكه هو. مفيش تحليلات ولا إعلانات ولا إرسال لأي مكان.
 */
class AboutActivity : ChildActivity() {

    private companion object {
        /** صفحة السياسة اللي على النت — هي نفسها اللي على أمازون واللي جوجل بلاي بيطلبها. */
        const val PRIVACY_URL = "https://menasafwataa.github.io/Almandoub-app/privacy.html"

        /**
         * **شرح البرنامج على يوتيوب** — سطر واحد بيتغيّر لما الفيديو يطلع.
         * فاضي = الزرار بيقول «هيوصل قريب» ومش بيفتح أي لينك (مفيش لينك مخترع).
         */
        const val TUTORIAL_VIDEO_URL = ""

        /** صفحة فيسبوك — نفس اللينك اللي في البرنامج القديم (`src/lib/about.ts`). */
        const val FACEBOOK_URL = "https://www.facebook.com/profile.php?id=1459765480562116"

        /** إيميل الدعم — نفس الإيميل المعتمد في البرنامج القديم (`settings.tsx`). */
        const val SUPPORT_EMAIL = "almandoubapp@gmail.com"

        /** **حسابات المندوب على المنصات** — نفس اللينكات المعتمدة في البرنامج القديم. */
        const val TIKTOK_URL = "https://www.tiktok.com/@almandoubapp"
        const val INSTAGRAM_URL = "https://www.instagram.com/almandoubapp/"
        const val YOUTUBE_URL = "https://www.youtube.com/@icegoldapp"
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
            // **مفيش كلمة تقنية في نص بيشوفه المستخدم** (٢ يناير ٢٠٢٧): «native» اتشالت.
            it.addView(small("فواتير وسندات وحسابات، شغّالة من غير إنترنت."))
            it.addView(row("الإصدار: " + versionName()))
            it.addView(small("بياناتك على الجهاز ده، والنسخة الاحتياطية ملف بتعمله إنت وتحفظه فين ما تحب."))
        })

        // **التحديثات**: النسخة اللي على الجهاز + التحقق والتنزيل والتثبيت من جوه البرنامج.
        col.addView(title("التحديثات"))
        col.addView(UpdatePanel.card(this))

        // **بيانات الجهاز والعداد**: أعداد بس — مفيش مبالغ هنا، الشاشة دي مش كشف حساب.
        val counts = deviceCounts()
        col.addView(title("بيانات الجهاز"))
        col.addView(card {
            if (counts == null) {
                it.addView(small("مش قادر أقرا القاعدة دلوقتي — جرّب تفتح الشاشة تاني."))
            } else {
                it.addView(row("فواتير:  " + counts[0]))
                it.addView(row("سندات:  " + counts[1]))
                it.addView(row("أصناف:  " + counts[2]))
                it.addView(row("عملاء:  " + counts[3]))
                it.addView(row("موردين:  " + counts[4]))
                it.addView(small("حجم القاعدة: " + counts[5] + " ميجا"))
            }
        })

        // **العداد**: عدد الناس اللي نزّلوا/فتحوا البرنامج (قاعدة مينا في كل برامجه) — بيتغذّى من
        // شاشة أول فتح (اسم · رقم · لوكيشن). **مفيش مصدر بيانات للمستخدمين في الكود لحد دلوقتي**،
        // فالمكان فاضي بقصد: مفيش رقم مخترع ومش عدّاد مستندات. أول ما المصدر يتوصل، الرقم بيتحط هنا.
        // **قسم «العداد» اتشال بالكامل** (قرار مينا، ٢ يناير ٢٠٢٧): مفيش عدّاد مستخدمين في
        // نسخة المستخدم. النص الاعتذاري اللي كان بيتعرض للناس اتشال معاه.

        // **قسم «شرح البرنامج» بيختفي بالكامل لو مفيش فيديو** (قرار مينا ٢ يناير ٢٠٢٧): مفيش
        // قسم فاضي ولا سطر «اللينك هيتحط هنا». أول ما [TUTORIAL_VIDEO_URL] يتكتب، القسم بيرجع.
        if (TUTORIAL_VIDEO_URL.isNotBlank()) {
            col.addView(title("شرح البرنامج"))
            col.addView(card {
                it.addView(small("فيديو بيشرح البرنامج خطوة بخطوة."))
                val watch = Tokens.action(this@AboutActivity, "اتفرّج على الشرح", primary = true)
                watch.setOnClickListener { openUrl(TUTORIAL_VIDEO_URL) }
                it.addView(watch)
            })
        }

        // **حسابات التواصل**: مربعات أيقونات المنصات الحقيقية (قرار مينا ٢ يناير ٢٠٢٧) — نفس
        // شكل «تابعنا» في البرنامج القديم، مش أزرار نص.
        col.addView(title("حسابات التواصل"))
        col.addView(card {
            it.addView(iconRow(listOf(
                Triple(R.drawable.ic_tiktok, "تيك توك", TIKTOK_URL),
                Triple(R.drawable.ic_facebook, "فيسبوك", FACEBOOK_URL),
                Triple(R.drawable.ic_instagram, "إنستجرام", INSTAGRAM_URL),
                Triple(R.drawable.ic_youtube, "يوتيوب", YOUTUBE_URL),
            )))
            it.addView(small("الروابط بتفتح في المتصفح وتحتاج إنترنت."))
        })

        // **التواصل مع المطور**: واتساب · جيميل · فيسبوك — مربعات أيقونات زي «حسابات التواصل».
        col.addView(title("التواصل مع المطور"))
        col.addView(card {
            it.addView(small("واتساب على رقم الدعم — الرسالة بتتفتح جاهزة باسم البرنامج وإصداره."))
            it.addView(iconRow(listOf(
                Triple(R.drawable.ic_whatsapp, "واتساب", ""),
                Triple(R.drawable.ic_gmail, "جيميل", ""),
                Triple(R.drawable.ic_facebook, "فيسبوك", FACEBOOK_URL),
            ), onWhatsApp = true, onMail = true))
        })

        col.addView(title("الدعم الفني"))
        col.addView(card {
            val number = ActivationRequest.SUPPORT_WHATSAPP
            it.addView(small("لو حصلت مشكلة أو عندك سؤال، كلّم الدعم على واتساب أو ابعت إيميل."))
            it.addView(iconRow(listOf(
                Triple(R.drawable.ic_whatsapp, "واتساب", ""),
                Triple(R.drawable.ic_gmail, "جيميل", ""),
            ), onWhatsApp = true, onMail = true))
            it.addView(row("الرقم: " + Tokens.ltr("+" + number), strong = true))
        })

        col.addView(title("سياسة الخصوصية"))
        col.addView(card {
            it.addView(small("• مفيش سيرفر ومفيش حساب على النت: البرنامج بيشتغل على الجهاز لوحده."))
            it.addView(small("• كل اللي بتدخله — فواتير وسندات وأطراف وأصناف — بيتخزن في قاعدة على تليفونك."))
            // **الإعلانات من نص واحد** (`Ads.PRIVACY_LINE`): نفس اللي بيظهر في الإعدادات —
            // نسخة واحدة، فمستحيل نصين يتناقضوا.
            it.addView(small("• " + Ads.PRIVACY_LINE))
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

    /**
     * **أعداد الجهاز** مرة واحدة: فواتير · سندات · أصناف · عملاء · موردين · حجم القاعدة (ميجا).
     * بترجّع `null` لو القاعدة مش بتفتح — الشاشة بتقول كده بدل ما تعرض أصفار.
     */
    private fun deviceCounts(): Array<String>? = try {
        val db = AndroidDb.get(this)
        val invoices = db.countInvoices()
        val vouchers = db.countVouchers()
        arrayOf(
            invoices.toString(),
            vouchers.toString(),
            db.countItems().toString(),
            db.countParties("customer").toString(),
            db.countParties("supplier").toString(),
            String.format(java.util.Locale.US, "%.1f", db.dbBytes() / 1024.0 / 1024.0),
        )
    } catch (e: Throwable) {
        null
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

    /**
     * **صف مربعات أيقونات** (٢ يناير ٢٠٢٧): كل منصة في مربع — الأيقونة الحقيقية فوق والاسم تحتها.
     *
     * اللينك الفاضي معناه «القناة دي جاهزة والاتجاه بيتحدد في مكان واحد»: واتساب بيروح لرقم الدعم
     * والإيميل للإيميل المعتمد، والباقي بيروح اللينك اللي جاي معاه.
     */
    private fun iconRow(
        items: List<Triple<Int, String, String>>,
        onWhatsApp: Boolean = false,
        onMail: Boolean = false,
    ): LinearLayout {
        val d = resources.displayMetrics.density
        fun px(v: Int) = (v * d).toInt()
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, px(4), 0, px(4))
        }
        for ((icon, label, url) in items) {
            val tile = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = android.view.Gravity.CENTER
                background = Tokens.plate(this@AboutActivity, Tokens.surface, Tokens.border)
                setPadding(px(4), px(10), px(4), px(8))
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    when {
                        onWhatsApp && icon == R.drawable.ic_whatsapp -> openSupport()
                        onMail && icon == R.drawable.ic_gmail -> openUrl("mailto:" + SUPPORT_EMAIL)
                        url.isNotBlank() -> openUrl(url)
                    }
                }
            }
            tile.addView(android.widget.ImageView(this).apply {
                setImageResource(icon)
                contentDescription = label
                layoutParams = LinearLayout.LayoutParams(px(30), px(30))
            })
            tile.addView(TextView(this).apply {
                text = label
                textSize = 11f
                setTextColor(Tokens.textSecondary)
                gravity = android.view.Gravity.CENTER
                setPadding(0, px(6), 0, 0)
            })
            row.addView(tile, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(px(3), 0, px(3), 0)
            })
        }
        return row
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
