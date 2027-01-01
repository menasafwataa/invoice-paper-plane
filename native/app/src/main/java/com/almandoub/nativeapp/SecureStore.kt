package com.almandoub.nativeapp

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * **تخزين مشفّر على الجهاز بمفتاح من Android Keystore**.
 *
 * المفتاح بيتولّد جوه الـKeystore ومش بيطلع منه أبدًا (مش موجود في ملف ولا في الكود)، فقراءة
 * ملف الـprefs على جهاز مفتوح/روت ما بتدّيش قيمة قابلة للاستخدام. ده اللي بيقفل:
 * - `role=owner` اللي أي مندوب كان يقدر يكتبه في الملف ويشوف الأرباح.
 * - `license_expires=2099` اللي كان بيخلي النسخة مدفوعة للأبد.
 *
 * **ما بيفشلش في إسقاط البرنامج**: لو الـKeystore مش متاح على الجهاز (ندرة)، [available] بترجع
 * `false` والشاشة بتقولها صريح — والقيمة القديمة (الشكل القديم) بتفضل مقروءة زي ما هي، فمفيش
 * عميل بيتقفل عليه.
 */
object SecureStore {

    private const val ALIAS = "almandoub-secure-v1"
    private const val PREFIX = "enc_"
    private const val GCM_TAG_BITS = 128
    private const val IV_BYTES = 12

    @Volatile
    private var keyFailure: Throwable? = null

    /**
     * **عدد نداءات الـKeystore** (`D11`، ١ يناير ٢٠٢٧) — للتشخيص والتست.
     *
     * القاعدة اللي الحارس بيمنعها: مفيش نداء Keystore من الخيط الرئيسي بعد التهيئة الأولى.
     * الاختبار بيعدّ النداءات قبل وبعد ٢٠ فحص صلاحية وبيتأكد إن الفرق صفر.
     */
    @Volatile
    internal var keystoreCalls: Int = 0
        private set

    /** نتيجة [available] بعد أول مرة — بتتحسب مرة واحدة (وقت التهيئة على خيط خلفي). */
    @Volatile
    private var availableCache: Boolean? = null

