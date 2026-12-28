package com.docbox.vault

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.SecureRandom
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

data class Topic(val id: String, val name: String, val color: String)

/** One encrypted file and what is known of it. Its small picture, if any, is beside it with ".t" on the name. */
data class Blob(
    val name: String, val mime: String, val ext: String, val size: Long, val pages: Int, val w: Int, val h: Int, val thumb: Boolean,
) {
    val names get() = if (thumb) listOf(name, "$name.t") else listOf(name)
}

data class Doc(
    val id: String, val topic: String, val name: String, val mime: String, val ext: String,
    val size: Long, val pages: Int, val w: Int, val h: Int, val thumb: Boolean,
    val memo: List<Pair<String, String>> = emptyList(), val pin: Boolean = false, val added: Long = 0,
    /** "" is in the box, "new" was just read and not named yet, "bin" was deleted and can come back. */
    val stage: String = "",
    /** Where it stands among the pinned ones, and when it was deleted. */
    val rank: Int = 0, val binned: Long = 0,
    /** The file on disk. An edit writes a new one, so a file never changes once it is written. */
    val blob: String = id,
    /** What this was before the first edit. Kept, so that every edit can be taken back. */
    val orig: Blob? = null,
    /** Found again after the list was damaged, so its name is not known. */
    val lost: Boolean = false,
    /** What is written in it, or null while nobody has read it yet. */
    val text: String? = null,
    /** The edits that make this file out of [orig], by page, so that they can be changed later. Null when they are not known. */
    val steps: String? = null,
    /** In the bin only because it became pages of another, and that one does not hold all it was. It is not removed by itself. */
    val stay: Boolean = false,
) {
    val now get() = Blob(blob, mime, ext, size, pages, w, h, thumb)
    fun with(b: Blob) = copy(blob = b.name, mime = b.mime, ext = b.ext, size = b.size, pages = b.pages, w = b.w, h = b.h, thumb = b.thumb, text = null, steps = null)
    /** What an edit starts from. */
    val base get() = if (steps != null && orig != null) with(orig) else this
    val blobs get() = listOfNotNull(now, orig)
    val file: String get() = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").trim().trim('.').take(80).ifEmpty { "서류" } + "." + ext
}

/** Everything the box holds. The list and every file are encrypted on disk. */
class Vault(private val dir: File, private val wrap: KeyWrap) {
    private val keyFile = File(dir, "key")
    private val list = AtomicFile(File(dir, "list"))
    /** The list before the last change, in case the disk damages the newest one. */
    private val before = AtomicFile(File(dir, "list.before"))
    private val files = File(dir, "files")
    private val key: SecretKey
    private var _topics: List<Topic>
    private var _docs: List<Doc>
    private var _backedUp = 0L

    val topics: List<Topic> @Synchronized get() = _topics
    val docs: List<Doc> @Synchronized get() = _docs.filter { it.stage == "" }
    val pinned: List<Doc> get() = docs.filter { it.pin }.sortedBy { it.rank }
    val bin: List<Doc> @Synchronized get() = _docs.filter { it.stage == "bin" }.sortedByDescending { it.binned }
    /** When a backup was last written, or 0. */
    val backedUp: Long @Synchronized get() = _backedUp
    /** Read and encrypted, waiting for a name. They survive a restart, so a photo just taken is not lost. */
    val unnamed: List<Doc> @Synchronized get() = _docs.filter { it.stage == "new" }

    init {
        files.mkdirs()
        val fresh = !keyFile.exists()
        // A list without its key must never be replaced by an empty one.
        if (fresh && (list.baseFile.exists() || before.baseFile.exists())) throw IOException("key is missing")
        if (fresh) {
            val k = ByteArray(32).also { SecureRandom().nextBytes(it) }
            AtomicFile(keyFile).put(wrap.wrap(k))
        }
        key = SecretKeySpec(wrap.unwrap(AtomicFile(keyFile).readFully()), "AES")
        _topics = START.map { (n, c) -> Topic(newId(), n, c) }
        _docs = emptyList()
        if (fresh) save()
        else if (runCatching { readList(list) }.isSuccess) sweep()
        else {
            runCatching { readList(before) }
            rescue()
        }
    }

