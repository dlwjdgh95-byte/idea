package com.docbox.vault

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Reads every picture in the app's files/ids and writes what it saw beside it, to measure the reader with. */
class ReadTest {
    @Test fun readsThePictures() {
        Reader.patience = 600
        val c = InstrumentationRegistry.getInstrumentation().targetContext
        val dir = File(c.filesDir, "ids")
        assumeTrue(dir.exists())
        dir.listFiles { f -> f.name.endsWith(".jpg") }!!.sorted().forEach { f ->
            val out = File(dir, f.name.replace(".jpg", ".txt"))
            if (out.exists()) return@forEach
            val t = System.currentTimeMillis()
            out.writeText(Reader.read(Pictures.decode(f.readBytes(), 2400)))
            println("${f.name} ${System.currentTimeMillis() - t} ms")
        }
    }
}
