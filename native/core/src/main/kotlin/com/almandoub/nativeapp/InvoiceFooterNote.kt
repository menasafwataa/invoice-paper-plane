package com.almandoub.nativeapp

/** A setting is copied into a new invoice; later setting changes never rewrite saved documents. */
object InvoiceFooterNote {
    const val SETTING_KEY = "invoice_footer_note"

    fun normalize(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        val lines = raw.replace("\r\n", "\n").replace('\r', '\n').split('\n').take(2)
        return lines.joinToString("\n").trim()
    }

    fun initialForNewInvoice(fixedSetting: String?): String = normalize(fixedSetting)
}
