package com.docbox.vault

/**
 * Blanks where a photo was taken before it leaves the box. Only those bytes change: the picture is not
 * compressed again, and the file keeps its size.
 */
object Place {
    fun blank(raw: ByteArray): ByteArray {
        val out = raw.copyOf()
        runCatching { exif(out) }
        runCatching { png(out) }
        runCatching { xmp(out) }
        return out
    }

    /** PNG has the same block in a piece of its own, with a checksum after it. */
    private fun png(b: ByteArray) {
        if (find(b, "PNG", 0) != 1) return
        val i = find(b, "eXIf", 0)
        if (i < 0) return
        val n = java.nio.ByteBuffer.wrap(b).getInt(i - 4)
        tiff(b, i + 4)
        val sum = java.util.zip.CRC32().apply { update(b, i, n + 4) }.value
        java.nio.ByteBuffer.wrap(b).putInt(i + 4 + n, sum.toInt())
    }

    /** JPG, HEIC and many WebP files hold "Exif", two zeros, then a TIFF block. */
    private fun exif(b: ByteArray) {
        var i = 0
        while (true) {
            i = find(b, "Exif\u0000\u0000", i)
            if (i < 0) return
            runCatching { tiff(b, i + 6) }
            i += 6
        }
    }

    private fun tiff(b: ByteArray, at: Int) {
        val small = when (String(b, at, 2, Charsets.ISO_8859_1)) { "II" -> true; "MM" -> false; else -> return }
        fun u(p: Int) = b[p].toInt() and 255
        fun u16(p: Int) = if (small) u(p) or (u(p + 1) shl 8) else (u(p) shl 8) or u(p + 1)
        fun u32(p: Int) = if (small) u16(p) or (u16(p + 2) shl 16) else (u16(p) shl 16) or u16(p + 2)
        fun wipe(from: Int, n: Int) { if (n > 0) b.fill(0, from, minOf(b.size, from + n)) }
        if (u16(at + 2) != 42) return
        val first = at + u32(at + 4)
        for (e in 0 until u16(first)) {
            val p = first + 2 + 12 * e
            if (u16(p) != 0x8825) continue
            val gps = at + u32(p + 8)
            val n = u16(gps)
            for (g in 0 until n) {
                val q = gps + 2 + 12 * g
                val size = u32(q + 4) * when (u16(q + 2)) { 3, 8 -> 2; 4, 9, 11 -> 4; 5, 10, 12 -> 8; else -> 1 }
                if (size > 4) wipe(at + u32(q + 8), size)
            }
            wipe(gps, 2 + 12 * n) // an empty list of tags
        }
    }

    /** The same place may be written a second time, as text. */
    private fun xmp(b: ByteArray) {
        var i = 0
        while (true) {
            i = find(b, "exif:GPS", i)
            if (i < 0) return
            val end = (i until minOf(b.size, i + 400)).firstOrNull { b[it] == '='.code.toByte() || b[it] == '>'.code.toByte() } ?: return
            val stop = if (b[end] == '>'.code.toByte()) '<' else b[end + 1].toInt().toChar()
            var p = if (stop == '<') end + 1 else end + 2
            while (p < b.size && b[p] != stop.code.toByte()) b[p++] = ' '.code.toByte()
            i = p
        }
    }

    private fun find(b: ByteArray, s: String, from: Int): Int {
        val f = s[0].code.toByte()
        var i = from
        while (i <= b.size - s.length) {
            if (b[i] == f && s.indices.all { b[i + it] == s[it].code.toByte() }) return i
            i++
        }
        return -1
    }
}
