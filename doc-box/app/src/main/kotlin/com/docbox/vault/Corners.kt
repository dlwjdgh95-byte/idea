package com.docbox.vault

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** Finds the four corners of a sheet or a card in a photo, and says what a new photo needs first. */
object Corners {
    private const val SIZE = 240
    private const val TURNS = 180
    /** What a side on the rim counts for: it says nothing for the sheet, and nothing against it. */
    private const val RIM = .56f

    /** [rim] is the edge of the photo itself, where a sheet that is partly outside ends. */
    private class Line(val a: Int, val r: Float, val rim: Boolean = false) {
        val c = cos(a * PI / TURNS).toFloat()
        val s = sin(a * PI / TURNS).toFloat()
    }

    /** What to do with a photo that was just put in: lay a crooked sheet flat, and make paper white. */
    fun first(b: Bitmap): Edit {
        // A picture of a screen has frames of its own, and is straight and even already.
        if (drawn(b)) return Edit.NONE
        val q = find(b)
        val flat = q?.let { listOf<Any>("flat") + it.map { v -> Math.round(v * 1e5) / 1e5 } }
        val seen = if (flat != null) Edit(listOf(flat), "").on(small(b, 600)) else small(b, 600)
        return Edit(listOfNotNull(flat), if (card(seen).not() && dull(seen)) "paper" else "")
    }

    /** What a new photo gets by itself, and what is written in it then, when that was looked at. */
    class Tidied(val edit: Edit, val text: String?)

    /** Like [first], but only for a photo with writing in it, and never so that some of the writing is cut off. */
    fun safe(b: Bitmap, read: (Bitmap) -> String): Tidied {
        val e = first(small(b, 1200))
        if (e.empty) return Tidied(e, null)
        fun letters(s: String) = s.count(Char::isLetterOrDigit)
        val whole = read(b)
        // A portrait, a room or a thing on a table is no paper.
        if (letters(whole) < WRITING) return Tidied(Edit.NONE, whole)
        fun keeps(text: String) = letters(text) >= letters(whole) * .9f
        // Two pages side by side, or several sheets: then something is written outside of the one that was found.
        val flat = e.steps.firstOrNull()
        if (flat == null || letters(read(without(b, flat))) <= letters(whole) * .1f) {
            val text = read(e.on(b))
            if (keeps(text)) return Tidied(e, text)
        }
        // All of it stays, and is only made whiter, where that leaves the letters as they are.
        val white = Edit(emptyList(), "paper")
        val s = small(b, 600)
        if (flat != null && !card(s) && dull(s)) { val text = read(white.on(b)); if (keeps(text)) return Tidied(white, text) }
        return Tidied(Edit.NONE, whole)
    }

    /** The photo with the sheet that was found painted over. */
    private fun without(b: Bitmap, flat: List<Any>): Bitmap = b.copy(Bitmap.Config.ARGB_8888, true).also { o ->
        val p = flat.drop(1).map { (it as Number).toFloat() }
        Canvas(o).drawPath(Path().apply {
            moveTo(p[0] * b.width, p[1] * b.height)
            for (k in 1..3) lineTo(p[2 * k] * b.width, p[2 * k + 1] * b.height)
            close()
        }, Paint().apply { color = Color.GRAY })
    }

    private const val WRITING = 20

    /** Made by a computer and not by a camera, which never gives the same tone twice in a row. */
    private fun drawn(b: Bitmap): Boolean {
        val row = IntArray(b.width)
        var same = 0; var all = 0
        for (y in 0 until b.height step 9) {
            b.getPixels(row, 0, b.width, 0, y, b.width, 1)
            for (x in 1 until b.width) { all++; if (row[x] == row[x - 1]) same++ }
        }
        return same > all * .6
    }

    /** Cards and passports keep their colours: they have the shape of one. */
    private fun card(b: Bitmap): Boolean = (max(b.width, b.height).toFloat() / min(b.width, b.height)) in 1.53f..1.65f

    /** Paper that is not white yet: mostly one pale tone without much colour. */
    private fun dull(b: Bitmap): Boolean {
        val s = small(b, 120)
        val px = IntArray(s.width * s.height).also { s.getPixels(it, 0, s.width, 0, 0, s.width, s.height) }
        var pale = 0; var white = 0; var skin = 0
        fun middle(shift: Int) = IntArray(px.size) { px[it] shr shift and 255 }.also { it.sort() }[px.size / 2].coerceAtLeast(1)
        val tone = middle(16).toFloat() / middle(0)
        for (p in px) {
            val r = p shr 16 and 255; val g = p shr 8 and 255; val c = p and 255
            val hi = max(r, max(g, c)); val lo = min(r, min(g, c))
            if (lo >= 248) white++
            if (hi > 90 && hi - lo < 28 + hi / 8) pale++
            if (hi > 90 && r > g && r > c * tone * 1.22f) skin++
        }
        // Someone's portrait before a pale wall is not paper.
        return pale > px.size * .72 && white < px.size * .5 && skin < px.size * .06
    }

