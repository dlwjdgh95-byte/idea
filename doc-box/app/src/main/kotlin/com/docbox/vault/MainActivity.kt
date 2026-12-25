package com.docbox.vault

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.ContentValues
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.PersistableBundle
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.concurrent.Executors

/**
 * The screens are the page in assets/. This class gives that page its files and does what a page
 * cannot: the fingerprint, sharing, the clipboard, Downloads, the pickers and the backup file.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val work = Executors.newSingleThreadExecutor()
    private val vault get() = Vault.get(this)
    private var ready = false
    private var seen = false
    private var picking = false
    private var backupWord: String? = null
    private var restoreFrom: Uri? = null

    // Life

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setRecentsScreenshotEnabled(false)
        if (state == null) HandoutProvider.shot(this).delete()
        restoreFrom = state?.getString("restoreFrom")?.let(Uri::parse)

        web = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            isVerticalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                cacheMode = WebSettings.LOAD_NO_CACHE
                allowFileAccess = false
                allowContentAccess = false
                textZoom = (100 * resources.configuration.fontScale).toInt().coerceIn(85, 130)
            }
            webViewClient = Pages()
            addJavascriptInterface(Bridge(), "Native")
        }
        val root = FrameLayout(this)
        root.addView(web)
        root.setOnApplyWindowInsetsListener { v, i ->
            val s = i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            v.setPadding(s.left, s.top, s.right, s.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(root)
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (night) 0 else bars, bars)

        onBackInvokedDispatcher.registerOnBackInvokedCallback(0) {
            web.evaluateJavascript("App.back()") { if (it != "true") moveTaskToBack(true) }
        }
        web.loadUrl("$HOME/index.html")
        if (state == null) receive(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putString("restoreFrom", restoreFrom?.toString())
    }

    override fun onStart() {
        super.onStart()
        picking = false
        seen = true
        tell("show", Session.open)
    }

    override fun onResume() {
        super.onResume()
        if (Session.open) Session.unlock() else if (seen) ask()
        seen = false
    }

    override fun onStop() {
        super.onStop()
        tell("hide", null)
        Session.leave(if (picking) Session.AWAY_PICKING else Session.AWAY)
    }

    override fun onDestroy() {
        if (isFinishing) Session.stopAsking()
        web.destroy()
        work.shutdown()
        super.onDestroy()
    }

    private fun ask() = Session.ask(this) { ok ->
        if (ok) Session.unlock()
        tell("show", Session.open)
    }

    private fun tell(what: String, data: Any?) = runOnUiThread {
        if (ready && !isDestroyed) web.evaluateJavascript(
            "App.on(${JSONObject.quote(what)},${if (data is String) JSONObject.quote(data) else data.toString()})", null
        )
    }

    /** Runs slow work in order, away from the screen, and turns a failure into a sentence. */
    private fun later(sorry: String, f: () -> Unit) = work.execute {
        try { f() } catch (e: Throwable) {
            tell("busy", false)
            tell("say", if (e is OutOfMemoryError) "파일이 너무 커요." else sorry)
        }
    }

    // Putting in

    private fun receive(i: Intent?) {
        // Opened again from the list of recent apps: that share was already handled.
        if (i == null || i.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val uris = when (i.action) {
            Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return
        }
        // Another app must not make this one read its own files back to itself.
        takeIn(uris.filter { it.scheme == "content" && it.authority?.substringAfter('@')?.startsWith(packageName) == false })
    }

    private fun takeIn(uris: List<Uri>, after: () -> Unit = {}) {
        if (uris.isEmpty()) return
        tell("busy", true)
        later("파일을 읽지 못했어요.") {
            var got = 0
            var bad = 0
            var big = false
            for (u in uris.take(50)) try {
                val raw = contentResolver.openInputStream(u)!!.use { it.readNBytes(LIMIT + 1) }
                if (raw.size > LIMIT) { big = true; bad++; continue }
                if (raw.isEmpty()) throw IOException("empty")
                vault.take(raw, nameOf(u), contentResolver.getType(u))
                got++
            } catch (e: Exception) { bad++ }
            after()
            tell("busy", false)
            if (got > 0) tell("taken", got)
            if (bad > 0) tell("say", if (big) "50MB가 넘는 파일은 넣을 수 없어요." else "${bad}개는 읽지 못했어요.")
        }
    }

    private fun nameOf(u: Uri): String {
        if (u == HandoutProvider.SHOT) return "사진"
        return runCatching {
            contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull()?.ifBlank { null } ?: "서류"
    }

    private fun launch(code: Int, i: Intent) = runOnUiThread {
        try {
            picking = true
            @Suppress("DEPRECATION") startActivityForResult(i, code)
        } catch (e: Exception) {
            picking = false
            tell("say", "이 기능을 여는 앱을 찾지 못했어요.")
        }
    }

    @Deprecated("The framework way, so that the app needs no library")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val word = backupWord
        if (code == BACKUP) backupWord = null
        if (result != RESULT_OK) {
            if (code == CAMERA) HandoutProvider.shot(this).delete()
            return
        }
        when (code) {
            CAMERA -> takeIn(listOf(HandoutProvider.SHOT)) { HandoutProvider.shot(this).delete() }
            PICK -> takeIn(data?.clipData?.let { c -> (0 until c.itemCount).map { c.getItemAt(it).uri } } ?: listOfNotNull(data?.data))
            BACKUP -> {
                val to = data?.data ?: return
                if (word == null) {
                    runCatching { DocumentsContract.deleteDocument(contentResolver, to) }
                    return tell("say", "백업을 다시 시작해 주세요.")
                }
                tell("busy", true)
                later("백업을 만들지 못했어요. 저장 공간을 확인해 주세요.") {
                    try {
                        val n = contentResolver.openOutputStream(to, "wt")!!.use { Backup.write(vault, word, it) }
                        contentResolver.openInputStream(to)!!.use { Backup.check(word, it.buffered()) }
                        tell("busy", false)
                        tell("say", "서류 ${n}개를 백업했어요.")
                    } catch (e: Throwable) {
                        runCatching { DocumentsContract.deleteDocument(contentResolver, to) }
                        throw e
                    }
                }
            }
            RESTORE -> { restoreFrom = data?.data ?: return; tell("restore", null) }
        }
    }

    // What the page may ask for

    internal inner class Bridge {
        private fun <T> opened(f: () -> T): T { check(Session.open) { "locked" }; return f() }
        private fun ids(s: String) = JSONArray(s).let { a -> (0 until a.length()).map(a::getString) }
        private fun live(s: String) = ids(s).mapNotNull { vault.doc(it) }.filter { it.stage == "" }

        @JavascriptInterface fun state(): String = try {
            val v = vault
            if (!Session.open) JSONObject().put("locked", true).toString()
            else JSONObject().put("locked", false)
                .put("topics", JSONArray(v.topics.map(Vault::json)))
                .put("docs", JSONArray(v.docs.map(Vault::json)))
                .put("taken", JSONArray(v.unnamed.map(Vault::json)))
                .put("restoring", restoreFrom != null)
                .toString()
        } catch (e: Exception) {
            JSONObject().put("broken", true).toString()
        }

        @JavascriptInterface fun unlock() = runOnUiThread { if (Session.open) tell("show", true) else ask() }
        @JavascriptInterface fun lock() { Session.lock(); tell("show", false) }

        @JavascriptInterface fun commit(items: String, topic: String) = opened {
            JSONArray(items).objects().forEach { vault.commit(it.getString("id"), it.getString("n"), topic) }
        }
        @JavascriptInterface fun drop(s: String) = opened { vault.drop(ids(s)) }
        @JavascriptInterface fun edit(id: String, name: String, topic: String, memo: String) =
            opened { vault.edit(id, name, topic, Vault.memoOf(JSONArray(memo))) }
        @JavascriptInterface fun pin(id: String, on: Boolean) = opened { vault.pin(id, on) }
        @JavascriptInterface fun bin(id: String) = opened { vault.bin(id) }
        @JavascriptInterface fun unbin(id: String) = opened { vault.unbin(id) }
        @JavascriptInterface fun empty() { vault.drop(vault.binned()) }
        @JavascriptInterface fun topics(s: String) = opened { vault.setTopics(JSONArray(s).objects().map(Vault::topicOf)) }

        @JavascriptInterface fun pick(how: String) = when (how) {
            "camera" -> {
                val i = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, HandoutProvider.SHOT)
                i.clipData = ClipData.newRawUri("", HandoutProvider.SHOT)
                launch(CAMERA, i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
            "photos" -> launch(PICK, Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*").putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 30))
            else -> launch(PICK, Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true))
        }

        @JavascriptInterface fun share(s: String) = opened {
            val docs = live(s)
            val uris = ArrayList(docs.map(HandoutProvider::file))
            if (uris.isEmpty()) return@opened
            runOnUiThread { startActivity(shareSheet(docs, uris)) }
        }

        internal fun shareSheet(docs: List<Doc>, uris: ArrayList<Uri>): Intent {
            val i = if (uris.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
            else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            i.type = docs.map { it.mime }.distinct().singleOrNull()
                ?: if (docs.all { it.mime.startsWith("image/") }) "image/*" else "*/*"
            i.clipData = ClipData(null, docs.map { it.mime }.distinct().toTypedArray(), ClipData.Item(uris[0]))
                .apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            return Intent.createChooser(i, null)
                .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(packageName, MainActivity::class.java.name)))
        }

        /** "picture", "page" (the first page of a PDF, as a picture) or "file" (few apps take these). */
        @JavascriptInterface fun copy(id: String): String = opened {
            val d = live(JSONArray(listOf(id)).toString()).single()
            val kind = if (d.mime.startsWith("image/")) "picture" else if (d.pages > 0) "page" else "file"
            clip(ClipData.newUri(contentResolver, "", if (kind == "page") HandoutProvider.page(d) else HandoutProvider.file(d)))
            kind
        }
        @JavascriptInterface fun copyText(s: String) = opened { clip(ClipData.newPlainText("", s)) }

        private fun clip(c: ClipData) {
            c.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
            getSystemService(ClipboardManager::class.java).setPrimaryClip(c)
        }

        @JavascriptInterface fun download(s: String) = opened {
            val docs = live(s)
            later("다운로드 폴더에 저장하지 못했어요.") {
                for (d in docs) {
                    val v = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, d.file)
                        put(MediaStore.MediaColumns.MIME_TYPE, d.mime)
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        put(MediaStore.MediaColumns.IS_PENDING, 1)
                    }
                    val u = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IOException()
                    try {
                        contentResolver.openOutputStream(u)!!.use { o -> vault.open(d.id).use { it.copyTo(o) } }
                        contentResolver.update(u, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                    } catch (e: Throwable) { contentResolver.delete(u, null, null); throw e }
                }
                tell("say", if (docs.size == 1) "다운로드 폴더에 저장했어요." else "${docs.size}개를 다운로드 폴더에 저장했어요.")
            }
        }

        @JavascriptInterface fun backup(word: String, day: String) = opened {
            backupWord = word
            launch(BACKUP, Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, "보관함 백업 $day.docbox"))
        }
        @JavascriptInterface fun restorePick() = opened {
            launch(RESTORE, Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"))
        }
        @JavascriptInterface fun restoreStop() { restoreFrom = null }
        @JavascriptInterface fun restore(word: String) = opened {
            val from = restoreFrom ?: return@opened
            tell("busy", true)
            later("백업을 읽지 못했어요.") {
                val n = try {
                    contentResolver.openInputStream(from)!!.use { Backup.read(vault, word, it.buffered()) }
                } catch (e: Seal.BadSeal) {
                    tell("busy", false)
                    return@later tell("restoreBad", "비밀번호가 다르거나 파일이 손상됐어요.")
                } catch (e: Backup.NotABackup) {
                    restoreFrom = null
                    tell("busy", false)
                    return@later tell("say", "보관함 백업 파일이 아니에요.")
                }
                restoreFrom = null
                tell("busy", false)
                tell("restored", n)
            }
        }
    }

    // The page's own files. Every other address is refused, and the app has no internet permission anyway.

    internal inner class Pages : WebViewClient() {
        private fun reply(mime: String, body: ByteArray) = WebResourceResponse(
            mime, if (mime.startsWith("text")) "utf-8" else null, 200, "OK",
            mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), ByteArrayInputStream(body)
        )

        private fun none() = WebResourceResponse("text/plain", null, 404, "None", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = answer(r.url)

        internal fun answer(url: Uri): WebResourceResponse {
            val p = url.pathSegments
            if (url.host != "box.local" || p.isEmpty()) return none()
            return try {
                when (p[0]) {
                    "index.html" -> reply("text/html", assets.open("index.html").readBytes())
                    "app.css" -> reply("text/css", assets.open("app.css").readBytes())
                    "app.js" -> reply("text/javascript", assets.open("app.js").readBytes())
                    "t" -> if (Session.open) reply("image/jpeg", vault.thumb(p[1])!!) else none()
                    "p" -> {
                        val d = vault.doc(p[1])!!
                        when {
                            !Session.open -> none()
                            d.mime.startsWith("image/") -> reply(d.mime, vault.bytes(d.id))
                            else -> reply("image/jpeg", Pictures.render(vault.bytes(d.id), p[2].toInt(), 2000).jpg)
                        }
                    }
                    else -> none()
                }
            } catch (e: Throwable) { none() }
        }

        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true

        override fun onPageFinished(v: WebView, url: String) {
            ready = true
            tell("show", Session.open)
        }

        override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail): Boolean {
            ready = false
            recreate()
            return true
        }
    }

    private companion object {
        const val HOME = "https://box.local"
        const val LIMIT = 50 * 1024 * 1024
        const val CAMERA = 1
        const val PICK = 2
        const val BACKUP = 3
        const val RESTORE = 4
    }
}
