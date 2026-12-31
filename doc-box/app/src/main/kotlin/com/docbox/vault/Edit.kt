package com.docbox.vault

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * What the editor asks for one page, in order. Places are fractions of the picture as it is at that step:
 * ["turn"], ["crop",x,y,w,h], ["flat",x0,y0,...,x3,y3] (corners from the top left, clockwise), ["hide",x,y,w,h].
 * [color] is "", "clear", "paper" or "gray" and comes last. A hidden part is painted over in the picture itself.
 */
class Edit(internal val steps: List<List<Any>>, private val color: String) {
    val empty get() = steps.isEmpty() && color.isEmpty()
    fun json(): String = JSONObject().put("0", JSONObject().put("s", JSONArray(steps.map { JSONArray(it) })).put("c", color)).toString()

    fun on(start: Bitmap): Bitmap {
        var b = start
        for (s in steps) b = step(b, s[0] as String, FloatArray(s.size - 1) { (s[it + 1] as Number).toFloat().coerceIn(0f, 1f) })
        return tint(b)
    }

    private fun step(b: Bitmap, what: String, n: FloatArray): Bitmap = when (what) {
        "turn" -> Bitmap.createBitmap(b, 0, 0, b.width, b.height, Matrix().apply { postRotate(90f) }, false)
        "crop" -> {
            val x = (n[0] * b.width).roundToInt().coerceIn(0, b.width - 1)
            val y = (n[1] * b.height).roundToInt().coerceIn(0, b.height - 1)
            Bitmap.createBitmap(
                b, x, y, (n[2] * b.width).roundToInt().coerceIn(1, b.width - x), (n[3] * b.height).roundToInt().coerceIn(1, b.height - y)
            )
        }
        "flat" -> flat(b, FloatArray(8) { n[it] * if (it % 2 == 0) b.width else b.height })
        "hide" -> b.copy(Bitmap.Config.ARGB_8888, true).also {
            val (w, h) = it.width to it.height
            // Whole pixels outward, so that no half-covered edge is left to read.
            Canvas(it).drawRect(
                kotlin.math.floor(n[0] * w), kotlin.math.floor(n[1] * h),
                kotlin.math.ceil((n[0] + n[2]) * w), kotlin.math.ceil((n[1] + n[3]) * h), Paint().apply { color = Color.BLACK }
            )
        }
        else -> throw IllegalArgumentException(what)
    }

    /** Stretches the four corners the user marked into a straight rectangle. */
    private fun flat(b: Bitmap, c: FloatArray): Bitmap {
        fun side(i: Int, j: Int) = hypot(c[2 * i] - c[2 * j], c[2 * i + 1] - c[2 * j + 1])
        val w = max(side(0, 1), side(3, 2)).roundToInt().coerceIn(1, 8000)
        val h = max(side(0, 3), side(1, 2)).roundToInt().coerceIn(1, 8000)
        val m = Matrix()
        require(m.setPolyToPoly(c, 0, floatArrayOf(0f, 0f, w.toFloat(), 0f, w.toFloat(), h.toFloat(), 0f, h.toFloat()), 0, 4))
        return Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also {
            Canvas(it).drawBitmap(b, m, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        }
    }

    private fun tint(b: Bitmap): Bitmap = when (color) {
        "clear" -> matrix(b, 1.12f, 1.22f)
        "gray" -> matrix(b, 0f, 1.15f)
        "paper" -> paper(b)
        else -> b
    }

    private fun matrix(b: Bitmap, saturation: Float, contrast: Float): Bitmap {
        val m = ColorMatrix().apply { setSaturation(saturation) }
        val o = 128 * (1 - contrast) + 6
        m.postConcat(ColorMatrix(floatArrayOf(
            contrast, 0f, 0f, 0f, o, 0f, contrast, 0f, 0f, o, 0f, 0f, contrast, 0f, o, 0f, 0f, 0f, 1f, 0f
        )))
        return Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888).also {
            Canvas(it).drawBitmap(b, 0f, 0f, Paint().apply { colorFilter = ColorMatrixColorFilter(m) })
        }
    }

