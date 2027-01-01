package com.almandoub.nativeapp.backup

import java.util.Base64
import org.json.JSONObject

/** Account-level app preferences that belong in a manual backup, excluding device entitlement state. */
object BackupAppSettings {
    const val MAX_LOGO_BYTES = 5 * 1024 * 1024

    data class Snapshot(
        val storeName: String,
        val storePhone: String,
        val paperTemplate: String?,
        val storeAddress: String,
        val printerPreferences: JSONObject,
        val logoBytes: ByteArray?,
    )

    fun encode(snapshot: Snapshot): JSONObject {
        val logo = snapshot.logoBytes
        require(logo == null || logo.size <= MAX_LOGO_BYTES) { "اللوجو أكبر من ٥ ميجا" }
        val printerCopy = JSONObject()
        for (key in snapshot.printerPreferences.keys().asSequence().toList().sorted()) {
            printerCopy.put(key, snapshot.printerPreferences.opt(key) ?: JSONObject.NULL)
        }
        val paper = JSONObject()
            .put("template", snapshot.paperTemplate ?: JSONObject.NULL)
            .put("address", snapshot.storeAddress)
        if (logo != null) paper.put("logo_base64", Base64.getEncoder().encodeToString(logo))
        return JSONObject()
            .put("store_name", snapshot.storeName)
            .put("store_phone", snapshot.storePhone)
            .put("paper", paper)
            .put("printer", printerCopy)
    }

    fun decode(value: JSONObject): Snapshot {
        val paper = value.optJSONObject("paper") ?: JSONObject()
        val rawLogo = paper.optString("logo_base64", "").takeIf { it.isNotEmpty() }
        val logo = rawLogo?.let { Base64.getDecoder().decode(it) }
        require(logo == null || logo.size <= MAX_LOGO_BYTES) { "اللوجو في النسخة أكبر من ٥ ميجا" }
        val printer = value.optJSONObject("printer") ?: JSONObject()
        return Snapshot(
            storeName = value.optString("store_name", ""),
            storePhone = value.optString("store_phone", ""),
            paperTemplate = paper.optString("template", "").takeIf { it.isNotEmpty() },
            storeAddress = paper.optString("address", ""),
            printerPreferences = printer,
            logoBytes = logo,
        )
    }
}
