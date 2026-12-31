package com.docbox.vault

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Locks the key that encrypts the files with another key that never leaves this phone. */
interface KeyWrap {
    fun wrap(plain: ByteArray): ByteArray
    fun unwrap(wrapped: ByteArray): ByteArray
}

class PhoneKeyWrap : KeyWrap {
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun key(create: Boolean): SecretKey {
        (store.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        check(create) { "the phone key is gone" }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
            generateKey()
        }
    }

    override fun wrap(plain: ByteArray): ByteArray {
        val c = Cipher.getInstance(MODE)
        c.init(Cipher.ENCRYPT_MODE, key(create = true))
        return byteArrayOf(c.iv.size.toByte()) + c.iv + c.doFinal(plain)
    }

    override fun unwrap(wrapped: ByteArray): ByteArray {
        val n = wrapped[0].toInt()
        val c = Cipher.getInstance(MODE)
        c.init(Cipher.DECRYPT_MODE, key(create = false), GCMParameterSpec(128, wrapped, 1, n))
        return c.doFinal(wrapped, 1 + n, wrapped.size - 1 - n)
    }

    private companion object {
        const val ALIAS = "box"
        const val MODE = "AES/GCM/NoPadding"
    }
}
