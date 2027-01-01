package com.almandoub.nativeapp.printing

/**
 * **الإيصال كنص على صفحة الحروف** (CP864) — أسرع وأصغر بكتير من الصورة.
 *
 * القيد الحقيقي: الصفحة دي مش بتشيل أشكال الحروف العربية الموصولة، ولا فيها أ · إ · ئ. فلو الورقة
 * فيها عربي، الوضع ده بيرجّع [Result.unsupported] وبيسيب الطباعة تروح على الصورة — إلا لو المندوب
 * قال إن طابعته بتوصل الحروف بنفسها ([arabicOk]).
 *
 * من يناير ٢٠٢٧ نفس الكود بيكتب لـESC/POS أو Star عن طريق [TextCommands] — السطور والأرقام
 * واحدة، اللي بيتغير بس بايتات الأوامر.
 */
object ReceiptText {

    data class Result(val bytes: ByteArray, val unsupported: String? = null)

    fun render(
        doc: ReceiptDoc,
        width: PaperWidth,
        copies: Int,
        arabicOk: Boolean = false,
        commands: TextCommands = EscPosCommands,
        encoding: TextEncoding = TextEncoding.CP864,
        cols: Int = 0,
    ): Result {
        if (!arabicOk && doc.hasArabic()) {
            return Result(
                ByteArray(0),
                "صفحة الحروف (CP864) مش بتوصل العربي — الورقة دي فيها عربي، فهتطلع صورة.",
            )
        }
        val out = java.io.ByteArrayOutputStream()
        val width0 = if (cols in 16..96) cols else width.cols
        try {
            out.write(commands.init())
            out.write(commands.codePage(encoding))
            writeAll(out, doc, width0, copies, commands, encoding)
        } catch (e: IllegalArgumentException) {
            // حرف زي أ · إ · ئ مش موجود في الصفحة: بنرجع صورة بدل ما الطباعة تفشل
            return Result(ByteArray(0), e.message ?: "الورقة فيها حرف مش موجود في صفحة الحروف — هتطلع صورة.")
        }
        return Result(out.toByteArray())
    }

    private fun writeAll(
        out: java.io.ByteArrayOutputStream,
        doc: ReceiptDoc,
        cols: Int,
        copies: Int,
        commands: TextCommands,
        encoding: TextEncoding,
    ) {
        for (copy in 0 until copies.coerceIn(1, 5)) {
            for (block in doc.blocks) {
                when (block) {
                    is ReceiptDoc.Block.Logo -> Unit // الصورة مش بتطلع في وضع النص
                    is ReceiptDoc.Block.Title -> write(out, block.text, cols, EscPos.Align.CENTER, true, commands, encoding)
                    is ReceiptDoc.Block.Meta -> write(out, block.text, cols, EscPos.Align.CENTER, false, commands, encoding)
                    is ReceiptDoc.Block.Line -> write(out, block.text, cols, EscPos.Align.LEFT, block.bold, commands, encoding)
                    is ReceiptDoc.Block.Kv ->
                        write(out, block.label + ": " + block.value, cols, EscPos.Align.LEFT, block.bold, commands, encoding)
                    is ReceiptDoc.Block.Item -> {
                        write(out, block.name, cols, EscPos.Align.LEFT, false, commands, encoding)
                        write(
                            out,
                            "  " + block.qty + " x " + block.price + " = " + block.total,
                            cols,
                            EscPos.Align.LEFT,
                            false,
                            commands,
                            encoding,
                        )
                    }
                    is ReceiptDoc.Block.Movement -> {
                        val head = listOf(block.date, block.label, block.number).filter { it.isNotBlank() }.joinToString(" ")
                        write(out, head, cols, EscPos.Align.LEFT, false, commands, encoding)
                        write(
                            out,
                            "  " + block.amount + "   " + block.balance,
                            cols,
                            EscPos.Align.LEFT,
                            false,
                            commands,
                            encoding,
                        )
                    }
                    is ReceiptDoc.Block.Rule -> write(out, "-".repeat(cols), cols, EscPos.Align.LEFT, false, commands, encoding)
                    is ReceiptDoc.Block.Space -> out.write(commands.feed(block.lines))
                    is ReceiptDoc.Block.Frame -> write(out, frame(block.heightDots, cols), cols, EscPos.Align.LEFT, false, commands, encoding)
                    is ReceiptDoc.Block.Cut -> {
                        out.write(commands.feed(4))
                        out.write(commands.cut())
                    }
                }
            }
        }
    }

    /** مربع التشخيص في وضع النص: إطار من حروف، ارتفاعه بعدد سطور. */
    fun frame(heightDots: Int, cols: Int): String {
        val inner = (cols - 2).coerceIn(1, 60)
        val rows = (heightDots / 24).coerceIn(1, 6)
        val sb = StringBuilder()
        sb.append('+').append("-".repeat(inner)).append('+')
        for (r in 0 until rows) sb.append('\n').append('|').append(" ".repeat(inner)).append('|')
        sb.append('\n').append('+').append("-".repeat(inner)).append('+')
        return sb.toString()
    }

    private fun write(
        out: java.io.ByteArrayOutputStream,
        text: String,
        cols: Int,
        align: EscPos.Align,
        bold: Boolean,
        commands: TextCommands,
        encoding: TextEncoding,
    ) {
        out.write(commands.align(align))
        out.write(commands.bold(bold))
        for (line in wrap(text, cols)) {
            val bytes = commands.encode(line, encoding)
                ?: throw IllegalArgumentException("حرف مش موجود في صفحة الحروف: $line")
            out.write(bytes)
            out.write('\n'.code)
        }
        out.write(commands.bold(false))
    }

    /** تقسيم السطر على عرض الورقة بالكلمات — والكلمة الأطول من السطر بتتقسم بالحرف. */
    fun wrap(text: String, cols: Int): List<String> {
        val clean = text.replace("\r", " ").replace("\n", " ").trim()
        if (clean.isEmpty()) return listOf("")
        val out = ArrayList<String>()
        val line = StringBuilder()
        for (word in clean.split(' ').filter { it.isNotEmpty() }) {
            var w = word
            while (w.length > cols) {
                if (line.isNotEmpty()) {
                    out.add(line.toString())
                    line.setLength(0)
                }
                out.add(w.substring(0, cols))
                w = w.substring(cols)
            }
            if (line.isEmpty()) {
                line.append(w)
            } else if (line.length + 1 + w.length <= cols) {
                line.append(' ').append(w)
            } else {
                out.add(line.toString())
                line.setLength(0)
                line.append(w)
            }
        }
        if (line.isNotEmpty()) out.add(line.toString())
        return out
    }
}
