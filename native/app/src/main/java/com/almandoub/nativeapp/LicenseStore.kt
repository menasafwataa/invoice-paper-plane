package com.almandoub.nativeapp

import android.content.Context
import org.json.JSONObject

/**
 * **ترخيص الجهاز**: القراءة والكتابة والتقييم في مكان واحد.
 *
 * - الترخيص بيتخزن **مشفّر** بمفتاح من [SecureStore] (Android Keystore).
 * - كل قراءة بتمر على [Entitlements.evaluate]: توقيع Ed25519 بيتحقق، والبصمة بتتقارن، وآخر يوم
 *   اتشاف بيمنع رجوع الساعة.
 * - **الترحيل من الشكل القديم**: لو مفيش blob مشفّر وملف فيه `activation_code`/`license_expires`
 *   من نسخة قديمة، الكود بيتحقق — لو توقيعه صح بيترقّى للجديد من غير ما نطلب من العميل حاجة،
 *   ولو مش موقّع الحالة بتتقال صريح. **مفيش عميل دافع بيصحى مجاني**.
 * - لو الـKeystore مش متاح على الجهاز، القراءة بترجع الشكل القديم زي ما هو (وبيفضل بيتحقق
 *   بالتوقيع)، والكتابة بترجع `false` عشان الشاشة تقول إن الحماية مش متاحة.
 */
object LicenseStore {

    private const val KEY = "license_v2"

    /**
     * **دالة التحقق — نقطة حقن للاختبار بس.** الإنتاج بيستخدم [License.verify] (الافتراضي)،
     * والاختبارات بتحقن تحقق مزيّف عشان تقيس **البوابة** من غير ما تحتاج مفتاح التوقيع الخاص.
     * الحقن ده ما بيضعّفش الفحص: الافتراضي هو التحقق الحقيقي، ومفيش أي كود في البرنامج بيغيّره.
     */
    @androidx.annotation.VisibleForTesting
    @Volatile
    internal var verifier: LicenseVerify = { code, device, today -> License.verify(code, device, today) }

    /** رجّع التحقق الحقيقي (بعد ما تستخلص اختبار بيحقن تحقق مزيّف). */
    fun resetVerifier() {
        verifier = { code, device, today -> License.verify(code, device, today) }
        invalidate()
    }

    /**
     * **كاش نتيجة اليوم** (١ يناير ٢٠٢٧).
     *
     * `status()` كانت بتتحقق من توقيع Ed25519 **كل مرة**، و`PaidGate.check` بتناديها مع **كل دوسة**
     * على ميزة مدفوعة. التحقق مكتوب بكوتلن على `BigInteger` (مش مكتبة النظام)، فده عشرات
     * المللي في كل ضغطة على الخيط الرئيسي.
     *
     * الكاش مفتاحه: **الكود + بصمة الجهاز + اليوم**. أي تغيير في التلاتة يبقى تحقق جديد.
     * وبيترمي كمان لو `AppIntegrity` رجّع `Mismatch` في أي لحظة (نسخة معاد بناؤها ما تستفيدش
     * من نتيجة محفوظة من قبل).
     */
    private class CachedStatus(val key: String, val entitlement: Entitlement)

    @Volatile
    private var cached: CachedStatus? = null

    /** يرمي الكاش — بيتنادى عند أي تغيير في الترخيص أو لما التوقيع يبان مش أصلية. */
    fun invalidate() {
        cached = null
    }

    /**
     * **آخر يوم شفنا فيه الجهاز** (١ يناير ٢٠٢٧) — محفوظ مشفّر، ومستقل عن الترخيص نفسه.
     *
     * ليه: الترخيص القديم (نص عادي قبل التشفير) مالوش `lastSeenDay`، فرجوع ساعة التليفون كان
     * بيمدّد ترخيص خلص. اليوم بيتحفظ هنا مع أي قراءة، والحساب بيمشي على الأحدث منه ومن ساعة الجهاز.
     */
    private const val SEEN_KEY = "license_seen"

    private fun seenDay(ctx: Context): String = secureGet(ctx, SEEN_KEY) ?: ""

    /** اليوم اللي بنحاسب بيه — للشاشات اللي بتتحقق من كود جديد كمان. */
    fun billableToday(ctx: Context): String = Entitlements.billableDay(today(ctx), seenDay(ctx))