    private fun readList(f: AtomicFile) {
        val o = JSONObject(String(unseal(f.readFully(), "list")))
        val topics = o.getJSONArray("topics").objects().map(::topicOf).also { require(it.isNotEmpty()) }
        _docs = o.getJSONArray("docs").objects().map(::docOf)
        _topics = topics
        _backedUp = o.optLong("backup")
    }

    /** The newest list cannot be read. Every file no older list knows comes back under a plain name. */
    private fun rescue() {
        val known = _docs.flatMap { d -> d.blobs.flatMap { it.names } }.toSet()
        val lost = files.listFiles().orEmpty().filter { ID.matches(it.name) && it.name !in known }.sortedBy { it.lastModified() }
        val found = lost.mapNotNull { f ->
            runCatching {
                val l = Pictures.look(blob(f.name).use { it.readBytes() }, "", null)
                if (l.thumb != null && !File(files, f.name + ".t").exists()) writeFile(f.name + ".t", l.thumb.inputStream())
                Doc(
                    f.name, _topics[0].id, "", l.mime, l.ext, l.bytes.size.toLong(), l.pages, l.w, l.h, l.thumb != null,
                    added = f.lastModified(), lost = true
                )
            }.getOrNull()
        }.mapIndexed { i, d -> d.copy(name = "되찾은 서류 ${i + 1}") }
        if (list.baseFile.exists()) list.baseFile.copyTo(File(dir, "list.bad"), overwrite = true)
        // The older list may point to an edit that a newer one replaced. The original is still there then.
        val old = _docs.mapNotNull { d ->
            // Without its small picture it is still the document.
            if (File(files, d.blob).exists()) d.copy(thumb = d.thumb && File(files, d.blob + ".t").exists()) else d.orig?.takeIf(::here)?.let { d.with(it).copy(orig = null) }
        }
        write(_topics, found + old)
    }

    private fun AtomicFile.put(b: ByteArray) {
        baseFile.parentFile?.mkdirs()
        val s = startWrite()
        try { s.write(b); finishWrite(s) } catch (e: Throwable) { failWrite(s); throw e }
    }

    private fun seal(b: ByteArray, label: String) =
        ByteArrayOutputStream().also { o -> Seal.Out(key, label, o).use { it.write(b) } }.toByteArray()

    private fun unseal(b: ByteArray, label: String) = Seal.In(key, label, ByteArrayInputStream(b)).use { it.readBytes() }

    private fun save(topics: List<Topic> = _topics, docs: List<Doc> = _docs) {
        if (list.baseFile.exists()) before.put(list.readFully())
        write(topics, docs)
    }

    private fun write(topics: List<Topic>, docs: List<Doc>) {
        list.put(seal(listJson(topics, docs).put("backup", _backedUp).toString().toByteArray(), "list"))
        _topics = topics
        _docs = docs
    }

    /** Removes what was deleted more than [KEEP] ago, and files no list entry points to. */
    @Synchronized fun sweep(now: Long = System.currentTimeMillis()) {
        val next = _docs.filter { it.stage != "bin" || it.stay || it.binned == 0L || now - it.binned < KEEP }
            .map { if (it.stage == "bin" && it.binned == 0L) it.copy(binned = now) else it }
        if (next != _docs) save(docs = next)
        val keep = _docs.flatMap { d -> d.blobs.flatMap { it.names } }.toSet()
        files.listFiles()?.forEach { if (it.name !in keep) it.delete() }
    }

    fun doc(id: String): Doc? = synchronized(this) { _docs.find { it.id == id } }

    fun blob(name: String): InputStream = Seal.In(key, name, File(files, name).inputStream().buffered())
    fun open(id: String): InputStream = blob(doc(id)!!.blob)
    fun bytes(id: String): ByteArray = open(id).use { it.readBytes() }
    /** What another app gets: the same file, without the place where a photo was taken. */
    fun outgoing(id: String): ByteArray = bytes(id).let { if (doc(id)!!.mime.startsWith("image/")) Place.blank(it) else it }
    fun thumb(id: String): ByteArray? =
        doc(id)?.takeIf { it.thumb }?.let { d -> blob(d.blob + ".t").use { it.readBytes() } }

    private fun here(b: Blob) = b.names.all { File(files, it).exists() }

    private fun writeFile(id: String, from: InputStream, f: File = File(files, id)) {
        try {
            f.outputStream().buffered().use { o ->
                val s = Seal.Out(key, id, o)
                from.copyTo(s)
                s.close()
            }
            // On the disk for sure before the list points to it.
            RandomAccessFile(f, "rw").use { it.fd.sync() }
        } catch (e: Throwable) { f.delete(); throw e }
    }

