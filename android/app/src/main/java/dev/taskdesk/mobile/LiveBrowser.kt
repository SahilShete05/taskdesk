package dev.taskdesk.mobile

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.encode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * The connection of the server browser's live view (the same as ⇧B on the web, web/Browser.tsx, and the iPhone's
 * LiveBrowserView.swift): a one-time ticket (POST /api/browser/ticket), then the WebSocket /browser/<profile>?ticket=…
 * through the phone listener with the pairing token (server/mobile.ts mobileUpgrade). Pictures come as JPEG frames, or
 * as video (WebRTC, `LiveVideo`) once that plays. What is typed or pasted goes straight into the page; nothing of it is
 * stored or logged here. The demo pairing gets `DemoLive` instead: nothing leaves the phone.
 */
class LiveBrowser(private val api: Api, startUrl: String?, private val demo: Boolean, private val assets: android.content.res.AssetManager? = null) {
    val suggestions = MutableStateFlow<List<BrowserItem>>(emptyList())
    val steps = MutableStateFlow<List<BrowserItem>>(emptyList())
    val pins = MutableStateFlow<List<BrowserItem>>(emptyList())
    val downloads = MutableStateFlow<List<BrowserItem>>(emptyList())
    val file = MutableStateFlow<BrowserTools?>(null)
    val capture = MutableStateFlow<BrowserTools?>(null)
    private var request = 0

    fun suggest(query: String?) {
        suggestions.value = emptyList()
        request++
        if (query != null) send(mapOf("t" to "suggest", "id" to request, "q" to query))
    }

    fun forget(url: String) {
        request++
        send(mapOf("t" to "forget", "url" to url))
        suggestions.value = suggestions.value.filterNot { it.url == url }
    }

    val frame = MutableStateFlow<Bitmap?>(null)
    /** The page's size in CSS pixels for the current picture (touches are mapped onto it). */
    val page = MutableStateFlow(1280f to 800f)
    val state = MutableStateFlow<LiveState?>(null)
    val status = MutableStateFlow("Connecting…") // i18n-ignore (English state, compared; the screen translates it)
    val error = MutableStateFlow<String?>(null)
    /** The focused element after a tap (each report is new: `seq`). */
    val focus = MutableStateFlow<LiveFocus?>(null)
    /** What a long-press found, for the phone's own menu (null: none open). */
    val context = MutableStateFlow<LiveContext?>(null)
    /** The picture comes as video; the JPEG frames are the fallback until it plays. */
    val videoOn = MutableStateFlow(false)
    /** The video's receiving end (a WebView, made by the screen); null = frames only. */
    var video: LiveVideo? = null

    private var startUrl: String? = startUrl
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var socket: WebSocket? = null
    private var demoLive: DemoLive? = null
    private var running = false
    private var closed = false
    private var generation = 0
    private var seq = 0L
    private var fit: Pair<Float, Float>? = null
    private var desktop = false
    private var dpr = 2f
    private var screen = 400f to 800f
    private var zoom = 1f
    private var retry: Job? = null
    /** The video played but nothing showed on the screen (`videoFailed`): frames only from then on. */
    private var videoBroken = false

    fun start(density: Float, screenW: Float, screenH: Float) {
        dpr = density
        screen = screenW to screenH
        if (running) return
        running = true
        closed = false
        connect()
    }

    fun stop() {
        running = false
        closed = true
        generation++
        retry?.cancel()
        socket?.close(1001, null)
        socket = null
        demoLive = null
        video?.stop()
        videoOn.value = false
    }

    fun dispose() { stop(); scope.cancel() }

