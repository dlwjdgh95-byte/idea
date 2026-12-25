package com.docbox.vault

import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Authenticated encryption for files of any length, in 64 KB pieces.
 *
 * Layout: 7 random bytes, then AES-256-GCM pieces. The nonce of a piece is those 7 bytes, its
 * number, and a flag that is 1 only on the last one, so a cut, reordered or altered file fails.
 * [label] ties the bytes to one use (a file's id), so two files cannot be swapped either.
 */
object Seal {
    private const val PIECE = 64 * 1024
    private const val TAG = 16
    private const val PREFIX = 7

    /** The bytes are damaged, or the key (the password) is not the right one. */
    class BadSeal(cause: Throwable) : IOException("seal does not match", cause)

    private fun cipher(mode: Int, key: SecretKey, prefix: ByteArray, n: Int, last: Boolean, label: ByteArray): Cipher {
        val nonce = ByteArray(12)
        prefix.copyInto(nonce)
        for (i in 0..3) nonce[PREFIX + i] = (n ushr (24 - 8 * i)).toByte()
        nonce[11] = if (last) 1 else 0
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, key, GCMParameterSpec(TAG * 8, nonce))
            updateAAD(label)
        }
    }

    class Out(private val key: SecretKey, label: String, private val to: OutputStream) : OutputStream() {
        private val label = label.toByteArray()
        private val prefix = ByteArray(PREFIX).also { SecureRandom().nextBytes(it) }
        private val buf = ByteArray(PIECE)
        private var used = 0
        private var n = 0
        private var closed = false

        init { to.write(prefix) }

        private fun flushPiece(last: Boolean) {
            to.write(cipher(Cipher.ENCRYPT_MODE, key, prefix, n++, last, label).doFinal(buf, 0, used))
            used = 0
        }

        override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)

        override fun write(b: ByteArray, off: Int, len: Int) {
            var at = off
            var left = len
            while (left > 0) {
                if (used == PIECE) flushPiece(false)
                val take = minOf(left, PIECE - used)
                b.copyInto(buf, used, at, at + take)
                used += take; at += take; left -= take
            }
        }

        /** Writes the last piece. Without it the file does not open, so a failed write is noticed. */
        override fun close() {
            if (closed) return
            closed = true
            to.use { flushPiece(true) }
        }
    }

    class In(private val key: SecretKey, label: String, private val from: InputStream) : InputStream() {
        private val label = label.toByteArray()
        private val prefix = ByteArray(PREFIX)
        private var next: ByteArray
        private var plain = ByteArray(0)
        private var at = 0
        private var n = 0
        private var done = false

        init {
            if (from.readNBytes(prefix, 0, PREFIX) < PREFIX) throw BadSeal(EOFException())
            next = from.readNBytes(PIECE + TAG)
        }

        private fun more(): Boolean {
            if (done) return false
            val now = next
            next = if (now.size == PIECE + TAG) from.readNBytes(PIECE + TAG) else ByteArray(0)
            done = next.isEmpty()
            plain = try {
                cipher(Cipher.DECRYPT_MODE, key, prefix, n++, done, label).doFinal(now)
            } catch (e: GeneralSecurityException) {
                throw BadSeal(e)
            }
            at = 0
            return true
        }

        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            while (at == plain.size) if (!more()) return -1
            val take = minOf(len, plain.size - at)
            plain.copyInto(b, off, at, at + take)
            at += take
            return take
        }

        override fun available() = plain.size - at
        override fun close() = from.close()
    }
}
