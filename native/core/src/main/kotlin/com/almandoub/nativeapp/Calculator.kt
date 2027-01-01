package com.almandoub.nativeapp

import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode

/** Stateful, locale-independent calculator logic shared by the Android screen and JVM tests. */
class Calculator private constructor(
    private var current: String,
    private var accumulator: BigDecimal?,
    private var pending: Operator?,
    private var replaceOnDigit: Boolean,
    private var repeatOperator: Operator?,
    private var repeatOperand: BigDecimal?,
    private var errorKey: String?,
    private val undo: MutableList<State>,
) {
    private data class State(
        val current: String,
        val accumulator: String?,
        val pending: String?,
        val replaceOnDigit: Boolean,
        val repeatOperator: String?,
        val repeatOperand: String?,
        val errorKey: String?,
    ) {
        fun encode(): String = listOf(
            current,
            accumulator.orEmpty(),
            pending.orEmpty(),
            if (replaceOnDigit) "1" else "0",
            repeatOperator.orEmpty(),
            repeatOperand.orEmpty(),
            errorKey.orEmpty(),
        ).joinToString(",")

        companion object {
            fun decode(raw: String): State? {
                val p = raw.split(',')
                if (p.size != 7 || !validNumber(p[0])) return null
                return State(
                    p[0], p[1].takeIf { it.isNotEmpty() }, p[2].takeIf { it.isNotEmpty() },
                    p[3] == "1", p[4].takeIf { it.isNotEmpty() },
                    p[5].takeIf { it.isNotEmpty() }, p[6].takeIf { it.isNotEmpty() },
                )
            }
        }
    }

    val display: String get() = current
    val isError: Boolean get() = errorKey != null
    val errorMessage: String? get() = when (errorKey) {
        DIVIDE_BY_ZERO -> "لا يمكن القسمة على صفر"
        else -> null
    }
    val pendingSymbol: String? get() = pending?.symbol
    val operationLine: String
        get() = pending?.let { (accumulator?.let(::canonical) ?: "") + " " + it.symbol }.orEmpty()

    fun valueForUse(): String? {
        if (isError) return null
        return canonical(parse(current) ?: return null)
    }

    fun digit(digit: Int) {
        if (digit !in 0..9) return
        if (isError) clear()
        pushUndo()
        current = if (replaceOnDigit || current == "0") digit.toString()
        else if (current == "-0") "-$digit"
        else if (current.count { it.isDigit() } >= MAX_DIGITS) current
        else current + digit
        replaceOnDigit = false
        repeatOperator = null
        repeatOperand = null
    }

    fun decimalPoint() {
        if (isError) clear()
        if (replaceOnDigit) {
            pushUndo()
            current = "0."
            replaceOnDigit = false
            repeatOperator = null
            repeatOperand = null
            return
        }
        if (current.contains('.')) return
        pushUndo()
        current += "."
        repeatOperator = null
        repeatOperand = null
    }

    fun operation(operator: Operator) {
        if (isError) return
        val shown = parse(current) ?: return
        pushUndo()
        if (pending != null && !replaceOnDigit) {
            val result = calculate(accumulator ?: shown, shown, pending!!) ?: run {
                errorKey = DIVIDE_BY_ZERO
                return
            }
            current = canonical(result)
            accumulator = result
        } else if (accumulator == null) {
            accumulator = shown
        }
        pending = operator
        replaceOnDigit = true
        repeatOperator = null
        repeatOperand = null
    }

    fun equals() {
        if (isError) return
        val left = accumulator
        val op = pending
        val right = parse(current) ?: return
        if (op == null && (repeatOperator == null || repeatOperand == null)) return
        pushUndo()
        val appliedOperator = op ?: repeatOperator ?: return
        val appliedOperand = if (op == null) repeatOperand ?: return else right
        val result = calculate(left ?: right, appliedOperand, appliedOperator) ?: run {
            errorKey = DIVIDE_BY_ZERO
            return
        }
        current = canonical(result)
        accumulator = null
        pending = null
        replaceOnDigit = true
        repeatOperator = appliedOperator
        repeatOperand = appliedOperand
    }

    /** Standard percent: for +/- it is a percent of the left operand; otherwise divide by 100. */
    fun percent() {
        if (isError) return
        val value = parse(current) ?: return
        val base = if (accumulator != null && (pending == Operator.ADD || pending == Operator.SUBTRACT)) {
            accumulator!!.multiply(value).divide(HUNDRED, DIVISION_CONTEXT)
        } else {
            value.divide(HUNDRED, DIVISION_CONTEXT)
        }
        pushUndo()
        current = canonical(base)
        replaceOnDigit = false
        repeatOperator = null
        repeatOperand = null
    }

    fun toggleSign() {
        if (isError) return
        val value = parse(current) ?: return
        if (value.compareTo(BigDecimal.ZERO) == 0) return
        pushUndo()
        val hasTrailingDot = current.endsWith('.')
        current = canonical(value.negate()) + if (hasTrailingDot) "." else ""
        replaceOnDigit = false
        repeatOperator = null
        repeatOperand = null
    }

    fun backspace() {
        if (isError) return
        if (replaceOnDigit) replaceOnDigit = false
        if (current.length <= 1 || (current.length == 2 && current.startsWith('-'))) {
            if (current == "0") return
            pushUndo()
            current = "0"
        } else {
            pushUndo()
            current = current.dropLast(1).ifEmpty { "0" }
            if (current == "-" || current == "-0") current = "0"
        }
        repeatOperator = null
        repeatOperand = null
    }

    fun clear() {
        pushUndo()
        current = "0"
        accumulator = null
        pending = null
        replaceOnDigit = false
        repeatOperator = null
        repeatOperand = null
        errorKey = null
    }

    fun undo() {
        val previous = undo.removeLastOrNull() ?: return
        restore(previous)
    }

    fun encode(): String = "v1|" + listOf(state()).plus(undo).joinToString(";") { it.encode() }

    private fun state() = State(
        current, accumulator?.toPlainString(), pending?.key, replaceOnDigit,
        repeatOperator?.key, repeatOperand?.toPlainString(), errorKey,
    )

    private fun restore(s: State) {
        current = s.current
        accumulator = s.accumulator?.toBigDecimalOrNull()
        pending = Operator.fromKey(s.pending)
        replaceOnDigit = s.replaceOnDigit
        repeatOperator = Operator.fromKey(s.repeatOperator)
        repeatOperand = s.repeatOperand?.toBigDecimalOrNull()
        errorKey = s.errorKey
    }

    private fun pushUndo() {
        undo.add(state())
        if (undo.size > MAX_UNDO) undo.removeAt(0)
    }

    private fun parse(raw: String): BigDecimal? = raw.removeSuffix(".").toBigDecimalOrNull()

    private fun calculate(a: BigDecimal, b: BigDecimal, op: Operator): BigDecimal? = when (op) {
        Operator.ADD -> a.add(b)
        Operator.SUBTRACT -> a.subtract(b)
        Operator.MULTIPLY -> a.multiply(b)
        Operator.DIVIDE -> if (b.compareTo(BigDecimal.ZERO) == 0) null else a.divide(b, DIVISION_CONTEXT)
    }

    private fun canonical(value: BigDecimal): String {
        val stripped = value.stripTrailingZeros()
        if (stripped.compareTo(BigDecimal.ZERO) == 0) return "0"
        return stripped.toPlainString()
    }

    enum class Operator(val key: String, val symbol: String) {
        ADD("add", "+"), SUBTRACT("subtract", "-"), MULTIPLY("multiply", "*"), DIVIDE("divide", "/");

        companion object {
            fun fromKey(key: String?): Operator? = entries.firstOrNull { it.key == key }
        }
    }

    companion object {
        private const val MAX_DIGITS = 24
        private const val MAX_UNDO = 50
        private const val DIVIDE_BY_ZERO = "divide_by_zero"
        private val HUNDRED = BigDecimal("100")
        private val DIVISION_CONTEXT = MathContext(16, RoundingMode.HALF_UP)

        fun fresh(initial: String = "0"): Calculator = Calculator(
            initialNumber(initial), null, null, false, null, null, null, mutableListOf(),
        )

        fun decode(raw: String?): Calculator {
            if (raw.isNullOrBlank() || !raw.startsWith("v1|")) return fresh()
            val states = raw.removePrefix("v1|").split(';').mapNotNull(State::decode)
            val top = states.firstOrNull() ?: return fresh()
            val c = Calculator("0", null, null, false, null, null, null, states.drop(1).toMutableList())
            c.restore(top)
            return c
        }

        private fun initialNumber(raw: String): String {
            val cleaned = raw.replace(",", "").replace('\u066c'.toString(), "").trim()
            if (!validNumber(cleaned)) return "0"
            val parsed = cleaned.toBigDecimalOrNull() ?: return "0"
            return if (parsed.compareTo(BigDecimal.ZERO) == 0) "0" else parsed.toPlainString()
        }

        private fun validNumber(raw: String): Boolean = raw.matches(Regex("-?\\d*(\\.\\d*)?"))
    }
}
