package dev.taskdesk.mobile

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import java.io.File
import java.lang.reflect.Proxy
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReplyFailureTest {
    private val root = Files.createTempDirectory("reply-failure").toFile()
    private val ctx = DraftContext(root)

    @After fun cleanUp() { root.deleteRecursively() }

    @Test fun aLateFailureReturnsToItsServerAndKeepsNewerDrafts() {
        val quote = Drafts.SavedQuote("my message", "A newer quote", "event-2")
        Drafts.set(ctx, "task-1", "Newer draft on A")
        Drafts.setQuote(ctx, "task-1", quote)
        ServerFiles.stash(ctx, "server-a")
        ServerFiles.restore(ctx, "server-b")
        Drafts.set(ctx, "task-1", "Draft on B")

        val reply = Quotes.withQuote("Failed reply", Quote("the agent's message", "Earlier quote"))
        ServerFiles.restoreReply(ctx, "server-a", "task-1", reply)
        ServerFiles.restoreReply(ctx, "server-a", "task-1", reply)
        assertEquals("Draft on B", Drafts.get(ctx, "task-1"))
        assertNull(Drafts.quote(ctx, "task-1"))

        ServerFiles.stash(ctx, "server-b")
        ServerFiles.restore(ctx, "server-a")
        assertEquals("Failed reply\n\nNewer draft on A", Drafts.get(ctx, "task-1"))
        assertEquals(quote, Drafts.quote(ctx, "task-1"))
        ServerFiles.stash(ctx, "server-a")
        ServerFiles.restore(ctx, "server-b")
        assertEquals("Draft on B", Drafts.get(ctx, "task-1"))
    }
}

/** File-backed server snapshots with in-memory Android preferences, so switching is tested on the JVM. */
private class DraftContext(root: File) : ContextWrapper(null) {
    private val files = File(root, "files").apply { mkdirs() }
    private val noBackup = File(root, "no-backup").apply { mkdirs() }
    private val preferences = mutableMapOf<String, SharedPreferences>()
    override fun getApplicationContext(): Context = this
    override fun getFilesDir(): File = files
    override fun getNoBackupFilesDir(): File = noBackup
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences = preferences.getOrPut(name) {
        val values = mutableMapOf<String, Any?>()
        proxy { method, args ->
            when (method) {
                "getAll" -> values.toMap()
                "contains" -> values.containsKey(args[0])
                "edit" -> {
                    val next = values.toMutableMap()
                    lateinit var editor: SharedPreferences.Editor
                    editor = proxy { op, params ->
                        when {
                            op == "commit" || op == "apply" -> { values.clear(); values.putAll(next); if (op == "commit") true else null }
                            op == "clear" -> { next.clear(); editor }
                            op == "remove" -> { next.remove(params[0]); editor }
                            op.startsWith("put") -> { next[params[0] as String] = params[1]; editor }
                            else -> null
                        }
                    }
                    editor
                }
                else -> if (method.startsWith("get")) values[args[0]] ?: args[1] else null
            }
        }
    }

    private inline fun <reified T> proxy(noinline call: (String, Array<out Any?>) -> Any?): T =
        Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { _, method, args -> call(method.name, args ?: emptyArray()) } as T
}