    private fun connect() {
        val gen = ++generation
        status.value = "Connecting…"
        if (demo) {
            demoLive = DemoLive(startUrl, { m -> if (gen == generation) apply(m) }) { name ->
                val bmp = runCatching { assets?.open("demo/live-$name.jpg")?.use { BitmapFactory.decodeStream(it) } }.getOrNull()
                if (bmp != null && gen == generation) {
                    frame.value = bmp
                    if (fit == null) page.value = DemoLive.W.toFloat() to DemoLive.H.toFloat()
                    status.value = "Connected"
                }
            }.also { startUrl = null; it.start() }
            return
        }
        scope.launch {
            try {
                val path = api.browserTicket(startUrl)
                if (closed || gen != generation) return@launch
                socket?.cancel()
                socket = client.newWebSocket(api.liveSocketRequest(path), Listener(gen))
                // Sent now, they wait in the socket until it is open.
                fit?.let { sendFit(it.first, it.second) } ?: if (desktop) sendFit(null, null) else Unit
                sendSize()
                if (!videoBroken) video?.restart { if (gen == generation) send(mapOf("t" to "rtc-start")) }
            } catch (e: Exception) {
                if (closed || gen != generation) return@launch
                error.value = e.message
                status.value = "Not connected"
                again(4_000, gen)
            }
        }
    }

    private fun again(ms: Long, gen: Int) {
        retry?.cancel()
        retry = scope.launch { delay(ms); if (!closed && gen == generation) connect() }
    }

    private inner class Listener(private val gen: Int) : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            // A ticket alone doesn't open the page. Keep the URL through failed upgrades.
            scope.launch { if (gen == generation) startUrl = null }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            // Parse and decode here (OkHttp's thread): a frame is a large base64 JPEG.
            val m = Live.parse(text) ?: return
            val bmp = (m as? LiveMsg.Frame)?.let { f ->
                runCatching { java.util.Base64.getDecoder().decode(f.jpegBase64) }.getOrNull()?.let { decodeFrame(it) }
            }
            scope.launch {
                if (gen != generation) return@launch
                if (m is LiveMsg.Frame) { if (bmp != null) applyFrame(bmp, m.w, m.h) } else apply(m)
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            scope.launch {
                if (gen != generation || closed) return@launch
                status.value = "Disconnected, connecting again…"
                video?.stop(); videoOn.value = false
                again(2_000, gen)
            }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onFailure(webSocket, java.io.EOFException(), null)
    }

    /**
     * Frames decode into a ring of three bitmaps that are used again (`inBitmap`): a new 10 MB picture per frame makes
     * the garbage collector pause the phone again and again while a page moves. Three, so the bitmap decoded into is
     * never the one on the screen nor the one just before it, which a draw may still hold. Only OkHttp's thread decodes.
     */
    private val ring = arrayOfNulls<Bitmap>(3)
    private var ringAt = 0