    private fun small(b: Bitmap, longest: Int): Bitmap {
        val k = longest.toFloat() / max(b.width, b.height)
        var s = b
        while (s.width * .5f > b.width * k) s = Bitmap.createScaledBitmap(s, max(2, s.width / 2), max(2, s.height / 2), true)
        return if (k >= 1) b else Bitmap.createScaledBitmap(s, max(2, (b.width * k).toInt()), max(2, (b.height * k).toInt()), true)
    }

    /** Left top, right top, right bottom, left bottom, as parts of the width and the height. Null when no sheet stands out. */
    fun find(b: Bitmap): FloatArray? {
        val s = small(b, SIZE)
        val w = s.width; val h = s.height
        if (w < 40 || h < 40) return null
        val px = IntArray(w * h).also { s.getPixels(it, 0, w, 0, 0, w, h) }
        // Three passes of a small blur take away weave, wood and letters, and leave the edge of the sheet.
        val ch = Array(3) { c -> blur(FloatArray(w * h) { (px[it] shr (16 - 8 * c) and 255).toFloat() }, w, h) }
        val gx = FloatArray(w * h); val gy = FloatArray(w * h); val g = FloatArray(w * h)
        for (y in 1 until h - 1) for (x in 1 until w - 1) {
            val i = y * w + x
            for (v in ch) {
                val dx = v[i + 1 - w] + 2 * v[i + 1] + v[i + 1 + w] - v[i - 1 - w] - 2 * v[i - 1] - v[i - 1 + w]
                val dy = v[i + w - 1] + 2 * v[i + w] + v[i + w + 1] - v[i - w - 1] - 2 * v[i - w] - v[i - w + 1]
                val m = hypot(dx, dy)
                if (m > g[i]) { g[i] = m; gx[i] = dx; gy[i] = dy }
            }
        }
        // Only the ridge of every edge counts.
        val level = g.sortedArray()[(g.size * .8).toInt()].coerceIn(14f, 90f)
        val edge = BooleanArray(w * h)
        for (y in 2 until h - 2) for (x in 2 until w - 2) {
            val i = y * w + x
            if (g[i] < level) continue
            val nx = gx[i] / g[i]; val ny = gy[i] / g[i]
            val p = g[(y + Math.round(ny)) * w + x + Math.round(nx)]; val q = g[(y - Math.round(ny)) * w + x - Math.round(nx)]
            edge[i] = g[i] >= p && g[i] >= q
        }
        val lines = lines(edge, gx, gy, g, w, h)
        val flat = lines.filter { it.a in 50..130 } + Line(90, 0f, true) + Line(90, h - 1f, true)
        val tall = lines.filter { it.a < 40 || it.a > 140 } + Line(0, 0f, true) + Line(0, w - 1f, true)
        var best: Pair<FloatArray, List<Line>>? = null
        var most = 0f
        for (i in flat.indices) for (j in i + 1 until flat.size) for (k in tall.indices) for (l in k + 1 until tall.size) {
            val four = listOf(flat[i], flat[j], tall[k], tall[l])
            if (four.count { it.rim } > 2) continue
            val (q, side) = quad(four, w, h) ?: continue
            val area = area(q) / (w * h)
            // Half a frame inside a page is no sheet that runs out of the photo.
            if (area < (if (four.any { it.rim }) .5f else .14f) || area > .985f) continue
            val room = sqrt(area) * .5f
            if (1 + room <= most) continue
            var sum = 0f
            for (e in 0..3) {
                val v = if (side[e].rim) RIM else support(edge, gx, gy, g, ch, w, h, q[2 * e], q[2 * e + 1], q[(2 * e + 2) % 8], q[(2 * e + 3) % 8])
                if (v < .5f) { sum = 0f; break }
                sum += v
            }
            if (sum / 4 + room > most && sum / 4 > .62f) { most = sum / 4 + room; best = q to side }
        }
        val (q, side) = best ?: return null
        return FloatArray(8) { q[it] / if (it % 2 == 0) w else h }.let { exact(b, it, side.map(Line::rim)) }
    }

