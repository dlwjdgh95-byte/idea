package com.docbox.vault

import android.app.Application
import android.app.Instrumentation
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
        Session.unlock()
    }

    @After fun close() { Vault.set(null); Session.lock(); dir.deleteRecursively() }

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

    @Test fun pageGetsItsFilesOnlyWhileOpen() {
        val d = put("여권.jpg", jpg)
        val p = put("등본.pdf", pdf)
        assertEquals("text/html", page("https://box.local/index.html").mimeType)
        assertArrayEquals(jpg, page("https://box.local/p/${d.id}/0").data.readBytes())
        assertTrue(BitmapFactory.decodeStream(page("https://box.local/p/${p.id}/0").data).height > 1000)
        assertEquals("image/jpeg", page("https://box.local/t/${p.id}").mimeType)
        assertEquals(404, page("https://example.com/index.html").statusCode)
        assertEquals(2, JSONObject(bridge.state()).getJSONArray("docs").length())
        Session.lock()
        assertEquals(404, page("https://box.local/p/${d.id}/0").statusCode)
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
