package com.docbox.vault

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Writes down what new photos get by themselves. They are put into files/tidy by hand. */
class TidyTest {
    @Test fun photos() {
        Reader.patience = 600
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "tidy")
        assumeTrue(dir.exists())
        dir.listFiles()!!.filter { it.extension == "jpg" }.sorted().forEach { f ->
            var n = 0
            val t = Corners.safe(Pictures.decode(f.readBytes(), 2400)) { b -> Reader.read(b).also { n = maxOf(n, it.count(Char::isLetterOrDigit)) } }
            File(dir, f.nameWithoutExtension + ".txt").writeText("$n ${t.edit.json()}\n${t.text}")
        }
    }
}