    /** The same corners, looked for again in a larger picture, a hair inside the sheet. */
    private fun exact(b: Bitmap, q: FloatArray, rim: List<Boolean>): FloatArray {
        val s = small(b, 900)
        val w = s.width; val h = s.height
        val px = IntArray(w * h).also { s.getPixels(it, 0, w, 0, 0, w, h) }
        fun tone(x: Float, y: Float, c: Int) = (px[Math.round(y).coerceIn(0, h - 1) * w + Math.round(x).coerceIn(0, w - 1)] shr (16 - 8 * c) and 255).toFloat()
        val reach = max(w, h) / 90
        // Each side as a point and a direction.
        val sides = (0..3).map { e ->
            val x0 = q[2 * e] * w; val y0 = q[2 * e + 1] * h; val x1 = q[(2 * e + 2) % 8] * w; val y1 = q[(2 * e + 3) % 8] * h
            val n = hypot(x1 - x0, y1 - y0); val dx = (x1 - x0) / n; val dy = (y1 - y0) / n
            if (rim[e]) return@map floatArrayOf(x0, y0, dx, dy)
            // How far off the edge is, at many places along the side. Then a straight line through most of them.
            var at = (1..60).mapNotNull { i ->
                val t = n * i / 61; val x = x0 + dx * t; val y = y0 + dy * t
                if (x < reach || y < reach || x > w - reach || y > h - reach) return@mapNotNull null
                val best = (-reach..reach).maxBy { o ->
                    (0..2).maxOf { c -> abs((2..5).sumOf { d -> (tone(x - dy * (o + d), y + dx * (o + d), c) - tone(x - dy * (o - d), y + dx * (o - d), c)).toDouble() }) }
                }
                t to best.toFloat()
            }
            var line = 0f to 0f
            repeat(4) {
                if (at.size < 12) return@repeat
                val mt = at.map { it.first }.average().toFloat(); val mo = at.map { it.second }.average().toFloat()
                val k = at.map { (it.first - mt) * (it.second - mo) }.sum() / at.map { (it.first - mt) * (it.first - mt) }.sum()
                line = mo - k * mt to k
                val off = at.map { abs(it.second - line.first - line.second * it.first) }.sorted()
                at = at.filter { abs(it.second - line.first - line.second * it.first) <= max(1.2f, off[at.size * 7 / 10]) }
            }
            val o0 = line.first + INSIDE * max(w, h); val o1 = o0 + line.second * n
            val ax = x0 - dy * o0; val ay = y0 + dx * o0; val bx = x1 - dy * o1; val by = y1 + dx * o1
            val m = hypot(bx - ax, by - ay)
            floatArrayOf(ax, ay, (bx - ax) / m, (by - ay) / m)
        }
        return FloatArray(8).also { out ->
            for (i in 0..3) {
                val (x, y, dx, dy) = sides[(i + 3) % 4]; val (u, v, du, dv) = sides[i]
                val t = ((u - x) * dv - (v - y) * du) / (dx * dv - dy * du)
                out[2 * i] = ((x + dx * t) / w).coerceIn(0f, 1f); out[2 * i + 1] = ((y + dy * t) / h).coerceIn(0f, 1f)
            }
        }
    }

    private const val INSIDE = .002f

    private fun blur(a: FloatArray, w: Int, h: Int): FloatArray {
        var v = a
        repeat(2) {
            val o = FloatArray(w * h)
            for (y in 0 until h) for (x in 0 until w) {
                val l = max(0, x - 1); val r = min(w - 1, x + 1); val t = max(0, y - 1); val b = min(h - 1, y + 1)
                o[y * w + x] = (v[t * w + l] + 2 * v[t * w + x] + v[t * w + r] + 2 * v[y * w + l] + 4 * v[y * w + x] + 2 * v[y * w + r] + v[b * w + l] + 2 * v[b * w + x] + v[b * w + r]) / 16
            }
            v = o
        }
        return v
    }

    /** The strongest straight lines. A point votes only for lines that run the way its edge runs. */
    private fun lines(edge: BooleanArray, gx: FloatArray, gy: FloatArray, g: FloatArray, w: Int, h: Int): List<Line> {
        val far = hypot(w.toFloat(), h.toFloat()).toInt() + 1
        val n = 2 * far + 1
        val votes = Array(TURNS) { IntArray(n) }
        val c = FloatArray(TURNS) { cos(it * PI / TURNS).toFloat() }; val s = FloatArray(TURNS) { sin(it * PI / TURNS).toFloat() }
        for (i in edge.indices) if (edge[i]) {
            val x = i % w; val y = i / w
            val a = ((kotlin.math.atan2(gy[i], gx[i]) * TURNS / PI).toInt() + 2 * TURNS) % TURNS
            for (d in -12..12) { val t = (a + d + TURNS) % TURNS; votes[t][Math.round(x * c[t] + y * s[t]) + far]++ }
        }
        val out = ArrayList<Line>()
        for (part in listOf((50..130).toList(), (0..39).toList() + (141 until TURNS).toList())) {
            val found = ArrayList<Line>()
            while (found.size < 14) {
                var top = 0; var ta = 0; var tr = 0
                for (a in part) for (r in 0 until n) if (votes[a][r] > top) { top = votes[a][r]; ta = a; tr = r }
                if (top < min(w, h) / 6) break
                found += Line(ta, (tr - far).toFloat())
                for (da in -5..5) {
                    val a = ta + da
                    val (t, r0) = if (a in 0 until TURNS) a to tr else (a + TURNS) % TURNS to 2 * far - tr
                    for (r in max(0, r0 - 5)..min(n - 1, r0 + 5)) votes[t][r] = 0
                }
            }
            out += found
        }
        return out
    }