    /** بيسجّل اليوم، وبيتقدّم بس (الساعة ما بترجعش). */
    private fun rememberSeen(ctx: Context, day: String) {
        if (day.length != 10) return
        val current = seenDay(ctx)
        if (current.length == 10 && day <= current) return
        securePut(ctx, SEEN_KEY, day)
    }

    private const val LEGACY_CODE = "activation_code"
    private const val LEGACY_EXPIRES = "license_expires"
    private const val LEGACY_PHONE = "license_phone"
    private const val LEGACY_DEVICE = "license_device"

    /**
     * **الـKeystore بتاع الترخيص بره الـmain thread** (١ يناير ٢٠٢٧).
     *
     * فك تشفير الترخيص وكتابته عمليتين Keystore، و`status()` بتتنادى وقت فتح البرنامج ومع كل
     * دوسة على ميزة مدفوعة. الشغل بيروح خيط واحد مخصص، والـmain thread بيستنى بمهلة قصيرة —
     * ولو المفتاح ما جهش في الوقت، البرنامج بيفتح **بالنسخة العادية** برسالة واضحة بدل ما يعلّق.
     */
    private val keyThread: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newSingleThreadExecutor { r ->
            Thread(r, KEY_THREAD_NAME).apply { isDaemon = true }
        }

    private const val KEY_THREAD_NAME = "almandoub-license-key"

    /** أقصى انتظار لقراءة/كتابة الترخيص. قراءة عادية بتاخد مللي واحد. */
    private const val KEY_TIMEOUT_SECONDS = 3L

    /** آخر قراءة/كتابة عدّت المهلة من غير نتيجة — الرسالة بتتقال للمستخدم. */
    @Volatile
    internal var lastKeystoreTimedOut: Boolean = false

    /** للتست بس: اسم الخيط اللي اشتغل عليه الـKeystore آخر مرة. */
    @androidx.annotation.VisibleForTesting
    @Volatile
    internal var lastKeyThread: String? = null

    private fun <T> awayFromMain(block: () -> T): T? {
        val onMain = try {
            android.os.Looper.myLooper() != null &&
                android.os.Looper.myLooper() == android.os.Looper.getMainLooper()
        } catch (e: Throwable) {
            false
        }
        if (!onMain) {
            return try { block() } catch (e: Throwable) { null }
        }
        val future = keyThread.submit(java.util.concurrent.Callable {
            lastKeyThread = Thread.currentThread().name
            block()
        })
        return try {
            future.get(KEY_TIMEOUT_SECONDS, java.util.concurrent.TimeUnit.SECONDS).also {
                lastKeystoreTimedOut = false
            }
        } catch (e: java.util.concurrent.TimeoutException) {
            future.cancel(true)
            lastKeystoreTimedOut = true
            null
        } catch (e: Throwable) {
            lastKeystoreTimedOut = false
            null
        }
    }

    private fun secureGet(ctx: Context, key: String): String? = awayFromMain { SecureStore.get(ctx, key) }

