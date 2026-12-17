package dev.taskdesk.mobile

import android.content.Context
import android.content.SharedPreferences
import dev.taskdesk.mobile.api.json
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.floatOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.security.MessageDigest

/** One saved server: where the phone listener is (Tailscale or the Taskdesk network) and its name (may be empty). */
@Serializable data class ServerEntry(
    val id: String,
    val name: String = "",
    val host: String,
    val port: Int = Pairing.DEFAULT_PORT,
    val meshControl: String? = null,
    val meshTarget: String? = null,
) {
    val mesh: MeshLink? get() = if (meshControl != null && meshTarget != null) MeshLink(meshControl, meshTarget) else null
    val saved: SavedServer get() = SavedServer(id, name, host)
    fun pairing(token: String) = Pairing(host, port, token, mesh)

    companion object {
        fun of(p: Pairing, name: String = "") = ServerEntry(Servers.idOf(p), name, p.host, p.port, p.mesh?.control, p.mesh?.target)
    }
}

/**
 * The servers this phone is connected to (rules in Servers.kt): the list and the current one in the preferences
 * "servers", each token in its own file encrypted with the Keystore key of [TokenStore] (no backup). The demo is not
 * a server: it is the current entry [DEMO] with an empty list. `Pairing.load` reads the current server, so every
 * caller that knew one pairing follows the current server.
 *
 * Migration: the single pairing of before (preferences "pairing", token.bin) becomes the first entry once, so nobody
 * is disconnected by the update.
 */
object SavedServers {
    const val DEMO = "demo"
    private const val LIST = "list"
    private const val CURRENT = "current"

    private fun prefs(ctx: Context): SharedPreferences = ctx.applicationContext.getSharedPreferences("servers", Context.MODE_PRIVATE)

    fun tokenFile(id: String): String = "token-" + hash(id) + ".bin"

    fun hash(id: String): String = MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }.take(32)

    @Synchronized fun list(ctx: Context): List<ServerEntry> {
        migrate(ctx)
        return runCatching { json.decodeFromString(ListSerializer(ServerEntry.serializer()), prefs(ctx).getString(LIST, null) ?: "[]") }.getOrDefault(emptyList())
    }

    @Synchronized fun current(ctx: Context): String? {
        migrate(ctx)
        return prefs(ctx).getString(CURRENT, null)
    }

    /** A saved server with its token; null when it is not saved or its token cannot be read. */
    fun pairing(ctx: Context, id: String): Pairing? {
        if (id == DEMO) return Pairing.demo
        val e = list(ctx).firstOrNull { it.id == id } ?: return null
        val token = TokenStore.read(ctx, tokenFile(id)) ?: return null
        return e.pairing(token)
    }

    fun currentPairing(ctx: Context): Pairing? = current(ctx)?.let { pairing(ctx, it) }

    /** Saves a server (new at the end, a known one in its place with the new address and token). Returns its id. */
    @Synchronized fun add(ctx: Context, p: Pairing, name: String = ""): String {
        val e = ServerEntry.of(p, name)
        TokenStore.write(ctx, tokenFile(e.id), p.token)
        val list = list(ctx)
        val i = list.indexOfFirst { it.id == e.id }
        // The shared rule keeps the order and an old name; the rest of the entry (address, port, network) is the new one.
        val names = Servers.upsert(list.map { it.saved }, e.saved)
        val next = if (i < 0) list + e else list.toMutableList().also { it[i] = e.copy(name = names[i].name) }
        save(ctx, next, current(ctx))
        return e.id
    }

    @Synchronized fun setCurrent(ctx: Context, id: String?) {
        save(ctx, list(ctx), id)
    }

    /** Takes a server off the list with its token (the caller picks the next current one). */
    @Synchronized fun remove(ctx: Context, id: String) {
        TokenStore.delete(ctx, tokenFile(id))
        val list = list(ctx).filter { it.id != id }
        save(ctx, list, current(ctx).takeIf { it != id })
        if (list.isEmpty()) TokenStore.clearKey()
    }

    private fun save(ctx: Context, list: List<ServerEntry>, current: String?) {
        prefs(ctx).edit()
            .putString(LIST, json.encodeToString(ListSerializer(ServerEntry.serializer()), list))
            .apply { if (current == null) remove(CURRENT) else putString(CURRENT, current) }
            .commit()
    }

    /** Once: the single pairing of before becomes the first saved server (or the demo). */
    private fun migrate(ctx: Context) {
        val prefs = prefs(ctx)
        if (prefs.contains(LIST)) return
        val old = ctx.getSharedPreferences("pairing", Context.MODE_PRIVATE)
        val host = old.getString("host", null)?.takeIf { it.isNotEmpty() }
        val token = if (host != null) TokenStore.read(ctx, TokenStore.LEGACY) else null
        // A pairing whose token cannot be read now (a Keystore hiccup): nothing changes, the next start tries again.
        if (host != null && token == null) return
        var list = emptyList<ServerEntry>()
        var current: String? = null
        if (host != null && token != null) {
            if (host == Demo.HOST) current = DEMO
            else {
                val control = old.getString("meshControl", null)
                val target = old.getString("meshTarget", null)
                val p = Pairing(host, old.getInt("port", Pairing.DEFAULT_PORT), token, if (control != null && target != null) MeshLink(control, target) else null)
                val e = ServerEntry.of(p)
                TokenStore.write(ctx, tokenFile(e.id), token)
                list = listOf(e)
                current = e.id
            }
        }
        save(ctx, list, current)
        TokenStore.delete(ctx, TokenStore.LEGACY)
        old.edit().clear().commit()
    }
}

