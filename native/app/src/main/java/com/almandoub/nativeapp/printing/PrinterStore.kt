package com.almandoub.nativeapp.printing

import android.content.Context

/**
 * **إعدادات الطباعة على الجهاز** — نفس أسلوب `StoreInfo`: SharedPreferences بره قاعدة البيانات،
 * فما بتتمسحش مع تحديث شكل القاعدة، وما بتحتاجش نت ولا سيرفر.
 */
object PrinterStore {

    private const val PREFS = "almandoub-printer"
    private const val KEY_TRANSPORT = "transport"
    private const val KEY_ADDRESS = "address"
    private const val KEY_NAME = "name"
    private const val KEY_WIDTH = "width"
    private const val KEY_COPIES = "copies"
    private const val KEY_LOGO = "logo"
    private const val KEY_ARABIC = "arabic"
    private const val KEY_TEXT_ARABIC = "text_arabic"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun config(ctx: Context): PrinterConfig {
        val p = prefs(ctx)
        return PrinterConfig(
            transport = enumOr(p.getString(KEY_TRANSPORT, null), Transport.BLUETOOTH),
            address = p.getString(KEY_ADDRESS, "") ?: "",
            name = p.getString(KEY_NAME, "") ?: "",
            width = enumOr(p.getString(KEY_WIDTH, null), PaperWidth.MM80),
            copies = p.getInt(KEY_COPIES, 1),
            logo = p.getBoolean(KEY_LOGO, true),
            arabic = enumOr(p.getString(KEY_ARABIC, null), ArabicMode.BITMAP),
            textArabic = p.getBoolean(KEY_TEXT_ARABIC, false),
        )
    }

    fun save(ctx: Context, config: PrinterConfig) {
        prefs(ctx).edit()
            .putString(KEY_TRANSPORT, config.transport.name)
            .putString(KEY_ADDRESS, config.address)
            .putString(KEY_NAME, config.name)
            .putString(KEY_WIDTH, config.width.name)
            .putInt(KEY_COPIES, config.copiesSafe)
            .putBoolean(KEY_LOGO, config.logo)
            .putString(KEY_ARABIC, config.arabic.name)
            .putBoolean(KEY_TEXT_ARABIC, config.textArabic)
            .apply()
    }

    fun update(ctx: Context, change: (PrinterConfig) -> PrinterConfig) {
        save(ctx, change(config(ctx)))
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
