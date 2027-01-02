package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** أول فتح: اسم المحل والتليفون — إلزامي، من غير نت ومن غير أي كود تحقق. */
class FirstOpenActivity : Activity() {

    /** حاوية بانر الإعلان — بتتدمر مع الشاشة في [onDestroy]. */
    private var adSlot: LinearLayout? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(40, 40, 40, 40)
        }
        col.addView(TextView(this).apply {
            text = "أهلاً بيك"
            textSize = 24f
            setPadding(0, 0, 0, 8)
        })
        col.addView(TextView(this).apply {
            text = "اكتب اسم المحل ورقم تليفونك — بيتكتبوا على كل فاتورة وسند."
            textSize = 15f
            setTextColor(Tokens.textSecondary)
            setPadding(0, 0, 0, 24)
        })

        val name = Tokens.field(this).apply { hint = "اسم المحل"; textSize = 17f }
        val phone = Tokens.field(this).apply {
            hint = "رقم التليفون"
            textSize = 17f
            inputType = android.text.InputType.TYPE_CLASS_PHONE
        }
        col.addView(name)
        col.addView(phone)

        val error = TextView(this).apply { setTextColor(Tokens.negative); textSize = 14f }
        col.addView(error)

        val save = Tokens.action(this, "").apply { text = "تمام" }
        save.setOnClickListener {
            val n = name.text.toString().trim()
            val p = phone.text.toString().trim()
            if (n.isEmpty() || p.isEmpty()) {
                error.text = "الاسم والتليفون مطلوبين"
                return@setOnClickListener
            }
            try {
                // بره القاعدة: البيانات دي ما تتمسحش لو شكل القاعدة اتغيّر.
                StoreInfo.save(this, n, p)
            } catch (e: Throwable) {
                error.text = "مش قادر يحفظ: ${e.message}"
                return@setOnClickListener
            }
            startActivity(Intent(this, MainActivity::class.java))
            finish()
        }
        col.addView(save)
        // **عندي كود دخول**: الشاشة اللي بتدخل صاحب الحساب على جهاز جديد بكود من صاحب الحساب.
        col.addView(Tokens.action(this, "").apply {
            text = "عندي كود دخول"
            setOnClickListener { startActivity(Intent(this@FirstOpenActivity, JoinActivity::class.java)) }
        })

        // **بانر الإعلان تحت المحتوى** (قرار مينا ٢ يناير ٢٠٢٧: البانر في كل شاشة، مدفوعة أو
        // مجانية). الشاشة دي مش وارثة [ChildActivity] (مفيش سهم رجوع في أول فتح)، فبتحط الحاوية
        // بنفسها بنفس الطريقة: المحتوى بياخد باقي الطول والبانر تحته — مفيش تراكب.
        val slot = AdsBanner.slot(this, "FirstOpenActivity")
        adSlot = slot
        if (slot == null) {
            setContentView(col)
        } else {
            setContentView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                addView(col, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
                addView(slot)
            })
            AdsBanner.fill(this, slot, "FirstOpenActivity")
        }
        Fonts.applyAll(col)
    }

    override fun onDestroy() {
        AdsBanner.release(adSlot)
        adSlot = null
        super.onDestroy()
    }
}
