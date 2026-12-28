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
internal object PlainWrap : KeyWrap {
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
    @After fun close() { Vault.set(null); locks(false) }

    private val app get() = org.robolectric.RuntimeEnvironment.getApplication()
    private fun locks(on: Boolean) { Session.settings(app).edit().putBoolean("lock", on).commit(); Session.load(app); Session.lock() }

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

    @Test fun `a deleted document waits 30 days, through restarts, and then is gone`() {
        val a = put("a.txt", "a".toByteArray(), topic = 1)
        val b = put("b.txt", "b".toByteArray())
        v.bin(listOf(a.id, b.id)); assertEquals(0, v.docs.size)
        val again = Vault(dir, PlainWrap)
        assertEquals(2, again.bin.size)
        again.setTopics(again.topics.filter { it.id != a.topic }) // its topic went away meanwhile
        again.unbin(listOf(a.id))
        assertEquals(again.topics[0].id, again.docs.single().topic)
        again.sweep(System.currentTimeMillis() + Vault.KEEP - 60_000); assertEquals(1, again.bin.size)
        again.sweep(System.currentTimeMillis() + Vault.KEEP + 60_000); assertEquals(0, again.bin.size)
        assertFalse(File(dir, "files/${b.id}").exists())
        assertArrayEquals("a".toByteArray(), again.bytes(a.id))
    }

    @Test fun `the order of documents, pinned ones and topics lasts, also in a backup`() {
        val (a, b, c) = listOf("a", "b", "c").map { put("$it.txt", it.toByteArray()) }
        val other = put("x.txt", "x".toByteArray(), topic = 1)
        assertEquals(listOf(other, c, b, a).map { it.id }, v.docs.map { it.id })
        v.order(listOf(a.id, c.id, b.id))
        assertEquals(listOf(other, a, c, b).map { it.id }, v.docs.map { it.id })
        listOf(a, b, c).forEach { v.pin(it.id, true) }
        assertEquals(listOf("a", "b", "c"), v.pinned.map { it.name })
        v.orderPins(listOf(c.id, a.id, b.id))
        v.setTopics(v.topics.reversed())
        val names = v.topics.map { it.name }
        val far = Vault(tmp.newFolder("far"), PlainWrap).also { Backup.read(it, "password", ByteArrayInputStream(backup("password"))) }
        for (x in listOf(Vault(dir, PlainWrap), far)) {
            assertEquals(listOf("c", "a", "b"), x.pinned.map { it.name })
            assertEquals(listOf("x", "a", "c", "b"), x.docs.map { it.name })
        }
        assertEquals(names, Vault(dir, PlainWrap).topics.map { it.name })
    }

    @Test fun `an edit keeps the original, and only the original, until it is taken back`() {
        val d = put("a.png", png())
        val first = v.bytes(d.id)
        fun size() = File(dir, "files").listFiles()!!.size
        v.replace(d.id, Edit.save(v.bytes(d.id), v.doc(d.id)!!, mapOf(0 to Edit(listOf(step("turn")), ""))))
        val once = v.doc(d.id)!!
        assertEquals(40 to 30, once.w to once.h)
        v.replace(d.id, Edit.save(v.bytes(d.id), once, mapOf(0 to Edit(listOf(step("crop", 0, 0, .5, 1)), ""))))
        assertEquals(4, size()) // two files, each with its small picture
        assertEquals(20 to 30, v.doc(d.id)!!.let { it.w to it.h })
        val far = Vault(tmp.newFolder("far"), PlainWrap).also { Backup.read(it, "password", ByteArrayInputStream(backup("password"))) }
        for (x in listOf(far, Vault(dir, PlainWrap).also { v = it })) {
            assertEquals(20, x.doc(d.id)!!.w)
            x.revert(d.id)
            assertArrayEquals(first, x.bytes(d.id))
            assertNull(x.doc(d.id)!!.orig)
        }
        assertEquals(2, size())
    }

    private fun step(vararg a: Any) = a.toList()

    @Test fun `what is covered is black in the file, and colors stay inside the frame`() {
        val d = put("a.png", png())
        val l = Edit.save(v.bytes(d.id), d, mapOf(0 to Edit(listOf(step("hide", 0, 0, 1, .5)), "gray")))
        val b = Pictures.decode(l.bytes, 4000)
        assertEquals(Color.BLACK, b.getPixel(15, 5))
        val p = b.getPixel(15, 35)
        assertTrue(Color.red(p) == Color.green(p) && Color.red(p) in 30..220)
        assertEquals("image/png", l.mime)
    }