    /** Reads and encrypts a file at once. It joins the box when [commit] gives it a name and a topic. */
    fun take(raw: ByteArray, name: String, claimed: String?): Doc {
        val b = store(newId(), Pictures.look(raw, name, claimed))
        val d = Doc(
            b.name, "", name.removeSuffix("." + extOf(name)).ifBlank { name }, b.mime, b.ext, b.size, b.pages, b.w, b.h, b.thumb,
            added = System.currentTimeMillis(), stage = "new"
        )
        synchronized(this) { save(docs = listOf(d) + _docs) }
        return d
    }

    private fun store(name: String, l: Looked): Blob {
        writeFile(name, l.bytes.inputStream())
        l.thumb?.let { writeFile("$name.t", it.inputStream()) }
        return Blob(name, l.mime, l.ext, l.bytes.size.toLong(), l.pages, l.w, l.h, l.thumb != null)
    }

    private fun erase(b: Blob) = b.names.forEach { File(files, it).delete() }

    /** Puts an edited file in the place of a document's file. The first original stays beside it. */
    fun replace(id: String, l: Looked, steps: String? = null) {
        val b = store(newId(), l)
        val old = synchronized(this) {
            val d = doc(id)
            if (d == null) { erase(b); return }
            change(listOf(id)) { it.with(b).copy(orig = d.orig ?: d.now, steps = steps) }
            d
        }
        if (old.orig != null) erase(old.now)
    }

    /** Makes a document out of its original and these edits. Without any it is the original again. */
    fun edit(id: String, steps: String, longest: Int = 6000) {
        val d = doc(id) ?: return
        val pages = Edit.pages(steps)
        if (pages.isEmpty()) return if (d.steps != null) revert(id) else Unit
        val b = d.base
        // Changed before in a way nobody wrote down, as 1.1 did or when pages were taken out: these steps do not lead there from the original.
        val known = d.orig == null || d.steps != null
        replace(id, Edit.save(blob(b.blob).use { it.readBytes() }, b, pages, longest), steps.takeIf { known })
    }

    /** Takes back every edit. */
    fun revert(id: String) {
        val old = synchronized(this) {
            val d = doc(id)?.takeIf { it.orig != null } ?: return
            change(listOf(id)) { it.with(d.orig!!).copy(orig = null) }
            d
        }
        erase(old.now)
    }

    /** Puts several documents together as one PDF, a page for each picture, in this order. They go to the bin. */
    fun bind(ids: List<String>): Doc? {
        val from = ids.distinct().mapNotNull(::doc).filter { it.pages > 0 }
        if (from.size < 2) return null
        val b = store(newId(), PicturePdf().also { pdf -> from.forEach { PicturePdf.pagesOf(bytes(it.id), it).forEach(pdf::add) } }.look())
        // The photos from before their edits stay beside it, and with them every edit can still be changed.
        val steps = JSONObject()
        var n = 0
        from.forEach { d -> d.steps?.takeIf { d.orig != null }?.let(::JSONObject)?.let { s -> s.keys().forEach { steps.put("${n + it.toInt()}", s.get(it)) } }; n += d.pages }
        val orig = if (steps.length() == 0) null else try {
            store(newId(), PicturePdf().also { pdf -> from.forEach { d -> PicturePdf.pagesOf(blob(d.base.blob).use { it.readBytes() }, d.base).forEach(pdf::add) } }.look())
        } catch (e: Throwable) { erase(b); throw e }
        val first = from[0]
        val one = Doc(
            b.name, first.topic, first.name, b.mime, b.ext, b.size, b.pages, b.w, b.h, b.thumb,
            memo = from.flatMap { it.memo }.distinct(), pin = first.pin, rank = first.rank, added = System.currentTimeMillis(), stage = first.stage,
            text = from.takeIf { all -> all.all { it.text != null } }?.joinToString("\n") { it.text!! }?.take(Reader.MOST),
            orig = orig, steps = orig?.let { steps.toString() }
        )
        val now = System.currentTimeMillis()
        // A PDF from elsewhere has letters that a picture of its page has not, and an original no edit leads back to is nowhere else.
        val only = from.filter { d -> d.orig != null && d.steps == null || d.blobs.any { it.mime == "application/pdf" && !PicturePdf.wrote(blob(it.name).use { s -> s.readBytes() }) } }.map { it.id }.toSet()
        synchronized(this) {
            val gone = from.map { it.id }.toSet()
            // What was written about it while the pages were put together counts.
            val cur = doc(first.id) ?: first
            val one = if (cur == first) one else one.copy(name = cur.name, topic = cur.topic, memo = (cur.memo + one.memo.filter { it !in first.memo }).distinct(), pin = cur.pin, rank = cur.rank)
            // It stands where the first of them stood.
            val at = _docs.indexOfFirst { it.id == first.id }.coerceAtLeast(0)
            val rest = _docs.map { if (it.id in gone) it.copy(stage = "bin", binned = now, stay = it.id in only) else it }
            save(docs = rest.take(at) + one + rest.drop(at))
        }
        // What is half written for one of them belongs to the new document now.
        draft.takeIf { it.isNotEmpty() }?.let(::JSONObject)?.takeIf { d -> from.any { it.id == d.optString("id") } }?.let { draft = it.put("id", one.id).toString() }
        return one
    }

