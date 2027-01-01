package com.almandoub.nativeapp.printing

/**
 * **طابعة مدمجة في جهاز الهاند هيل** — Sunmi وiMin، أشهر اتنين في السوق المصري.
 *
 * الجهاز بيتعرف من اسم الشركة/الماركة/الموديل اللي أندرويد بيرجّعه ([android.os.Build])، والكشف
 * هنا منطق خالص (نص ← ماركة) عشان يتست بدون جهاز.
 *
 * **حدود واضحة**: الطابعة المدمجة في الأجهزة دي مالهاش مقبس ولا بلوتوث — بتتكلم مع تطبيق الجهاز
 * عن طريق **خدمة AIDL من SDK الشركة** (`woyou.aidlservice.jiuiv5` عند Sunmi، `com.imin.printerlib`
 * عند iMin). من غير ملفات الـSDK دي مفيش طريقة آمنة نبعت بيها بايتات: أرقام العمليات (transaction
 * codes) جوه الـAIDL مش مواصفة عامة، والتخمين فيها ممكن يبعت بيانات لخدمة تانية على الجهاز.
 *
 * فالدور هنا: **الكشف** + إن الشاشة تقول للمندوب الجهاز ده فيه طابعة مدمجة، والطباعة تفضل على
 * المسارات المضمونة (بلوتوث · شبكة · USB) لحد ما الـSDK يتضاف — وده قرار مينا.
 */
object BuiltInPrinter {

    enum class Vendor(val label: String) {
        SUNMI("Sunmi"),
        IMIN("iMin"),
        NONE(""),
    }

    /**
     * الماركة من أي أسماء الجهاز. المقارنة على حروف صغيرة وبتحتوي، لأن الأجهزة بتكتبها بأشكال
     * مختلفة: `Sunmi` · `SUNMI` · `iMin` · `IMIN` · `iMin_Technologies`.
     */
    fun vendorOf(vararg names: String?): Vendor {
        for (raw in names) {
            val n = (raw ?: "").lowercase()
            if (n.isBlank()) continue
            if (n.contains("sunmi")) return Vendor.SUNMI
            if (n.contains("imin")) return Vendor.IMIN
        }
        return Vendor.NONE
    }

    data class Status(
        val vendor: Vendor,
        /** فيه طابعة مدمجة في الجهاز ده؟ */
        val builtIn: Boolean,
        /** نقدر نبعت لها أوامر ESC/POS من البرنامج دلوقتي؟ (محتاج SDK الشركة) */
        val directEscPos: Boolean,
        val note: String,
    )

    fun status(vararg names: String?): Status {
        val v = vendorOf(*names)
        return when (v) {
            Vendor.NONE -> Status(Vendor.NONE, false, false, "")
            Vendor.SUNMI, Vendor.IMIN -> Status(
                vendor = v,
                builtIn = true,
                directEscPos = false,
                note = "الجهاز ده فيه طابعة مدمجة " + v.label +
                    ". البرنامج بيطبع دلوقتي على البلوتوث/الشبكة/USB. الطباعة المباشرة ESC/POS على " +
                    "الطابعة المدمجة محتاجة SDK الشركة — لسه مش مضافة.",
            )
        }
    }
}
