package com.docbox.vault

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.OsConstants
import java.io.File
import java.io.FileNotFoundException

/**
 * content://com.docbox.vault.handout/file/ID/name.pdf   the document
 * content://com.docbox.vault.handout/page/ID/name.jpg   its first page as a picture
 * content://com.docbox.vault.handout/shot/              where the camera writes one photo
 *
 * Not exported: an app reads only the exact address that a share or a paste granted it.
 */
class HandoutProvider : ContentProvider() {
    override fun onCreate() = true

    private fun doc(uri: Uri): Doc =
        uri.pathSegments.getOrNull(1)?.let { Vault.get(context!!).doc(it) } ?: throw FileNotFoundException()

    override fun getType(uri: Uri): String? = when (uri.pathSegments.firstOrNull()) {
        "file" -> runCatching { doc(uri).mime }.getOrNull()
        "page", "shot" -> "image/jpeg"
        else -> null
    }

    override fun query(uri: Uri, cols: Array<String>?, sel: String?, args: Array<String>?, sort: String?): Cursor {
        val names = cols ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val c = MatrixCursor(names)
        val d = runCatching { doc(uri) }.getOrNull() ?: return c
        c.addRow(names.map {
            when (it) {
                OpenableColumns.DISPLAY_NAME -> uri.lastPathSegment
                OpenableColumns.SIZE -> if (uri.pathSegments[0] == "file") d.size else null
                else -> null
            }
        })
        return c
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val c = context!!
        return when (uri.pathSegments.firstOrNull()) {
            "shot" -> ParcelFileDescriptor.open(shot(c), ParcelFileDescriptor.parseMode(mode))
            "file" -> if (mode == "r") give(c, Vault.get(c).outgoing(doc(uri).id)) else throw FileNotFoundException()
            "page" -> if (mode == "r") give(c, firstPage(c, doc(uri))) else throw FileNotFoundException()
            else -> throw FileNotFoundException()
        }
    }

    override fun insert(uri: Uri, v: ContentValues?) = null
    override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<String>?) = 0

    companion object {
        private const val AUTH = "com.docbox.vault.handout"
        val SHOT: Uri = Uri.parse("content://$AUTH/shot/")
        fun shot(c: Context) = File(c.noBackupFilesDir, "shot.jpg")

        fun file(d: Doc): Uri =
            Uri.Builder().scheme("content").authority(AUTH).appendPath("file").appendPath(d.id).appendPath(d.file).build()

        fun page(d: Doc): Uri = Uri.Builder().scheme("content").authority(AUTH).appendPath("page").appendPath(d.id)
            .appendPath(d.copy(ext = "jpg").file).build()

        fun firstPage(c: Context, d: Doc) = Pictures.render(Vault.get(c).bytes(d.id), 0, 2400).jpg

        private val reader by lazy { Handler(HandlerThread("handout").apply { start() }.looper) }

        /** A file that other apps can read and seek in, served from memory. Nothing decrypted touches the disk. */
        fun give(c: Context, bytes: ByteArray): ParcelFileDescriptor =
            c.getSystemService(StorageManager::class.java).openProxyFileDescriptor(
                ParcelFileDescriptor.MODE_READ_ONLY,
                object : ProxyFileDescriptorCallback() {
                    override fun onGetSize() = bytes.size.toLong()
                    override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
                        if (offset < 0) throw ErrnoException("read", OsConstants.EINVAL)
                        if (offset >= bytes.size) return 0
                        val n = minOf(size.toLong(), bytes.size - offset).toInt()
                        bytes.copyInto(data, 0, offset.toInt(), offset.toInt() + n)
                        return n
                    }
                    override fun onRelease() = Unit
                },
                reader
            )
    }
}