    private fun securePut(ctx: Context, key: String, value: String): Boolean =
        awayFromMain { SecureStore.put(ctx, key, value) } ?: false

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)

    fun today(ctx: Context): String = cairoDay(java.time.Instant.now().toString())

    /** الترخيص المحفوظ (مشفّر، أو مرحّل من القديم، أو القديم زي ما هو). */
    fun load(ctx: Context): StoredLicense? {
        secureGet(ctx, KEY)?.let { raw ->
            parse(raw)?.let { return it }
        }
        // الشكل القديم: كود + تاريخ + بصمة في نص عادي.
        val p = prefs(ctx)
        val code = p.getString(LEGACY_CODE, "") ?: ""
        val expires = p.getString(LEGACY_EXPIRES, "") ?: ""
        if (code.isBlank() && expires.isBlank()) return null
        val legacy = StoredLicense(
            code = code,
            expires = expires,
            phone = p.getString(LEGACY_PHONE, "") ?: "",
            device = p.getString(LEGACY_DEVICE, "") ?: StoreInfo.deviceFingerprint(ctx),
            lastSeenDay = "",
            legacy = true,
        )
        // محاولة ترحيل: لو الكود موقّع صح، بيتحول للشكل الجديد ويتمسح القديم.
        // **بيوم الحساب مش بساعة التليفون**: كود قديم خلص ما بيترحّلش لو الساعة رجعت لورا.
        val (migrated, _) = Entitlements.migrate(
            legacy,
            billableToday(ctx),
            StoreInfo.deviceFingerprint(ctx),
            verifier,
        )
        if (migrated != null && save(ctx, migrated)) return migrated
        return legacy
    }

    /** حفظ ترخيص موقّع (بعد `License.verify`). */
    fun save(ctx: Context, license: License.License): Boolean = save(
        ctx,
        StoredLicense(
            code = license.code,
            expires = license.expires,
            phone = license.phone,
            device = license.device,
            lastSeenDay = billableToday(ctx),
            legacy = false,
        ),
    )

    fun save(ctx: Context, stored: StoredLicense): Boolean {
        val json = JSONObject().apply {
            put("code", stored.code)
            put("expires", stored.expires)
            put("phone", stored.phone)
            put("device", stored.device)
            put("lastSeen", stored.lastSeenDay)
            // الترخيص المتنقل بس: البصمة اللي الكود اتوقّع عليها. التراخيص العادية بتتكتب زي ما
            // كانت بالحرف، فالشكل المحفوظ على الأجهزة القديمة ما بيتغيّرش.
            if (stored.movedFrom.isNotBlank()) put("movedFrom", stored.movedFrom)
        }.toString()
        invalidate()
        if (!securePut(ctx, KEY, json)) return false
        // القديم بيتشال بعد ما المشفّر اتكتب فعلًا.
        prefs(ctx).edit()
            .remove(LEGACY_CODE).remove(LEGACY_EXPIRES)
            .remove(LEGACY_PHONE).remove(LEGACY_DEVICE)
            .apply()
        return true
    }

    /** الحالة النهاردة — الشاشة والبوابة بيقروا من هنا. */
    fun status(ctx: Context): Entitlement {
        // **نسخة معاد بناؤها ما تستفيدش من كاش قديم**: لو الفحص بيقول مش أصلية، الكاش بيترمي
        // والتحقق بيعيد نفسه. (قرار: الكاش أمانه مش أقل من غير كاش.)
        if (AppIntegrity.state(ctx) is Integrity.Result.Mismatch) invalidate()

        val stored = load(ctx) ?: return Entitlement.Free(
            if (lastKeystoreTimedOut) "مش قادر أقرا الترخيص دلوقتي — اقفل البرنامج وافتحه تاني. بياناتك زي ما هي."
            else "النسخة مش مفعّلة.",
        )
        val today = billableToday(ctx)
        val device = StoreInfo.deviceFingerprint(ctx)
        // **دالة التحقق جزء من المفتاح**: أي حقن تحقق مختلف (اختبارات) يبقى تحقق جديد، مش نتيجة
        // محفوظة من دالة تانية.
        val key = stored.code + "|" + device + "|" + today + "|" + System.identityHashCode(verifier)
        cached?.let { if (it.key == key) return it.entitlement }

        val result = Entitlements.evaluate(stored, today, device, verifier)
        // **علامة آخر يوم بتتقدّم مع أي قراءة** — فالساعة لو رجعت، بنحاسب بأبعد يوم شفناه.
        val next = Entitlements.nextLastSeen(stored, today)
        if (!stored.legacy && next != stored.lastSeenDay) {
            save(ctx, stored.copy(lastSeenDay = next))
        }
        // **حتى الترخيص القديم**: اليوم بيتحفظ مشفّر مع أي قراءة، فالساعة لو رجعت ما بتمدّدش ترخيص خلص.
        rememberSeen(ctx, today)
        cached = CachedStatus(key, result)
        return result
    }

    /** نتيجة نقل ترخيص قديم على الجهاز ده. */
    sealed class MoveOutcome {
        data class Ok(val expires: String) : MoveOutcome()
        data class Bad(val reason: String) : MoveOutcome()
    }

    /**
     * **نقل تفعيل من النسخة القديمة** (قرار مينا، ١ يناير ٢٠٢٧).
     *
     * البرنامج الجديد حزمة تانية ومتوقّع بمفتاح تاني، فبصمة الجهاز اللي الكود القديم اتوقّع عليها
     * بقت مختلفة — والكود القديم عمره ما هيتحقق على بصمة النهاردة. عشان كده العميل بيدخل
     * **الكود + البصمة القديمة** (الاتنين في إعدادات البرنامج القديم)، والتوقيع Ed25519 بيتحقق
     * على القديمة، والترخيص بيتحفظ مربوط بجهاز النهاردة.
     *
     * كل الشغل (التحقق + الـKeystore) على خيط المفتاح، والـmain thread بيستنى بمهلة زي باقي
     * عمليات الترخيص.
     */
    fun move(ctx: Context, rawCode: String, oldFingerprint: String): MoveOutcome {
        val today = today(ctx)
        val current = StoreInfo.deviceFingerprint(ctx)
        val outcome = awayFromMain { doMove(ctx, rawCode, oldFingerprint, current, today) }
        return outcome ?: MoveOutcome.Bad(
            if (lastKeystoreTimedOut) {
                "مش قادر أحفظ الترخيص دلوقتي — اقفل البرنامج وافتحه تاني وجرّب."
            } else {
                "مش قادر أنقل الترخيص على الجهاز ده — التخزين المحمي مش متاح. جرّب تاني."
            },
        )
    }

    private fun doMove(
        ctx: Context,
        rawCode: String,
        oldFingerprint: String,
        currentFingerprint: String,
        today: String,
    ): MoveOutcome {
        if (!License.moveOpen(today)) {
            return MoveOutcome.Bad(
                "فترة نقل التفعيل من النسخة القديمة خلصت في " + Paper.ltr(License.MOVE_UNTIL) +
                    ". محتاج كود جديد للجهاز ده — اطلبه من «اطلب تفعيل».",
            )
        }
        if (rawCode.isBlank()) return MoveOutcome.Bad("اكتب كود التفعيل القديم الأول.")
        val old = License.fingerprintKey(oldFingerprint)
        if (old.length < 6) {
            return MoveOutcome.Bad("اكتب بصمة الجهاز القديم زي ما هي في إعدادات البرنامج القديم (XXXXX-XXXXX).")
        }
        if (old == License.fingerprintKey(currentFingerprint)) {
            return MoveOutcome.Bad("الكود ده للجهاز ده — اكتبه في خانة «كود التفعيل» العادية تحت.")
        }
        // **نفس نقطة التحقق بتاعة المتجر** (الافتراضي هو `License.verify` الحقيقي): الاختبار
        // بيحقن تحققًا مزيّفًا، والإنتاج بيشوف التوقيع الحقيقي.
        return when (val r = verifier(rawCode, oldFingerprint, today)) {
            is License.Result.Ok -> {
                val (stored, reason) = Entitlements.transfer(
                    r.license,
                    currentFingerprint,
                    today,
                    load(ctx),
                )
                if (stored == null) {
                    MoveOutcome.Bad(reason ?: "مش قادر أنقل الترخيص ده.")
                } else if (!save(ctx, stored)) {
                    MoveOutcome.Bad("مش قادر أحفظ الترخيص على الجهاز ده — التخزين المحمي مش متاح.")
                } else {
                    MoveOutcome.Ok(stored.expires)
                }
            }
            is License.Result.Bad -> MoveOutcome.Bad(r.reason)
        }
    }

    fun paid(ctx: Context): Boolean = status(ctx).paid

    /** كود التفعيل المخزّن (للعرض في الإعدادات). */
    fun code(ctx: Context): String = load(ctx)?.code ?: ""

    fun expires(ctx: Context): String = load(ctx)?.expires ?: ""

    private fun parse(raw: String): StoredLicense? = try {
        val o = JSONObject(raw)
        val code = o.optString("code", "")
        if (code.isBlank()) null else StoredLicense(
            code = code,
            expires = o.optString("expires", ""),
            phone = o.optString("phone", ""),
            device = o.optString("device", ""),
            lastSeenDay = o.optString("lastSeen", ""),
            legacy = false,
            movedFrom = o.optString("movedFrom", ""),
        )
    } catch (e: Throwable) {
        null
    }
}
