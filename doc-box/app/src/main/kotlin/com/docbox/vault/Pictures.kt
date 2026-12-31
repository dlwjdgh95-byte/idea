package com.docbox.vault

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.LoadParams
import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.ext.SdkExtensions
import android.system.Os
import android.system.OsConstants
import java.io.ByteArrayOutputStream
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer

/** What a file turned out to be, after looking at its bytes and not at its name. */
class Looked(val bytes: ByteArray, val mime: String, val ext: String, val pages: Int, val w: Int, val h: Int, val thumb: ByteArray?)

@SuppressLint("NewApi") // asked for in unlock()
object Pictures {
    private const val THUMB = 640

    /** Photos that many sites refuse (HEIC, WebP and so on) become JPG here, once. */
    fun look(raw: ByteArray, name: String, claimed: String?): Looked {
        if (raw.size > 4 && String(raw, 0, 5, Charsets.ISO_8859_1) == "%PDF-") return pdf(raw)
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(raw, 0, raw.size, o)
        if (o.outWidth > 0) runCatching { return image(raw, o.outMimeType ?: "") }
        val types = android.webkit.MimeTypeMap.getSingleton()
        val ext = Vault.extOf(name).lowercase().ifEmpty { types.getExtensionFromMimeType(claimed).orEmpty() }
        val mime = types.getMimeTypeFromExtension(ext) ?: claimed?.takeIf { '*' !in it } ?: "application/octet-stream"
        return Looked(raw, mime, ext.ifEmpty { "bin" }, 0, 210, 297, null)
    }

    private fun image(raw: ByteArray, mime: String): Looked {
        val small = decode(raw, THUMB)
        val thumb = jpg(small, 85)
        val (w, h) = small.width to small.height
        return when (mime) {
            "image/jpeg" -> Looked(raw, mime, "jpg", 1, w, h, thumb)
            "image/png" -> Looked(raw, mime, "png", 1, w, h, thumb)
            "image/gif" -> Looked(raw, mime, "gif", 1, w, h, thumb)
            else -> Looked(jpg(decode(raw, 6000), 95), "image/jpeg", "jpg", 1, w, h, thumb)
        }
    }

    fun decode(raw: ByteArray, longest: Int): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(raw))) { d, info, _ ->
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val big = maxOf(info.size.width, info.size.height)
            if (big > longest) d.setTargetSize(
                maxOf(1, info.size.width * longest / big), maxOf(1, info.size.height * longest / big)
            )
        }

    private fun pdf(raw: ByteArray): Looked {
        // A PDF that needs a password, or a damaged one, is still kept; it only has no picture.
        val r = runCatching { render(raw, 0, THUMB) }.getOrNull()
        return Looked(raw, "application/pdf", "pdf", r?.pages ?: 0, r?.w ?: 210, r?.h ?: 297, r?.jpg)
    }

    class Page(val jpg: ByteArray, val pages: Int, val w: Int, val h: Int)

    /** One page as a picture. [scale] is pixels per point of the page. */
    class Drawn(val bitmap: Bitmap, val pages: Int, val scale: Float)

    fun page(pdf: ByteArray, n: Int, longest: Int): Drawn = memory(pdf).use { fd ->
        PdfRenderer(fd).use { doc ->
            doc.openPage(n).use { p ->
                val k = longest.toFloat() / maxOf(p.width, p.height)
                val b = Bitmap.createBitmap(
                    maxOf(1, (p.width * k).toInt()), maxOf(1, (p.height * k).toInt()), Bitmap.Config.ARGB_8888
                )
                b.eraseColor(Color.WHITE)
                p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                Drawn(b, doc.pageCount, k)
            }
        }
    }

    fun render(pdf: ByteArray, n: Int, longest: Int): Page =
        page(pdf, n, longest).let { Page(jpg(it.bitmap, 88), it.pages, it.bitmap.width, it.bitmap.height) }

    /** The same PDF without its password. A SecurityException when the word is wrong, null when this phone cannot do it. */
    fun unlock(pdf: ByteArray, word: String): ByteArray? {
        val new = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM
        if (!new && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) < 13) return null
        val how = LoadParams.Builder().setPassword(word).build()
        val out = Os.memfd_create("open", 0)
        try {
            // They close what they are given, but not when the password is wrong. Closing twice does no harm.
            memory(pdf).use { from -> ParcelFileDescriptor.dup(out).use { to ->
                if (new) PdfRenderer(from, how).use { it.write(to, true) } else PdfRendererPreV(from, how).use { it.write(to, true) }
            } }
            Os.lseek(out, 0, OsConstants.SEEK_SET)
            return FileInputStream(out).readBytes()
        } finally {
            Os.close(out)
        }
    }

    /** PdfRenderer wants a real file; this one exists only in memory, never on disk. */
    private fun memory(bytes: ByteArray): ParcelFileDescriptor {
        val fd = Os.memfd_create("page", 0)
        try {
            FileOutputStream(fd).write(bytes)
            Os.lseek(fd, 0, OsConstants.SEEK_SET)
            return ParcelFileDescriptor.dup(fd)
        } finally {
            Os.close(fd)
        }
    }

    /** JPG has no see-through parts, so a transparent signature goes on white. */
    fun jpg(b: Bitmap, quality: Int): ByteArray {
        val flat = if (!b.hasAlpha()) b else Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888).also {
            it.eraseColor(Color.WHITE)
            Canvas(it).drawBitmap(b, 0f, 0f, null)
        }
        return ByteArrayOutputStream().also { flat.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
    }
}