/**
 * What the app keeps per server on this phone (the chat cache, drafts, to-do and Bot folds, previews seen, the voice
 * outbox, Protected's copies and its preferences): only the current server's state is in its usual place; switching
 * moves it into noBackupFilesDir/servers/<hash> and brings the next server's back. Nothing of one server shows on
 * another, and nothing is lost by switching.
 */
object ServerFiles {
    private class Spot(val noBackup: Boolean, val name: String)
    private val spots = listOf(
        Spot(false, "cache"), Spot(false, "voice-outbox"),
        Spot(true, "passwords"), Spot(true, "vault"), Spot(true, "item-vaults.json"), Spot(true, "logins-known.json"),
    )
    private val prefsNames = listOf("drafts", "todos", "bots", "previewSeen", "protected")

    private fun dir(ctx: Context, id: String) = File(File(ctx.noBackupFilesDir, "servers"), SavedServers.hash(id))
    private fun live(ctx: Context, s: Spot) = File(if (s.noBackup) ctx.noBackupFilesDir else ctx.filesDir, s.name)

    /** The current server's state goes into its own folder. */
    fun stash(ctx: Context, id: String) {
        val d = dir(ctx, id)
        d.deleteRecursively(); d.mkdirs()
        for (s in spots) live(ctx, s).takeIf { it.exists() }?.let { move(it, File(d, s.name)) }
        for (n in prefsNames) {
            val p = ctx.getSharedPreferences(n, 0)
            runCatching { File(d, "prefs-$n.json").writeText(encode(p.all).toString()) }
            p.edit().clear().commit()
        }
    }

    /** The server's state comes back (none saved: it starts empty). */
    fun restore(ctx: Context, id: String) {
        clearLive(ctx)
        val d = dir(ctx, id)
        if (!d.isDirectory) return
        for (s in spots) File(d, s.name).takeIf { it.exists() }?.let { move(it, live(ctx, s)) }
        for (n in prefsNames) {
            val f = File(d, "prefs-$n.json").takeIf { it.exists() } ?: continue
            val o = runCatching { json.parseToJsonElement(f.readText()).jsonObject }.getOrNull() ?: continue
            decode(ctx.getSharedPreferences(n, 0).edit(), o).commit()
        }
        d.deleteRecursively()
    }

