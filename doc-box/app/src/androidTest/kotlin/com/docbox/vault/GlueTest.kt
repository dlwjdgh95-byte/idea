package com.docbox.vault

import android.app.Application
import android.app.Instrumentation
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.provider.MediaStore
import android.webkit.WebResourceResponse
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File

/** What the page asks of the phone, called the way the page calls it. */
class GlueTest {
    private val ui = InstrumentationRegistry.getInstrumentation()
    private val c: Context = ui.targetContext
    private lateinit var dir: File
    private lateinit var v: Vault
    /** Not shown on the screen, so these tests need no working WebView. */
    private lateinit var a: MainActivity
    private lateinit var bridge: MainActivity.Bridge

    @Before fun open() {
        dir = File(c.cacheDir, "test${System.nanoTime()}")
        v = Vault(dir, PhoneKeyWrap())
        Vault.set(v)
        ui.runOnMainSync {
            val i = Intent(c, MainActivity::class.java)
            val info = c.packageManager.getActivityInfo(i.component!!, 0)
            a = ui.newActivity(
                MainActivity::class.java, c, null, c.applicationContext as Application, i, info, "", null, null, null
            ) as MainActivity
        }
        bridge = a.Bridge()
    }

    @After fun close() { Vault.set(null); locks(false); dir.deleteRecursively() }

    private fun locks(on: Boolean) {
        Session.settings(c).edit().putBoolean("lock", on).commit()
        Session.load(c)
        Session.lock()
    }

    private fun until(what: String, ms: Long = 60_000, f: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!f()) { check(System.currentTimeMillis() < end) { "never: $what" }; Thread.sleep(200) }
    }

    private fun page(url: String): WebResourceResponse = a.Pages().answer(Uri.parse(url))

    private fun put(name: String, b: ByteArray): Doc {
        val d = v.take(b, name, null)
        v.commit(d.id, d.name, v.topics[0].id)
        return v.doc(d.id)!!
    }

    private val jpg = ByteArrayOutputStream().also {
        Bitmap.createBitmap(300, 400, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it)
    }.toByteArray()

    private val pdf = ByteArrayOutputStream().also { o ->
        PdfDocument().run {
            finishPage(startPage(PdfDocument.PageInfo.Builder(420, 594, 1).create()))
            writeTo(o); close()
        }
    }.toByteArray()

    private fun two() = ByteArrayOutputStream().also { o ->
        PdfDocument().run {
            for (i in 1..2) startPage(PdfDocument.PageInfo.Builder(420, 594, i).create()).let {
                it.canvas.drawText("page $i", 40f, 80f, Paint().apply { textSize = 40f })
                finishPage(it)
            }
            writeTo(o); close()
        }
    }.toByteArray()

    @Test fun anEditedPdfIsAPdfAgain() {
        val d = put("등본.pdf", two())
        val turn = "{\"s\":[[\"turn\"],[\"hide\",0,0,0.5,0.5]],\"c\":\"\"}"
        val seen = BitmapFactory.decodeStream(page("https://box.local/e/${d.id}/1?s=" + Uri.encode(turn)).data)
        assertTrue(seen.width > seen.height)
        assertTrue(Color.red(seen.getPixel(20, 20)) < 20)
        bridge.editSave(d.id, "{\"1\":$turn}")
        until("edited") { v.doc(d.id)!!.orig != null }
        val e = v.doc(d.id)!!
        assertEquals("application/pdf", e.mime)
        assertEquals(2, e.pages)
        val (one, second) = (0..1).map { Pictures.page(v.bytes(d.id), it, 1000).bitmap }
        assertTrue(one.height > one.width && second.width > second.height)
        assertTrue(Color.red(second.getPixel(20, 20)) < 20 && Color.red(second.getPixel(900, 600)) > 235)
        // The size of the paper stays, to the point.
        val first = Pictures.page(two(), 0, 1000).scale
        assertEquals(first, Pictures.page(v.bytes(d.id), 0, 1000).scale, .02f)
        bridge.revert(d.id)
        assertEquals(null, v.doc(d.id)!!.orig)
    }

    @Test fun aBigPhotoKeepsItsPointsWhenEdited() {
        val b = Bitmap.createBitmap(4000, 3000, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(230, 225, 210)) }
        val d = put("큰.jpg", ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray())
        bridge.editSave(d.id, "{\"0\":{\"s\":[[\"turn\"]],\"c\":\"paper\"}}")
        until("edited", 170_000) { v.doc(d.id)!!.orig != null }
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        v.bytes(d.id).let { BitmapFactory.decodeByteArray(it, 0, it.size, o) }
        assertEquals(3000 to 4000, o.outWidth to o.outHeight)
    }

    @Test fun pageGetsItsFilesAtOnceUnlessALockIsOn() {
        val d = put("여권.jpg", jpg)
        val p = put("등본.pdf", pdf)
        assertEquals("text/html", page("https://box.local/index.html").mimeType)
        assertArrayEquals(jpg, page("https://box.local/p/${d.id}/${d.blob}/0").data.readBytes())
        assertTrue(BitmapFactory.decodeStream(page("https://box.local/p/${p.id}/${p.blob}/0").data).height > 1000)
        assertEquals("image/jpeg", page("https://box.local/t/${p.id}").mimeType)
        assertEquals(404, page("https://example.com/index.html").statusCode)
        assertEquals(2, JSONObject(bridge.state()).getJSONArray("docs").length())
        locks(true)
        assertEquals(404, page("https://box.local/p/${d.id}/${d.blob}/0").statusCode)
        assertEquals(404, page("https://box.local/t/${p.id}").statusCode)
        assertEquals("{\"locked\":true}", bridge.state())
    }

    @Test fun downloadCopyAndShare() {
        val name = "시험 ${System.nanoTime()}"
        val d = put("$name.jpg", jpg)
        bridge.download(JSONArray(listOf(d.id)).toString())
        val saved = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        fun find() = c.contentResolver.query(
            saved, arrayOf("_id"), "_display_name=? AND is_pending=0", arrayOf("$name.jpg"), null
        )!!.use { if (it.moveToFirst()) Uri.withAppendedPath(saved, it.getString(0)) else null }
        until("downloaded") { find() != null }
        val u = find()!!
        assertArrayEquals(jpg, c.contentResolver.openInputStream(u)!!.use { it.readBytes() })
        c.contentResolver.delete(u, null, null)

        // Android lets only the app in front read the clipboard; the test asks for the shell's right to.
        ui.uiAutomation.adoptShellPermissionIdentity("android.permission.READ_CLIPBOARD_IN_BACKGROUND")
        try {
            val board = c.getSystemService(ClipboardManager::class.java)
            assertEquals("picture", bridge.copy(d.id))
            val clip = board.primaryClip!!
            assertTrue(clip.description.hasMimeType("image/jpeg"))
            assertArrayEquals(jpg, c.contentResolver.openInputStream(clip.getItemAt(0).uri)!!.use { it.readBytes() })
            bridge.copyText("000-0000")
            assertEquals("000-0000", board.primaryClip!!.getItemAt(0).text)
        } finally { ui.uiAutomation.dropShellPermissionIdentity() }

        val m = ui.addMonitor(IntentFilter(Intent.ACTION_CHOOSER), Instrumentation.ActivityResult(0, null), true)
        val both = listOf(d, put("등본.pdf", pdf))
        val sheet = bridge.shareSheet(both, ArrayList(both.map(HandoutProvider::file)))
        c.startActivity(sheet.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        until("share sheet") { m.hits == 1 }
    }
}
