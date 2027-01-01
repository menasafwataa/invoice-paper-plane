package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Typeface

/**
 * **خط القاهرة من الثيم**: متغيّر واحد (محور الوزن ٢٠٠–١٠٠٠) في `res/font/cairo.ttf`،
 * والوزن بيتحدد لكل توكن بدل ما نشحن خمس ملفات ساكنة.
 *
 * الثيم بيقول «أرقام tabular دايمًا» — `tnum` مش متاح في أندرويد كخاصية نص عادية، فالاعتماد على
 * أن الخط نفسه بأرقام ثابتة العرض، والتثبيت بيتم بعزل الاتجاه في النص (U+2066/U+2069).
 */
object Fonts {

    private var cached: Typeface? = null
    private val byWeight = HashMap<Int, Typeface>()

    /** الخط الأساسي (وزن ٤٠٠). لو المورد مش موجود لأي سبب، بيرجع خط النظام بدل ما يقفل الشاشة. */
    fun base(context: Context): Typeface =
        cached ?: try {
            context.resources.getFont(R.font.cairo).also { cached = it }
        } catch (e: Throwable) {
            Typeface.DEFAULT
        }

    /** نفس الخط بوزن معيّن من محور الوزن (٢٠٠–١٠٠٠). */
    fun weight(context: Context, weight: Int): Typeface {
        val w = weight.coerceIn(200, 1000)
        byWeight[w]?.let { return it }
        val t = try {
            Typeface.create(base(context), w, false)
        } catch (e: Throwable) {
            base(context)
        }
        byWeight[w] = t
        return t
    }

    /**
     * **الخط على كل نص في الشاشة**: أندرويد ما بيورّثش الخط للأبناء، فبندور على الشجرة مرة واحدة
     * بعد بناء الشاشة. الوزن بيتحدد من اللي الشاشة حاطّاه (BOLD يبقى ٨٠٠، غيره ٤٠٠).
     */
    fun applyAll(root: android.view.View) {
        when (root) {
            is android.widget.TextView -> {
                val ctx = root.context
                val bold = root.typeface?.isBold == true
                root.typeface = weight(ctx, if (bold) BOLD else 400)
            }
        }
        if (root is android.view.ViewGroup) {
            for (i in 0 until root.childCount) applyAll(root.getChildAt(i))
        }
    }

    /** الأوزان اللي الثيم بيستخدمها. */
    const val BLACK = 900
    const val BOLD = 800
    const val SEMI = 700
}
