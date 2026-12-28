package com.docbox.vault

import android.app.AuthenticationRequiredException
import android.app.PendingIntent
import android.content.Intent
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.graphics.Point
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import java.io.FileNotFoundException

/**
 * Lists the box in the file picker that other apps and web sites open. Read only.
 * The top holds the pinned documents and one folder per topic. While locked, the picker shows a
 * button that opens [UnlockActivity] in place of the list.
 */
class PickerProvider : DocumentsProvider() {
    /** Runs whenever the process starts, before anything else of the app. */
    override fun onCreate(): Boolean {
        Session.load(context!!)
        return true
    }

    private val vault get() = Vault.get(context!!)

    private fun needOpen() {
        if (Session.open) return
        val ask = PendingIntent.getActivity(
            context, 0, Intent(context, UnlockActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        throw AuthenticationRequiredException(SecurityException("locked"), ask)
    }

    override fun queryRoots(cols: Array<String>?): Cursor = MatrixCursor(cols ?: ROOT).apply {
        newRow()
            .add(Root.COLUMN_ROOT_ID, "box")
            .add(Root.COLUMN_DOCUMENT_ID, TOP)
            .add(Root.COLUMN_TITLE, context!!.getString(R.string.app_name))
            .add(Root.COLUMN_SUMMARY, context!!.getString(R.string.picker_summary))
            .add(Root.COLUMN_ICON, R.mipmap.icon)
            .add(Root.COLUMN_MIME_TYPES, "*/*")
            .add(Root.COLUMN_FLAGS, Root.FLAG_LOCAL_ONLY)
    }

    private fun MatrixCursor.folder(id: String, name: String) {
        newRow().add(Document.COLUMN_DOCUMENT_ID, id).add(Document.COLUMN_DISPLAY_NAME, name)
            .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR).add(Document.COLUMN_FLAGS, 0)
    }

    private fun MatrixCursor.file(d: Doc) {
        newRow().add(Document.COLUMN_DOCUMENT_ID, "d:" + d.id).add(Document.COLUMN_DISPLAY_NAME, d.file)
            .add(Document.COLUMN_MIME_TYPE, d.mime).add(Document.COLUMN_SIZE, d.size)
            .add(Document.COLUMN_LAST_MODIFIED, d.added)
            .add(Document.COLUMN_FLAGS, if (d.thumb) Document.FLAG_SUPPORTS_THUMBNAIL else 0)
    }

    override fun queryDocument(id: String, cols: Array<String>?): Cursor = MatrixCursor(cols ?: DOC).apply {
        when {
            id == TOP -> folder(TOP, context!!.getString(R.string.app_name))
            id.startsWith("t:") -> folder(id, vault.topics.find { "t:" + it.id == id }?.name ?: throw FileNotFoundException())
            else -> file(find(id))
        }
    }

    override fun queryChildDocuments(parent: String, cols: Array<String>?, sort: String?): Cursor {
        needOpen()
        return MatrixCursor(cols ?: DOC).apply {
            if (parent == TOP) {
                vault.pinned.forEach { file(it) }
                vault.topics.forEach { folder("t:" + it.id, it.name) }
            } else {
                vault.docs.filter { "t:" + it.topic == parent }.forEach { file(it) }
            }
        }
    }

    private fun find(id: String): Doc =
        vault.doc(id.removePrefix("d:"))?.takeIf { it.stage == "" } ?: throw FileNotFoundException()

    /** Only the picker, or an app the user already gave this file to, gets here; the system checks that. */
    override fun openDocument(id: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("read only")
        return HandoutProvider.give(context!!, vault.outgoing(find(id).id))
    }

    override fun openDocumentThumbnail(id: String, size: Point?, signal: CancellationSignal?): AssetFileDescriptor {
        needOpen()
        val b = vault.thumb(find(id).id) ?: throw FileNotFoundException()
        return AssetFileDescriptor(HandoutProvider.give(context!!, b), 0, b.size.toLong())
    }

    private companion object {
        const val TOP = "top"
        val ROOT = arrayOf(
            Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_SUMMARY,
            Root.COLUMN_ICON, Root.COLUMN_MIME_TYPES, Root.COLUMN_FLAGS
        )
        val DOC = arrayOf(
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
            Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS
        )
    }
}
