package com.almandoub.nativeapp

/**
 * **بناء فهرس بحث الأصناف في الخلفية** (ob-108).
 *
 * قبل كده `itemMatch` كانت بتتنادى **جوه البحث نفسه**، فبناء الفهرس (٨–٢٠ ثانية على تليفون
 * بكتالوج كبير) كان بيحصل مع أول حرف يكتبه المستخدم — الشاشة تقف من غير أي كلام، وده بالظبط
 * اللي مينا وصفه بالتجميد.
 *
 * هنا: البناء بيبدأ بعد الاستيراد/الاستعادة أو أول ما التطبيق يفتح (لو الفهرس قديم)، على خيط
 * خلفي، والشاشة بتقرا [preparing] و[total] عشان تقول «بجهّز البحث…».
 * **`ensureItemIndex` فضلت في `itemMatch` كشبكة أمان** لو حصل البحث قبل ما البناء يخلص.
 */
object ItemIndexWarmer {

    @Volatile
    private var running = false

    /** الفهرس بيتبني دلوقتي؟ (الشاشة بتعرض «بجهّز البحث…») */
    @Volatile
    var preparing: Boolean = false
        private set

    /** عدد الأصناف اللي بيتفهرسوا — بيتقرا للعرض بس. */
    @Volatile
    var total: Int = 0
        private set

    /** بيبني الفهرس لو محتاج، على خيط خلفي. آمن يتنادى كذا مرة. */
    fun warmAsync(db: BackupStore) {
        if (running) return
        val pending = try {
            db.itemIndexPending()
        } catch (e: Throwable) {
            false
        }
        if (!pending) return
        running = true
        preparing = true
        Thread({
            try {
                total = db.countItems()
                db.ensureItemIndex()
            } catch (e: Throwable) {
                // **مش صامت**: الفشل بيتسجل، والبحث بيرجع لـLIKE (شبكة الأمان في `itemMatch`).
                android.util.Log.w("AlMandoub", "بناء فهرس البحث فشل", e)
            } finally {
                preparing = false
                running = false
            }
        }, "almandoub-item-index").start()
    }
}