    /** Puts a PDF that was opened with its password in the place of the locked one, which stays as the original. */
    fun opened(id: String, pdf: ByteArray): Boolean {
        val l = Pictures.look(pdf, "", "application/pdf")
        if (l.pages > 0) replace(id, l)
        return l.pages > 0
    }

    /** Keeps only these pages of a PDF, in this order. */
    fun pages(id: String, order: List<Int>) {
        val d = doc(id) ?: return
        val all = PicturePdf.pagesOf(bytes(id), d).toList()
        val pdf = PicturePdf()
        order.distinct().mapNotNull(all::getOrNull).ifEmpty { return }.forEach(pdf::add)
        replace(id, pdf.look())
    }

    /** The next document nobody has read, the newest first. */
    fun unread(not: Set<String> = emptySet()): Doc? =
        synchronized(this) { _docs.firstOrNull { it.text == null && it.pages > 0 && it.stage != "bin" && it.id !in not } }

    /** Keeps what was read in the file [blob], unless the document has another file by now. */
    fun read(id: String, blob: String, text: String) = synchronized(this) {
        if (doc(id)?.blob == blob) change(listOf(id)) { it.copy(text = text) }
    }

    private fun change(ids: Collection<String>, f: (Doc) -> Doc) =
        synchronized(this) { save(docs = _docs.map { if (it.id in ids) f(it) else it }) }

    fun commit(id: String, name: String, topic: String) {
        require(topics.any { it.id == topic })
        change(listOf(id)) { it.copy(name = name.trim().take(80).ifEmpty { it.name }, topic = topic, stage = "") }
    }

    fun edit(id: String, name: String, topic: String, memo: List<Pair<String, String>>) {
        require(topics.any { it.id == topic })
        change(listOf(id)) { it.copy(name = name.trim().take(80).ifEmpty { it.name }, topic = topic, memo = memo, lost = false) }
    }

    fun pin(id: String, on: Boolean) = synchronized(this) {
        val last = _docs.maxOfOrNull { it.rank } ?: 0
        change(listOf(id)) { it.copy(pin = on, rank = if (on) last + 1 else 0) }
    }

    fun move(ids: Collection<String>, topic: String) {
        require(topics.any { it.id == topic })
        change(ids) { it.copy(topic = topic) }
    }

    /** Puts these documents in this order, in the places they hold now. The others stay where they are. */
    @Synchronized fun order(ids: List<String>) {
        val want = ids.distinct().mapNotNull(::doc)
        val set = want.map { it.id }.toSet()
        val next = want.iterator()
        save(docs = _docs.map { if (it.id in set) next.next() else it })
    }

    fun orderPins(ids: List<String>) = change(ids) { it.copy(rank = ids.indexOf(it.id) + 1) }

    fun bin(ids: Collection<String>) {
        val now = System.currentTimeMillis()
        change(ids) { if (it.stage == "") it.copy(stage = "bin", binned = now) else it }
    }

    fun unbin(ids: Collection<String>) = synchronized(this) {
        change(ids) {
            if (it.stage != "bin") it
            else it.copy(stage = "", binned = 0, stay = false, topic = if (_topics.any { t -> t.id == it.topic }) it.topic else _topics[0].id)
        }
    }

