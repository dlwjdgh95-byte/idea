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
import android.util.Base64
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

    /** Two made-up pages, red and blue, behind the password 900101. The first is locked the old way (RC4), the second the new way (AES-256). */
    private val old = """
        JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDZkMDA1N2VmYmU+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMgovS2lkcyBbIDQgMCBS
        IDYgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwK
        Pj4KL01lZGlhQm94IFsgMC4wIDAuMCAyMDAgMzAwIF0KL1BhcmVudCAyIDAgUgovQ29udGVudHMgNSAwIFIKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL0xlbmd0aCAyNQo+PgpzdHJlYW0K
        EIChwZs9tnx0F8nFFG+DFlgrn6nmbo150QplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PAo+PgovTWVkaWFCb3ggWyAwLjAgMC4wIDIw
        MCAzMDAgXQovUGFyZW50IDIgMCBSCi9Db250ZW50cyA3IDAgUgo+PgplbmRvYmoKNyAwIG9iago8PAovTGVuZ3RoIDI1Cj4+CnN0cmVhbQq43im3lfe6oTzi4LVOdUantxLuGCCEj+3V
        CmVuZHN0cmVhbQplbmRvYmoKOCAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8ZmRhYThhYzM1NDRmMDQxYWFl
        NGViNzg5Njg4MDIzZGExNzM3OGQwYzEzNWMzODNkOTMwYWQ4N2E0OGNjYjdmMT4KL1UgPGE0NTRiYjI2MTVhNWFmMzYxYWU3M2E4OGM5MzJkMjUyMjhiZjRlNWU0ZTc1OGE0MTY0MDA0
        ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA1OSAwMDAwMCBuIAowMDAwMDAwMTI0IDAw
        MDAwIG4gCjAwMDAwMDAxNzMgMDAwMDAgbiAKMDAwMDAwMDI4MyAwMDAwMCBuIAowMDAwMDAwMzU4IDAwMDAwIG4gCjAwMDAwMDA0NjggMDAwMDAgbiAKMDAwMDAwMDU0MyAwMDAwMCBu
        IAp0cmFpbGVyCjw8Ci9TaXplIDkKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDY2MzIzMDM4MzM2NjYzMzAzMjMxMzEzODMyNjMzOTM2NjI2MTMzNjQzMjM3MzE2MTYyNjI2
        MzMxMzMzMDM5Mzk+IDw2NjMyMzAzODMzNjY2MzMwMzIzMTMxMzgzMjYzMzkzNjYyNjEzMzY0MzIzNzMxNjE2MjYyNjMzMTMzMzAzOTM5PiBdCi9FbmNyeXB0IDggMCBSCj4+CnN0YXJ0
        eHJlZgo3NTgKJSVFT0YK
    """
    private val new = """
        JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDJmNzMzY2Q0MjE4YmYxYjY5YzUyYTI4YWQ0ZTk4NjFmMTFhMTAxNTRmMzk2YTA5N2MzMWUzNjBhYjZiNDZhZmI+Cj4+
        CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMgovS2lkcyBbIDQgMCBSIDYgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2Vz
        IDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAyMDAgMzAwIF0KL1BhcmVudCAyIDAgUgovQ29u
        dGVudHMgNSAwIFIKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL0xlbmd0aCA0OAo+PgpzdHJlYW0KFuMVmM4lO5l+xHtOoNfiklRMZ/1aN2ckRfI/SYuIifRIGMzXn5vVbGugJkdt0o7NCmVu
        ZHN0cmVhbQplbmRvYmoKNiAwIG9iago8PAovVHlwZSAvUGFnZQovUmVzb3VyY2VzIDw8Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgMjAwIDMwMCBdCi9QYXJlbnQgMiAwIFIKL0NvbnRl
        bnRzIDcgMCBSCj4+CmVuZG9iago3IDAgb2JqCjw8Ci9MZW5ndGggNDgKPj4Kc3RyZWFtCnxSEwIq6hbQSMgHoPeKrlFjj6geTfROUXUX8JwTSVcpWw0Yb+w8gcyVfwpTzL0PYwplbmRz
        dHJlYW0KZW5kb2JqCjggMCBvYmoKPDwKL1YgNQovUiA2Ci9MZW5ndGggMjU2Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPDlmOGQ1YTAwMjAxY2Q0YzU2MzdkMmIy
        ZWFjNGJjMGZhMzJhN2M1NGRlYzQ3MWU1Y2RhYmQxNWJiOGU2Yjk2NjlmOTM3Y2ZiNDhmNjc5NDQ4MmVlZGIwYTFiNjNjNzBmYz4KL1UgPGZlNTE5ZDg5YmIyOTg1MTU0OGZhMjVjOGI1
        N2ZmZTBmY2UzNzdlMTA3YjY4NTZlNTRkZDA1MTJiZmRlM2NmOWVkNWNmY2EzMTNhNTg2MzY2OGU0ZWQwZDczZmQ3M2M1Mz4KL0NGIDw8Ci9TdGRDRiA8PAovQXV0aEV2ZW50IC9Eb2NP
        cGVuCi9DRk0gL0FFU1YzCi9MZW5ndGggMzIKPj4KPj4KL1N0bUYgL1N0ZENGCi9TdHJGIC9TdGRDRgovT0UgPDZjYzRjMmY1OGQzNjJhMmIwZDZmMzJlMzAyODQ5NjRiMDk3OWE4ZjI3
        NGJhZTEwYTgxOGI1Y2ZiODlkMjJmMTk+Ci9VRSA8OTkxM2ZiNzcyMGNmZGU1YWQ4ZTg3NjBlMmZkYmFhZWVmZjQxNTRlNjgzNDMxM2IwMDBhZWFiOWM4NzM3ZjBiYz4KL1Blcm1zIDw1
        NmUzNWIyNGFjMzZiYTgyMmVhNDUzOTdmOWI3ZjNlNz4KPj4KZW5kb2JqCnhyZWYKMCA5CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMTEzIDAw
        MDAwIG4gCjAwMDAwMDAxNzggMDAwMDAgbiAKMDAwMDAwMDIyNyAwMDAwMCBuIAowMDAwMDAwMzM3IDAwMDAwIG4gCjAwMDAwMDA0MzUgMDAwMDAgbiAKMDAwMDAwMDU0NSAwMDAwMCBu
        IAowMDAwMDAwNjQzIDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgOQovUm9vdCAzIDAgUgovSW5mbyAxIDAgUgovSUQgWyA8NjYzMjMwMzgzMzY2NjMzMDMyMzEzMTM4MzI2MzM5MzY2
        MjYxMzM2NDMyMzczMTYxNjI2MjYzMzEzMzMwMzkzOT4gPDY2MzIzMDM4MzM2NjYzMzAzMjMxMzEzODMyNjMzOTM2NjI2MTMzNjQzMjM3MzE2MTYyNjI2MzMxMzMzMDM5Mzk+IF0KL0Vu
        Y3J5cHQgOCAwIFIKPj4Kc3RhcnR4cmVmCjExOTgKJSVFT0YK
    """

    @Test fun aPdfWithAPasswordIsOpenedForGood() = listOf(old, new).forEachIndexed { i, s ->
        val raw = Base64.decode(s, Base64.DEFAULT)
        val d = put("급여$i.pdf", raw)
        assertEquals(0, d.pages)
        bridge.openPdf(d.id, "900102"); Thread.sleep(3000)
        assertEquals(d.blob, v.doc(d.id)!!.blob)
        bridge.openPdf(d.id, "900101")
        until("opened") { v.doc(d.id)!!.pages == 2 }
        val (one, two) = (0..1).map { Pictures.page(v.bytes(d.id), it, 300).bitmap.getPixel(50, 50) }
        assertTrue(Color.red(one) > 240 && Color.blue(one) < 20 && Color.blue(two) > 240 && Color.red(two) < 20)
        assertTrue("/Encrypt" !in String(v.bytes(d.id), Charsets.ISO_8859_1))
        // With a page added it is made of pictures, so the PDF itself stays in the bin until it is thrown out by hand.
        val open = v.bytes(d.id)
        val whole = v.bind(listOf(d.id, put("쪽$i.jpg", jpg).id))!!
        assertEquals(3, whole.pages)
        v.sweep(System.currentTimeMillis() + 2 * Vault.KEEP)
        assertEquals(listOf(d.id), v.bin.map { it.id })
        v.unbin(listOf(d.id)); v.bin(listOf(whole.id)); v.drop(listOf(whole.id))
        assertArrayEquals(open, v.bytes(d.id))
        bridge.revert(d.id)
        assertArrayEquals(raw, v.bytes(d.id))
    }

    private fun set(field: String, to: Any) = MainActivity::class.java.getDeclaredField(field).apply { isAccessible = true }.set(a, to)

    @Test fun aPhotoTakenForADocumentBecomesItsPage() {
        val d = put("등록증.jpg", jpg)
        HandoutProvider.shot(c).writeBytes(jpg)
        set("into", d.id)
        MainActivity::class.java.getDeclaredMethod("onActivityResult", Int::class.java, Int::class.java, Intent::class.java).apply { isAccessible = true }
            .invoke(a, 1, android.app.Activity.RESULT_OK, null)
        until("joined", 200_000) { v.docs.singleOrNull()?.pages == 2 }
        assertEquals("등록증", v.docs.single().name)
        assertEquals(0, v.unnamed.size)
        v.unbin(listOf(d.id))
        assertArrayEquals(jpg, v.bytes(d.id))
    }

    /** Up to 1.3 there was a switch for it. Whoever left it on is not to be stopped either. */
    @Test fun picturesOfTheScreenAreNeverStopped() {
        fun stopped(): Boolean { var f = 0; ui.runOnMainSync { f = a.window.attributes.flags }; return f and android.view.WindowManager.LayoutParams.FLAG_SECURE != 0 }
        try {
            Session.settings(c).edit().putBoolean("noShots", true).commit()
            for (on in listOf(true, false)) {
                bridge.set("lock", "$on"); ui.waitForIdleSync()
                assertEquals(false, stopped())
            }
        } finally { Session.settings(c).edit().remove("noShots").remove("lock").commit(); Session.load(c) }
    }

    @Test fun anEditedPdfIsAPdfAgain() {
        val d = put("등본.pdf", two())
        val turn = "{\"s\":[[\"turn\"],[\"hide\",0,0,0.5,0.5]],\"c\":\"\"}"
        val seen = BitmapFactory.decodeStream(page("https://box.local/e/${d.id}/1?s=" + Uri.encode(turn)).data)
        assertTrue(seen.width > seen.height)
        assertTrue(Color.red(seen.getPixel(20, 20)) < 20)
        v.replace(d.id, Edit.save(v.bytes(d.id), d, mapOf(1 to Edit.of(JSONObject(turn)))))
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
        bridge.editSave(d.id, "{\"0\":{\"s\":[[\"turn\"]],\"c\":\"clear\"}}")
        until("edited", 400_000) { v.doc(d.id)!!.orig != null }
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
