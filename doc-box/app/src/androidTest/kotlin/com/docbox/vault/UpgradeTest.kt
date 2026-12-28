package com.docbox.vault

import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Installing a new version over an old one, on the phone's real key store. Run by hand, in two steps:
 * install the old app and these tests, run with -e upgrade seed, install the new app over it, run with
 * -e upgrade check. [seed] uses only what version 1.0 already had.
 */
class UpgradeTest {
    private val c = InstrumentationRegistry.getInstrumentation().targetContext
    private val step = InstrumentationRegistry.getArguments().getString("upgrade")
    private val jpg = ByteArrayOutputStream().also {
        Bitmap.createBitmap(300, 400, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it)
    }.toByteArray()

    @Test fun seed() {
        assumeTrue(step == "seed")
        File(c.noBackupFilesDir, "box").deleteRecursively()
        val v = Vault.get(c)
        val d = v.take(jpg, "여권.jpg", null)
        v.commit(d.id, "여권", v.topics[1].id)
        v.edit(d.id, "여권", v.topics[1].id, listOf("여권번호" to "M00000000"))
        v.pin(d.id, true)
    }

    @Test fun check() {
        assumeTrue(step == "check")
        assertEquals("1.1", c.packageManager.getPackageInfo(c.packageName, 0).versionName)
        val v = Vault.get(c)
        val d = v.pinned.single()
        assertEquals("여권" to "신분증", d.name to v.topics.single { it.id == d.topic }.name)
        assertEquals(listOf("여권번호" to "M00000000"), d.memo)
        assertArrayEquals(jpg, v.bytes(d.id))
        v.replace(d.id, Edit.save(v.bytes(d.id), d, mapOf(0 to Edit(listOf(listOf("turn")), ""))))
        v.revert(d.id)
        assertArrayEquals(jpg, v.bytes(d.id))
        assertEquals(true, Session.open)
        File(c.noBackupFilesDir, "box").deleteRecursively()
    }
}
