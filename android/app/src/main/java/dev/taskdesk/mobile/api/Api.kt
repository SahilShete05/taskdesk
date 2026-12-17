package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.ErrorLog
import dev.taskdesk.mobile.MeshNode
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val code: Int, message: String) : Exception(message)

/**
 * The phone listener's calls (server/mobile.ts; the same allowlist as the iPhone app, ios/Taskdesk/API.swift):
 * plain HTTP on the tailnet, the pairing token as a bearer token.
 */
class Api(private val pairing: Pairing) {
    /** The demo pairing ("Try the demo"): every call is answered by Demo.handle on the phone. */
    val demo: Boolean get() = pairing.isDemo

    companion object {
        private val client = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
        private val JSON_TYPE = "application/json".toMediaType()
        /** Uploads, recordings, dictation and the usage check take longer than a list. */
        private val slowClient = client.newBuilder().readTimeout(120, TimeUnit.SECONDS).writeTimeout(300, TimeUnit.SECONDS).build()
        val http: OkHttpClient get() = client
        /** The Mac guard pairing waits for the person's click on the computer (up to 5 minutes). */
        private val pairClient = client.newBuilder().readTimeout(340, TimeUnit.SECONDS).build()
        /** A preview's files: redirects stay with the WebView, bigger files take longer. */
        private val previewClient = client.newBuilder().followRedirects(false).followSslRedirects(false).readTimeout(30, TimeUnit.SECONDS).build()
        /** The Taskdesk network's proxy says why it answered 502 (meshclient ErrorHeader): "unreachable" or "broken". */
        const val NET_ERROR_HEADER = "X-Taskdesk-Net-Error"
        /** The phone listener dedups sends with an Idempotency-Key (server/idempotency.ts). */
        const val IDEMPOTENT_HEADER = "X-Taskdesk-Idempotent"
        /** The shares this app made of a server's ports (`sharePort`), by "<host>:<port>". */
        private val portShares = java.util.concurrent.ConcurrentHashMap<String, String>()
    }

    /**
     * A call of the Protected pages (server/mobile.ts vaultRoute, /api/mac): the raw JSON text. `long`: waits for the
     * computer (pairing, a grant it checks).
     */
    suspend fun call(path: String, method: String = "GET", body: Map<String, Any?>? = null, long: Boolean = false): String =
        sendRaw(path, method, body?.let { encode(it).toString().toRequestBody(JSON_TYPE) } ?: if (method == "POST") "{}".toRequestBody(JSON_TYPE) else null, client = if (long) pairClient else null)

    /** The authorized request for a file the agent made or saved (`/media?path=`) or a voice recording (`/media?voice=`). */
    suspend fun mediaRequest(query: String, value: String): Request =
        Request.Builder().url(base().toHttpUrl().newBuilder().addPathSegment("media").addQueryParameter(query, value).build())
            .authorized().build()

    /** A person's profile picture (`/avatar/<id>?v=…`, server/avatars.ts) with the phone's token. */
    suspend fun avatarRequest(path: String): Request {
        require(path.startsWith("/avatar/"))
        return Request.Builder().url(base() + path).authorized().build()
    }

    /**
     * One file of a task's preview (`/preview/<token>/…`, server/preview.ts), for the WebView's own requests
     * (ui/PreviewScreen.kt): with the bearer token (the server checks that the person may read the task) and on the
     * Taskdesk network the node's secret. Redirects come back as they are (the preview turns them into a page).
     * Blocking: the WebView asks on a thread of its own. The caller closes the response.
     */
    fun localBrowserFile(path: String, headers: Map<String, String>): okhttp3.Response {
        require(path.startsWith("/local-browser/") || path.startsWith("/preview/"))
        val b = Request.Builder().url(kotlinx.coroutines.runBlocking { base() } + path).authorized()
        for ((k, v) in headers) b.header(k, v)
        return previewClient.newCall(b.build()).execute()
    }

    /** Where links of this pairing open (NetLinks.kt): over the Taskdesk network or not, and the server's names. */
    val netCtx: dev.taskdesk.mobile.NetLinks.Ctx get() = dev.taskdesk.mobile.NetLinks.ctxOf(pairing)

    /**
     * One request of a shared page (`/s/<id>/…`, server/meshshare.ts), for the WebView's own requests on the share's
     * origin (ui/PreviewScreen.kt): the phone listener proxies it to the shared page's root, with the bearer token as
     * every call and on the Taskdesk network the node's secret. Only GET and HEAD: `shouldInterceptRequest` gives no
     * request body. Redirects come back as they are. Blocking; the caller closes the response.
     */
    fun shareFile(path: String, method: String, headers: Map<String, String>): okhttp3.Response {
        require(path.startsWith("/s/") && (method == "GET" || method == "HEAD"))
        val b = Request.Builder().url(kotlinx.coroutines.runBlocking { base() } + path).authorized().method(method, null)
        for ((k, v) in headers) b.header(k, v)
        return previewClient.newCall(b.build()).execute()
    }

    /**
     * Shares a port of the server with this phone (`POST /api/mesh/shares` {port, label}, Taskdesk network only) and
     * gives the share's id. One share per server and port while the app runs.
     */
    suspend fun sharePort(port: Int): String {
        val key = "${pairing.host}:$port"
        portShares[key]?.let { return it }
        val text = call("/api/mesh/shares", "POST", mapOf("port" to port, "label" to "Port $port")) // i18n-ignore
        val o = json.parseToJsonElement(text).jsonObject
        val id = o["share"]?.jsonObject?.get("id")?.jsonPrimitive?.content
            ?: (dev.taskdesk.mobile.NetLinks.routeLink(o["link"]?.jsonPrimitive?.content, dev.taskdesk.mobile.NetLinks.NO_CTX) as? dev.taskdesk.mobile.NetLinks.Link.Share)?.id
        if (id == null || !dev.taskdesk.mobile.NetLinks.SHARE_ID.matches(id)) throw ApiException(0, tr("The server did not share this page."))
        portShares[key] = id
        return id
    }

