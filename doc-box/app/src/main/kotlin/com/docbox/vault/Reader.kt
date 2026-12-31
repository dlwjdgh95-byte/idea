package com.docbox.vault

import android.graphics.Bitmap
import android.graphics.Matrix
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.sin

/** Reads the letters in a document, on the phone itself. What they mean is worked out by assets/read.js. */
object Reader {
    /** A piece of writing: its middle, its height and how far it leans, in pixels and degrees. */
    class Seen(val text: String, val x: Float, val y: Float, val h: Float, val lean: Float = 0f)

    const val PAGES = 10
    private const val LONGEST = 2400
    const val MOST = 20_000

    /** How long one picture may take, because putting in waits for it. */
    var patience = 20L

    private val engine by lazy { TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build()) }

    /** Everything written in the document, one row to a line. Pieces of a row that stand apart have a tab between. */
    fun read(raw: ByteArray, d: Doc): String =
        if (d.mime == "application/pdf") (0 until minOf(d.pages, PAGES)).joinToString("\n") { read(Pictures.page(raw, it, LONGEST).bitmap) }.take(MOST)
        else read(Pictures.decode(raw, LONGEST)).take(MOST)

    fun read(b: Bitmap): String {
        val best = rows(see(b))
        if (best.count(Char::isLetterOrDigit) >= ENOUGH) return best
        // Perhaps it lies on its side.
        return listOf(90f, 270f).map { rows(see(turned(b, it))) }.plus(best).maxBy { it.count(Char::isLetterOrDigit) }
    }

    private const val ENOUGH = 8

    private fun turned(b: Bitmap, by: Float) = Bitmap.createBitmap(b, 0, 0, b.width, b.height, Matrix().apply { postRotate(by) }, true)

    private fun see(b: Bitmap): List<Seen> =
        Tasks.await(engine.process(InputImage.fromBitmap(b, 0)), patience, TimeUnit.SECONDS).textBlocks.flatMap { it.lines }.mapNotNull { l ->
            val c = l.cornerPoints ?: return@mapNotNull null
            val h = kotlin.math.hypot((c[3].x - c[0].x).toFloat(), (c[3].y - c[0].y).toFloat())
            Seen(l.text, c.sumOf { it.x } / 4f, c.sumOf { it.y } / 4f, h, l.angle)
        }

    /** Puts pieces that stand side by side on one line, also when the photo is a little crooked. */
    fun rows(all: List<Seen>): String {
        if (all.isEmpty()) return ""
        val lean = Math.toRadians(all.map { it.lean }.sorted()[all.size / 2].toDouble())
        val (c, s) = cos(-lean).toFloat() to sin(-lean).toFloat()
        val flat = all.map { Seen(it.text, it.x * c - it.y * s, it.x * s + it.y * c, it.h) }.sortedBy { it.y }
        val rows = ArrayList<MutableList<Seen>>()
        for (p in flat) {
            val row = rows.lastOrNull()?.takeIf { r -> r.last().let { p.y - it.y < .5f * minOf(p.h, it.h) } }
            if (row != null) row += p else rows += mutableListOf(p)
        }
        return rows.joinToString("\n") { r -> r.sortedBy { it.x }.joinToString("\t") { it.text.replace(Regex("\\s+"), " ").trim() } }
    }
}
