package com.docbox.vault

import android.webkit.JavascriptInterface
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The page calls the phone by name, and nothing but this notices when a name or the number of arguments differs. */
class BridgeTest {
    @Test fun `the phone knows everything the page asks for`() {
        val phone = MainActivity.Bridge::class.java.methods.filter { it.isAnnotationPresent(JavascriptInterface::class.java) }
            .associate { it.name to it.parameterCount }
        val asked = File("src/main/assets").listFiles()!!.filter { it.extension == "js" }.flatMap { f ->
            val s = f.readText()
            Regex("""\b(?:Phone|Native)\.(\w+)(\()?""").findAll(s).map { m -> m.groupValues[1] to if (m.groupValues[2] == "(") arguments(s, m.range.last + 1) else null }
        }
        assertEquals(emptySet<String>(), asked.map { it.first }.toSet() - phone.keys)
        assertEquals(emptyList<String>(), asked.filter { (name, n) -> n != null && n != phone[name] }.map { (name, n) -> "$name takes ${phone[name]}, got $n" })
    }

    /** How many arguments stand between here and the bracket that closes the call. */
    private fun arguments(s: String, from: Int): Int {
        var depth = 0
        var n = 0
        var some = false
        var quote: Char? = null
        for (c in s.substring(from)) {
            if (quote != null) { if (c == quote) quote = null; continue }
            when {
                c == '\'' || c == '`' -> { quote = c; some = true }
                c in "([{" -> { depth++; some = true }
                c == ')' && depth == 0 -> return if (some) n + 1 else 0
                c in ")]}" -> depth--
                c == ',' && depth == 0 -> n++
                !c.isWhitespace() -> some = true
            }
        }
        error("a call without an end")
    }
}
