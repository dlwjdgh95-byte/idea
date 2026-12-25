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

data class Doc(
    val id: String, val topic: String, val name: String, val mime: String, val ext: String,
    val size: Long, val pages: Int, val w: Int, val h: Int, val thumb: Boolean,
    val memo: List<Pair<String, String>> = emptyList(), val pin: Boolean = false, val added: Long = 0,
    /** "" is in the box, "new" was just read and not named yet, "bin" was deleted and can come back. */
    val stage: String = "",
) {
    val file: String get() = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").trim().trim('.').take(80).ifEmpty { "서류" } + "." + ext
}

/** Everything the box holds. The list and every file are encrypted on disk. */
class Vault(private val dir: File, private val wrap: KeyWrap) {
    private val keyFile = File(dir, "key")
    private val list = AtomicFile(File(dir, "list"))
    private val files = File(dir, "files")
    private val key: SecretKey
    private var _topics: List<Topic>
    private var _docs: List<Doc>

    val topics: List<Topic> @Synchronized get() = _topics
    val docs: List<Doc> @Synchronized get() = _docs.filter { it.stage == "" }
    /** Read and encrypted, waiting for a name. They survive a restart, so a photo just taken is not lost. */
    val unnamed: List<Doc> @Synchronized get() = _docs.filter { it.stage == "new" }

    init {
        files.mkdirs()
        val fresh = !keyFile.exists()
        // A list without its key must never be replaced by an empty one.
        if (fresh && list.baseFile.exists()) throw IOException("key is missing")
        if (fresh) {
            val k = ByteArray(32).also { SecureRandom().nextBytes(it) }
            AtomicFile(keyFile).put(wrap.wrap(k))
        }
        key = SecretKeySpec(wrap.unwrap(AtomicFile(keyFile).readFully()), "AES")
        if (list.baseFile.exists()) {
            val o = JSONObject(String(unseal(list.readFully(), "list")))
            _topics = o.getJSONArray("topics").objects().map(::topicOf)
            _docs = o.getJSONArray("docs").objects().map(::docOf)
            sweep()
        } else {
            _topics = START.map { (n, c) -> Topic(newId(), n, c) }
            _docs = emptyList()
            save()
        }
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
        list.put(seal(listJson(topics, docs).toString().toByteArray(), "list"))
        _topics = topics
        _docs = docs
    }

    /** Removes files of deleted documents, and files no list entry points to. */
    @Synchronized fun sweep() {
        if (_docs.any { it.stage == "bin" }) save(docs = _docs.filter { it.stage != "bin" })
        val keep = _docs.flatMap { listOf(it.id, it.id + ".t") }.toSet()
        files.listFiles()?.forEach { if (it.name !in keep) it.delete() }
    }

    fun doc(id: String): Doc? = synchronized(this) { _docs.find { it.id == id } }

    fun open(id: String): InputStream = Seal.In(key, id, File(files, id).inputStream().buffered())
    fun bytes(id: String): ByteArray = open(id).use { it.readBytes() }
    fun thumb(id: String): ByteArray? =
        File(files, "$id.t").takeIf { it.exists() }?.let { f -> Seal.In(key, "$id.t", f.inputStream()).use { it.readBytes() } }

    private fun writeFile(id: String, from: InputStream) {
        val f = File(files, id)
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
        val l = Pictures.look(raw, name, claimed)
        val id = newId()
        writeFile(id, l.bytes.inputStream())
        l.thumb?.let { writeFile("$id.t", it.inputStream()) }
        val d = Doc(
            id, "", name.substringBeforeLast('.').ifBlank { name }, l.mime, l.ext, l.bytes.size.toLong(),
            l.pages, l.w, l.h, l.thumb != null, added = System.currentTimeMillis(), stage = "new"
        )
        synchronized(this) { save(docs = listOf(d) + _docs) }
        return d
    }

    private fun change(ids: Collection<String>, f: (Doc) -> Doc) =
        synchronized(this) { save(docs = _docs.map { if (it.id in ids) f(it) else it }) }

    fun commit(id: String, name: String, topic: String) {
        require(topics.any { it.id == topic })
        change(listOf(id)) { it.copy(name = name.trim().take(80).ifEmpty { it.name }, topic = topic, stage = "") }
    }

    fun edit(id: String, name: String, topic: String, memo: List<Pair<String, String>>) {
        require(topics.any { it.id == topic })
        change(listOf(id)) { it.copy(name = name.trim().take(80).ifEmpty { it.name }, topic = topic, memo = memo) }
    }

    fun pin(id: String, on: Boolean) = change(listOf(id)) { it.copy(pin = on) }
    fun bin(id: String) = change(listOf(id)) { it.copy(stage = "bin") }
    fun unbin(id: String) = change(listOf(id)) { if (it.stage == "bin") it.copy(stage = "") else it }