    /**
     * Where the phone listener is: its tailnet address, or on the Taskdesk network the node's local proxy
     * (http://127.0.0.1:<port>, started when it is not running; MeshNode).
     */
    private suspend fun base(): String = pairing.mesh?.let { MeshNode.base(it) } ?: pairing.baseUrl

    /** The pairing token, and on the Taskdesk network the node's secret (the proxy refuses a request without it). */
    private fun Request.Builder.authorized(): Request.Builder {
        header("Authorization", "Bearer ${pairing.token}")
        pairing.mesh?.let { m -> MeshNode.secretFor(m)?.let { header(MeshNode.HEADER, it) } }
        return this
    }

    private suspend fun send(path: String, method: String = "GET", body: Map<String, Any?>? = null, key: String? = null): String {
        val text = body?.let { encode(it).toString() }
        // A reply sent again after its answer was lost carries the same key (SendKeys); other sends a new one.
        val k = key ?: if (ConnectionRules.isRead(method)) null else SendKeys.key(method, path, text)
        return sendRaw(path, method, text?.toRequestBody(JSON_TYPE), key = k, keyedAlways = key != null, keyBody = text)
    }

    /** The calm words after a request waited its whole budget (docs/mesh.md "Requests and the connection"); the
     *  technical detail is in the error log, not in front of the person. */
    private fun awayMessage(): String =
        if (pairing.mesh != null) tr("Taskdesk is not reachable right now. Check your phone's connection.") else tr("Taskdesk is not reachable right now. Is Tailscale on?")

    /**
     * One request through the connection, by the rule both phone apps share (ConnectionRules, web/connection.cases.json):
     * it waits for the node (one shared start), and when it gets no answer it goes out again within its budget (a read
     * 20 s, a send 30 s) where that is safe: a read, a send that never left the phone, or a send with an Idempotency-Key
     * the server dedups (server/idempotency.ts). Only then does the app say Taskdesk is not reachable (ApiException 0).
     * `key`: the send's Idempotency-Key (a new one when null); `keyedAlways`: the caller's own key (a new task's id),
     * which the server honours also without saying so. `ifNoneMatch`: the ETag of the copy the app has; a 304 then
     * answers "" and `seen` gets "304". `seen`: the answer's ETag goes in as "etag".
     */
    private suspend fun sendRaw(path: String, method: String, body: okhttp3.RequestBody?, slow: Boolean = false, client: OkHttpClient? = null, ifNoneMatch: String? = null, seen: MutableMap<String, String>? = null, key: String? = null, keyedAlways: Boolean = false, keyBody: String? = null): String = withContext(Dispatchers.IO) {
        if (pairing.isDemo) {
            val text = body?.takeIf { it.contentType()?.subtype == "json" }?.let { b -> okio.Buffer().also { b.writeTo(it) }.readUtf8() }
            return@withContext dev.taskdesk.mobile.Demo.handle(path, method, text)
        }
        val http = client ?: if (slow) slowClient else Api.client
        val mesh = pairing.mesh
        val read = ConnectionRules.isRead(method)
        val sendKey = if (read) null else key ?: SendKeys.fresh()
        val where = "$method ${path.substringBefore('?')}"
        val first = System.currentTimeMillis()
        var attempt = 0
        // A send keeps the node up while it is on its way, also when the app goes to the background (MeshNode.ended).
        if (mesh != null) MeshNode.began()
        try {
            while (true) {
                attempt++
                val failure: ConnectionRules.Failure = try {
                    // Waits for the node's shared start, at most the time this request has left.
                    val left = ConnectionRules.budget(method) - (System.currentTimeMillis() - first)
                    val base = mesh?.let { "http://" + MeshNode.ensure(it, null, within = maxOf(left, 5_000L)).listen } ?: pairing.baseUrl
                    val b = Request.Builder().url(base + path).authorized().method(method, body)
                    if (ifNoneMatch != null) b.header("If-None-Match", ifNoneMatch)
                    if (sendKey != null) b.header("Idempotency-Key", sendKey)
                    val res = http.newCall(b.build()).execute()
                    if (res.code == 502 && mesh != null) {
                        val h = res.header(NET_ERROR_HEADER)
                        res.close()
                        ErrorLog.add("$where: HTTP 502 from the Taskdesk network (${h ?: "no detail"})")
                        MeshNode.noAnswer()
                        ConnectionRules.failureOfProxyAnswer(h)
                    } else {
                        if (mesh != null) MeshNode.answered()
                        if (res.header(IDEMPOTENT_HEADER) == "1") SendKeys.serverDedups = true
                        if (sendKey != null) SendKeys.answered(method, path, keyBody)
                        return@withContext res.use { r -> answer(r, where, ifNoneMatch, seen) }
                    }
                } catch (e: MeshNode.StartException) {
                    ErrorLog.add("$where: the Taskdesk network did not start (${e.message})")
                    if (e.left) throw ApiException(0, e.message ?: awayMessage())
                    ConnectionRules.Failure.START
                } catch (e: IOException) {
                    // Not the message: it can name the host.
                    ErrorLog.add("$where: no answer (${e.javaClass.simpleName})")
                    ConnectionRules.failureOf(e).also { f ->
                        if (mesh != null && (f == ConnectionRules.Failure.NO_ANSWER || f == ConnectionRules.Failure.UNREACHABLE)) MeshNode.noAnswer()
                    }
                }
                val keyed = sendKey != null && (keyedAlways || SendKeys.serverDedups)
                val elapsed = System.currentTimeMillis() - first
                val plan = ConnectionRules.plan(method, keyed, failure, attempt, elapsed, mesh != null && MeshNode.settling())
                if (mesh != null) when (plan.restart) {
                    ConnectionRules.Restart.NOW -> MeshNode.restart(mesh, "its proxy took no connection", force = true)
                    ConnectionRules.Restart.IF_DUE -> MeshNode.restart(mesh, "a request got no answer")
                    ConnectionRules.Restart.NO -> {}
                }
                // A read in the background (the node is going away) is not worth waiting for: the next open reads again.
                if (!plan.retry || (read && mesh != null && !MeshNode.foreground)) {
                    ErrorLog.add("$where: gave up after $attempt tries in ${elapsed / 1000} s (${failure.id})")
                    throw ApiException(0, awayMessage())
                }
                kotlinx.coroutines.delay(plan.wait)
            }
            @Suppress("UNREACHABLE_CODE") error("unreachable")
        } finally {
            if (mesh != null) MeshNode.ended()
        }
    }

