package com.almandoub.nativeapp.printing

/**
 * **مقاس اللوجو على الورق**: بيتقصّر على عرض الورقة وارتفاع أقصى، والنسبة بين العرض والارتفاع
 * بتفضل زي ما هي (مش بيتطوّل ولا بيتعصر).
 *
 * الحساب هنا في الـcore عشان الاختبارات تتأكد منه من غير تليفون.
 */
object LogoFit {

    data class Box(val width: Int, val height: Int)

    fun size(logoWidth: Int, logoHeight: Int, paperDots: Int, maxHeight: Int): Box {
        if (logoWidth <= 0 || logoHeight <= 0 || paperDots <= 0 || maxHeight <= 0) return Box(0, 0)
        val scale = minOf(paperDots.toDouble() / logoWidth, maxHeight.toDouble() / logoHeight)
        val w = Math.round(logoWidth * scale).toInt().coerceIn(1, paperDots)
        val h = Math.round(logoHeight * scale).toInt().coerceIn(1, maxHeight)
        return Box(w, h)
    }
}