    /** A reply failed after switching away: put it in that server's saved drafts, never the live ones. */
    fun restoreReply(ctx: Context, id: String, taskId: String, text: String) {
        val f = File(dir(ctx, id), "prefs-drafts.json")
        // Removing a server also removes its drafts. A late reply must not recreate them.
        if (!f.isFile) return
        val saved = json.parseToJsonElement(f.readText()).jsonObject.toMutableMap()
        fun string(key: String) = (saved[key] as? JsonObject)?.get("v")?.jsonPrimitive?.content.orEmpty()
        val (quote, body) = Quotes.split(text)
        val key = "draft.$taskId"
        val merged = Drafts.merge(if (quote != null) body.trim() else text, string(key))
        if (merged.isNotEmpty()) saved.putAll(encode(mapOf(key to merged)))
        val quoteKey = "quote.$taskId"
        if (quote != null && string(quoteKey).isEmpty()) {
            val value = json.encodeToString(Drafts.SavedQuote.serializer(), Drafts.SavedQuote(quote.who, quote.excerpt))
            saved.putAll(encode(mapOf(quoteKey to value)))
        }
        f.writeText(JsonObject(saved).toString())
    }

    /** What the current server left in the usual places goes (the demo's, or a removed server's). */
    fun clearLive(ctx: Context) {
        for (s in spots) live(ctx, s).deleteRecursively()
        for (n in prefsNames) ctx.getSharedPreferences(n, 0).edit().clear().commit()
    }

    /** A removed server's saved state. */
    fun drop(ctx: Context, id: String) { dir(ctx, id).deleteRecursively() }

    fun dropAll(ctx: Context) { File(ctx.noBackupFilesDir, "servers").deleteRecursively() }

    private fun move(from: File, to: File) {
        to.deleteRecursively()
        to.parentFile?.mkdirs()
        if (!from.renameTo(to)) { from.copyRecursively(to, overwrite = true); from.deleteRecursively() }
    }

    private fun encode(all: Map<String, *>): JsonObject = JsonObject(all.mapNotNull { (k, v) ->
        val e = when (v) {
            is String -> JsonObject(mapOf("t" to JsonPrimitive("s"), "v" to JsonPrimitive(v)))
            is Boolean -> JsonObject(mapOf("t" to JsonPrimitive("b"), "v" to JsonPrimitive(v)))
            is Int -> JsonObject(mapOf("t" to JsonPrimitive("i"), "v" to JsonPrimitive(v)))
            is Long -> JsonObject(mapOf("t" to JsonPrimitive("l"), "v" to JsonPrimitive(v)))
            is Float -> JsonObject(mapOf("t" to JsonPrimitive("f"), "v" to JsonPrimitive(v)))
            is Set<*> -> JsonObject(mapOf("t" to JsonPrimitive("set"), "v" to JsonArray(v.filterIsInstance<String>().map(::JsonPrimitive))))
            else -> null
        }
        e?.let { k to it }
    }.toMap())

    private fun decode(ed: SharedPreferences.Editor, o: JsonObject): SharedPreferences.Editor {
        for ((k, e) in o) {
            val x = e as? JsonObject ?: continue
            val v = x["v"] ?: continue
            when (x["t"]?.jsonPrimitive?.content) {
                "s" -> ed.putString(k, v.jsonPrimitive.content)
                "b" -> v.jsonPrimitive.booleanOrNull?.let { ed.putBoolean(k, it) }
                "i" -> v.jsonPrimitive.longOrNull?.let { ed.putInt(k, it.toInt()) }
                "l" -> v.jsonPrimitive.longOrNull?.let { ed.putLong(k, it) }
                "f" -> v.jsonPrimitive.floatOrNull?.let { ed.putFloat(k, it) }
                "set" -> ed.putStringSet(k, v.jsonArray.map { it.jsonPrimitive.content }.toSet())
            }
        }
        return ed
    }
}