    /** The server's answer: the text, "" for an unchanged list (304), or ApiException with the server's error. */
    private fun answer(r: okhttp3.Response, where: String, ifNoneMatch: String?, seen: MutableMap<String, String>?): String {
        r.header("ETag")?.let { seen?.put("etag", it) }
        if (r.code == 304 && ifNoneMatch != null) { seen?.put("status", "304"); return "" }
        val text = r.body?.string().orEmpty()
        if (!r.isSuccessful) {
            val msg = runCatching { json.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
            ErrorLog.add("$where: HTTP ${r.code}${msg?.let { " $it" } ?: ""}")
            throw ApiException(r.code, if (r.code == 401) tr("The connection token is wrong. Connect again.") else msg ?: tr("Error {code}", "code" to r.code))
        }
        return text
    }

    /** Whether a new task the app sent has started after all (its answer was lost): the server knows its id. null:
     *  that cannot be told now either. */
    suspend fun taskExists(id: String): Boolean? = try {
        send("/api/tasks/${enc(id)}"); true
    } catch (e: ApiException) {
        if (e.code == 404) false else null
    }

    /** The list without the archive (server/tasklist.ts: slim, gzipped by OkHttp). `etag`: the list the app has;
     *  a null list means it did not change (a 304 without a body, the usual answer of the 4-second poll). */
    suspend fun tasks(etag: String? = null): Pair<List<TaskItem>?, String?> {
        val seen = mutableMapOf<String, String>()
        val text = sendRaw("/api/tasks?archived=none", "GET", null, ifNoneMatch = etag, seen = seen)
        if (seen["status"] == "304") return null to (seen["etag"] ?: etag)
        return withContext(Dispatchers.Default) { json.decodeFromString(ListSerializer(TaskItem.serializer()), text) } to seen["etag"]
    }
    suspend fun slashCommands(id: String): List<dev.taskdesk.mobile.ChatHistory.Command> =
        json.decodeFromString(send("/api/tasks/${enc(id)}?slash=1"))

    /** A notification may reference an archived task outside the pages loaded on this phone. */
    suspend fun task(id: String): TaskItem = json.decodeFromString(TaskItem.serializer(), send("/api/tasks/${enc(id)}"))

    suspend fun archiveCounts(): ArchiveCounts =
        json.decodeFromString(ArchiveCounts.serializer(), send("/api/tasks/archive?counts=1&limit=1"))

    /** One page of the archive, newest first (`before`: the last page's `next`). */
    suspend fun archive(before: String? = null): ArchivePage =
        json.decodeFromString(ArchivePage.serializer(), send("/api/tasks/archive" + (before?.let { "?before=" + java.net.URLEncoder.encode(it, "UTF-8") } ?: "")))
    /** The person's projects (GET /api/projects); null: an older server without projects (404), the list stays as it was. */
    suspend fun projects(): dev.taskdesk.mobile.ProjectsInfo? = try {
        json.decodeFromString(dev.taskdesk.mobile.ProjectsInfo.serializer(), send("/api/projects"))
    } catch (e: ApiException) {
        if (e.code == 404) null else throw e
    }
    /** How the list sorts ("list" or "folders"), alone (POST /api/settings/sidebar-sort); the projects as saved. */
    suspend fun setListSort(sort: String): dev.taskdesk.mobile.ProjectsInfo? =
        json.decodeFromString(dev.taskdesk.mobile.ProjectsInfo.serializer(), send("/api/settings/sidebar-sort", "POST", mapOf("sort" to sort)))
    /** A project's chats of mine, archived ones too (GET /api/tasks?project=<id>). */
    suspend fun projectTasks(id: String): List<TaskItem> =
        json.decodeFromString(ListSerializer(TaskItem.serializer()), send("/api/tasks?project=" + enc(id)))
    /** Export as Markdown: the chat as the server renders it (GET /api/tasks/:id/export.md, web/exportmd.ts). */
    suspend fun exportMarkdown(id: String): String = send("/api/tasks/$id/export.md")

    suspend fun events(id: String, folded: Boolean = false): List<ChatEvent> =
        json.decodeFromString(ListSerializer(ChatEvent.serializer()), send("/api/tasks/$id/events" + if (folded) "?folded=1" else ""))
    /** The hidden events of one server-folded finished turn (loaded on demand when the user expands the fold). */
    suspend fun foldEvents(id: String, fold: String): List<ChatEvent> =
        json.decodeFromString(ListSerializer(ChatEvent.serializer()), send("/api/tasks/$id/events?fold=" + enc(fold)))
    /** One tool step's raw JSON input for "Copy the input as JSON" (mobile.ts slimEvents omits large inputs). */
    suspend fun toolInput(taskId: String, eventId: String): String {
        val raw = send("/api/tasks/${enc(taskId)}/events/${enc(eventId)}/input")
        return json.parseToJsonElement(raw).jsonObject["input"]?.jsonPrimitive?.content ?: ""
    }
    suspend fun me(): Me = json.decodeFromString(Me.serializer(), send("/api/me"))

    suspend fun folders(): List<Folder> = json.decodeFromString(ListSerializer(Folder.serializer()), send("/api/folders"))

    suspend fun subfolders(dir: String): List<String> {
        val o = json.parseToJsonElement(send("/api/folders/sub?dir=${enc(dir)}")).jsonObject
        return (o["folders"] as? kotlinx.serialization.json.JsonArray)?.mapNotNull { it.jsonPrimitive.content } ?: emptyList()
    }
    suspend fun places(fresh: Boolean = false): List<Place> = json.decodeFromString(ListSerializer(Place.serializer()), send(if (fresh) "/api/places?fresh=1" else "/api/places"))
    /** Settings › Environments, as on the web (routes/places.ts lets only an admin change them): an SSH place (checked at once,
     *  its status in the answer), removing one, the default for new tasks. */
    suspend fun addPlace(name: String, ssh: String): Place = json.decodeFromString(Place.serializer(), send("/api/places", "POST", mapOf("name" to name, "ssh" to ssh)))
    suspend fun removePlace(id: String) { send("/api/places/${enc(id)}/remove", "POST", emptyMap()) }
    suspend fun defaultPlace(id: String) { send("/api/places/default", "POST", mapOf("place" to id)) }

    // Settings › Maintenance (routes/care.ts): the status, and the person's own care settings (`repair`, `reports`, `nightly`).
    suspend fun care(): CareStatus = json.decodeFromString(CareStatus.serializer(), send("/api/care"))
    suspend fun setCare(body: Map<String, Any?>): CareStatus = json.decodeFromString(CareStatus.serializer(), send("/api/care/settings", "POST", body))

    // Settings › Maintenance: the version (both modes) and, on a server, its updates (routes/update.ts).
    suspend fun version(): VersionInfo = json.decodeFromString(VersionInfo.serializer(), send("/api/version"))
    suspend fun serverUpdate(): ServerUpdate = json.decodeFromString(ServerUpdate.serializer(), send("/api/server-update"))
    /** One track: does this app's build (versionCode) belong on the server's channel (server/track.ts)? */
    suspend fun track(build: Long, version: String? = null): TrackReport {
        // The server's Versions list (Settings › Maintenance on the web, server/devices.ts): this phone's version and model.
        val enc = { s: String -> java.net.URLEncoder.encode(s, "UTF-8") }
        val model = listOf(android.os.Build.MANUFACTURER, android.os.Build.MODEL).filter { !it.isNullOrBlank() }.distinct().joinToString(" ").ifBlank { "Android phone" }
        val more = (if (version.isNullOrBlank()) "" else "&version=${enc(version)}") + "&device=${enc("android-" + model.lowercase())}&name=${enc(model)}"
        return json.decodeFromString(TrackReport.serializer(), send("/api/track?platform=android&build=$build$more"))
    }
    /** Update now (`now`), or an admin's channel or automatic updates. */
    suspend fun askServerUpdate(body: Map<String, Any?>): ServerUpdate = json.decodeFromString(ServerUpdate.serializer(), send("/api/server-update", "POST", body))

    // The Taskdesk network (server/routes/mesh.ts): the person's devices, a one-time code for a new one, removing one.
    suspend fun mesh(): MeshPage = json.decodeFromString(MeshPage.serializer(), send("/api/mesh"))
    /** `kind`: "desktop" (a code to paste into the desktop app) or "phone" (a QR code another phone app scans). */
    suspend fun meshJoin(kind: String): MeshJoin = json.decodeFromString(MeshJoin.serializer(), send("/api/mesh/join", "POST", mapOf("kind" to kind)))
    suspend fun meshRemove(id: String) { send("/api/mesh/devices/$id", "DELETE") }
    /** Settings › Environments › Load: `computer` for the paired computer's history. */
    suspend fun loadHistory(days: Int, computer: Boolean): LoadHistory =
        json.decodeFromString(LoadHistory.serializer(), send("/api/system/history?days=$days" + if (computer) "&machine=computer" else ""))

    /** A reply: `continue` lets the agent go on (the task goes back to Working). `askId`: the card it answers.
     *  `voice`: a recording from `voice()`; `text` is then only the typed part (may be empty). */
    /** `note`: "option + note", the person's own text along with a picked option (server asks.ts withNote; the iPhone's
     *  reply(note:)). The apps send none today: a pick never takes the reply box's text along (docs/cards.md). */
    suspend fun reply(id: String, text: String, mode: String = "continue", askId: String? = null, voice: String? = null, client: Map<String, String>? = null, note: String? = null): String =
        send("/api/tasks/$id/reply", "POST", buildMap {
            put("text", text); put("mode", mode); if (askId != null) put("askId", askId); if (voice != null) put("voice", voice)
            if (!note.isNullOrEmpty()) put("note", note)
            // A bug offer's Send report: the phone's versions go into the report.
            if (client != null) put("client", client)
        })

    suspend fun models(): List<Model> = json.decodeFromString(ListSerializer(Model.serializer()), send("/api/models"))
    /** The favourite models of the model picker (the same list on every device) and saving the whole list. */
    suspend fun favorites(): List<dev.taskdesk.mobile.ModelRows.Pick> = json.decodeFromString(FavoritesPage.serializer(), send("/api/settings/favorites")).favorites
    suspend fun setFavorites(list: List<dev.taskdesk.mobile.ModelRows.Pick>) { send("/api/settings/favorites", "POST", mapOf("favorites" to list.map { mapOf("provider" to it.provider, "model" to it.model) })) }
    /** Slow client: the server may ask each provider for its limits first (the iPhone waits 35 s too). */
    suspend fun providers(): List<ProviderUsage> = providersPage().providers
    suspend fun providersPage(): ProvidersPage {
        val raw = sendRaw("/api/providers", "GET", null, slow = true)
        val page = json.decodeFromString(ProvidersPage.serializer(), raw)
        return page.copy(inUse = dev.taskdesk.mobile.InUseState.of(json.parseToJsonElement(raw)))
    }
    /** Ready providers the person can switch a limited chat onto (web/limitOffers.ts, GET /api/providers?offersFor=...). */
    suspend fun limitOffers(provider: String?, away: Boolean): List<LimitOffer> {
        val cur = enc(provider?.takeIf { it.isNotBlank() } ?: "claude")
        val path = "/api/providers?offersFor=$cur&away=${if (away) "1" else "0"}"
        return json.decodeFromString(LimitOffersPage.serializer(), send(path)).offers.orEmpty()
    }
    /** Linear issues mentioned in a task's chat, with their live status (GET /api/tasks/:id/linear). */
    suspend fun linearIssues(id: String): List<LinearIssue> =
        json.decodeFromString(LinearIssuesPage.serializer(), send("/api/tasks/$id/linear")).issues
    /** `refresh`: the server asks Claude for every account's numbers now instead of showing the last ones (Refresh). */
    suspend fun accounts(refresh: Boolean = false): List<AccountUsage> =
        json.decodeFromString(ListSerializer(AccountUsage.serializer()), sendRaw(if (refresh) "/api/accounts?refresh=1" else "/api/accounts", "GET", null, slow = refresh))
    /** Adding a Claude account on a shared server (accounts.ts `startAddAccount`, the web's AddAccount in Team.tsx):
     *  start with its email, ask for the state until Claude's sign-in link is there, then send the code that page shows. */
    suspend fun addAccount(email: String): AddAccountFlow = addAccount(mapOf("email" to email))
    /** The same with the web's whole body: `email`, or `account` (sign an account here in again), and `connectors` (a full
     *  login that brings the person's claude.ai connectors). */
    suspend fun addAccount(body: Map<String, Any?>): AddAccountFlow = json.decodeFromString(AddAccountFlow.serializer(), send("/api/accounts/add", "POST", body))
    suspend fun addAccountStatus(id: String): AddAccountFlow = json.decodeFromString(AddAccountFlow.serializer(), send("/api/accounts/add/${enc(id)}", "POST", emptyMap()))
    suspend fun addAccountCode(id: String, code: String): AddAccountFlow =
        json.decodeFromString(AddAccountFlow.serializer(), sendRaw("/api/accounts/add/${enc(id)}/code", "POST", encode(mapOf("code" to code)).toString().toRequestBody(JSON_TYPE), slow = true))
    suspend fun addAccountCancel(id: String) { send("/api/accounts/add/${enc(id)}/cancel", "POST", emptyMap()) }
    /** The first provider of a fixed kind with its default address and key name (the route's `addsDefault`). */
    suspend fun addProvider(kind: String): ProviderUsage = addProvider(mapOf("kind" to kind))
    /** Adds a provider with custom fields (POST /api/providers). */
    suspend fun addProvider(body: Map<String, Any?>): ProviderUsage =
        json.decodeFromString(ProviderUsage.serializer(), sendRaw("/api/providers", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    /** Add-provider wizard catalog (GET /api/providers/catalog). */
    suspend fun providerCatalog(): ProviderCatalog =
        json.decodeFromString(ProviderCatalog.serializer(), send("/api/providers/catalog"))
    /** One provider's live status (GET /api/providers/<id>/status). */
    suspend fun providerStatus(id: String): ProviderUsage =
        json.decodeFromString(ProviderUsage.serializer(), sendRaw("/api/providers/${enc(id)}/status", "GET", null, slow = true))
    /** Edits a provider's name, address, key name, keyless flag, or favourite models (POST /api/providers/<id>). */
    suspend fun updateProvider(id: String, body: Map<String, Any?>): ProviderUsage =
        json.decodeFromString(ProviderUsage.serializer(), sendRaw("/api/providers/${enc(id)}", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    /** Removes a provider (POST /api/providers/<id>/delete). */
    suspend fun removeProvider(id: String) { send("/api/providers/${enc(id)}/delete", "POST", emptyMap()) }
    /** Sets the account email shown for a provider (POST /api/providers/<id>/email). */
    suspend fun providerEmail(id: String, email: String) { send("/api/providers/${enc(id)}/email", "POST", mapOf("email" to email)) }
    /** Sets the person's preferred order among shared accounts of a provider (POST /api/providers/<id>/account-order). */
    suspend fun providerAccountOrder(id: String, order: List<String>) { send("/api/providers/${enc(id)}/account-order", "POST", mapOf("order" to order)) }
    /** Starts a Codex or Antigravity sign-in without a terminal (POST /api/providers/<id>/login). */
    suspend fun providerLogin(id: String): String {
        val raw = send("/api/providers/${enc(id)}/login", "POST", emptyMap())
        return org.json.JSONObject(raw).optString("terminalId", "")
    }
    /** Polls a terminal-less provider sign-in (GET /api/providers/<id>/login/<terminalId>). */
    suspend fun providerLoginStatus(id: String, terminalId: String): ProviderSignInState =
        json.decodeFromString(ProviderSignInState.serializer(), send("/api/providers/${enc(id)}/login/${enc(terminalId)}"))
    /** Sends the pasted code to an Antigravity sign-in (POST /api/providers/<id>/login/<terminalId>/code). */
    suspend fun providerLoginCode(id: String, terminalId: String, code: String) {
        send("/api/providers/${enc(id)}/login/${enc(terminalId)}/code", "POST", mapOf("code" to code))
    }
    /** The person's own key for a provider on a shared server (the token store; never sent back). */
    suspend fun setProviderKey(id: String, value: String): ProviderUsage =
        json.decodeFromString(ProviderUsage.serializer(), sendRaw("/api/providers/${enc(id)}/key", "POST", encode(mapOf("value" to value)).toString().toRequestBody(JSON_TYPE), slow = true))
    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    /** Settings › AI cost of the web (read only); slow client: the server asks the vendors for the plans first. */
    suspend fun usage(days: Int, month: String? = null, waitPlans: Boolean = false): UsageSummary {
        val period = if (month == null) "days=$days" else "month=$month"
        val path = "/api/usage?$period&report=1" + if (waitPlans) "&waitPlans=1" else ""
        return json.decodeFromString(UsageSummary.serializer(), sendRaw(path, "GET", null, slow = waitPlans))
    }
    /** Settings › AI cost › By provider › Pick plan: a Claude account's plan (null: unknown again). Admins, or the
     *  single person outside a shared server (the route checks). */
    suspend fun setUsagePlan(account: String, plan: String?) { send("/api/usage/plan", "POST", mapOf("account" to account, "plan" to plan)) }
    suspend fun botTemplates(): List<BotTemplate> =
        json.decodeFromString(ListSerializer(BotTemplate.serializer()), send("/api/bots/templates"))

    suspend fun hireBot(id: String, want: String, template: String, bots: List<BotStats>, company: String, unit: String): TaskItem {
        val body = mapOf("id" to id, "want" to want, "template" to template, "company" to company, "unit" to unit,
            "companies" to bots.mapNotNull { it.bot.company }.distinct(), "units" to bots.mapNotNull { it.bot.unit }.distinct())
        val brief = json.parseToJsonElement(send("/api/bots/brief", "POST", body)).jsonObject
        return newTask(brief.getValue("prompt").jsonPrimitive.content, "~", null, "auto", "auto", id = id)
    }

    suspend fun bots(): List<BotStats> = json.decodeFromString(ListSerializer(BotStats.serializer()), send("/api/bots"))

    suspend fun todos(): TodosPage = json.decodeFromString(TodosPage.serializer(), send("/api/todos"))
    suspend fun addTodo(body: Map<String, Any?>) { send("/api/todos", "POST", body) }
    suspend fun editTodo(id: String, body: Map<String, Any?>) { send("/api/todos/$id", "POST", body) }
    suspend fun deleteTodo(id: String) { send("/api/todos/$id", "DELETE") }
    /** A new to-do group (an existing one of that name comes back if there is one). */
    suspend fun addTodoGroup(name: String): TodoGroup = json.decodeFromString(TodoGroup.serializer(), send("/api/todos/groups", "POST", mapOf("name" to name)))
    /** Removes a group; its to-dos stay, without a group. */
    suspend fun editTodoGroup(id: String, name: String, color: String) {
        send("/api/todos/groups/$id", "POST", mapOf("name" to name, "color" to color))
    }
    suspend fun deleteTodoGroup(id: String) { send("/api/todos/groups/$id", "DELETE") }
    /** "Let an agent do it": a new task does the to-do and ticks it. `todo`: `id` for an own to-do or an issue, `task` +
     *  `index` for one of a done card. `note`: the person's own text along with it. */
    suspend fun todoTask(todo: Map<String, Any?>, note: String? = null): TaskItem =
        json.decodeFromString(TaskItem.serializer(), send("/api/tasks", "POST", buildMap { put("todo", todo); if (!note.isNullOrBlank()) put("prompt", note.trim()) }))

    /** The issue tracker (server/routes/issues.ts). A server without it answers 404 (or the listener 403). */
    suspend fun issues(): IssueList = json.decodeFromString(IssueList.serializer(), send("/api/issues"))
    /** `tidy`: a quick add without group or labels; a small model names, files and labels it (the web's quick add). */
    suspend fun addIssue(body: Map<String, Any?>): Issue = json.decodeFromString(Issue.serializer(), send("/api/issues", "POST", body))
    suspend fun setIssueLabel(name: String, color: String?, was: String?): IssueLabel =
        json.decodeFromString(IssueLabel.serializer(), send("/api/issues/labels", "POST", mapOf("name" to name, "was" to was, "color" to color)))
    suspend fun deleteIssueLabel(name: String) { send("/api/issues/labels/${android.net.Uri.encode(name)}", "DELETE") }
    suspend fun deleteIssue(id: String) { send("/api/issues/$id", "DELETE") }
    suspend fun restoreIssue(id: String) { send("/api/issues/restore", "POST", mapOf("issue" to mapOf("id" to id))) }
    suspend fun addIssueGroup(name: String): IssueGroup =
        json.decodeFromString(IssueGroup.serializer(), send("/api/issues/groups", "POST", mapOf("name" to name)))
    suspend fun removeIssueGroup(id: String) { send("/api/issues/groups/$id", "DELETE") }
    suspend fun editIssue(key: String, body: Map<String, Any?>): Issue =
        json.decodeFromString(Issue.serializer(), send("/api/issues/" + java.net.URLEncoder.encode(key, "UTF-8"), "POST", body))

    suspend fun setWorkingChip(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/working-chip", "POST", mapOf("on" to on))).on
    /** clipboard_set (server/clipboard.ts): the newest clip no device copied yet, one clip by id, and "copied". */
    suspend fun clipboardPending(): Clip? = json.decodeFromString(ClipOne.serializer(), send("/api/clipboard")).clip
    suspend fun clipboard(id: String): Clip? = json.decodeFromString(ClipOne.serializer(), send("/api/clipboard/" + java.net.URLEncoder.encode(id, "UTF-8"))).clip
    suspend fun clipboardCopied(id: String) { send("/api/clipboard/" + java.net.URLEncoder.encode(id, "UTF-8") + "/copied", "POST", mapOf("on" to "android")) }
    /** "Steps in the chat", the person's own setting (settings.ts); null: back to the default. Answers the mode in effect. */
    suspend fun setChatSteps(mode: String?): String = json.decodeFromString(ChatStepsAnswer.serializer(), send("/api/settings/chat-steps", "POST", mapOf("mode" to mode))).effective
    suspend fun setVoice(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/voice", "POST", mapOf("on" to on))).on
    /** The UI language, the person's own setting on the server (settings.ts), the same one the web uses. */
    /** Settings › Profile › Your name (POST /api/settings/name {name}): what agents call the person; the saved name back. */
    suspend fun setName(name: String): String = json.decodeFromString(NameReply.serializer(), send("/api/settings/name", "POST", mapOf("name" to name))).name
    /** Settings › Profile › Task names in the app's language (POST /api/settings/names-in-app-language {on}), the person's own. */
    suspend fun setNamesInAppLanguage(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/names-in-app-language", "POST", mapOf("on" to on))).on
    /** The person's own switches (GET /api/settings/personal): smartOrder, bots, onlyMine, sameTask, quietFyi, fullContext, defaultFolder. */
    suspend fun personal(): JsonObject = json.parseToJsonElement(send("/api/settings/personal")).jsonObject
    /** Saves one of them (POST /api/settings/personal, one key at a time; defaultFolder a path or null); the whole view back. */
    suspend fun savePersonal(key: String, value: Any?): JsonObject = json.parseToJsonElement(send("/api/settings/personal", "POST", mapOf(key to value))).jsonObject
    /** Settings › Profile › Profile picture (a shared server only): what is set; an upload is a data URL, `{mode: "sso"}` the sign-in account's. */
    suspend fun profilePicture(): ProfilePicture = json.decodeFromString(ProfilePicture.serializer(), send("/api/profile-picture"))
    suspend fun setProfilePicture(body: Map<String, Any?>): ProfilePicture = json.decodeFromString(ProfilePicture.serializer(), send("/api/profile-picture", "POST", body))
    /** Settings › Voice: the person's languages, words and snippets (GET /api/speech/prefs), saved with POST /api/speech/prefs. */
    suspend fun speech(): SpeechState = json.decodeFromString(SpeechState.serializer(), send("/api/speech/prefs"))
    suspend fun saveSpeech(patch: Map<String, Any?>): SpeechPrefs = json.decodeFromString(SpeechSaved.serializer(), send("/api/speech/prefs", "POST", patch)).prefs
    /** Settings › Voice as the web shows it (GET /api/speech): engines, models, cloud services, clean-up models. */
    suspend fun speechStatus(): SpeechStatus = json.decodeFromString(SpeechStatus.serializer(), send("/api/speech"))
    /** Speech goes to this local model; the server downloads it when it is not there yet (an admin's pick on a shared server). */
    suspend fun useSpeechModel(id: String) { send("/api/speech/models/" + java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20") + "/use", "POST", emptyMap()) }
    /** The person's own key for a cloud speech service: the server tries it with one second of quiet audio and keeps it only
     *  when the service takes it (422 with the reason); an empty value removes it. The key goes only into this call: the
     *  app never keeps, shows or logs it. Whether a key is saved now. */
    suspend fun setSpeechKey(provider: String, value: String, url: String?): Boolean {
        val body = buildMap<String, Any?> { put("provider", provider); put("value", value); if (!url.isNullOrBlank()) put("url", url) }
        return json.parseToJsonElement(sendRaw("/api/speech/key", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject["hasKey"]?.jsonPrimitive?.booleanOrNull == true
    }
    /** A test recording (16 kHz mono WAV) through the person's speech engine and clean-up, with the timings. */
    suspend fun speechTest(wav: ByteArray): SpeechTestResult =
        json.decodeFromString(SpeechTestResult.serializer(), sendRaw("/api/speech/test", "POST", wav.toRequestBody(WAV), slow = true))
    suspend fun setLanguage(code: String) { send("/api/settings/language", "POST", mapOf("language" to code)) }

    suspend fun setTimeZone(timeZone: String) { send("/api/settings/time-zone", "POST", mapOf("timeZone" to timeZone)) }

    /** Bug reports to the Taskdesk team (docs/bug-reports.md). */
    suspend fun bugReports(): BugReportsPage = json.decodeFromString(BugReportsPage.serializer(), send("/api/bug-reports"))
    /** The report exactly as it would leave, as JSON text (`report` of the answer). */
    suspend fun bugPreview(body: Map<String, Any?>): JsonElement =
        json.parseToJsonElement(sendRaw("/api/bug-reports/preview", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject["report"] ?: JsonObject(emptyMap())
    /** The report as a GitHub issue (`issue` of the preview answer: title, body, prefilled url), for the fallback. */
    suspend fun bugIssue(body: Map<String, Any?>): JsonObject =
        json.parseToJsonElement(sendRaw("/api/bug-reports/preview", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject["issue"]?.jsonObject ?: JsonObject(emptyMap())
    suspend fun sendBugReport(body: Map<String, Any?>): BugSent =
        json.decodeFromString(BugSent.serializer(), sendRaw("/api/bug-reports", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    /** "Take it to GitHub": a new task opens the issue (and the fix); the answer's new task id. */
    suspend fun bugToGithub(body: Map<String, Any?>): String? =
        dev.taskdesk.mobile.BugReports.newTaskOf(sendRaw("/api/bug-reports/github", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    suspend fun offeredReport(id: String): OfferedReport = json.decodeFromString(OfferedReport.serializer(), send("/api/bug-reports/" + java.net.URLEncoder.encode(id, "UTF-8")))
    suspend fun setBugOffers(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/bug-offers", "POST", mapOf("on" to on))).on

    /** One attachment, saved where the agent can read it; the message then names its `path`. */
    suspend fun upload(bytes: ByteArray, name: String): Upload =
        json.decodeFromString(Upload.serializer(), sendRaw("/api/upload?name=" + java.net.URLEncoder.encode(name, "UTF-8"), "POST", bytes.toRequestBody(OCTET), slow = true))

    /** A voice message (16 kHz mono WAV), transcribed by Taskdesk after it was sent; its id goes with a reply or a new task.
     *  `key`: the recording's own Idempotency-Key (VoiceOutbox keeps one per recording), so a recording sent again is
     *  saved once. */
    suspend fun voice(wav: ByteArray, key: String? = null): VoiceUpload =
        json.decodeFromString(VoiceUpload.serializer(), sendRaw("/api/voice?lang=auto", "POST", wav.toRequestBody(WAV), slow = true, key = key, keyedAlways = key != null))

    /** Speech to text for the reply box (dictation). Empty when nothing was said. */
    suspend fun dictate(wav: ByteArray): String {
        val text = try { sendRaw("/api/dictate?lang=auto", "POST", wav.toRequestBody(WAV), slow = true) } catch (e: ApiException) {
            throw if (e.message == "dictation-not-installed") ApiException(e.code, tr("Dictation is not set up on your Taskdesk.")) else e
        }
        return runCatching { json.parseToJsonElement(text).jsonObject["text"]?.jsonPrimitive?.content }.getOrNull().orEmpty().trim()
    }

    /** A task action of the phone listener's allowlist (server/mobile.ts TASK_ACTIONS): next, todo, explain, archive,
     *  unarchive, remind, unremind, stop, resume, rename, priority, card-command, bot, take-bot. The answer's JSON text. */
    suspend fun action(id: String, name: String, body: Map<String, Any?> = emptyMap()): String =
        send("/api/tasks/$id/$name", "POST", body)

    /** The task's dev servers (GET /api/tasks/<id>/devservers, server/devservers.ts, docs/devservers.md): the Previews
     *  list's Dev servers section. Only the task's owner may run them (routes/devservers.ts). */
    suspend fun devServers(id: String): DevServerList =
        json.decodeFromString(DevServerList.serializer(), send("/api/tasks/${enc(id)}/devservers"))

    /** Start, restart or stop a dev server (POST …/devservers/<name>/start|restart|stop). Start and restart wait until
     *  its port answers, up to about 60 s on the server: the slow client. */
    suspend fun devServer(id: String, name: String, action: String): DevServerResult {
        val path = "/api/tasks/${enc(id)}/devservers/${enc(name)}/$action"
        val text = "{}"
        val answer = sendRaw(path, "POST", text.toRequestBody(JSON_TYPE), slow = true, key = SendKeys.key("POST", path, text), keyBody = text)
        return runCatching { json.decodeFromString(DevServerResult.serializer(), answer) }.getOrDefault(DevServerResult(ok = true))
    }

    /** `model`: a model of `provider`, or "auto" (Automatic); null: the person's default. `voice`: a recording as the task.
     *  `id`: picked by the app, so the task shows before Taskdesk answers (the same id again is the same request).
     *  `incognito`: the agent runs in a box of its own (no folder, place or model). `id` is also the send's
     *  Idempotency-Key, so a try whose answer was lost never starts a second task (#984). `projectId`: the task goes
     *  into that project (Projects.kt). */
    suspend fun newTask(prompt: String, cwd: String, place: String?, provider: String? = null, model: String? = null, voice: String? = null, id: String? = null, incognito: Boolean = false, traits: Map<String, JsonPrimitive>? = null, projectId: String? = null, repeatCron: String? = null): TaskItem =
        json.decodeFromString(TaskItem.serializer(), send("/api/tasks", "POST", buildMap {
            put("prompt", prompt); put("cwd", if (incognito) "" else cwd)
            // A task in a project: the project's folder replaces Automatic (an explicit folder wins), its instructions go along.
            if (projectId != null && !incognito) put("projectId", projectId)
            if (id != null) put("id", id)
            if (incognito) put("incognito", true)
            if (place != null && !incognito) put("place", place)
            if (provider != null) put("provider", provider)
            if (model != null) put("model", model)
            if (voice != null) put("voice", voice)
            if (!traits.isNullOrEmpty() && !incognito) put("traits", traits)
            if (!repeatCron.isNullOrBlank() && !incognito) {
                putAll(mapOf("repeat" to mapOf("cron" to repeatCron), "tz" to java.util.TimeZone.getDefault().id))
            }
        }, key = id?.let(::newTaskKey)))

    /** A new task's Idempotency-Key: from its id, the same on every try (the iPhone's API.newTaskKey). */
    fun newTaskKey(id: String) = "new-task:$id"

    /** The server browser: is there one with a profile of mine (GET /api/browser; the globes show only then). */
    suspend fun hasBrowser(): Boolean {
        val o = json.parseToJsonElement(send("/api/browser")).jsonObject
        val on = o["enabled"]?.jsonPrimitive?.content == "true"
        val profiles = (o["profiles"] as? kotlinx.serialization.json.JsonArray)?.size ?: 0
        return on && profiles > 0
    }

    /** A one-time ticket for my server browser's live view (its WebSocket path); `url` opens in a new tab there. */
    suspend fun browserTicket(url: String?): String {
        val o = json.parseToJsonElement(sendRaw("/api/browser/ticket", "POST", encode(buildMap { put("profile", "default"); if (url != null) put("url", url) }).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject
        return o["path"]?.jsonPrimitive?.content ?: throw ApiException(0, tr("No live view ticket"))
    }

    /** The live view's WebSocket for a ticket path, with the pairing token (the listener checks it like every call). */
    suspend fun liveSocketRequest(path: String): Request {
        // OkHttp's WebSocket takes the http(s) address and upgrades it.
        return Request.Builder().url(base() + path).authorized().build()
    }

    /** The phone's FCM token (server push.ts registerPhone, platform "fcm"), with what the server needs to reach a public
     *  build through the push relay: the app's id, its Firebase project and the phone's key for sealed notifications.
     *  `off`: the kinds this phone does not want (push.ts NOTIFY_KINDS). Returns whether Taskdesk can reach it (`configured`). */
    suspend fun registerPush(token: String, name: String, muted: Boolean, off: List<String>, key: String?, bundle: String, project: String, sid: String? = null): Boolean? {
        val r = send("/api/push", "POST", buildMap {
            put("token", token); put("platform", "fcm"); put("env", "production"); put("name", name); put("muted", muted); put("off", off)
            put("bundle", bundle); if (project.isNotEmpty()) put("project", project); if (key != null) put("key", key)
            // The phone's own id of this server (SavedServers): the server sends it back in every push (docs/multi-server-push.md).
            if (!sid.isNullOrEmpty()) put("sid", sid.take(256))
        })
        return runCatching { json.parseToJsonElement(r).jsonObject["configured"]?.jsonPrimitive?.booleanOrNull }.getOrNull()
    }

    /** A test notification to my phones (push.ts notifyTest): how many were sent, and whether Taskdesk can reach phones. */
    suspend fun pushTest(): Pair<Int, Boolean?> {
        val o = json.parseToJsonElement(send("/api/push/test", "POST", emptyMap())).jsonObject
        return (o["sent"]?.jsonPrimitive?.intOrNull ?: 0) to o["configured"]?.jsonPrimitive?.booleanOrNull
    }

    /** Taskdesk's AI clean-up of dictated text (filler words, self-corrections, punctuation), like the iPhone's. */
    suspend fun cleanup(text: String): String {
        val o = json.parseToJsonElement(send("/api/dictate/cleanup", "POST", mapOf("text" to text))).jsonObject
        return (o["text"]?.jsonPrimitive?.content ?: text).trim()
    }

    suspend fun removePush(token: String) {
        send("/api/push/remove", "POST", mapOf("token" to token))
    }
}

private val OCTET = "application/octet-stream".toMediaType()
private val WAV = "audio/wav".toMediaType()

internal fun encode(v: Any?): JsonElement = when (v) {
    null -> kotlinx.serialization.json.JsonNull
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to encode(x) })
    is List<*> -> kotlinx.serialization.json.JsonArray(v.map { encode(it) })
    is JsonElement -> v
    else -> JsonPrimitive(v.toString())
}

@kotlinx.serialization.Serializable internal data class ChatStepsAnswer(val effective: String = "fold")
@kotlinx.serialization.Serializable internal data class FavoritesPage(val favorites: List<dev.taskdesk.mobile.ModelRows.Pick> = emptyList())