    /** Removes for good. What is still in the box is left alone. */
    @Synchronized fun drop(ids: Collection<String>) {
        val gone = _docs.filter { it.id in ids && it.stage != "" }
        save(docs = _docs - gone.toSet())
        gone.forEach { d -> d.blobs.forEach(::erase) }
    }

    @Synchronized fun backedUpNow() { _backedUp = System.currentTimeMillis(); save() }

    /** Replaces the list of topics. A topic that still holds documents stays. */
    @Synchronized fun setTopics(new: List<Topic>) {
        val seen = HashSet<String>()
        val next = new.filter { it.name.isNotBlank() }
            .map { Topic(it.id.ifEmpty { newId() }, it.name.trim().take(20), color(it.color)) }
            .filter { seen.add(it.id) }
        val kept = _topics.filter { t -> t.id !in seen && _docs.any { it.topic == t.id && it.stage == "" } }
        val all = next + kept
        require(all.isNotEmpty())
        save(topics = all)
    }

    private val half = AtomicFile(File(dir, "half"))

    /** What was written but not saved while the camera or the picture editor is open, in case the phone closes or locks the app. */
    var draft: String
        @Synchronized get() = runCatching { String(unseal(half.readFully(), "half")) }.getOrDefault("")
        @Synchronized set(s) = if (s.isEmpty()) half.delete() else half.put(seal(s.toByteArray(), "half"))

    // Backup

    fun listForBackup(): Pair<JSONObject, List<Doc>> = synchronized(this) { listJson(_topics, docs) to docs }

    /**
     * Adds what a backup holds. Nothing already here is changed: a document with the same id is
     * skipped, and a topic with the same name is reused. The list is saved only after every file is in.
     * A document found again without its name gives its place to the one in the backup.
     */
    fun merge(list: JSONObject, read: (want: Set<String>, put: (String, InputStream) -> Unit) -> Unit): Int {
        val theirTopics = list.getJSONArray("topics").objects().map(::topicOf)
        val sent = list.getJSONArray("docs").objects().map(::docOf)
        val known = sent.flatMap { d -> d.blobs.map { it.name } }.toSet()
        val mine = synchronized(this) { _docs }
        val all = sent.map { it.id }.toSet()
        // What was rescued without its name gives way to the document it came from. So does one that was then deleted.
        val nameless = mine.filter { it.blob in known && (it.lost && it.stage != "new" || it.stage == "bin" && it.id !in all) }.map { it.id }.toSet()
        val stay = mine.filter { it.id !in nameless }
        val have = stay.map { it.id }.toSet()
        // One that was given a name here stays as it is, and the document it came from is left out.
        val used = stay.flatMap { d -> d.blobs.flatMap { it.names } }.toSet()
        val theirs = sent
            .filter { d -> ID.matches(d.id) && d.blobs.all { ID.matches(it.name) && it.names.none(used::contains) } && d.id !in have }.distinctBy { it.id }
        val want = theirs.flatMap { d -> d.blobs.flatMap { it.names } }.toSet()
        // A file on the disk that nothing here uses is damaged or left over, and gives way.
        fun coming(name: String) = File(files, "$name.in")
        // A document that was deleted here but is in the backup comes back.
        val back = bin.map { it.id }.filter { it in all && it !in nameless }
        val got = HashSet<String>()
        try {
            read(want) { name, s -> if (name in want && got.add(name)) writeFile(name, s, coming(name)) }
            if (got != want) throw IOException("backup lacks ${want.size - got.size} files")
            got.forEach { if (!coming(it).renameTo(File(files, it))) throw IOException("cannot move $it") }
            synchronized(this) {
                val topics = _topics.toMutableList()
                val map = theirTopics.associate { t ->
                    val mine = topics.find { it.name == t.name } ?: t.copy(id = newId()).also { topics += it }
                    t.id to mine.id
                }
                save(topics, theirs.map { it.copy(topic = map[it.topic] ?: topics[0].id, stage = "", binned = 0, stay = false) } + _docs.filter { it.id !in nameless || theirs.none { t -> t.blobs.any { b -> b.name == it.blob } } })
            }
        } catch (e: Throwable) {
            got.forEach { coming(it).delete() }
            runCatching { sweep() }
            throw e
        }
        if (back.isNotEmpty()) unbin(back)
        return theirs.size + back.size
    }