    /** مفتاح برمجي احتياطي لما الـKeystore مش موجود (بيئات اختبار/أجهزة نادرة). */
    private const val SOFTWARE_KEY = "sw_key_v1"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)

    /**
     * مفتاح برمجي بديل: بيتولّد مرة ويتحفظ في الـprefs.
     *
     * **ده مش حماية زي الـKeystore**: المفتاح جنب البيانات، فاللي بيقرا الملف بيقرا المفتاح.
     * بيمشي بس لما الـKeystore مش موجود أصلًا (بيئات الاختبار، أو جهاز شاذ) — عشان البرنامج
     * ما يقفش. على أي تليفون أندرويد ٨+ الـKeystore موجود، فالمسار ده ما بيشتغلش في الإنتاج.
     */
    private fun softwareKey(ctx: Context): SecretKey {
        val p = prefs(ctx)
        val stored = p.getString(SOFTWARE_KEY, null)
        val bytes = if (stored != null) {
            try { Base64.decode(stored, Base64.NO_WRAP) } catch (e: Throwable) { ByteArray(32) }
        } else {
            ByteArray(32).also {
                java.security.SecureRandom().nextBytes(it)
                p.edit().putString(SOFTWARE_KEY, Base64.encodeToString(it, Base64.NO_WRAP)).apply()
            }
        }
        return javax.crypto.spec.SecretKeySpec(bytes, "AES")
    }

    /**
     * **المفتاح البرمجي لبناء التطوير/الاختبار بس** (`D6`، ١ يناير ٢٠٢٧).
     *
     * قبل كده كان `Build.FINGERPRINT.contains("robolectric")` — يعني **كشف بيئة وقت التشغيل**
     * في كود الإنتاج، وأي نسخة معدّلة تقدر تخليه `true` وتشتغل بالمفتاح البرمجي (المفتاح جنب
     * البيانات) وتعدّل البلوب. دلوقتي الربط بـ`BuildConfig.DEBUG` بس: نسخة الإصدار ما بتستخدمش
     * المسار ده أبدًا، ولو الـKeystore وقع فيها بنرمي الاستثناء والبيانات تفضل بالشكل القديم.
     */
    internal fun softwareKeyAllowed(): Boolean = BuildConfig.DEBUG

    /** مفتاح التشغيل: الـKeystore لو موجود، وإلا البرمجي **في الاختبارات بس**. */
    private fun key(ctx: Context): SecretKey = try {
        keystoreKey()
    } catch (e: Throwable) {
        keyFailure = e
        if (!softwareKeyAllowed()) throw e
        softwareKey(ctx)
    }

    private fun keystoreKey(): SecretKey {
        keystoreCalls += 1
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return gen.generateKey()
    }

    /**
     * هل التخزين محمي فعلاً بالـKeystore (مش بالمفتاح البرمجي)؟
     *
     * **النتيجة بتتكاش**: الجواب ما بيتغيّرش خلال تشغيل البرنامج، والشاشة بتسأل عنه وقت الفتح.
     * التهيئة بتحصل مرة واحدة على خيط خلفي ([AlmandoubApp])، فالسؤال بعد كده ما بيلمسش الـKeystore.
     */
    fun available(ctx: Context): Boolean {
        availableCache?.let { return it }
        val result = try {
            keystoreKey(); true
        } catch (e: Throwable) {
            keyFailure = e
            false
        }
        availableCache = result
        return result
    }

    fun failure(): String? = keyFailure?.message

    /** تشفير نص. بيرجّع base64(iv + ciphertext)، أو `null` لو الـKeystore مش متاح. */
    fun encrypt(ctx: Context, plain: String): String? = try {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(ctx))
        val body = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val iv = cipher.iv
        val all = ByteArray(iv.size + body.size)
        System.arraycopy(iv, 0, all, 0, iv.size)
        System.arraycopy(body, 0, all, iv.size, body.size)
        Base64.encodeToString(all, Base64.NO_WRAP)
    } catch (e: Throwable) {
        keyFailure = e
        null
    }

    fun decrypt(ctx: Context, blob: String): String? = try {
        val all = Base64.decode(blob, Base64.NO_WRAP)
        if (all.size <= IV_BYTES) null else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(ctx), GCMParameterSpec(GCM_TAG_BITS, all, 0, IV_BYTES))
            String(cipher.doFinal(all, IV_BYTES, all.size - IV_BYTES), Charsets.UTF_8)
        }
    } catch (e: Throwable) {
        // مفتاح اتغيّر أو الملف اتعبث فيه يبقى مش بنرمي استثناء في وش المستخدم.
        null
    }

    /** قراءة قيمة مشفّرة (أو `null`). */
    fun get(ctx: Context, key: String): String? {
        val blob = prefs(ctx).getString(PREFIX + key, null) ?: return null
        return decrypt(ctx, blob)
    }

    fun put(ctx: Context, key: String, value: String): Boolean {
        val blob = encrypt(ctx, value) ?: return false
        prefs(ctx).edit().putString(PREFIX + key, blob).apply()
        return true
    }

    /** يمسح قيمة مشفّرة (مثال: كلمة سر النسخة الاحتياطية لما تتغيّر). */
    fun remove(ctx: Context, key: String) {
        prefs(ctx).edit().remove(PREFIX + key).apply()
    }

    fun has(ctx: Context, key: String): Boolean = prefs(ctx).contains(PREFIX + key)

    /**
     * **ترحيل قيمة قديمة (نص عادي) للشكل المشفّر** — نفس القيمة بالحرف، من غير ما يتغيّر أي قرار:
     * الجهاز اللي دوره «مالك» يفضل مالك، والترخيص يفضل زي ما هو.
     */
    fun migrate(ctx: Context, legacyKey: String, newKey: String = legacyKey): String? {
        val legacy = prefs(ctx).getString(legacyKey, null)
        if (legacy.isNullOrBlank()) return get(ctx, newKey)
        if (!has(ctx, newKey)) {
            if (put(ctx, newKey, legacy)) {
                // القديم بيتشال بعد ما الجديد اتكتب فعلاً — من غير فقد.
                prefs(ctx).edit().remove(legacyKey).apply()
            }
        }
        return get(ctx, newKey) ?: legacy
    }
}