    @Synchronized fun drop(ids: Collection<String>) {
        val gone = _docs.filter { it.id in ids && it.stage != "" }.map { it.id }
        save(docs = _docs.filter { it.id !in gone })
        gone.forEach { File(files, it).delete(); File(files, "$it.t").delete() }
    }

    fun binned(): List<String> = synchronized(this) { _docs.filter { it.stage == "bin" }.map { it.id } }

    /** Replaces the list of topics. A topic that still holds documents stays. */
    @Synchronized fun setTopics(new: List<Topic>) {
        val seen = HashSet<String>()
        val next = new.filter { it.name.isNotBlank() }
            .map { Topic(it.id.ifEmpty { newId() }, it.name.trim().take(20), color(it.color)) }
            .filter { seen.add(it.id) }
        val kept = _topics.filter { t -> t.id !in seen && _docs.any { it.topic == t.id } }
        val all = next + kept
        require(all.isNotEmpty())
        save(topics = all)
    }

    // Backup

    fun listForBackup(): Pair<JSONObject, List<Doc>> = synchronized(this) { listJson(_topics, docs) to docs }

    /**
     * Adds what a backup holds. Nothing already here is changed: a document with the same id is
     * skipped, and a topic with the same name is reused. The list is saved only after every file is in.
     */
    fun merge(list: JSONObject, read: (want: Set<String>, put: (String, InputStream) -> Unit) -> Unit): Int {
        val theirTopics = list.getJSONArray("topics").objects().map(::topicOf)
        val have = synchronized(this) { _docs.map { it.id }.toSet() }
        val theirs = list.getJSONArray("docs").objects().map(::docOf)
            .filter { ID.matches(it.id) && it.id !in have }.distinctBy { it.id }
        val want = theirs.flatMap { listOf(it.id) + if (it.thumb) listOf(it.id + ".t") else emptyList() }.toSet()
        val got = HashSet<String>()
        try {
            read(want) { name, s -> if (name in want && got.add(name)) writeFile(name, s) }
            if (got != want) throw IOException("backup lacks ${want.size - got.size} files")
            synchronized(this) {
                val topics = _topics.toMutableList()
                val map = theirTopics.associate { t ->
                    val mine = topics.find { it.name == t.name } ?: t.copy(id = newId()).also { topics += it }
                    t.id to mine.id
                }
                save(topics, theirs.map { it.copy(topic = map[it.topic] ?: topics[0].id, stage = "") } + _docs)
            }
        } catch (e: Throwable) {
            got.forEach { File(files, it).delete() }
            throw e
        }
        return theirs.size
    }

    companion object {
        val ID = Regex("[0-9a-f]{16}")
        private val START = listOf(
            "사진" to "#f2c230", "신분증" to "#4c9be8", "자격증" to "#ee7fa4", "금융" to "#4dbb8a", "집·회사" to "#9a86e6"
        )

        fun newId(): String = ByteArray(8).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

        private fun color(c: String) = if (Regex("#[0-9a-f]{6}").matches(c)) c else "#4c9be8"

        private fun listJson(topics: List<Topic>, docs: List<Doc>) = JSONObject()
            .put("v", 1).put("topics", JSONArray(topics.map(::json))).put("docs", JSONArray(docs.map(::json)))

        fun json(t: Topic): JSONObject = JSONObject().put("id", t.id).put("n", t.name).put("c", t.color)
        fun topicOf(o: JSONObject) = Topic(o.optString("id"), o.getString("n"), color(o.optString("c")))

        fun json(d: Doc): JSONObject = JSONObject()
            .put("id", d.id).put("t", d.topic).put("n", d.name).put("mime", d.mime).put("f", d.ext).put("size", d.size)
            .put("pages", d.pages).put("w", d.w).put("h", d.h).put("thumb", d.thumb).put("pin", d.pin)
            .put("added", d.added).put("stage", d.stage)
            .put("m", JSONArray(d.memo.map { JSONArray(listOf(it.first, it.second)) }))

        fun docOf(o: JSONObject) = Doc(
            o.getString("id"), o.getString("t"), o.getString("n"), o.getString("mime"),
            o.getString("f").filter { it.isLetterOrDigit() }.ifEmpty { "bin" }, o.getLong("size"),
            o.getInt("pages"), maxOf(1, o.getInt("w")), maxOf(1, o.getInt("h")), o.getBoolean("thumb"),
            memoOf(o.optJSONArray("m")), o.optBoolean("pin"), o.optLong("added"), o.optString("stage")
        )

        fun memoOf(a: JSONArray?): List<Pair<String, String>> =
            if (a == null) emptyList() else (0 until a.length()).map { a.getJSONArray(it).run { getString(0) to getString(1) } }

        @Volatile private var one: Vault? = null
        fun get(c: Context): Vault = one ?: synchronized(this) {
            one ?: Vault(File(c.applicationContext.noBackupFilesDir, "box"), PhoneKeyWrap()).also { one = it }
        }

        /** For tests, which have no phone key store. */
        internal fun set(v: Vault?) { one = v }
    }
}

fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