    companion object {
        val ID = Regex("[0-9a-f]{16}")
        const val KEEP = 30L * 24 * 60 * 60 * 1000
        private val START = listOf(
            "사진" to "#f2c230", "신분증" to "#4c9be8", "자격증" to "#ee7fa4", "금융" to "#4dbb8a", "집·회사" to "#9a86e6"
        )

        /** The part after the last dot, if it looks like one: "No.1 사본" and "2026.12" have none. */
        fun extOf(name: String) = name.substringAfterLast('.', "")
            .takeIf { Regex("[A-Za-z0-9]{1,8}").matches(it) && it.any(Char::isLetter) }.orEmpty()

        fun newId(): String = ByteArray(8).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

        private fun color(c: String) = if (Regex("#[0-9a-f]{6}").matches(c)) c else "#4c9be8"

        private fun listJson(topics: List<Topic>, docs: List<Doc>) = JSONObject()
            .put("v", 1).put("topics", JSONArray(topics.map(::json))).put("docs", JSONArray(docs.map(::json)))

        fun json(t: Topic): JSONObject = JSONObject().put("id", t.id).put("n", t.name).put("c", t.color)
        fun topicOf(o: JSONObject) = Topic(o.optString("id"), o.getString("n"), color(o.optString("c")))

        fun json(d: Doc): JSONObject = JSONObject()
            .put("id", d.id).put("t", d.topic).put("n", d.name).put("mime", d.mime).put("f", d.ext).put("size", d.size)
            .put("pages", d.pages).put("w", d.w).put("h", d.h).put("thumb", d.thumb).put("pin", d.pin)
            .put("added", d.added).put("stage", d.stage).put("rank", d.rank).put("binned", d.binned).put("k", d.blob)
            .apply { d.orig?.let { put("o", json(it)) }; if (d.lost) put("lost", true); if (d.stay) put("stay", true); d.text?.let { put("x", it) }; d.steps?.let { put("e", it) } }
            .put("m", JSONArray(d.memo.map { JSONArray(listOf(it.first, it.second)) }))

        fun docOf(o: JSONObject) = Doc(
            o.getString("id"), o.getString("t"), o.getString("n"), o.getString("mime"),
            o.getString("f").filter { it.isLetterOrDigit() }.ifEmpty { "bin" }, o.getLong("size"),
            o.getInt("pages"), maxOf(1, o.getInt("w")), maxOf(1, o.getInt("h")), o.getBoolean("thumb"),
            memoOf(o.optJSONArray("m")), o.optBoolean("pin"), o.optLong("added"), o.optString("stage"),
            o.optInt("rank"), o.optLong("binned"), o.optString("k").ifEmpty { o.getString("id") }, o.optJSONObject("o")?.let(::blobOf),
            o.optBoolean("lost"), if (o.has("x")) o.getString("x") else null, if (o.has("e")) o.getString("e") else null, o.optBoolean("stay")
        )

        private fun json(b: Blob): JSONObject = JSONObject()
            .put("k", b.name).put("mime", b.mime).put("f", b.ext).put("size", b.size)
            .put("pages", b.pages).put("w", b.w).put("h", b.h).put("thumb", b.thumb)

        private fun blobOf(o: JSONObject) = Blob(
            o.getString("k"), o.getString("mime"), o.getString("f").filter { it.isLetterOrDigit() }.ifEmpty { "bin" },
            o.getLong("size"), o.getInt("pages"), maxOf(1, o.getInt("w")), maxOf(1, o.getInt("h")), o.getBoolean("thumb")
        )

        fun memoOf(a: JSONArray?): List<Pair<String, String>> =
            if (a == null) emptyList() else (0 until a.length()).map { a.getJSONArray(it).run { getString(0) to getString(1) } }

        @Volatile private var one: Vault? = null
        fun get(c: Context): Vault = one ?: synchronized(this) {
            one ?: Vault(File(c.applicationContext.noBackupFilesDir, "box"), PhoneKeyWrap()).also { one = it }
        }

        /** Moves a box that cannot be opened aside, without deleting it, and starts an empty one. */
        fun startOver(c: Context) = synchronized(this) {
            if (one == null) File(c.applicationContext.noBackupFilesDir, "box").run {
                if (exists() && !renameTo(File(parentFile, "box-${System.currentTimeMillis()}"))) throw IOException("cannot move")
            }
        }

        /** For tests, which have no phone key store. */
        internal fun set(v: Vault?) { one = v }
    }
}

fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
