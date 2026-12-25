package com.docbox.vault

import android.app.AuthenticationRequiredException
import android.content.pm.ProviderInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.provider.DocumentsContract
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random

/** Stands in for the phone's key store, which exists only on a phone. */
private object PlainWrap : KeyWrap {
    override fun wrap(plain: ByteArray) = plain.map { (it.toInt() xor 0x5a).toByte() }.toByteArray()
    override fun unwrap(wrapped: ByteArray) = wrap(wrapped)
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VaultTest {
    @get:Rule val tmp = TemporaryFolder()
    private lateinit var dir: File
    private lateinit var v: Vault

    @Before fun open() { dir = tmp.newFolder("a"); v = Vault(dir, PlainWrap) }
    @After fun close() { Vault.set(null); Session.lock() }

    private fun png(): ByteArray = ByteArrayOutputStream().also {
        Bitmap.createBitmap(30, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
            .compress(Bitmap.CompressFormat.PNG, 100, it)
    }.toByteArray()

    private fun put(name: String, bytes: ByteArray, topic: Int = 0): Doc {
        val d = v.take(bytes, name, null)
        v.commit(d.id, d.name, v.topics[topic].id)
        return v.doc(d.id)!!
    }

    // Seal

    private val k = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    private fun seal(b: ByteArray, label: String = "x") =
        ByteArrayOutputStream().also { o -> Seal.Out(k, label, o).use { it.write(b) } }.toByteArray()
    private fun unseal(b: ByteArray, label: String = "x") = Seal.In(k, label, ByteArrayInputStream(b)).readBytes()

    @Test fun `seal gives back what went in, at every awkward size`() {
        for (n in listOf(0, 1, 65535, 65536, 65537, 131072, 200_000)) {
            val b = Random(n).nextBytes(n)
            assertArrayEquals(b, unseal(seal(b)))
        }
    }

    @Test fun `seal refuses a cut, changed, renamed or reordered file`() {
        val b = Random(1).nextBytes(65536 * 3)
        val s = seal(b)
        val piece = 65536 + 16
        assertThrows(IOException::class.java) { unseal(s.copyOf(s.size - 1)) }
        assertThrows(IOException::class.java) { unseal(s.copyOf(7 + piece)) }
        assertThrows(IOException::class.java) { unseal(s.copyOf(7 + piece * 2)) }
        assertThrows(IOException::class.java) { unseal(s.copyOf(7)) }
        assertThrows(IOException::class.java) { unseal(s.copyOf(3)) }
        assertThrows(IOException::class.java) { unseal(s, "y") }
        assertThrows(IOException::class.java) { unseal(s.clone().also { it[100] = (it[100] + 1).toByte() }) }
        val swapped = s.copyOf(7) + s.copyOfRange(7 + piece, 7 + 2 * piece) + s.copyOfRange(7, 7 + piece) + s.copyOfRange(7 + 2 * piece, s.size)
        assertThrows(IOException::class.java) { unseal(swapped) }
    }

    // Box

    @Test fun `documents survive a restart and nothing readable is on disk`() {
        val secret = "M12345678 여권번호".toByteArray()
        val d = put("여권 사본.txt", secret)
        v.edit(d.id, "여권 사본", v.topics[1].id, listOf("여권번호" to "M12345678"))
        val again = Vault(dir, PlainWrap)
        assertEquals("M12345678", again.doc(d.id)!!.memo[0].second)
        assertArrayEquals(secret, again.bytes(d.id))
        dir.walk().filter { it.isFile }.forEach {
            val t = String(it.readBytes(), Charsets.UTF_8)
            assertFalse(it.name, "M12345678" in t || "여권" in t)
        }
    }

    @Test fun `a picture gets a small copy, and its real type wins over its name`() {
        val d = put("scan.pdf", png())
        assertEquals("image/png", d.mime)
        assertEquals("scan.png", d.file)
        assertNotNull(v.thumb(d.id))
    }

    @Test fun `a deleted document comes back, or is gone for good after a restart`() {
        val a = put("a.txt", "a".toByteArray())
        val b = put("b.txt", "b".toByteArray())
        v.bin(a.id); assertEquals(1, v.docs.size)
        v.unbin(a.id); assertEquals(2, v.docs.size)
        v.bin(b.id)
        val again = Vault(dir, PlainWrap)
        assertEquals(listOf(a.id), again.docs.map { it.id })
        assertFalse(File(dir, "files/${b.id}").exists())
    }

    @Test fun `a file that was read but not named yet waits through a restart`() {
        val d = v.take("x".toByteArray(), "x.txt", null)
        assertEquals(0, v.docs.size)
        val again = Vault(dir, PlainWrap)
        assertEquals(listOf(d.id), again.unnamed.map { it.id })
        again.drop(listOf(d.id))
        assertFalse(File(dir, "files/${d.id}").exists())
    }

    @Test fun `drop never removes a document that is in the box`() {
        val d = put("a.txt", "a".toByteArray())
        v.drop(listOf(d.id))
        assertNotNull(v.doc(d.id))
    }

    @Test fun `a topic with documents cannot be removed`() {
        put("a.txt", "a".toByteArray(), topic = 2)
        val used = v.topics[2]
        v.setTopics(listOf(Topic("", "여행", "#4fb8c4"), Topic("", "  ", "#4fb8c4"), Topic("", "나쁜 색", "red;}")))
        assertEquals(listOf("여행", "나쁜 색", used.name), v.topics.map { it.name })
        assertEquals("#4c9be8", v.topics[1].color)
    }

    @Test fun `a list without its key is refused and left alone`() {
        put("a.txt", "a".toByteArray())
        val before = File(dir, "list").readBytes()
        File(dir, "key").delete()
        assertThrows(IOException::class.java) { Vault(dir, PlainWrap) }
        assertArrayEquals(before, File(dir, "list").readBytes())
    }

    @Test fun `file names are safe to hand out`() {
        val d = put("a.txt", "a".toByteArray())
        v.edit(d.id, "../../통장: \"사본\"/1", v.topics[0].id, emptyList())
        assertFalse(v.doc(d.id)!!.file.any { it in "/\\:\"" })
    }

    // Backup

    private fun backup(word: String) = ByteArrayOutputStream().also { Backup.write(v, word, it) }.toByteArray()

    @Test fun `a backup opens on another phone and adds to what is there`() {
        val big = Random(3).nextBytes(300_000)
        val a = put("큰 파일.bin", big, topic = 3)
        val b = put("사진.png", png())
        v.edit(a.id, "통장", a.topic, listOf("계좌" to "000-1"))
        v.pin(b.id, true)
        val file = backup("비밀번호 8자")
        Backup.check("비밀번호 8자", ByteArrayInputStream(file))

        val other = Vault(tmp.newFolder("b"), PlainWrap)
        val own = other.take("mine".toByteArray(), "mine.txt", null).also { other.commit(it.id, "mine", other.topics[0].id) }
        assertEquals(2, Backup.read(other, "비밀번호 8자", ByteArrayInputStream(file)))
        assertArrayEquals(big, other.bytes(a.id))
        assertEquals("금융", other.topics.find { it.id == other.doc(a.id)!!.topic }!!.name)
        assertEquals(5, other.topics.size)
        assertEquals("000-1", other.doc(a.id)!!.memo[0].second)
        assertTrue(other.doc(b.id)!!.pin)
        assertNotNull(other.thumb(b.id))
        assertNotNull(other.doc(own.id))
        assertEquals("twice adds nothing", 0, Backup.read(other, "비밀번호 8자", ByteArrayInputStream(file)))
        assertEquals(3, other.docs.size)
    }

    @Test fun `a wrong password, a cut file or another file changes nothing`() {
        put("a.bin", Random(4).nextBytes(200_000))
        val file = backup("password")
        val other = Vault(tmp.newFolder("c"), PlainWrap)
        assertThrows(Seal.BadSeal::class.java) { Backup.read(other, "passw0rd", ByteArrayInputStream(file)) }
        assertThrows(IOException::class.java) { Backup.read(other, "password", ByteArrayInputStream(file.copyOf(file.size - 10))) }
        assertThrows(IOException::class.java) { Backup.read(other, "password", ByteArrayInputStream(file.copyOf(28 + 7 + 65552))) }
        assertThrows(Backup.NotABackup::class.java) { Backup.read(other, "password", ByteArrayInputStream(png())) }
        assertEquals(0, other.docs.size)
        assertEquals(0, File(tmp.root, "c/files").listFiles()!!.size)
    }

    // File picker

    private fun picker(): PickerProvider {
        Vault.set(v)
        val info = ProviderInfo().apply {
            authority = "com.docbox.vault.documents"
            exported = true
            grantUriPermissions = true
            readPermission = "android.permission.MANAGE_DOCUMENTS"
            writePermission = readPermission
        }
        return Robolectric.buildContentProvider(PickerProvider::class.java).create(info).get()
    }

    @Test fun `the picker shows the box but no list while it is locked`() {
        put("a.txt", "a".toByteArray())
        val p = picker()
        assertEquals(1, p.queryRoots(null).count)
        assertThrows(AuthenticationRequiredException::class.java) { p.queryChildDocuments("top", null, null as String?) }
    }

    @Test fun `the picker lists pinned documents, topics and their documents once open`() {
        val a = put("여권 사진.png", png())
        v.pin(a.id, true)
        put("b.txt", "b".toByteArray(), topic = 1)
        val hidden = v.take("n".toByteArray(), "n.txt", null)
        val p = picker()
        Session.unlock()
        fun names(id: String) = p.queryChildDocuments(id, null, null as String?).use { c ->
            generateSequence { if (c.moveToNext()) c.getString(c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)) else null }.toList()
        }
        assertEquals(listOf("여권 사진.png") + v.topics.map { it.name }, names("top"))
        assertEquals(listOf("b.txt"), names("t:" + v.topics[1].id))
        assertThrows(java.io.FileNotFoundException::class.java) { p.queryDocument("d:" + hidden.id, null) }
    }

    @Test fun `an old list with fields missing still opens`() {
        val o = JSONObject("""{"id":"0011223344556677","t":"x","n":"n","mime":"m","f":"","size":1,"pages":0,"w":0,"h":0,"thumb":false}""")
        val d = Vault.docOf(o)
        assertEquals("bin", d.ext)
        assertEquals(1, d.w)
        assertNull(d.memo.firstOrNull())
    }
}