    /** Makes uneven, shadowed paper white: every point is compared with the brightest tone around it. */
    private fun paper(b: Bitmap): Bitmap {
        val (w, h) = b.width to b.height
        var s = b
        while (max(s.width, s.height) > 96) s = Bitmap.createScaledBitmap(s, max(2, s.width / 2), max(2, s.height / 2), true)
        val (sw, sh) = s.width to s.height
        val px = IntArray(sw * sh).also { s.getPixels(it, 0, sw, 0, 0, sw, sh) }
        val light = Array(3) { ch ->
            var a = FloatArray(px.size) { (px[it] shr (16 - 8 * ch) and 255).toFloat() }
            repeat(3) { a = around(a, sw, sh) { v, n -> max(v, n) } }
            // A dark photo or stamp on the page is not a shadow, so its surroundings count too.
            var wide = a
            repeat(12) { wide = around(wide, sw, sh) { v, n -> max(v, n) } }
            repeat(8) { wide = around(wide, sw, sh, mean = true) { v, n -> v + n } }
            repeat(3) { a = around(a, sw, sh, mean = true) { v, n -> v + n } }
            FloatArray(a.size) { max(a[it], wide[it] * .72f) }
        }
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val row = IntArray(w)
        for (y in 0 until h) {
            b.getPixels(row, 0, w, 0, y, w, 1)
            val fy = ((y + .5f) * sh / h - .5f).coerceIn(0f, sh - 1f)
            val y0 = fy.toInt(); val y1 = min(y0 + 1, sh - 1); val ty = fy - y0
            for (x in 0 until w) {
                val fx = ((x + .5f) * sw / w - .5f).coerceIn(0f, sw - 1f)
                val x0 = fx.toInt(); val x1 = min(x0 + 1, sw - 1); val tx = fx - x0
                var c = row[x] and (255 shl 24)
                for (ch in 0..2) {
                    val l = light[ch]
                    val top = l[y0 * sw + x0] * (1 - tx) + l[y0 * sw + x1] * tx
                    val low = l[y1 * sw + x0] * (1 - tx) + l[y1 * sw + x1] * tx
                    val v = (row[x] shr (16 - 8 * ch) and 255) / max(40f, top * (1 - ty) + low * ty)
                    c = c or (((v - .18f) / .72f * 255).roundToInt().coerceIn(0, 255) shl (16 - 8 * ch))
                }
                row[x] = c
            }
            out.setPixels(row, 0, w, 0, y, w, 1)
        }
        return out
    }

    private inline fun around(a: FloatArray, w: Int, h: Int, mean: Boolean = false, f: (Float, Float) -> Float) = FloatArray(a.size) { i ->
        val x = i % w; val y = i / w
        var v = a[i]
        var n = 1
        for (dy in -1..1) for (dx in -1..1) if ((dx != 0 || dy != 0) && x + dx in 0 until w && y + dy in 0 until h) {
            v = f(v, a[(y + dy) * w + x + dx]); n++
        }
        if (mean) v / n else v
    }

    companion object {
        val NONE = Edit(emptyList(), "")

        fun of(o: JSONObject?): Edit = if (o == null) NONE else Edit(
            (o.optJSONArray("s") ?: JSONArray()).let { a ->
                (0 until a.length()).map { i -> a.getJSONArray(i).let { s -> (0 until s.length()).map(s::get) } }
            }, o.optString("c")
        )

        /** {"0":{"s":[steps],"c":"color"}}, by page. Pages without a change are left out. */
        fun pages(s: String): Map<Int, Edit> = JSONObject(s).let { o ->
            o.keys().asSequence().associate { it.toInt() to of(o.getJSONObject(it)) }.filterValues { !it.empty }
        }

        /** The whole document with its edits. [pages] is keyed by page number. A PDF becomes a PDF of pictures. */
        fun save(raw: ByteArray, d: Doc, pages: Map<Int, Edit>, longest: Int = 6000): Looked {
            if (d.mime == "application/pdf") {
                val pdf = PicturePdf()
                PicturePdf.pagesOf(raw, d).forEachIndexed { i, p ->
                    val e = pages[i]
                    if (e == null || e.empty) return@forEachIndexed pdf.add(p)
                    val b = e.on(Pictures.decode(p.jpg, 6000))
                    val k = p.w / p.pw
                    pdf.add(PicturePdf.Page(Pictures.jpg(b, 88), b.width, b.height, b.width / k, b.height / k))
                }
                return pdf.look()
            }
            val b = (pages[0] ?: NONE).on(Pictures.decode(raw, longest))
            val png = d.mime == "image/png"
            val out = if (png) ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray() else Pictures.jpg(b, 94)
            return Pictures.look(out, d.file, d.mime)
        }
    }
}

/** Writes a PDF whose pages are JPG pictures. The pictures go in as they are, without losing quality again. */
class PicturePdf {
    /** A JPG, its size in pixels, and the size of the page in points. */
    class Page(val jpg: ByteArray, val w: Int, val h: Int, val pw: Float, val ph: Float)