    @Test fun `flattening pulls the chosen corners to the edges`() {
        val src = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).apply {
            eraseColor(Color.WHITE)
            android.graphics.Canvas(this).drawRect(20f, 20f, 80f, 80f, android.graphics.Paint().apply { color = Color.BLUE })
        }
        val b = Edit(listOf(step("flat", .2, .2, .8, .2, .8, .8, .2, .8)), "").on(src)
        assertEquals(60, b.width)
        for ((x, y) in listOf(2 to 2, 57 to 2, 57 to 57, 2 to 57, 30 to 30)) assertEquals(Color.BLUE, b.getPixel(x, y))
    }

    // Version 1.0. The folder was written by that version, with made-up documents.

    private fun old(): File = tmp.newFolder("v1").also { File(javaClass.getResource("/box-v1/box")!!.toURI()).copyRecursively(it, true) }

    private fun checkOld(x: Vault) {
        assertEquals(setOf("여권 사진", "등본", "통장"), x.docs.map { it.name }.toSet())
        assertEquals("여권 사진", x.pinned.single().name)
        assertEquals(listOf("번호" to "M00000000"), x.docs.single { it.name == "등본" }.memo)
        assertEquals("가짜 등본", String(x.bytes(x.docs.single { it.name == "등본" }.id)))
        x.docs.filter { it.thumb }.forEach { assertNotNull(x.thumb(it.id)); assertTrue(x.bytes(it.id).size.toLong() == it.size) }
    }

    @Test fun `a box and a backup of version 1 open as they were`() {
        val box = old()
        val x = Vault(box, PlainWrap)
        checkOld(x)
        x.edit(x.docs[0].id, "새 이름", x.docs[0].topic, x.docs[0].memo)
        assertEquals("새 이름", Vault(box, PlainWrap).docs[0].name)
        val fresh = Vault(tmp.newFolder("fresh"), PlainWrap)
        assertEquals(3, javaClass.getResourceAsStream("/box-v1/backup.docbox")!!.use { Backup.read(fresh, "password", it) })
        checkOld(fresh)
    }

    // Damage

    @Test fun `a damaged list is rebuilt from the one before it and from the files`() {
        val a = put("여권.png", png(), topic = 1)
        v.edit(a.id, "여권", a.topic, listOf("번호" to "1"))
        val b = v.take(png(), "b.png", null) // the newest change is in the damaged list only
        val f = File(dir, "list")
        f.writeBytes(f.readBytes().also { it[60] = (it[60] + 1).toByte() })
        val x = Vault(dir, PlainWrap)
        assertEquals("1", x.doc(a.id)!!.memo[0].second)
        assertEquals("되찾은 서류 1", x.doc(b.id)!!.name)
        assertNotNull(x.thumb(b.id))
        assertEquals(2, Vault(dir, PlainWrap).docs.size)
        assertTrue(File(dir, "list.bad").exists())
    }

    @Test fun `with both lists gone the files still come back`() {
        val a = put("a.png", png())
        listOf("list", "list.before").forEach { File(dir, it).writeBytes(ByteArray(10)) }
        val x = Vault(dir, PlainWrap)
        assertEquals(listOf(a.id), x.docs.map { it.id })
        assertArrayEquals(v.bytes(a.id), x.bytes(a.id))
    }

    private fun damage(vararg names: String) = names.forEach { n -> File(dir, n).let { it.writeBytes(it.readBytes().also { b -> b[b.size - 3] = (b[b.size - 3] + 1).toByte() }) } }
    private fun turned(id: String) = v.replace(id, Edit.save(v.bytes(id), v.doc(id)!!, mapOf(0 to Edit(listOf(step("turn")), ""))))

    @Test fun `a document edited twice keeps its name when the newest list is damaged`() {
        val a = put("여권.png", png(), topic = 1)
        v.edit(a.id, "여권", a.topic, listOf("번호" to "1"))
        val first = v.bytes(a.id)
        turned(a.id); turned(a.id)
        damage("list")
        val x = Vault(dir, PlainWrap)
        assertEquals("여권" to listOf("번호" to "1"), x.doc(a.id)!!.let { it.name to it.memo })
        assertArrayEquals(first, x.bytes(a.id))
        assertEquals("and the newest edit is beside it", 2, x.docs.size)
    }

    @Test fun `a backup gives nameless documents their names back, and replaces damaged files`() {
        val a = put("여권.png", png(), topic = 1)
        val b = put("등본.txt", "가짜".toByteArray(), topic = 3)
        val c = put("통장.png", png(), topic = 3)
        v.edit(a.id, "여권", a.topic, listOf("번호" to "1"))
        turned(c.id)
        val file = backup("password")
        val seen = v.docs.associate { it.id to listOf(it.name, it.memo, it.w, it.orig != null) }
        damage("list", "list.before", "files/${b.id}")
        val x = Vault(dir, PlainWrap)
        assertTrue(x.docs.all { it.name.startsWith("되찾은 서류") })
        val named = x.docs.first { it.id == a.id }
        assertThrows(IOException::class.java) { Backup.read(x, "password", ByteArrayInputStream(file.copyOf(file.size - 10))) }
        assertArrayEquals("a failed try harms nothing", png(), x.bytes(named.id))
        assertEquals(3, Backup.read(x, "password", ByteArrayInputStream(file)))
        for (y in listOf(x, Vault(dir, PlainWrap))) {
            assertEquals(seen, y.docs.filter { it.id in seen }.associate { it.id to listOf(it.name, it.memo, it.w, it.orig != null) })
            assertEquals("가짜", String(y.bytes(b.id)))
            y.docs.forEach { d -> y.bytes(d.id) }
        }
        assertEquals(0, Backup.read(x, "password", ByteArrayInputStream(file)))
    }

    @Test fun `a rescued document that was renamed or deleted does not stop a backup`() {
        for (how in listOf("bin", "rename", "rename and bin", "bin first")) {
            dir = tmp.newFolder(how); v = Vault(dir, PlainWrap)
            val a = put("등본.png", png(), topic = 1)
            put("여권.png", png(), topic = 1)
            turned(a.id)
            val file = backup("password")
            damage("list", "list.before")
            val x = Vault(dir, PlainWrap)
            val one = x.docs.first { it.blob == if (how == "bin first") a.id else v.doc(a.id)!!.blob }
            if (how.startsWith("rename")) x.edit(one.id, "내가 붙인 이름", one.topic, emptyList())
            if ("bin" in how) x.bin(listOf(one.id))
            Backup.read(x, "password", ByteArrayInputStream(file))
            val names = x.docs.map { it.name }.toSet()
            assertTrue("$how $names", "여권" in names && (if (how == "rename") "내가 붙인 이름" else "등본") in names)
            assertEquals(how, 0, x.bin.size)
            (x.docs + x.bin).forEach { d -> d.blobs.forEach { b -> assertTrue(File(dir, "files/${b.name}").exists()) } }
        }
    }

    @Test fun `shadowed paper turns white and its writing stays dark`() {
        val b = Bitmap.createBitmap(800, 600, Bitmap.Config.ARGB_8888)
        for (x in 0 until 800) for (y in 0 until 600) { // the light falls off to the right
            val l = 235 - x / 8
            b.setPixel(x, y, if (y % 60 < 4 && x % 100 < 60) Color.rgb(l / 5, l / 5, l / 4) else Color.rgb(l, l - 6, l - 20))
        }
        val o = Edit(emptyList(), "paper").on(b)
        assertEquals(800 to 600, o.width to o.height)
        for (x in listOf(130, 430, 730)) {
            assertTrue("paper at $x", Color.green(o.getPixel(x, 330)) > 240 && Color.blue(o.getPixel(x, 330)) > 240)
            assertTrue("ink at $x", Color.green(o.getPixel(x, 302)) < 60)
        }
    }

    // Names and places

    @Test fun `a png loses its place too, and stays whole`() {
        val plain = png()
        val tiff = "II".toByteArray() + byteArrayOf(42, 0, 8, 0, 0, 0, 1, 0, 0x25, 0x88.toByte(), 4, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0) +
            byteArrayOf(1, 0, 1, 0, 2, 0, 2, 0, 0, 0, 'N'.code.toByte(), 0, 0, 0, 0, 0, 0, 0)
        val body = "eXIf".toByteArray() + tiff
        fun sum(b: ByteArray) = java.nio.ByteBuffer.allocate(4).putInt(java.util.zip.CRC32().apply { update(b) }.value.toInt()).array()
        val at = 33 // after the first piece
        val raw = plain.copyOf(at) + byteArrayOf(0, 0, 0, tiff.size.toByte()) + body + sum(body) + plain.copyOfRange(at, plain.size)
        val out = Place.blank(raw)
        val piece = out.copyOfRange(at + 4, at + 4 + body.size)
        assertTrue(piece.drop(4 + 26).all { it == 0.toByte() })
        assertArrayEquals(sum(piece), out.copyOfRange(at + 4 + body.size, at + 8 + body.size))
        assertArrayEquals(plain.copyOfRange(at, plain.size), out.copyOfRange(at + 8 + body.size, out.size))
    }

    @Test fun `only a real ending is taken off a name`() {
        val want = mapOf(
            "여권 No.1 사본" to "여권 No.1 사본", "2026.12 계약서" to "2026.12 계약서", "계약 2026.12" to "계약 2026.12",
            "등본.pdf" to "등본", "표.xlsx" to "표", ".hidden" to ".hidden"
        )
        for ((given, name) in want) assertEquals(name, v.take("x".toByteArray(), given, null).name)
    }

    @Test fun `the place a photo was taken stays in the box`() {
        for (small in listOf(true, false)) {
            fun n(v: Int, size: Int) = (0 until size).map { (v shr 8 * if (small) it else size - 1 - it).toByte() }
            fun tag(id: Int, type: Int, count: Int, value: List<Byte>) = n(id, 2) + n(type, 2) + n(count, 4) + value + List(4 - value.size) { 0.toByte() }
            val head = (if (small) "II" else "MM").toByteArray().toList() + n(42, 2) + n(8, 4)
            // Orientation 6 and a pointer to the place, whose latitude is three fractions after its own list.
            val tiff = head + n(2, 2) + tag(0x112, 3, 1, n(6, 2)) + tag(0x8825, 4, 1, n(38, 4)) + n(0, 4) +
                n(2, 2) + tag(1, 2, 2, listOf('N'.code.toByte(), 0)) + tag(2, 5, 3, n(68, 4)) + n(0, 4) +
                listOf(37, 1, 33, 1, 59, 1).flatMap { n(it, 4) }
            val app1 = "Exif\u0000\u0000".toByteArray().toList() + tiff
            val plain = ByteArrayOutputStream().also { Bitmap.createBitmap(30, 20, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
            val text = "http://ns.adobe.com/xap/1.0/\u0000<x exif:GPSLatitude=\"37,33.9N\" a='1'><exif:GPSLongitude>126,58E</exif:GPSLongitude></x>".toByteArray()
            fun part(b: ByteArray) = byteArrayOf(-1, 0xE1.toByte(), ((b.size + 2) shr 8).toByte(), (b.size + 2).toByte()) + b
            val raw = plain.copyOf(2) + part(app1.toByteArray()) + part(text) + plain.copyOfRange(2, plain.size)
            val d = put("p.jpg", raw)
            assertArrayEquals("the box keeps the file as it came", raw, v.bytes(d.id))
            val out = v.outgoing(d.id)
            assertEquals(raw.size, out.size)
            val at = 2 + 4 + 6
            assertTrue("the place is blank", out.slice(at + 38 until at + tiff.size).all { it == 0.toByte() })
            assertEquals("the rest is untouched", raw.slice(0 until at + 38), out.slice(0 until at + 38))
            val s = String(out, Charsets.ISO_8859_1)
            assertFalse("37,33" in s || "126,58" in s)
            assertTrue("a='1'" in s && "</exif:GPSLongitude>" in s)
            assertArrayEquals(plain.copyOfRange(2, plain.size), out.copyOfRange(out.size - plain.size + 2, out.size))
        }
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

    @Test fun `the picker asks nothing, unless a lock was turned on`() {
        put("a.txt", "a".toByteArray())
        assertEquals(v.topics.size, picker().queryChildDocuments("top", null, null as String?).count)
        locks(true)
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
