package com.almandoub.nativeapp

import org.junit.Assume
import java.io.File

/**
 * **ملفات بيانات مينا الحقيقية** — التستات اللي بتشتغل على ملفه الحقيقي (نسخة احتياطية أو قاعدة
 * حفظ الفواتير) ما تنفعش تشتغل من غير الملف. بدل ما تفشل كل مرة بصوت عالي وتخبّي الأعطال
 * الحقيقية، بتتخطى بسبب مكتوب — وبتشتغل تاني أول ما الملف يتحط في مكانه.
 */
object RealData {

    fun require(path: String): File {
        val f = File(path)
        Assume.assumeTrue("ملف بيانات مينا مش موجود على الجهاز ده: $path", f.exists())
        return f
    }
}
