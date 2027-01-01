package com.almandoub.nativeapp

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * **ملف Excel حقيقي (xlsx)** من غير أي مكتبة خارجية: ملف xlsx هو ZIP فيه XML.
 *
 * ليه مكتوب بالإيد؟ عشان البرنامج أوفلاين ومالوش مكتبات: أي مكتبة xlsx كانت هتزوّد حجم الـAPK
 * وتفتح باب تبعيات جديدة. اللي هنا بيكتب الأنواع اللي محتاجينها بس: نص ورقم، وورقة لكل تقرير.
 *
 * الأرقام بتتكتب **أرقام** مش نص، عشان مينا يقدر يجمعها في Excel زي ما بيحب.
 */
object Xlsx {

    /** ورقة في الملف: اسمها وأعمدتها وصفوفها. الخلية إما نص أو رقم. */
    data class Sheet(val name: String, val headers: List<String>, val rows: List<List<Any?>>)

    fun workbook(sheets: List<Sheet>): ByteArray {
        val out = ByteArrayOutputStream(1 shl 16)
        ZipOutputStream(out).use { zip ->
            put(zip, "[Content_Types].xml", contentTypes(sheets.size))
            put(zip, "_rels/.rels", rootRels())
            put(zip, "xl/workbook.xml", workbookXml(sheets))
            put(zip, "xl/_rels/workbook.xml.rels", workbookRels(sheets.size))
            put(zip, "xl/styles.xml", STYLES)
            sheets.forEachIndexed { idx, sheet ->
                put(zip, "xl/worksheets/sheet${idx + 1}.xml", sheetXml(sheet))
            }
        }
        return out.toByteArray()
    }

    private fun put(zip: ZipOutputStream, name: String, body: String) {
        zip.putNextEntry(ZipEntry(name))
        zip.write(body.toByteArray(Charsets.UTF_8))
        zip.closeEntry()
    }

    private fun contentTypes(n: Int): String {
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""")
        sb.append("""<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">""")
        sb.append("""<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>""")
        sb.append("""<Default Extension="xml" ContentType="application/xml"/>""")
        sb.append("""<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>""")
        sb.append("""<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>""")
        for (i in 1..n) {
            sb.append("""<Override PartName="/xl/worksheets/sheet$i.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>""")
        }
        sb.append("</Types>")
        return sb.toString()
    }

    private fun rootRels(): String =
        """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""" +
            """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">""" +
            """<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>""" +
            """</Relationships>"""

    private fun workbookXml(sheets: List<Sheet>): String {
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""")
        sb.append("""<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" """)
        sb.append("""xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>""")
        sheets.forEachIndexed { idx, sheet ->
            val name = esc(sheetName(sheet.name, idx))
            sb.append("""<sheet name="$name" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>""")
        }
        sb.append("</sheets></workbook>")
        return sb.toString()
    }

    private fun workbookRels(n: Int): String {
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""")
        sb.append("""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">""")
        for (i in 1..n) {
            sb.append("""<Relationship Id="rId$i" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet$i.xml"/>""")
        }
        sb.append("""<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>""")
        sb.append("</Relationships>")
        return sb.toString()
    }

    private const val STYLES =
        """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""" +
            """<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">""" +
            """<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>""" +
            """<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>""" +
            """<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>""" +
            """<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>""" +
            """<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>""" +
            """<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>""" +
            """<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>""" +
            // النمط الافتراضي باسمه: من غيره Excel بيفتح الملف ويحذّر إن مفيش نمط افتراضي.
            """<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>""" +
            """</styleSheet>"""

    private fun sheetXml(sheet: Sheet): String {
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""")
        sb.append("""<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">""")
        // **الورقة من اليمين للشمال**: العربي في Excel بيتعرض صح من غير ما المستخدم يظبط الاتجاه.
        sb.append("""<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>""")
        // عرض أعمدة معقول: العمود الأول (الاسم) أعرض من الأرقام.
        sb.append("<cols><col min=\"1\" max=\"1\" width=\"34\" customWidth=\"1\"/>" +
            "<col min=\"2\" max=\"12\" width=\"14\" customWidth=\"1\"/></cols>")
        sb.append("<sheetData>")
        var rowNo = 0
        if (sheet.headers.isNotEmpty()) {
            rowNo++
            sb.append("<row r=\"$rowNo\">")
            sheet.headers.forEachIndexed { col, h -> cell(sb, col, rowNo, h, bold = true) }
            sb.append("</row>")
        }
        for (row in sheet.rows) {
            rowNo++
            sb.append("<row r=\"$rowNo\">")
            row.forEachIndexed { col, value -> cell(sb, col, rowNo, value, bold = false) }
            sb.append("</row>")
        }
        sb.append("</sheetData></worksheet>")
        return sb.toString()
    }

    private fun cell(sb: StringBuilder, col: Int, row: Int, value: Any?, bold: Boolean) {
        val ref = columnName(col) + row
        val style = if (bold) " s=\"1\"" else ""
        when (value) {
            null -> sb.append("<c r=\"$ref\"$style/>")
            is Number -> {
                val v = value.toDouble()
                // NaN واللانهاية ما ينفعوش في xlsx — بيتكتبوا صفر بدل ملف Excel يرفضه.
                val text = if (v.isNaN() || v.isInfinite()) "0" else trim(v)
                sb.append("<c r=\"$ref\"$style><v>$text</v></c>")
            }
            is Boolean -> sb.append("<c r=\"$ref\"$style t=\"b\"><v>").append(if (value) 1 else 0).append("</v></c>")
            else -> sb.append("<c r=\"$ref\"$style t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                .append(esc(value.toString())).append("</t></is></c>")
        }
    }

    /** رقم من غير كسور زايدة: 12 مش 12.0، و12.5 زي ما هي. */
    private fun trim(v: Double): String {
        if (v == Math.floor(v) && Math.abs(v) < 1e15) return v.toLong().toString()
        return java.math.BigDecimal.valueOf(v).stripTrailingZeros().toPlainString()
    }

    /** A, B, … Z, AA, AB … */
    fun columnName(index: Int): String {
        var n = index
        val sb = StringBuilder()
        while (true) {
            sb.insert(0, ('A' + (n % 26)))
            n = n / 26 - 1
            if (n < 0) break
        }
        return sb.toString()
    }

    /** اسم الورقة: Excel بيرفض أكتر من ٣١ حرف والأقواس المربعة والنقطتين والشرطة المائلة. */
    fun sheetName(name: String, index: Int): String {
        val clean = name.replace(Regex("[\\[\\]:*?/\\\\]"), " ").trim().ifEmpty { "ورقة ${index + 1}" }
        return clean.take(31)
    }

    private fun esc(s: String): String = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        .replace("\"", "&quot;")
}
