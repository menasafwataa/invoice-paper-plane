package com.almandoub.nativeapp.printing

import android.content.Context

/**
 * **إعدادات الطباعة على الجهاز** — نفس أسلوب `StoreInfo`: SharedPreferences بره قاعدة البيانات،
 * فما بتتمسحش مع تحديث شكل القاعدة، وما بتحتاجش نت ولا سيرفر.
 *
 * من يناير ٢٠٢٧ بقى فيه **بروفايل لكل طابعة** ([PrinterConfig.key]): كل طابعة بلغتها وورقها
 * وإعداداتها، والمفتاح الحالي هو اللي الطباعة بتستخدمه. البروفايل بيتحفظ نص واحد
 * ([PrinterProfileCodec]) عشان يفضل يفتح في أي نسخة.
 *
 * الترقية من النسخة القديمة (إعدادات واحدة بس) بتحصل مرة واحدة: العنوان والورق اللي كانوا محفوظين
 * بيتحوّلوا لبروفايل الطابعة الحالية زي ما هما — يعني طابعة مينا (٨٠ مم) ما بتتغيّرش.
 */
object PrinterStore {

    private const val PREFS = "almandoub-printer"
    private const val KEY_CURRENT = "current"
    private const val PROFILE_PREFIX = "profile:"

    // مفاتيح النسخة القديمة — بتتقري مرة واحدة وقت الترقية وبعدها بتتشال
    private const val OLD_TRANSPORT = "transport"
    private const val OLD_ADDRESS = "address"
    private const val OLD_NAME = "name"
    private const val OLD_WIDTH = "width"
    private const val OLD_COPIES = "copies"
    private const val OLD_LOGO = "logo"
    private const val OLD_ARABIC = "arabic"
    private const val OLD_TEXT_ARABIC = "text_arabic"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** إعدادات الطابعة الحالية (اللي الطباعة بتبعت عليها دلوقتي). */
    fun config(ctx: Context): PrinterConfig {
        val p = prefs(ctx)
        val key = p.getString(KEY_CURRENT, null)
        val text = if (key.isNullOrBlank()) null else p.getString(PROFILE_PREFIX + key, null)
        if (text != null) return PrinterProfileCodec.decode(text)
        return upgrade(ctx)
    }

    /**
     * ترقية مرة واحدة من الإعدادات القديمة: لو كان فيه طابعة متظبطة، بتتحول لبروفايل بنفس
     * الإعدادات (بـ٨٠ مم زي ما كانت). لو مفيش، بنبدأ ببروفايل طابعة جديدة (ESC/POS · ٥٨ مم).
     */
    private fun upgrade(ctx: Context): PrinterConfig {
        val p = prefs(ctx)
        val address = p.getString(OLD_ADDRESS, "") ?: ""
        if (address.isBlank()) return PrinterConfig.forNewPrinter()
        val old = PrinterConfig(
            transport = enumOr(p.getString(OLD_TRANSPORT, null), Transport.BLUETOOTH),
            address = address,
            name = p.getString(OLD_NAME, "") ?: "",
            width = enumOr(p.getString(OLD_WIDTH, null), PaperWidth.MM80),
            copies = p.getInt(OLD_COPIES, 1),
            logo = p.getBoolean(OLD_LOGO, true),
            arabic = enumOr(p.getString(OLD_ARABIC, null), ArabicMode.BITMAP),
            textArabic = p.getBoolean(OLD_TEXT_ARABIC, false),
        )
        save(ctx, old)
        p.edit()
            .remove(OLD_TRANSPORT).remove(OLD_ADDRESS).remove(OLD_NAME).remove(OLD_WIDTH)
            .remove(OLD_COPIES).remove(OLD_LOGO).remove(OLD_ARABIC).remove(OLD_TEXT_ARABIC)
            .apply()
        return old
    }

    /** بيحفظ البروفايل ويخليه الطابعة الحالية. */
    fun save(ctx: Context, config: PrinterConfig) {
        prefs(ctx).edit()
            .putString(KEY_CURRENT, config.key)
            .putString(PROFILE_PREFIX + config.key, PrinterProfileCodec.encode(config))
            .apply()
    }

    fun update(ctx: Context, change: (PrinterConfig) -> PrinterConfig) {
        save(ctx, change(config(ctx)))
    }

    /** كل البروفايلات المحفوظة — للعرض في الشاشة (المندوب اللي عنده أكتر من طابعة). */
    fun profiles(ctx: Context): List<PrinterConfig> {
        val p = prefs(ctx)
        return p.all.keys
            .filter { it.startsWith(PROFILE_PREFIX) }
            .mapNotNull { p.getString(it, null) }
            .map { PrinterProfileCodec.decode(it) }
            .filter { it.address.isNotBlank() }
    }

    /** فيه طابعة متظبطة؟ لو لأ، شاشة الطباعة هي اللي تفتح بدل ما الإيصال يضيع. */
    fun configured(ctx: Context): Boolean = config(ctx).address.isNotBlank()

    private inline fun <reified T : Enum<T>> enumOr(value: String?, fallback: T): T =
        try {
            if (value.isNullOrBlank()) fallback else enumValueOf<T>(value)
        } catch (e: Throwable) {
            fallback
        }
}
