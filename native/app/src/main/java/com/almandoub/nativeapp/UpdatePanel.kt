package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Typeface
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.almandoub.nativeapp.update.Installer
import com.almandoub.nativeapp.update.Updater

/**
 * **كارت «التحديثات» في الإعدادات**: النسخة اللي على الجهاز مكتوبة على الشاشة دايمًا،
 * وجنبها زرار واحد بيعمل كل حاجة — تحقق، تنزيل، تثبيت.
 *
 * الكارت ده هو الشاشة الوحيدة اللي بتفتح نت، وبس لما المستخدم يدوس. أول ما الشاشة تفتح
 * بيقرا حالة محفوظة على الجهاز (تنزيل شغّال أو ملف جاهز) — مفيش أي طلب شبكة لوحده.
 */
object UpdatePanel {

    fun card(activity: Activity): View = Panel(activity).build()

    private class Panel(private val activity: Activity) : Updater.Listener {

        private val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = Tokens.plate(activity, Tokens.cream1, Tokens.border)
            setPadding(20, 12, 20, 22)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins(0, 10, 0, 6) }
        }

        private val status = TextView(activity).apply {
            textSize = Tokens.body
            setTextColor(Tokens.textSecondary)
            setPadding(0, 6, 0, 6)
        }

        private val buttons = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }

        private val notes = TextView(activity).apply {
            textSize = Tokens.small
            setTextColor(Tokens.textMuted)
            setPadding(0, 8, 0, 4)
            visibility = View.GONE
        }

        fun build(): View {
            box.addView(TextView(activity).apply {
                text = "التحديثات"
                textSize = Tokens.title
                setTypeface(typeface, Typeface.BOLD)
                setPadding(0, 18, 0, 8)
            })

            // **النسخة على الشاشة من غير أي نت**: اللي على الجهاز دلوقتي بالظبط.
            val current = Updater.currentVersion(activity)
            box.addView(TextView(activity).apply {
                text = "الإصدار: " + Tokens.ltr(current.versionName + " (" + current.versionCode + ")")
                textSize = Tokens.body
                setTextColor(Tokens.textPrimary)
                setPadding(0, 5, 0, 5)
            })

            box.addView(status)
            box.addView(buttons)
            box.addView(notes)

            box.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) = Updater.attach(activity, this@Panel)
                override fun onViewDetachedFromWindow(v: View) = Updater.detach(this@Panel)
            })

            onState(Updater.State.Idle)
            return box
        }

        override fun onState(state: Updater.State) {
            buttons.removeAllViews()
            notes.visibility = View.GONE
            when (state) {
                is Updater.State.Idle -> {
                    status.text = "البرنامج شغال من غير نت. التحقق من التحديث بيحصل بس لما تدوس الزرار."
                    status.setTextColor(Tokens.textSecondary)
                    buttons.addView(action("تحقق من التحديث") { Updater.check(activity) })
                }

                is Updater.State.Checking -> {
                    status.text = "بيتحقق…"
                    status.setTextColor(Tokens.textSecondary)
                }

                is Updater.State.UpToDate -> {
                    status.text = "إنت على آخر نسخة (" + Tokens.ltr(state.current) + ")."
                    status.setTextColor(Tokens.positive)
                    buttons.addView(action("تحقق تاني") { Updater.check(activity) })
                }

                is Updater.State.Available -> {
                    status.text = "في نسخة جديدة: " + Tokens.ltr(state.offer.label()) + "."
                    status.setTextColor(Tokens.textPrimary)
                    buttons.addView(action("تنزيل وتحديث", primary = true) {
                        Updater.downloadAndInstall(activity, state.offer)
                    })
                    showNotes(state.offer.notes)
                }

                is Updater.State.Downloading -> {
                    status.text = if (state.percent >= 0) "بينزل… " + state.percent + "%" else "بينزل…"
                    status.setTextColor(Tokens.textPrimary)
                    notes.visibility = View.VISIBLE
                    notes.text = "التنزيل بيكمّل في الخلفية لو قفلت الشاشة أو خرجت من البرنامج."
                }

                is Updater.State.Verifying -> {
                    status.text = "بيتأكد من الملف…"
                    status.setTextColor(Tokens.textSecondary)
                }

                is Updater.State.NeedsPermission -> {
                    status.text = "محتاج تسمح للبرنامج إنه يثبّت التحديث: الإعدادات ثم تثبيت تطبيقات غير معروفة ثم المندوب ثم اسمح."
                    status.setTextColor(Tokens.warningDark)
                    buttons.addView(action("افتح الإعدادات") { Installer.openPermissionSettings(activity) })
                    val offer = state.offer
                    if (offer != null) {
                        buttons.addView(action("سمحت — كمّل") { Updater.downloadAndInstall(activity, offer) })
                    }
                }

                is Updater.State.Ready -> {
                    status.text = "التحديث نزل واتفحص — جاهز للتثبيت."
                    status.setTextColor(Tokens.positive)
                    buttons.addView(action("ثبّت التحديث", primary = true) { Updater.installPending(activity) })
                    showNotes(state.offer?.notes)
                }

                is Updater.State.Installing -> {
                    status.text = "شاشة التثبيت هتفتح — دوس «تحديث»."
                    status.setTextColor(Tokens.textPrimary)
                }

                is Updater.State.Failed -> {
                    status.text = state.message
                    status.setTextColor(Tokens.negativeDark)
                    buttons.addView(action("جرّب تاني") { Updater.check(activity) })
                }
            }
            Fonts.applyAll(box)
        }

        private fun showNotes(text: String?) {
            val t = text?.trim().orEmpty()
            if (t.isEmpty()) return
            notes.visibility = View.VISIBLE
            notes.text = t
        }

        private fun action(text: String, primary: Boolean = false, onClick: () -> Unit): Button {
            val b = Tokens.action(activity, text, primary)
            b.setOnClickListener { onClick() }
            return b
        }
    }
}
