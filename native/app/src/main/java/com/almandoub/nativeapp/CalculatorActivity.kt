package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.view.ViewGroup
import android.widget.Toast

/** Offline calculator; its full input state is saved locally after every key press. */
class CalculatorActivity : ChildActivity() {

    private lateinit var calculator: Calculator
    private lateinit var output: TextView
    private lateinit var prefs: android.content.SharedPreferences
    private var targetViewId: Int = View.NO_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        targetViewId = intent.getIntExtra(EXTRA_TARGET_VIEW_ID, View.NO_ID)
        calculator = when {
            savedInstanceState?.getString(STATE_KEY) != null -> Calculator.decode(savedInstanceState.getString(STATE_KEY))
            targetViewId != View.NO_ID && intent.hasExtra(EXTRA_INITIAL_VALUE) ->
                Calculator.fresh(intent.getStringExtra(EXTRA_INITIAL_VALUE).orEmpty())
            else -> Calculator.decode(prefs.getString(STATE_KEY, null))
        }
        persist()
        build()
        render()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString(STATE_KEY, calculator.encode())
        super.onSaveInstanceState(outState)
    }

    private fun build() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        output = TextView(this).apply {
            textSize = 36f
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
            textDirection = View.TEXT_DIRECTION_LTR
            setTextColor(Tokens.textPrimary)
            background = Tokens.plate(this@CalculatorActivity, Tokens.surface, Tokens.border)
            setPadding(dp(14), dp(18), dp(14), dp(18))
            minLines = 2
            maxLines = 2
        }
        root.addView(output, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f).apply {
            setMargins(0, 0, 0, dp(14))
        })
        val keys = listOf(
            listOf("مسح", "حذف", "%", "/"),
            listOf("7", "8", "9", "*"),
            listOf("4", "5", "6", "-"),
            listOf("1", "2", "3", "+"),
            listOf("+/-", "0", ".", "="),
        )
        for (line in keys) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            for (key in line) {
                row.addView(Tokens.action(this, key).apply {
                    textSize = if (key.any { it.isDigit() }) 22f else 18f
                    setOnClickListener { press(key) }
                }, LinearLayout.LayoutParams(0, dp(58), 1f).apply {
                    setMargins(dp(3), dp(3), dp(3), dp(3))
                })
            }
            root.addView(row)
        }
        root.addView(Tokens.action(this, "استخدم", primary = true).apply {
            setOnClickListener { useValue() }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(8)
        })
        setContentView(root)
    }

    private fun press(key: String) {
        when (key) {
            "مسح" -> calculator.clear()
            "حذف" -> calculator.backspace()
            "%" -> calculator.percent()
            "+/-" -> calculator.toggleSign()
            "." -> calculator.decimalPoint()
            "=" -> calculator.equals()
            "+" -> calculator.operation(Calculator.Operator.ADD)
            "-" -> calculator.operation(Calculator.Operator.SUBTRACT)
            "*" -> calculator.operation(Calculator.Operator.MULTIPLY)
            "/" -> calculator.operation(Calculator.Operator.DIVIDE)
            else -> key.toIntOrNull()?.let(calculator::digit)
        }
        persistAndRender()
    }

    private fun useValue() {
        val value = calculator.valueForUse()
        if (value == null) {
            Toast.makeText(this, calculator.errorMessage ?: "اكتب رقم صحيح الأول", Toast.LENGTH_SHORT).show()
            return
        }
        if (targetViewId != View.NO_ID) {
            setResult(RESULT_OK, Intent()
                .putExtra(EXTRA_TARGET_VIEW_ID, targetViewId)
                .putExtra(EXTRA_RESULT_VALUE, value))
        } else {
            val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("calculator", value))
            Toast.makeText(this, "اتنسخ الرقم: $value", Toast.LENGTH_SHORT).show()
            return
        }
        persist()
        finish()
    }

    private fun render() {
        output.text = calculator.errorMessage ?: listOf(calculator.operationLine, calculator.display)
            .filter { it.isNotBlank() }.joinToString("\n")
        output.setTextColor(if (calculator.isError) Tokens.negative else Tokens.textPrimary)
    }

    private fun persistAndRender() {
        persist()
        render()
    }

    private fun persist() {
        prefs.edit().putString(STATE_KEY, calculator.encode()).apply()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        const val EXTRA_INITIAL_VALUE = "calculator.initial_value"
        const val EXTRA_TARGET_VIEW_ID = "calculator.target_view_id"
        const val EXTRA_RESULT_VALUE = "calculator.result_value"
        private const val PREFS = "offline_calculator"
        private const val STATE_KEY = "state"
    }
}