    private fun meet(p: Line, q: Line): Pair<Float, Float>? {
        val d = p.c * q.s - q.c * p.s
        if (abs(d) < .3f) return null
        return (p.r * q.s - q.r * p.s) / d to (p.c * q.r - q.c * p.r) / d
    }

    /** The corners from the left top, and the line under each side: above, right, below, left. */
    private fun quad(l: List<Line>, w: Int, h: Int): Pair<FloatArray, List<Line>>? {
        val mid = { l: Line -> if (abs(l.s) > abs(l.c)) (l.r - l.c * w / 2) / l.s else (l.r - l.s * h / 2) / l.c }
        val (up, down) = l.take(2).sortedBy(mid)
        val (left, right) = l.drop(2).sortedBy(mid)
        if (mid(down) - mid(up) < h * .2f || mid(right) - mid(left) < w * .2f) return null
        val p = listOf(meet(up, left), meet(up, right), meet(down, right), meet(down, left))
        val q = FloatArray(8)
        p.forEachIndexed { i, v ->
            if (v == null || v.first < -w * .04f || v.first > w * 1.04f || v.second < -h * .04f || v.second > h * 1.04f) return null
            q[2 * i] = v.first; q[2 * i + 1] = v.second
        }
        // Opposite sides of a sheet seen from above are not very different.
        fun side(a: Int, b: Int) = hypot(q[2 * a] - q[2 * b], q[2 * a + 1] - q[2 * b + 1])
        if (min(side(0, 1), side(3, 2)) < .6f * max(side(0, 1), side(3, 2)) || min(side(0, 3), side(1, 2)) < .6f * max(side(0, 3), side(1, 2))) return null
        return q to listOf(up, right, down, left)
    }

    private fun area(q: FloatArray): Float {
        var a = 0f
        for (i in 0..3) { val j = (i + 1) % 4; a += q[2 * i] * q[2 * j + 1] - q[2 * j] * q[2 * i + 1] }
        return abs(a) / 2
    }

    /** How much of a side has an edge under it that runs the same way, with another tone outside than inside. A ruled line has the same tone on both sides. */
    private fun support(edge: BooleanArray, gx: FloatArray, gy: FloatArray, g: FloatArray, ch: Array<FloatArray>, w: Int, h: Int, x0: Float, y0: Float, x1: Float, y1: Float): Float {
        val n = max(8, hypot(x1 - x0, y1 - y0).toInt())
        val nx = -(y1 - y0) / n; val ny = (x1 - x0) / n // points into the sheet
        val hits = IntArray(2)
        var seen = 0
        for (k in 2 until n - 1) {
            val px = x0 + (x1 - x0) * k / n; val py = y0 + (y1 - y0) * k / n
            if (px < 2 || py < 2 || px > w - 3 || py > h - 3) continue
            seen++
            val at = intArrayOf(0, 1, -1, 2, -2).firstOrNull { d ->
                val x = Math.round(px + nx * d); val y = Math.round(py + ny * d)
                x in 2 until w - 2 && y in 2 until h - 2 && edge[y * w + x] && abs(gx[y * w + x] * nx + gy[y * w + x] * ny) / g[y * w + x] > .85f
            } ?: continue
            fun tone(c: FloatArray, d: Int): Float {
                val x = Math.round(px + nx * (at + d)).coerceIn(0, w - 1); val y = Math.round(py + ny * (at + d)).coerceIn(0, h - 1)
                return c[y * w + x]
            }
            val c = ch.maxBy { abs(tone(it, 4) + tone(it, 6) - tone(it, -4) - tone(it, -6)) }
            val step = (tone(c, 4) + tone(c, 6) - tone(c, -4) - tone(c, -6)) / 2
            // The edge of a sheet is sharp. A tone that only fades is something else.
            if (abs(step) > 9 && (tone(c, 2) - tone(c, -2)) / step > .55f) hits[if (step > 0) 1 else 0]++
        }
        return if (seen < n / 3) 0f else max(hits[0], hits[1]).toFloat() / seen
    }
}
