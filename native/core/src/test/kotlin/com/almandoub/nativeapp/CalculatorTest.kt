package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CalculatorTest {
    @Test fun divide_by_zero_is_a_visible_error_and_never_returns_a_value() {
        val c = Calculator.fresh()
        c.digit(8)
        c.operation(Calculator.Operator.DIVIDE)
        c.digit(0)
        c.equals()
        assertTrue(c.isError)
        assertEquals("لا يمكن القسمة على صفر", c.errorMessage)
        assertNull(c.valueForUse())
        c.digit(5)
        assertFalse(c.isError)
        assertEquals("5", c.valueForUse())
    }

    @Test fun percent_uses_the_left_operand_for_addition_and_subtraction() {
        val c = Calculator.fresh()
        c.digit(2); c.digit(0); c.digit(0)
        c.operation(Calculator.Operator.ADD)
        c.digit(1); c.digit(0)
        c.percent(); c.equals()
        assertEquals("220", c.valueForUse())

        c.clear(); c.digit(2); c.digit(0); c.digit(0)
        c.operation(Calculator.Operator.SUBTRACT)
        c.digit(1); c.digit(0)
        c.percent(); c.equals()
        assertEquals("180", c.valueForUse())
    }

    @Test fun decimals_and_chained_operations_keep_latin_decimal_points() {
        val decimal = Calculator.fresh()
        decimal.decimalPoint(); decimal.digit(5); decimal.digit(2)
        assertEquals("0.52", decimal.valueForUse())

        val chain = Calculator.fresh()
        chain.digit(2); chain.operation(Calculator.Operator.ADD); chain.digit(3)
        chain.operation(Calculator.Operator.MULTIPLY); chain.digit(4); chain.equals()
        assertEquals("20", chain.valueForUse())
    }

    @Test fun undo_and_saved_state_restore_the_last_calculator_state() {
        val c = Calculator.fresh()
        c.digit(1); c.digit(2)
        c.operation(Calculator.Operator.ADD)
        c.digit(3)
        val restored = Calculator.decode(c.encode())
        assertEquals("3", restored.display)
        restored.undo()
        assertEquals("12", restored.display)
        assertEquals("+", restored.pendingSymbol)
        restored.digit(4); restored.equals()
        assertEquals("16", restored.valueForUse())
    }

    @Test fun sign_toggle_and_backspace_are_reversible() {
        val c = Calculator.fresh("123.4")
        c.toggleSign()
        assertEquals("-123.4", c.valueForUse())
        c.backspace()
        assertEquals("-123", c.valueForUse())
    }
}