    private fun decodeFrame(bytes: ByteArray): Bitmap? {
        val reuse = ring[ringAt]
        val opts = BitmapFactory.Options().apply { inMutable = true; inBitmap = reuse }
        val bmp = runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) }.getOrNull()
            // A picture of another size cannot go into the old bitmap: a new one for this slot.
            ?: runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inMutable = true }) }.getOrNull()
            ?: return null
        ring[ringAt] = bmp
        ringAt = (ringAt + 1) % ring.size
        return bmp
    }

    internal fun applyFrame(bmp: Bitmap, w: Double, h: Double) {
        frame.value = bmp
        // The server sends the next picture only after this: on a slow link no backlog of old pictures.
        send(mapOf("t" to "ack"))
        page.value = if (w > 0 && h > 0) w.toFloat() to h.toFloat() else bmp.width / dpr to bmp.height / dpr
        if (status.value != "Connected") { status.value = "Connected"; error.value = null }
    }

    internal fun apply(m: LiveMsg) {
        when (m) {
            is LiveMsg.Frame -> {
                val bytes = java.util.Base64.getDecoder().decode(m.jpegBase64)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { applyFrame(it, m.w, m.h) }
            }
            is LiveMsg.Tools -> {
                val p = m.payload
                when (p.t) {
                    "suggest" -> if (p.id == request.toString()) suggestions.value = p.list
                    "steps" -> steps.value = p.steps.takeLast(60)
                    "step" -> p.step?.let { steps.value = (steps.value + it).takeLast(60) }
                    "pins" -> pins.value = p.list
                    "downloads" -> downloads.value = p.list
                    "file" -> file.value = p
                    "picked", "shot" -> capture.value = p
                    else -> Unit
                }
            }
            is LiveMsg.State -> { state.value = m.state; status.value = "Connected"; error.value = null }
            is LiveMsg.Error -> error.value = m.text
            is LiveMsg.Meta -> if (m.w > 0 && m.h > 0) page.value = m.w.toFloat() to m.h.toFloat()
            is LiveMsg.Rtc -> video?.signal(m.json)
            is LiveMsg.Focus -> focus.value = LiveFocus(m.editable, m.kind, m.frame, ++seq)
            // The page showed its own menu (or there is nothing to offer): no menu of the phone's.
            is LiveMsg.Context -> context.value = m.context.takeUnless { it.handled || it.isEmpty }
        }
    }

    fun send(m: Map<String, Any?>) {
        demoLive?.let { it.input(m); return }
        socket?.send(encode(m).toString())
    }

    /** The video started or stopped playing (LiveVideo): the server then sends frames or only the page's size. */
    fun videoPlaying(on: Boolean) {
        if (on == videoOn.value) return
        videoOn.value = on
        send(mapOf("t" to "rtc-playing", "on" to on))
    }

    /**
     * The video "plays" but the screen shows nothing of it (a WebView that cannot draw it, seen on emulators without a
     * GPU): back to the JPEG frames for the rest of this view, so the person never looks at an empty stage.
     */
    fun videoFailed() {
        if (videoBroken) return
        videoBroken = true
        video?.stop()
        videoPlaying(false)
    }

    /** The video's receiving end (the screen makes it; the demo has none). */
    fun attach(v: LiveVideo) {
        if (demo) return
        video = v
        v.toServer = { m -> send(m + mapOf("t" to "rtc")) }
        v.onPlaying = ::videoPlaying
    }

    fun sendSize() = send(Live.size(screen.first, screen.second, dpr, zoom))

    fun sendZoom(z: Float) {
        if (kotlin.math.abs(z - zoom) < 0.01f) return
        zoom = z
        sendSize()
    }

    /** Fit: the mobile site for this area (dp); null = the desktop site. `reload`: the person switched. */
    fun sendFit(w: Float?, h: Float?, reload: Boolean = false) {
        fit = if (w != null && h != null) w to h else null
        desktop = fit == null
        // The demo's pictures are cut to the area, as a real page laid out for it would be.
        if (demo && w != null && h != null && w > 0) page.value = DemoLive.W.toFloat() to (DemoLive.W * h / w).toFloat().coerceAtMost(DemoLive.H.toFloat())
        send(Live.viewport(w, h, dpr, reload))
    }

    fun touch(type: String, p: Pt? = null) = send(Live.touch(type, p))
    fun tap(p: Pt) { touch("touchStart", p); touch("touchEnd") }
    fun scroll(p: Pt, dx: Float, dy: Float) = send(Live.wheel(p, dx, dy))
    fun contextMenu(p: Pt) = send(Live.contextMenu(p))
    fun type(text: String) { if (text.isNotEmpty()) send(Live.text(text)) }
    fun key(name: String, shift: Boolean = false) = send(Live.key(name, shift))

    /** Files for the page's file chooser, in pieces; none = the choice was cancelled. */
    fun sendFiles(files: List<Pair<String, ByteArray>>) {
        val ids = files.map { (name, data) ->
            val id = UUID.randomUUID().toString().replace("-", "").take(16)
            Live.pieces(id, name, data).forEach(::send)
            id
        }
        send(mapOf("t" to "files", "ids" to ids))
    }

    companion object {
        /** No read timeout: a quiet page sends nothing for a while. Pings keep the tailnet path open. */
        private val client: OkHttpClient by lazy {
            Api.http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).pingInterval(20, TimeUnit.SECONDS).build()
        }
    }
}
