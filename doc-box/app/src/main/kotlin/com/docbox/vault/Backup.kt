package com.docbox.vault

import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.SecureRandom
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** One file with the whole box in it, locked with a password. It opens on any phone that has the app. */
object Backup {
    private const val MAGIC = "DOCBOX01"
    private const val ROUNDS = 600_000

    class NotABackup : IOException("not a backup file")

    private fun key(password: String, salt: ByteArray, rounds: Int): SecretKey {
        val spec = PBEKeySpec(password.toCharArray(), salt, rounds, 256)
        return SecretKeySpec(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded, "AES")
    }

    fun write(v: Vault, password: String, to: OutputStream, rounds: Int = ROUNDS): Int {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        DataOutputStream(to).run { write(MAGIC.toByteArray()); write(salt); writeInt(rounds); flush() }
        val (list, docs) = v.listForBackup()
        ZipOutputStream(Seal.Out(key(password, salt, rounds), MAGIC, to)).use { z ->
            z.setLevel(Deflater.NO_COMPRESSION)
            z.putNextEntry(ZipEntry("list")); z.write(list.toString().toByteArray()); z.closeEntry()
            for (d in docs) {
                z.putNextEntry(ZipEntry(d.id)); v.open(d.id).use { it.copyTo(z) }; z.closeEntry()
                if (d.thumb) { z.putNextEntry(ZipEntry(d.id + ".t")); z.write(v.thumb(d.id)!!); z.closeEntry() }
            }
        }
        return docs.size
    }

    private fun open(password: String, from: InputStream): InputStream {
        val head = DataInputStream(from)
        val magic = from.readNBytes(MAGIC.length)
        if (String(magic, Charsets.ISO_8859_1) != MAGIC) throw NotABackup()
        val salt = from.readNBytes(16)
        val rounds = head.readInt()
        if (rounds !in 1..5_000_000) throw NotABackup()
        return Seal.In(key(password, salt, rounds), MAGIC, from)
    }

    /** Reads a written backup to its end, so a cut or damaged one is found while the original is still here. */
    fun check(password: String, from: InputStream) {
        open(password, from).use { s ->
            val b = ByteArray(1 shl 16)
            while (s.read(b) >= 0) Unit
        }
    }

    fun read(v: Vault, password: String, from: InputStream): Int = open(password, from).use { s ->
        val z = ZipInputStream(s)
        if (z.nextEntry?.name != "list") throw NotABackup()
        v.merge(JSONObject(String(z.readBytes()))) { want, put ->
            while (true) {
                val e = z.nextEntry ?: break
                if (e.name in want) put(e.name, z)
            }
            // The zip ends before the seal does; reading on proves that nothing was cut off.
            val b = ByteArray(1 shl 12)
            while (s.read(b) >= 0) Unit
        }
    }
}
