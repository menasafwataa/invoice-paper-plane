package com.almandoub.nativeapp

import android.app.Activity
import android.os.Bundle
import android.view.MenuItem

/**
 * **كل شاشة فرعية ليها سهم رجوع ظاهر**: قاعدة مينا إن الرجوع يرجّعه للشاشة اللي قبلها.
 * الشاشات كانت بتفتح على الرئيسية وعاملة زي ما هي، بس مفيش أي حاجة على الشاشة تقول
 * إزاي تخرج — فالسهم ده هو المخرج الواضح، والزرار الخلفي بيعمل نفس الحاجة.
 */
open class ChildActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // سهم رجوع بس، **من غير أيقونة**: أيقونة أندرويد الافتراضية (الروبوت) كانت أول حاجة
        // بتظهر في شريط العنوان.
        actionBar?.setDisplayShowHomeEnabled(false)
        actionBar?.setDisplayHomeAsUpEnabled(true)
    }

    override fun setContentView(view: android.view.View?) {
        super.setContentView(view)
        // خط الثيم على كل نص في الشاشة
        view?.let { Fonts.applyAll(it) }
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }
}
