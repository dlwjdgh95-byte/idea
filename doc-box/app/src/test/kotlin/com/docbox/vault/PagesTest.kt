package com.docbox.vault

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs
import kotlin.random.Random

/** Several pictures in one document, sheets that lie crooked in a photo, and what was read. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PagesTest {
    @get:Rule val tmp = TemporaryFolder()
    private lateinit var dir: File
    private lateinit var v: Vault

    @Before fun open() { dir = tmp.newFolder("a"); v = Vault(dir, PlainWrap) }

    private fun jpg(c: Int, w: Int = 300, h: Int = 400) = Pictures.jpg(Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(c) }, 95)
    private fun take(c: Int) = v.take(jpg(c), "20261228_1.jpg", null)
    private fun put(c: Int, name: String) = take(c).let { v.commit(it.id, name, v.topics[0].id); v.doc(it.id)!! }
    private fun near(a: Int, b: Int) = listOf(Color.red(a) - Color.red(b), Color.green(a) - Color.green(b), Color.blue(a) - Color.blue(b)).all { abs(it) < 12 }
    /** The colours of the pages, in order. */
    private fun colours(d: Doc) = PicturePdf.pagesOf(v.bytes(d.id), d).map { p -> Pictures.decode(p.jpg, 50).getPixel(10, 10) }.toList()
    private fun same(want: List<Int>, got: List<Int>) { assertEquals(want.size, got.size); want.zip(got).forEach { (a, b) -> assertTrue("$want $got", near(a, b)) } }

    @Test fun `new photos become one document, and wait in the bin`() {
        val (a, b, c) = listOf(Color.RED, Color.GREEN, Color.BLUE).map(::take)
        val d = v.bind(listOf(b.id, a.id, c.id))!!
        assertEquals(listOf("application/pdf", 3, "new"), listOf(d.mime, d.pages, d.stage))
        same(listOf(Color.GREEN, Color.RED, Color.BLUE), colours(d))
        assertEquals(listOf(d.id), v.unnamed.map { it.id })
        assertEquals(setOf(a.id, b.id, c.id), v.bin.map { it.id }.toSet())
        v.drop(v.bin.map { it.id })
        assertEquals(d.now.names.toSet(), File(dir, "files").list()!!.toSet())
        v.commit(d.id, "계약서", v.topics[1].id)
        assertEquals("계약서.pdf", Vault(dir, PlainWrap).doc(d.id)!!.file)
    }

    @Test fun `pages are added to a document that is here, and its edits can still be changed`() {
        val a = put(Color.RED, "등록증")
        v.edit(a.id, a.name, v.topics[2].id, listOf("번호" to "1")); v.pin(a.id, true)
        put(Color.WHITE, "앞")
        v.edit(a.id, """{"0":{"s":[["hide",0,0,1,1]],"c":""}}""", 4000)
        val (b, c) = take(Color.GREEN) to take(Color.BLUE)
        v.edit(c.id, """{"0":{"s":[["crop",0,0,1,0.5]],"c":""}}""", 4000)
        val d = v.bind(listOf(a.id, b.id, c.id))!!
        assertEquals(listOf("등록증", v.topics[2].id, listOf("번호" to "1"), true, "", 3), listOf(d.name, d.topic, d.memo, d.pin, d.stage, d.pages))
        assertEquals(1, v.docs.indexOfFirst { it.id == d.id }) // where it stood
        same(listOf(Color.BLACK, Color.GREEN, Color.BLUE), colours(d))
        assertEquals(setOf(0, 2), Edit.pages(v.doc(d.id)!!.steps!!).keys)
        // One edit is taken back, the other stays, and what was never edited is as it was.
        v.edit(d.id, """{"2":{"s":[["crop",0,0,1,0.5]],"c":""}}""")
        same(listOf(Color.RED, Color.GREEN, Color.BLUE), colours(v.doc(d.id)!!))
        v.revert(d.id)
        assertEquals(3, v.doc(d.id)!!.pages)
        // The old one comes back whole.
        v.unbin(listOf(a.id)); v.bin(listOf(d.id))
        assertEquals(v.topics[2].id, v.doc(a.id)!!.topic)
        same(listOf(Color.BLACK), colours(v.doc(a.id)!!))
        val again = Vault(dir, PlainWrap)
        assertEquals(3, again.doc(d.id)!!.pages); assertTrue(again.bytes(d.id).isNotEmpty())
    }

    @Test fun `what a picture of its pages does not hold is not removed from the bin by itself`() {
        val ours = PicturePdf().also { pdf -> put(Color.RED, "장").let { PicturePdf.pagesOf(v.bytes(it.id), it).forEach(pdf::add) } }.look().bytes
        val theirs = String(ours, Charsets.ISO_8859_1).replaceFirst("%PDF-1.4", "%PDF-1.7").toByteArray(Charsets.ISO_8859_1)
        assertEquals(listOf(true, false), listOf(ours, theirs).map(PicturePdf::wrote))
        val month = System.currentTimeMillis() + Vault.KEEP + 600_000
        // One from before 1.2: nobody knows how it came out of its original.
        val (old, page) = put(Color.GREEN, "옛 서류") to put(Color.BLUE, "쪽")
        v.replace(old.id, Pictures.look(jpg(Color.BLACK), "", null))
        val d = v.bind(listOf(old.id, page.id))!!
        v.sweep(month)
        assertEquals(listOf(old.id), v.bin.map { it.id })
        assertTrue(Vault(dir, PlainWrap).doc(old.id)!!.stay)
        v.unbin(listOf(old.id)); v.bin(listOf(old.id)); v.sweep(month + 600_000)
        assertEquals(emptyList<Doc>(), v.bin); assertNotNull(v.doc(d.id))
    }

    @Test fun `what is half written is sealed, outlives the app, and follows the document`() {
        val (a, b) = put(Color.RED, "등록증") to put(Color.GREEN, "쪽")
        v.draft = """{"id":"${a.id}","n":"새 이름 900101"}"""
        assertFalse(dir.walk().filter { it.isFile }.any { "900101" in String(it.readBytes(), Charsets.ISO_8859_1) })
        val again = Vault(dir, PlainWrap)
        val d = again.bind(listOf(a.id, b.id))!!
        assertEquals("""{"id":"${d.id}","n":"새 이름 900101"}""", Vault(dir, PlainWrap).draft)
        again.draft = ""
        assertEquals("", Vault(dir, PlainWrap).draft)
    }

    @Test fun `an opened PDF takes the place of the locked one, which can come back`() {
        val locked = "%PDF-1.4 locked".toByteArray()
        val s = v.take(locked, "급여.pdf", "application/pdf"); v.commit(s.id, "급여", v.topics[0].id)
        assertEquals(0, s.pages)
        assertFalse(v.opened(s.id, locked)); assertNull(v.doc(s.id)!!.orig)
        // Robolectric cannot count pages, so whether it opens is for the phone's own test.
        v.replace(s.id, PicturePdf().apply { add(jpg(Color.RED), 300, 400, 300f, 400f) }.look())
        assertEquals(listOf(1, 0), listOf(v.doc(s.id)!!.pages, v.doc(s.id)!!.orig!!.pages))
        v.revert(s.id)
        assertArrayEquals(locked, v.bytes(s.id))
    }

    private fun seen(v: Vault, id: String, x: Float, y: Float) = Pictures.decode(v.bytes(id), 4000).let { it.getPixel((it.width * x).toInt(), (it.height * y).toInt()) }

    @Test fun `what an older version hid stays hidden however often it is edited`() {
        val v = Vault(tmp.newFolder("hidden"), PlainWrap)
        val d = v.take(jpg(Color.RED), "a.jpg", null)
        v.commit(d.id, "신분증", v.topics[0].id)
        v.replace(d.id, Edit.save(v.bytes(d.id), v.doc(d.id)!!, Edit.pages("""{"0":{"s":[["hide",0,0,1,0.5]],"c":""}}""")))
        for (w in listOf("0.9", "0.8", "0.7")) {
            v.edit(d.id, """{"0":{"s":[["crop",0,0,$w,1]],"c":""}}""")
            assertTrue(Color.red(seen(v, d.id, .5f, .2f)) < 30)
            assertNull(v.doc(d.id)!!.steps)
        }
        v.revert(d.id)
        assertTrue(Color.red(seen(v, d.id, .5f, .2f)) > 200)
    }

    @Test fun `a page taken out does not come back with an edit`() {
        val v = Vault(tmp.newFolder("out"), PlainWrap)
        val d = v.bind(listOf(Color.RED, Color.GREEN, Color.BLUE).map { v.take(jpg(it), "a.jpg", null).id })!!
        v.pages(d.id, listOf(2))
        repeat(2) { v.edit(d.id, """{"0":{"s":[["turn"]],"c":""}}""") }
        assertEquals(1, v.doc(d.id)!!.pages)
    }

    @Test fun `photos bound while they are put in wait in the bin with their originals`() {
        val v = Vault(tmp.newFolder("bin"), PlainWrap)
        val a = v.take(jpg(Color.RED), "a.jpg", null)
        val b = v.take(jpg(Color.GREEN), "b.jpg", null)
        v.edit(a.id, """{"0":{"s":[["crop",0,0,0.5,0.5]],"c":""}}""", 4000)
        v.commit(v.bind(listOf(a.id, b.id))!!.id, "둘", v.topics[0].id)
        assertEquals(setOf(a.id, b.id), v.bin.map { it.id }.toSet())
        v.unbin(listOf(a.id)); v.revert(a.id)
        assertEquals(300, v.doc(a.id)!!.w)
        assertEquals(v.topics[0].id, v.doc(a.id)!!.topic)
    }

    @Test fun `documents in the box are bound, and binding can be taken back`() {
        val a = put(Color.RED, "앞"); val b = put(Color.BLUE, "뒤")
        v.edit(a.id, "앞", v.topics[1].id, listOf("번호" to "1")); v.edit(b.id, "뒤", v.topics[1].id, listOf("번호" to "1", "주소" to "가"))
        v.read(a.id, a.blob, "앞면"); v.read(b.id, b.blob, "뒷면")
        val d = v.bind(listOf(a.id, b.id))!!
        assertEquals(listOf("번호" to "1", "주소" to "가"), d.memo)
        assertEquals("앞면\n뒷면", d.text)
        assertEquals(v.topics[1].id, d.topic)
        assertEquals(listOf(d.id), v.docs.map { it.id })
        assertEquals(setOf(a.id, b.id), v.bin.map { it.id }.toSet())
        v.unbin(listOf(a.id, b.id)); v.bin(listOf(d.id))
        assertArrayEquals(jpg(Color.RED), v.bytes(a.id))
        assertNull(v.bind(listOf(a.id)))
    }

    @Test fun `pages change places and go away, without losing quality, and come back`() {
        val d = v.bind(listOf(take(Color.RED), take(Color.GREEN), take(Color.BLUE)).map { it.id })!!
        val was = PicturePdf.pagesOf(v.bytes(d.id), d).map { it.jpg }.toList()
        v.pages(d.id, listOf(2, 0))
        val now = v.doc(d.id)!!
        assertEquals(2, now.pages)
        val got = PicturePdf.pagesOf(v.bytes(d.id), now).map { it.jpg }.toList()
        assertArrayEquals(was[2], got[0]); assertArrayEquals(was[0], got[1])
        v.pages(d.id, emptyList()); assertEquals(2, v.doc(d.id)!!.pages)
        v.revert(d.id); assertEquals(3, v.doc(d.id)!!.pages)
    }

    @Test fun `an edit starts from the original again, and none at all is the original`() {
        val d = put(Color.RED, "사진")
        v.edit(d.id, """{"0":{"s":[["turn"]],"c":""}}""")
        assertEquals(400 to 300, v.doc(d.id)!!.run { w to h })
        val steps = """{"0":{"s":[["crop",0,0,0.5,0.5]],"c":""}}"""
        v.edit(d.id, steps)
        val now = Vault(dir, PlainWrap).doc(d.id)!!
        assertEquals(150 to 200, now.w to now.h)
        assertEquals(steps, now.steps)
        assertEquals(d.blob, now.base.blob)
        assertEquals((d.now.names + now.now.names).toSet(), File(dir, "files").list()!!.toSet())
        v.edit(d.id, """{"0":{"s":[],"c":""}}""")
        assertArrayEquals(jpg(Color.RED), v.bytes(d.id))
        assertNull(v.doc(d.id)!!.orig)
    }

    @Test fun `what was read stays with its file only`() {
        val d = put(Color.RED, "사진")
        assertEquals(d.id, v.unread()?.id)
        assertNull(v.unread(setOf(d.id)))
        v.read(d.id, "0000000000000000", "다른 파일"); assertNull(v.doc(d.id)!!.text)
        v.read(d.id, d.blob, ""); assertNull(v.unread())
        assertEquals("", Vault(dir, PlainWrap).doc(d.id)!!.text)
        v.edit(d.id, """{"0":{"s":[["turn"]],"c":""}}"""); assertEquals(d.id, v.unread()?.id)
    }

    @Test fun `rows keep pieces side by side together, also in a crooked photo`() {
        fun s(t: String, x: Float, y: Float) = Reader.Seen(t, x, y, 20f)
        assertEquals("성명\t홍길동\n주소\t가상구", Reader.rows(listOf(s("홍길동", 300f, 104f), s("주소", 50f, 150f), s("성명", 50f, 100f), s("가상구", 300f, 153f))))
        val lean = 8.0; val c = Math.cos(Math.toRadians(lean)); val i = Math.sin(Math.toRadians(lean))
        fun t(t: String, x: Double, y: Double) = Reader.Seen(t, (x * c - y * i).toFloat(), (x * i + y * c).toFloat(), 20f, lean.toFloat())
        assertEquals("성명\t홍길동\n주소\t가상구", Reader.rows(listOf(t("성명", 50.0, 100.0), t("홍길동", 600.0, 100.0), t("주소", 50.0, 150.0), t("가상구", 600.0, 150.0))))
        assertEquals("", Reader.rows(emptyList()))
    }

    // Sheets in photos

    private fun noisy(b: Bitmap) = b.also {
        val r = Random(3); val row = IntArray(b.width)
        for (y in 0 until b.height) {
            b.getPixels(row, 0, b.width, 0, y, b.width, 1)
            for (x in row.indices) { val n = r.nextInt(9) - 4; row[x] = listOf(16, 8, 0).fold(255) { a, s -> a shl 8 or ((row[x] shr s and 255) + n).coerceIn(0, 255) } }
            b.setPixels(row, 0, b.width, 0, y, b.width, 1)
        }
    }
    private fun page() = Bitmap.createBitmap(620, 877, Bitmap.Config.ARGB_8888).also {
        it.eraseColor(Color.rgb(226, 222, 212))
        val p = Paint().apply { color = Color.rgb(40, 40, 40); strokeWidth = 3f; style = Paint.Style.STROKE }
        Canvas(it).apply { drawRect(50f, 120f, 570f, 620f, p); for (y in 170..600 step 50) drawLine(50f, y.toFloat(), 570f, y.toFloat(), p) }
    }
    private fun shot(desk: Int, vararg q: Float) = noisy(Bitmap.createBitmap(900, 1200, Bitmap.Config.ARGB_8888).also {
        it.eraseColor(desk)
        val m = Matrix().apply { setPolyToPoly(floatArrayOf(0f, 0f, 620f, 0f, 620f, 877f, 0f, 877f), 0, q, 0, 4) }
        Canvas(it).drawBitmap(page(), m, Paint(Paint.FILTER_BITMAP_FLAG))
    })

    @Test fun `the corners of a sheet are found, and the frame printed on it is not taken for one`() {
        val q = floatArrayOf(130f, 120f, 760f, 160f, 740f, 1060f, 100f, 1010f)
        for (desk in listOf(Color.rgb(110, 80, 50), Color.rgb(50, 52, 58), Color.rgb(160, 162, 168))) {
            val got = Corners.find(shot(desk, *q))!!
            for (i in q.indices) assertEquals("$desk ${got.toList()}", q[i] / (if (i % 2 == 0) 900 else 1200), got[i], .015f)
        }
        assertNull(Corners.find(noisy(page())))
    }

    @Test fun `a sheet that runs out of the photo ends at its rim`() {
        val got = Corners.find(shot(Color.rgb(90, 70, 50), 120f, 150f, 790f, 130f, 830f, 1300f, 90f, 1310f))!!
        assertEquals(1f, got[5], .01f); assertEquals(1f, got[7], .01f); assertEquals(120f / 900, got[0], .015f)
    }

    @Test fun `a new photo changes only where there is writing, and none of it is cut off`() {
        val photo = shot(Color.rgb(110, 80, 50), 130f, 120f, 760f, 160f, 740f, 1060f, 100f, 1010f)
        val page = "가족관계증명서 홍길동 1990년 5월 14일 서울특별시"
        assertTrue(Corners.safe(photo) { "SALE" }.edit.empty)
        // [read] tells the photo, what is outside of the sheet, and the sheet itself apart.
        fun reads(outside: String, white: String) = { b: Bitmap ->
            if (b.width != photo.width || b.height != photo.height) page
            else if (Color.red(b.getPixel(430, 640)) == 136 && Color.red(b.getPixel(500, 700)) == 136) outside
            else if (b.sameAs(photo)) page else white
        }
        val good = Corners.safe(photo, reads("", page))
        assertTrue(good.edit.json().contains("flat")); assertEquals(page, good.text)
        // A second page beside it: nothing is cut off, however well the first one reads.
        assertFalse(Corners.safe(photo, reads("왼쪽 면에 적힌 글", page)).edit.json().contains("flat"))
        // And nothing at all where the letters would fade.
        assertTrue(Corners.safe(photo, reads("왼쪽 면에 적힌 글", "흐림")).edit.empty)
    }

    @Test fun `paper gets flat and white, a drawn picture and a portrait stay`() {
        val e = Corners.first(shot(Color.rgb(110, 80, 50), 130f, 120f, 760f, 160f, 740f, 1060f, 100f, 1010f))
        assertTrue(e.json(), "flat" in e.json() && "paper" in e.json())
        assertTrue(Corners.first(page()).empty)
        assertTrue(Corners.first(noisy(Bitmap.createBitmap(700, 900, Bitmap.Config.ARGB_8888).also {
            it.eraseColor(Color.rgb(205, 210, 215)); Canvas(it).drawOval(200f, 150f, 500f, 550f, Paint().apply { color = Color.rgb(220, 180, 150) })
        })).empty)
        assertNotNull(e)
    }
}
