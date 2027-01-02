package com.almandoub.nativeapp

import android.Manifest
import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Calendar

/**
 * **رسائل واتساب مجدولة**: تكتب الرسالة لطرف وتحدد ميعادها، والبرنامج ينبّهك في الوقت.
 * الدوسة على الرسالة بتفتح واتساب بالنص مكتوب — الإرسال نفسه بدوسة من المستخدم،
 * لأن أندرويد ما بيسمحش لتطبيق يبعت واتساب لوحده.
 */
class MessagesActivity : ChildActivity() {

    companion object {
        /** طلب إذن الإشعارات على أندرويد ١٣+. */
        private const val REQ_NOTIFICATIONS = 4410
    }

    private val db get() = AndroidDb.get(this)

    /** البوابة: الرسائل المجدولة مدفوعة. الشاشة ما بتفتحش أصلًا لغير المفعّل. */
    private var allowed = false

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور**: الشاشة دي للي معاه المفتاح بس.
        if (StoreInfo.blocked(this, "messages", "الرسائل")) return
        // **القفل بيقول سببه**: نفس عيب «الفريق» — القفل الساكت.
        allowed = PaidGate.check(this, PaidFeature.REMINDERS) { finish() }
        if (!allowed) {
            return
        }
        askNotificationPermissionOnce()
        build()
    }

    override fun onResume() {
        super.onResume()
        if (allowed) build()
    }

    /**
     * **إذن الإشعارات (أندرويد ١٣+)**: من غيره التنبيه مش بيظهر خالص. بنسأل مرة واحدة أول ما
     * الشاشة تفتح، ولو المستخدم رفض بنحترم الرفض وما بنزنّقش تاني.
     */
    private fun askNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val prefs = getSharedPreferences("almandoub-native-prefs", MODE_PRIVATE)
        val granted = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (granted || prefs.getBoolean("notif_permission_asked", false)) return
        prefs.edit().putBoolean("notif_permission_asked", true).apply()
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFICATIONS)
    }

    /**
     * **بعد الرد على طلب الإذن**: لو اتقبل، أي رسالة ميعادها عدّى وقت ما الإشعار كان مقفول
     * بتتنبّه دلوقتي، والشاشة بتتحدّث عشان سطر «الإشعارات مقفولة» يشيل.
     */
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_NOTIFICATIONS) return
        if (MessageScheduler.canNotify(this)) {
            val due = try {
                db.dueMessages()
            } catch (e: Throwable) {
                emptyList()
            }
            MessageScheduler.notifyDue(this, due.size)
        }
        if (allowed) build()
    }

    /** إعدادات إشعارات البرنامج نفسه، من غير ما يدور في إعدادات الموبايل كلها. */
    private fun openNotificationSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName),
            )
        } catch (e: Throwable) {
            try {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            } catch (e2: Throwable) {
                Tokens.dialog(this)
                    .setMessage("مش قادر أفتح الإعدادات. افتحها من إعدادات الموبايل، بعدين التطبيقات.")
                    .setPositiveButton("تمام", null)
                    .show()
            }
        }
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        col.addView(Tokens.numberView(this, "رسائل واتساب مجدولة", Tokens.title).apply { setPadding(0, 0, 0, 8) })
        col.addView(Tokens.captionView(this, "البرنامج ينبّهك في الميعاد، وتدوس فتفتح واتساب بالنص مكتوب.").apply {
            setPadding(0, 0, 0, 14)
        })
        col.addView(Tokens.action(this, "رسالة جديدة", primary = true).apply { setOnClickListener { pickParty() } })

        val messages = try {
            db.allMessages()
        } catch (e: Throwable) {
            col.addView(Tokens.captionView(this, "مش قادر يقرا الرسائل: ${e.message}"))
            setContentView(scroll)
            return
        }
        if (messages.isEmpty()) {
            col.addView(Tokens.captionView(this, "مفيش رسائل مجدولة لسه.").apply { setPadding(0, 16, 0, 0) })
        }
        // **الإشعار مقفول**: الرسالة بتتحفظ وبتظهر هنا، بس مش هتوصلك برّه. بنقولها بوضوح مرة
        // واحدة على الشاشة، ومعاها مخرج مباشر لإعدادات الإشعارات.
        if (!MessageScheduler.canNotify(this) && messages.any { it.isPending }) {
            col.addView(
                Tokens.captionView(
                    this,
                    "الإشعارات مقفولة للبرنامج: الرسائل المجدولة مش هتوصلك. الرسالة بتتحفظ وبتظهر هنا بس.",
                ).apply { setPadding(0, 10, 0, 6) },
            )
            col.addView(Tokens.action(this, "افتح إعدادات الإشعارات").apply {
                setOnClickListener { openNotificationSettings() }
            })
        }
        for (m in messages) {
            val card = Tokens.card(this)
            card.addView(Tokens.numberView(this, m.partyName.ifBlank { "من غير اسم" }, Tokens.numberSmall))
            // **الرقم ظاهر**: الرسالة بتروح على رقم مش على اسم، فلازم يتأكد إنه بيبعت للي قصده.
            card.addView(Tokens.captionView(this, if (m.phone.isBlank()) "مفيش رقم متسجل" else "\u2066" + PhoneNumbers.normalize(m.phone) + "\u2069"))
            card.addView(statusChip(m))
            card.addView(Tokens.captionView(this, stamp(m.dueMs)))
            card.addView(Tokens.captionView(this, m.body))
            if (m.isPending && m.phone.isNotBlank()) {
                card.addView(Tokens.action(this, "افتح واتساب وابعت", primary = true).apply {
                    setOnClickListener { openWhatsApp(m) }
                })
            } else if (m.isPending) {
                card.addView(Tokens.action(this, "مفيش رقم — اكتبه في الطرف الأول").apply { isEnabled = false })
            }
            if (m.isPending) {
                card.addView(Tokens.action(this, "الغي الرسالة").apply {
                    setOnClickListener {
                        db.cancelMessage(m.id)
                        MessageScheduler.reschedule(this@MessagesActivity)
                        build()
                    }
                })
            }
            col.addView(card)
        }
        setContentView(scroll)
        MessageScheduler.ensureChannel(this)
    }

    private fun statusLabel(status: String): String = when (status) {
        "pending" -> "مستنية"
        // **مش «اتبعتت»**: إحنا عارفين إن واتساب اتفتح بالنص، مش إنه اتبعت.
        "opened" -> "اتفتحت في واتساب"
        "canceled" -> "ملغية"
        else -> status
    }

    /** الحالة بلونها: أهم حاجة على الكارت بعد الاسم، وبتتقرا من بعيد. */
    private fun statusChip(m: BackupStore.ScheduledMessage): TextView {
        val color = when (m.status) {
            "pending" -> Tokens.accentDark
            "opened" -> Tokens.positive
            else -> Tokens.textMuted
        }
        return TextView(this).apply {
            text = statusLabel(m.status)
            textSize = Tokens.body
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(color)
            setPadding(0, 6, 0, 2)
        }
    }

    /** **تاريخ مقروء**: «٣١ ديسمبر ١٢:٢١ م» — يوم وشهر بالاسم وساعة بص/م، مش تاريخ نظام. */
    private fun stamp(ms: Long): String {
        val zoned = java.time.Instant.ofEpochMilli(ms).atZone(BackupStore.CAIRO)
        val months = listOf(
            "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
            "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
        )
        val hour24 = zoned.hour
        val suffix = if (hour24 < 12) "ص" else "م"
        val hour12 = when {
            hour24 == 0 -> 12
            hour24 > 12 -> hour24 - 12
            else -> hour24
        }
        val time = String.format(java.util.Locale.US, "%d:%02d", hour12, zoned.minute)
        return "\u2066" + zoned.dayOfMonth + "\u2069 " + months[zoned.monthValue - 1] + " \u2066" + time + "\u2069 " + suffix
    }

    private fun openWhatsApp(m: BackupStore.ScheduledMessage) {
        val link = WhatsApp.link(m.phone, m.body)
        if (link == null) {
            Tokens.dialog(this).setMessage("الرسالة دي ملهاش رقم.").setPositiveButton("تمام", null).show()
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)))
            db.markMessageOpened(m.id)
            MessageScheduler.reschedule(this)
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("واتساب مش متسطّب على الجهاز.").setPositiveButton("تمام", null).show()
        }
    }

    /** اختيار الطرف: بحث بالاسم، والرصيد جنبه عشان النص يتكتب صح. */
    private fun pickParty() {
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        val dialog = Tokens.dialog(this).setTitle("رسالة لمين؟").setView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(input)
                addView(scroll)
            },
        ).setNegativeButton("إلغاء", null).create()

        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.partiesPage(0, 20, "customer", q)) {
                list.addView(Tokens.action(this, p.name + " — " + money(p.balance)).apply {
                    setOnClickListener {
                        dialog.dismiss()
                        compose(p.id, p.name, p.balance)
                    }
                })
            }
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fill(null)
        dialog.show()
    }

    private fun compose(partyId: String, partyName: String, balance: Double) {
        val phone = db.partyPhone(partyId) ?: ""
        val body = Tokens.field(this).apply {
            setText(WhatsApp.reminderText(partyName, balance, StoreInfo.name(this@MessagesActivity)))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 4
        }
        val phoneInput = Tokens.field(this).apply {
            setText(PhoneNumbers.normalize(phone))
            hint = "رقم الواتساب"
            inputType = InputType.TYPE_CLASS_PHONE
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 8, 24, 8)
            addView(phoneInput)
            addView(body)
        }
        Tokens.dialog(this)
            .setTitle(partyName)
            .setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("اختار الميعاد") { _, _ ->
                val number = PhoneNumbers.normalize(phoneInput.text.toString())
                val text = body.text.toString().trim()
                if (number.isEmpty() || text.isEmpty()) {
                    Tokens.dialog(this).setMessage("محتاج رقم ونص.").setPositiveButton("تمام", null).show()
                    return@setPositiveButton
                }
                pickDateTime { ms ->
                    db.scheduleMessage(partyId, number, text, ms)
                    MessageScheduler.reschedule(this)
                    build()
                }
            }
            .show()
    }

    private fun pickDateTime(onPicked: (Long) -> Unit) {
        val cal = Calendar.getInstance()
        DatePickerDialog(Tokens.dialogContext(this), { _, y, m, d ->
            cal.set(Calendar.YEAR, y)
            cal.set(Calendar.MONTH, m)
            cal.set(Calendar.DAY_OF_MONTH, d)
            TimePickerDialog(Tokens.dialogContext(this), { _, h, min ->
                cal.set(Calendar.HOUR_OF_DAY, h)
                cal.set(Calendar.MINUTE, min)
                cal.set(Calendar.SECOND, 0)
                cal.set(Calendar.MILLISECOND, 0)
                onPicked(cal.timeInMillis)
            }, cal.get(Calendar.HOUR_OF_DAY), cal.get(Calendar.MINUTE), false).show()
        }, cal.get(Calendar.YEAR), cal.get(Calendar.MONTH), cal.get(Calendar.DAY_OF_MONTH)).show()
    }

    private fun money(v: Double): String = Tokens.moneyLtr(v)
}
