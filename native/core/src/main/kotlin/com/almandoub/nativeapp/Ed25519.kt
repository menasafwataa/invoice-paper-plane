package com.almandoub.nativeapp

import java.math.BigInteger
import java.security.MessageDigest

/**
 * **تحقق Ed25519 مكتوب جوه التطبيق** (RFC 8032، التحقق بس — مفيش توقيع).
 *
 * السبب: أندرويد ما بيوفّرش `Ed25519` في الـprovider قبل أندرويد ١٣، و`minSdk` هنا ٢٦ — يعني كود
 * تفعيل سليم كان بيترفض على تليفونات المناديب القديمة. الحساب هنا مستقل عن نسخة أندرويد تمامًا.
 *
 * **أمان**: الدالة دي بتقبل أو بترفض بس؛ مفيش توليد مفاتيح ومفيش توقيع، فمفيش سر جوه التطبيق.
 * أي بايت غلط أو شكل غلط يبقى `false`. ومفيش أي مسار بيرجّع `true` من غير تحقق حسابي كامل.
 */
object Ed25519 {

    private val P: BigInteger = BigInteger.TWO.pow(255).subtract(BigInteger.valueOf(19))
    private val L: BigInteger = BigInteger.TWO.pow(252)
        .add(BigInteger("27742317777372353535851937790883648493"))
    private val D: BigInteger = BigInteger.valueOf(-121665).mod(P)
        .multiply(BigInteger.valueOf(121666).modInverse(P)).mod(P)
    private val D2: BigInteger = D.multiply(BigInteger.TWO).mod(P)
    private val SQRT_M1: BigInteger = BigInteger.TWO.modPow(P.subtract(BigInteger.ONE).divide(BigInteger.valueOf(4)), P)

    private class Point(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger)

    private val ZERO = Point(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO)

    /** نقطة الأساس: y = 4/5، وx موجب. */
    private val BASE: Point by lazy {
        val y = BigInteger.valueOf(4).multiply(BigInteger.valueOf(5).modInverse(P)).mod(P)
        val x = recoverX(y, false) ?: throw IllegalStateException("base point")
        Point(x, y, BigInteger.ONE, x.multiply(y).mod(P))
    }

    private fun recoverX(y: BigInteger, sign: Boolean): BigInteger? {
        if (y >= P) return null
        val y2 = y.multiply(y).mod(P)
        val num = y2.subtract(BigInteger.ONE).mod(P)
        val den = D.multiply(y2).add(BigInteger.ONE).mod(P)
        if (den.signum() == 0) return null
        val xx = num.multiply(den.modInverse(P)).mod(P)
        if (xx.signum() == 0) return if (sign) null else BigInteger.ZERO
        var x = xx.modPow(P.add(BigInteger.valueOf(3)).divide(BigInteger.valueOf(8)), P)
        val check = x.multiply(x).mod(P)
        if (check != xx) {
            x = x.multiply(SQRT_M1).mod(P)
            if (x.multiply(x).mod(P) != xx) return null
        }
        val isOdd = x.testBit(0)
        return if (isOdd != sign) P.subtract(x) else x
    }

    private fun add(p: Point, q: Point): Point {
        val a = p.y.subtract(p.x).multiply(q.y.subtract(q.x)).mod(P)
        val b = p.y.add(p.x).multiply(q.y.add(q.x)).mod(P)
        val c = p.t.multiply(D2).multiply(q.t).mod(P)
        val d = p.z.multiply(BigInteger.TWO).multiply(q.z).mod(P)
        val e = b.subtract(a)
        val f = d.subtract(c)
        val g = d.add(c)
        val h = b.add(a)
        return Point(e.multiply(f).mod(P), g.multiply(h).mod(P), f.multiply(g).mod(P), e.multiply(h).mod(P))
    }

    private fun double(p: Point): Point {
        val a = p.x.multiply(p.x).mod(P)
        val b = p.y.multiply(p.y).mod(P)
        val c = p.z.multiply(p.z).multiply(BigInteger.TWO).mod(P)
        val h = a.add(b)
        val e = h.subtract(p.x.add(p.y).pow(2)).mod(P)
        val g = a.subtract(b).mod(P)
        val f = c.add(g)
        return Point(e.multiply(f).mod(P), g.multiply(h).mod(P), f.multiply(g).mod(P), e.multiply(h).mod(P))
    }

    private fun scalarMult(scalar: BigInteger, point: Point): Point {
        var r = ZERO
        var q = point
        var k = scalar
        while (k.signum() > 0) {
            if (k.testBit(0)) r = add(r, q)
            q = double(q)
            k = k.shiftRight(1)
        }
        return r
    }

    private fun encode(p: Point): ByteArray {
        val zInv = p.z.modInverse(P)
        val x = p.x.multiply(zInv).mod(P)
        val y = p.y.multiply(zInv).mod(P)
        val out = ByteArray(32)
        val yb = leBytes(y, 32)
        System.arraycopy(yb, 0, out, 0, 32)
        if (x.testBit(0)) out[31] = (out[31].toInt() or 0x80).toByte()
        return out
    }

    private fun decode(bytes: ByteArray): Point? {
        if (bytes.size != 32) return null
        val copy = bytes.copyOf()
        val sign = (copy[31].toInt() and 0x80) != 0
        copy[31] = (copy[31].toInt() and 0x7f).toByte()
        val y = fromLe(copy)
        val x = recoverX(y, sign) ?: return null
        return Point(x, y, BigInteger.ONE, x.multiply(y).mod(P))
    }

    private fun leBytes(value: BigInteger, size: Int): ByteArray {
        val raw = value.toByteArray()
        val out = ByteArray(size)
        // BigInteger بيطلع big-endian بإشارة — بنقلب ونقصّ
        var i = raw.size - 1
        var j = 0
        while (i >= 0 && j < size) {
            out[j] = raw[i]
            i--
            j++
        }
        return out
    }

    private fun fromLe(bytes: ByteArray): BigInteger {
        val be = ByteArray(bytes.size + 1)
        for (i in bytes.indices) be[bytes.size - i] = bytes[i]
        return BigInteger(be)
    }

    /**
     * تحقق التوقيع: `signature` ٦٤ بايت (R‖S)، و`publicKey` ٣٢ بايت.
     * أي شكل غلط، أو S خارج المدى، أو نقطة مش على المنحنى يبقى false.
     */
    fun verify(signature: ByteArray, message: ByteArray, publicKey: ByteArray): Boolean {
        if (signature.size != 64 || publicKey.size != 32) return false
        return try {
            val rBytes = signature.copyOfRange(0, 32)
            val sBytes = signature.copyOfRange(32, 64)
            val s = fromLe(sBytes)
            if (s >= L) return false
            val a = decode(publicKey) ?: return false
            val r = decode(rBytes) ?: return false
            val digest = MessageDigest.getInstance("SHA-512")
            digest.update(rBytes)
            digest.update(publicKey)
            digest.update(message)
            val k = fromLe(digest.digest()).mod(L)
            val left = scalarMult(s, BASE)
            val right = add(r, scalarMult(k, a))
            encode(left).contentEquals(encode(right))
        } catch (e: Throwable) {
            false
        }
    }
}
