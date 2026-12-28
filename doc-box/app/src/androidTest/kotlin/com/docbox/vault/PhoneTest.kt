package com.docbox.vault

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.system.Os
import android.system.OsConstants
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import kotlin.random.Random

/** What only a phone has: its key store, its PDF reader, and files handed to other apps. */
class PhoneTest {
    private val ui = InstrumentationRegistry.getInstrumentation()
    private val c: Context = ui.targetContext
    private lateinit var dir: File
    private lateinit var v: Vault

    @Before fun open() {
        dir = File(c.cacheDir, "test${System.nanoTime()}")
        v = Vault(dir, PhoneKeyWrap())
        Vault.set(v)
    }

    @After fun close() { Vault.set(null); dir.deleteRecursively() }

    private fun pdf(pages: Int) = ByteArrayOutputStream().also { o ->
        val d = PdfDocument()
        for (i in 1..pages) d.startPage(PdfDocument.PageInfo.Builder(420, 594, i).create()).let {
            it.canvas.drawText("page $i", 40f, 80f, Paint().apply { textSize = 40f })
            d.finishPage(it)
        }
        d.writeTo(o); d.close()
    }.toByteArray()

    private fun picture(f: Bitmap.CompressFormat, w: Int = 900, h: Int = 600) = ByteArrayOutputStream().also {
        Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(200, 30, 60)) }.compress(f, 90, it)
    }.toByteArray()

    private fun put(name: String, b: ByteArray): Doc {
        val d = v.take(b, name, null)
        v.commit(d.id, d.name, v.topics[0].id)
        return v.doc(d.id)!!
    }

    @Test fun keyStoreOpensTheSameBoxAgain() {
        val d = put("a.txt", "비밀".toByteArray())
        assertEquals("비밀", String(Vault(dir, PhoneKeyWrap()).bytes(d.id)))
    }

    @Test fun pdfAndPicturesAreUnderstood() {
        val p = put("등본.pdf", pdf(3))
        assertEquals(3, p.pages)
        assertTrue(p.h > p.w)
        assertNotNull(v.thumb(p.id))
        val w = put("photo.webp", picture(Bitmap.CompressFormat.WEBP_LOSSY))
        assertEquals("photo.jpg", w.file)
        assertEquals("image/jpeg", BitmapFactory.Options().also {
            it.inJustDecodeBounds = true
            val b = v.bytes(w.id)
            BitmapFactory.decodeByteArray(b, 0, b.size, it)
        }.outMimeType)
        val broken = put("깨진.pdf", "%PDF-1.4 not really".toByteArray())
        assertEquals(0, broken.pages)
        assertEquals("application/pdf", broken.mime)
    }

    @Test fun aHandedOutFileCanBeReadAndSearched() {
        val b = pdf(2)
        val d = put("계약서.pdf", b)
        val uri = HandoutProvider.file(d)
        assertEquals("application/pdf", c.contentResolver.getType(uri))
        c.contentResolver.query(uri, null, null, null, null)!!.use {
            it.moveToFirst()
            assertEquals("계약서.pdf", it.getString(it.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)))
            assertEquals(b.size.toLong(), it.getLong(it.getColumnIndexOrThrow(OpenableColumns.SIZE)))
        }
        c.contentResolver.openFileDescriptor(uri, "r")!!.use { fd ->
            assertEquals(b.size.toLong(), fd.statSize)
            assertArrayEquals(b, FileInputStream(fd.fileDescriptor).readBytes())
            Os.lseek(fd.fileDescriptor, 0, OsConstants.SEEK_SET)
            PdfRenderer(fd).use { assertEquals(2, it.pageCount) }
        }
        c.contentResolver.openInputStream(HandoutProvider.page(d))!!.use {
            assertTrue(BitmapFactory.decodeStream(it).height > 1000)
        }
        assertThrows(Exception::class.java) { c.contentResolver.openFileDescriptor(uri, "w") }
    }

    @Test fun thePickerGivesTheFile() {
        ui.uiAutomation.adoptShellPermissionIdentity("android.permission.MANAGE_DOCUMENTS")
        try {
            val b = picture(Bitmap.CompressFormat.JPEG)
            val d = put("여권.jpg", b)
            val children = DocumentsContract.buildChildDocumentsUri("com.docbox.vault.documents", "t:" + v.topics[0].id)
            locks(true)
            assertThrows(SecurityException::class.java) { c.contentResolver.query(children, null, null, null, null) }
            locks(false)
            c.contentResolver.query(children, null, null, null, null)!!.use { assertEquals(1, it.count) }
            val one = DocumentsContract.buildDocumentUri("com.docbox.vault.documents", "d:" + d.id)
            assertArrayEquals(b, c.contentResolver.openInputStream(one)!!.use { it.readBytes() })
        } finally { locks(false); ui.uiAutomation.dropShellPermissionIdentity() }
    }

    private fun locks(on: Boolean) {
        Session.settings(c).edit().putBoolean("lock", on).commit()
        Session.load(c)
        Session.lock()
    }

    @Test fun backupComesBack() {
        val b = Random(1).nextBytes(3_000_000)
        val d = put("큰.bin", b)
        val file = ByteArrayOutputStream().also { Backup.write(v, "비밀번호1234", it, rounds = 2000) }.toByteArray()
        val other = Vault(File(dir, "other"), PhoneKeyWrap())
        assertEquals(1, Backup.read(other, "비밀번호1234", ByteArrayInputStream(file)))
        assertArrayEquals(b, other.bytes(d.id))
        assertThrows(Seal.BadSeal::class.java) { Backup.read(other, "비밀번호1235", ByteArrayInputStream(file)) }
    }
}