    fun add(p: Page) = add(p.jpg, p.w, p.h, p.pw, p.ph)

    companion object {
        private const val A4 = 842f
        private val HEAD = Regex("""/MediaBox\[0 0 ([\d.]+) ([\d.]+)]/Resources<</XObject<</I \d+ 0 R>>>>/Contents \d+ 0 R>>\nendobj\n\d+ 0 obj\n<</Type/XObject/Subtype/Image/Width (\d+)/Height (\d+)/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length (\d+)>>\nstream\n""")

        /** The pages of any document as pictures. Those of a PDF written here come out as they went in. */
        fun pagesOf(raw: ByteArray, d: Doc): Sequence<Page> =
            if (d.mime != "application/pdf") sequence {
                val b = Pictures.decode(raw, 4000)
                val k = maxOf(b.width, b.height) / A4
                yield(Page(Pictures.jpg(b, 90), b.width, b.height, b.width / k, b.height / k))
            } else own(raw)?.takeIf { it.size == d.pages }?.asSequence() ?: (0 until d.pages).asSequence().map { i ->
                Pictures.page(raw, i, 2400).let { p -> Page(Pictures.jpg(p.bitmap, 88), p.bitmap.width, p.bitmap.height, p.bitmap.width / p.scale, p.bitmap.height / p.scale) }
            }

        /** Whether this PDF was put together here, out of pictures. */
        fun wrote(raw: ByteArray) = own(raw).orEmpty().isNotEmpty()

        private fun own(raw: ByteArray): List<Page>? {
            val s = String(raw, Charsets.ISO_8859_1)
            if (!s.startsWith(START)) return null
            val out = ArrayList<Page>()
            var at = START.length
            while (true) {
                val m = HEAD.find(s, at)?.takeIf { it.range.first - at < 200 } ?: break
                val (pw, ph, w, h, n) = m.destructured
                val from = m.range.last + 1
                if (from + n.toInt() > raw.size) return null
                out += Page(raw.copyOfRange(from, from + n.toInt()), w.toInt(), h.toInt(), pw.toFloat(), ph.toFloat())
                at = from + n.toInt()
            }
            return out
        }

        private const val START = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n"
    }

    private val out = ByteArrayOutputStream()
    private val at = ArrayList<Int>()
    private var pages = 0

    init { put(START) }

    private fun put(s: String) = out.write(s.toByteArray(Charsets.ISO_8859_1))

    // Objects 1 and 2 are the catalog and the page list, written last. Each page then takes three.
    private fun obj(n: Int, body: () -> Unit) {
        while (at.size < n) at += 0
        at[n - 1] = out.size()
        put("$n 0 obj\n"); body(); put("\nendobj\n")
    }

    /** [w] and [h] are pixels, [pw] and [ph] the size of the page in points. */
    fun add(jpg: ByteArray, w: Int, h: Int, pw: Float, ph: Float) {
        val n = 3 + 3 * pages++
        val (x, y) = listOf(pw, ph).map { "%.2f".format(java.util.Locale.ROOT, it) }
        obj(n) { put("<</Type/Page/Parent 2 0 R/MediaBox[0 0 $x $y]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>") }
        obj(n + 1) {
            put("<</Type/XObject/Subtype/Image/Width $w/Height $h/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.size}>>\nstream\n")
            out.write(jpg); put("\nendstream")
        }
        val draw = "$x 0 0 $y 0 0 cm /I Do"
        obj(n + 2) { put("<</Length ${draw.length}>>\nstream\n$draw\nendstream") }
    }

    /** The finished PDF. How many pages it has is known here, whatever the phone's own reader makes of it. */
    fun look(): Looked = Pictures.look(done(), "", "application/pdf").run { Looked(bytes, mime, ext, this@PicturePdf.pages, w, h, thumb) }

    fun done(): ByteArray {
        obj(1) { put("<</Type/Catalog/Pages 2 0 R>>") }
        obj(2) { put("<</Type/Pages/Count $pages/Kids[${(0 until pages).joinToString(" ") { "${3 + 3 * it} 0 R" }}]>>") }
        val x = out.size()
        put("xref\n0 ${at.size + 1}\n0000000000 65535 f \n")
        at.forEach { put("%010d 00000 n \n".format(java.util.Locale.ROOT, it)) }
        put("trailer\n<</Size ${at.size + 1}/Root 1 0 R>>\nstartxref\n$x\n%%EOF\n")
        return out.toByteArray()
    }
}
