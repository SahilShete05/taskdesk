package dev.taskdesk.mobile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The server browser's live view, the pure parts (tested in LiveTest): what the WebSocket /browser/<profile> sends
 * (server/browser.ts, the same messages as ios/Taskdesk/LiveBrowserView.swift), what the app sends back, and where the
 * picture sits on the phone. The connection itself is `LiveBrowser`, the screen `ui/LiveBrowserScreen.kt`.
 */
@Serializable data class LiveTab(val id: String = "", val url: String = "", val title: String = "") {
    val label: String get() = title.ifBlank { url.ifBlank { tr("New tab") } }
}

@Serializable data class LiveFileChooser(val multiple: Boolean = false, val accept: String = "")

@Serializable data class LiveState(
    val running: Boolean = false,
    val tabs: List<LiveTab> = emptyList(),
    val active: String? = null,
    val url: String = "",
    val title: String = "",
    val agent: Boolean = false,
    val paused: Boolean = false,
    val manualPause: Boolean = false,
    /** A file input on the page asked for files (null: none). */
    val fileChooser: LiveFileChooser? = null,
)

/** The page's focused element after a tap: a text field (and the keyboard that fits it) or not. `frame`: inside a frame of another site. */
data class LiveFocus(val editable: Boolean, val kind: String, val frame: Boolean, val seq: Long)

/** What is under the finger of a long-press: a link, an image, a text field, the word or the selected text. */
data class LiveContext(val handled: Boolean, val link: String?, val linkText: String?, val image: String?, val editable: Boolean, val text: String?) {
    val isEmpty: Boolean get() = link == null && image == null && !editable && text == null
    val title: String get() = when {
        link != null -> linkText?.ifBlank { null } ?: link
        image != null -> image.substringAfterLast('/').substringBefore('?').ifBlank { image }
        text != null -> "“" + (if (text.length > 80) text.take(80) + "…" else text) + "”"
        else -> tr("Text field")
    }
}

sealed class LiveMsg {
    data class Tools(val payload: BrowserTools) : LiveMsg()
    /** A JPEG picture (base64) of the page; `w`/`h` the page's size in CSS pixels (0: the picture's own). */
    data class Frame(val jpegBase64: String, val w: Double, val h: Double) : LiveMsg()
    data class State(val state: LiveState) : LiveMsg()
    data class Error(val text: String) : LiveMsg()
    data class Focus(val editable: Boolean, val kind: String, val frame: Boolean) : LiveMsg()
    data class Context(val context: LiveContext) : LiveMsg()
    /** The video plays: only the page's size. */
    data class Meta(val w: Double, val h: Double) : LiveMsg()
    /** WebRTC signalling for the video ({t:"rtc", sdp|candidate}), handed on as it is. */
    data class Rtc(val json: String) : LiveMsg()
}

/** A point or a size in floats (no android.graphics here: unit tests run without Android). */
data class Pt(val x: Float, val y: Float)
data class Box(val x: Float, val y: Float, val w: Float, val h: Float) {
    val right get() = x + w
    val bottom get() = y + h
    fun contains(p: Pt) = p.x >= x && p.x <= right && p.y >= y && p.y <= bottom
    fun offset(dx: Float, dy: Float) = copy(x = x + dx, y = y + dy)
}

object Live {
    private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }
    const val MAX_ZOOM = 5f
    /** A message on the socket is at most 1 MB; files go in pieces of this many bytes (base64 makes them 4/3 larger). */
    const val PIECE = 512 * 1024
    /** All files for one choice together (as on the iPhone). */
    const val FILES_MAX = 50L * 1024 * 1024

    fun parse(text: String): LiveMsg? {
        val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
        fun str(k: String) = runCatching { o[k]?.jsonPrimitive?.contentOrNull }.getOrNull()
        fun num(k: String) = runCatching { o[k]?.jsonPrimitive?.doubleOrNull }.getOrNull()
        fun bool(k: String) = runCatching { o[k]?.jsonPrimitive?.booleanOrNull }.getOrNull()
        return when (str("t")) {
            "frame" -> str("data")?.let { LiveMsg.Frame(it, num("w") ?: 0.0, num("h") ?: 0.0) }
            "state" -> runCatching { LiveMsg.State(json.decodeFromJsonElement(LiveState.serializer(), o)) }.getOrNull()
            "error" -> str("text")?.let { LiveMsg.Error(it) }
            "focus" -> LiveMsg.Focus(bool("editable") ?: false, str("kind") ?: "text", bool("frame") ?: false)
            "context" -> {
                fun s(k: String) = str(k)?.ifEmpty { null }
                LiveMsg.Context(LiveContext(bool("handled") ?: true, s("link"), s("linkText"), s("image"), bool("editable") ?: false, s("text")))
            }
            "meta" -> { val w = num("w"); val h = num("h"); if (w != null && h != null) LiveMsg.Meta(w, h) else null }
            "rtc" -> LiveMsg.Rtc(text)
            "suggest", "downloads", "steps", "step", "pins", "file", "picked", "shot" ->
                runCatching { LiveMsg.Tools(BrowserTools.json.decodeFromJsonElement(BrowserTools.serializer(), o)) }.getOrNull()
            else -> null
        }
    }

    // What the app sends (server/browser.ts `input`). Points are the page's CSS pixels.

    fun touch(type: String, p: Pt? = null): Map<String, Any?> =
        buildMap { put("t", "touch"); put("type", type); if (p != null) put("points", listOf(mapOf("x" to p.x, "y" to p.y))) }
    fun wheel(p: Pt, dx: Float, dy: Float): Map<String, Any?> = mapOf("t" to "wheel", "x" to p.x, "y" to p.y, "dx" to dx, "dy" to dy)
    fun contextMenu(p: Pt): Map<String, Any?> = mapOf("t" to "contextmenu", "x" to p.x, "y" to p.y)
    fun text(t: String): Map<String, Any?> = mapOf("t" to "text", "text" to t)
    fun key(name: String, shift: Boolean = false): Map<String, Any?> = mapOf("t" to "key", "key" to name, "shift" to shift)

    /** The picture's size on this screen (dp), that this app confirms each frame (`ack`) and wants focus reports. */
    fun size(w: Float, h: Float, dpr: Float, zoom: Float): Map<String, Any?> =
        mapOf("t" to "size", "ack" to true, "focus" to true, "w" to w.roundToInt(), "h" to h.roundToInt(), "dpr" to dpr.toDouble(), "zoom" to zoom.toDouble())

    /** "Fit": the mobile site laid out for this area (dp) at the screen's density; null = the desktop site. */
    fun viewport(w: Float?, h: Float?, dpr: Float, reload: Boolean): Map<String, Any?> =
        if (w != null && h != null) mapOf("t" to "viewport", "on" to true, "w" to w.roundToInt(), "h" to h.roundToInt(), "dpr" to dpr.toDouble(), "mobile" to true, "reload" to reload)
        else mapOf("t" to "viewport", "on" to false, "reload" to reload)

    /** What the address bar sends: the server adds https:// or searches (as on the web). */
    fun nav(url: String): Map<String, Any?> = mapOf("t" to "nav", "url" to url.trim())

    /** A file in pieces for the page's file chooser, then `files` with all ids (none: cancelled). */
    fun pieces(id: String, name: String, data: ByteArray): List<Map<String, Any?>> {
        val out = mutableListOf<Map<String, Any?>>()
        var at = 0
        do {
            val end = min(at + PIECE, data.size)
            out += mapOf("t" to "upload", "id" to id, "name" to name, "data" to java.util.Base64.getEncoder().encodeToString(data.copyOfRange(at, end)))
            at = end
        } while (at < data.size)
        return out
    }

    // Where the picture sits.

    /** The picture in the stage: as wide as fits, aspect kept, at the top (fit on: the page has the stage's size). */
    fun imageRect(pageW: Float, pageH: Float, stageW: Float, stageH: Float): Box {
        if (pageW <= 0 || pageH <= 0 || stageW <= 0 || stageH <= 0) return Box(0f, 0f, stageW, stageH)
        val s = min(stageW / pageW, stageH / pageH)
        val w = pageW * s
        val h = pageH * s
        return Box((stageW - w) / 2, 0f, w, h)
    }

    /** A point on the picture → CSS pixels of the page. */
    fun toPage(p: Pt, rect: Box, pageW: Float, pageH: Float): Pt {
        if (rect.w <= 0 || rect.h <= 0) return Pt(0f, 0f)
        return Pt(((p.x - rect.x) * pageW / rect.w).roundToInt().toFloat(), ((p.y - rect.y) * pageH / rect.h).roundToInt().toFloat())
    }

    /** A zoomed picture never leaves a gap at its edges (smaller than the stage: centred, at the base's top). */
    fun clamp(r: Box, base: Box, stageW: Float, stageH: Float): Box {
        val x = if (r.w > stageW) min(0f, max(stageW - r.w, r.x)) else (stageW - r.w) / 2
        val y = if (r.h > stageH) min(0f, max(stageH - r.h, r.y)) else base.y
        return r.copy(x = x, y = y)
    }

    /** The picture as shown at `zoom` with its top-left corner at `origin`. */
    fun shown(base: Box, zoom: Float, origin: Pt, stageW: Float, stageH: Float): Box =
        if (zoom <= 1.001f) base else clamp(Box(origin.x, origin.y, base.w * zoom, base.h * zoom), base, stageW, stageH)

    /** Zoom to `z` around `anchor` (a pinch's middle, or the stage's middle): the new top-left corner. */
    fun zoomAround(base: Box, from: Box, fromZoom: Float, z: Float, anchor: Pt, stageW: Float, stageH: Float): Pt {
        val k = z / fromZoom
        val o = Pt(anchor.x - (anchor.x - from.x) * k, anchor.y - (anchor.y - from.y) * k)
        val r = clamp(Box(o.x, o.y, base.w * z, base.h * z), base, stageW, stageH)
        return Pt(r.x, r.y)
    }

    /** One finger while zoomed: move the picture first; returns its new corner and the rest (at its edge) that scrolls the page. */
    fun pan(now: Box, base: Box, dx: Float, dy: Float, stageW: Float, stageH: Float): Pair<Pt, Pt> {
        val moved = clamp(now.offset(dx, dy), base, stageW, stageH)
        return Pt(moved.x, moved.y) to Pt(dx - (moved.x - now.x), dy - (moved.y - now.y))
    }

    /** The keyboard for a focused field's kind (input type of android.text.InputType, kept as plain ints here). */
    fun inputType(kind: String): Int = when (kind) {
        "email" -> 0x21      // TYPE_CLASS_TEXT | TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        "url" -> 0x11        // TYPE_CLASS_TEXT | TYPE_TEXT_VARIATION_URI
        "number" -> 0x3002   // TYPE_CLASS_NUMBER | FLAG_SIGNED | FLAG_DECIMAL
        "tel" -> 0x3         // TYPE_CLASS_PHONE
        "password" -> 0x91   // TYPE_CLASS_TEXT | TYPE_TEXT_VARIATION_VISIBLE_PASSWORD (no suggestions, nothing learned)
        else -> 0x80091      // visible password + TYPE_TEXT_FLAG_NO_SUGGESTIONS: no autocorrect changes what goes into the page
    }

    /** The address bar's text for the page's address (blank for an empty tab). */
    fun addressOf(url: String?): String = if (url == null || url == "about:blank") "" else url

    /** The host for a card's button ("Open server browser · example.com"). */
    fun hostOf(url: String?): String? = url?.let { runCatching { java.net.URI(it).host }.getOrNull() }?.removePrefix("www.")

    /** Two moves closer than one CSS pixel are one (pointer moves come fast). */
    fun same(a: Pt?, b: Pt): Boolean = a != null && abs(a.x - b.x) < 1 && abs(a.y - b.y) < 1

    /**
     * The keyboard's composing text changed from `old` to `now` (autocorrect, a swiped word, a suggestion): how many
     * Backspaces and which text bring the page's field from one to the other (only what differs after the common start).
     */
    fun diff(old: String, now: String): Pair<Int, String> {
        var i = 0
        while (i < old.length && i < now.length && old[i] == now[i]) i++
        return (old.length - i) to now.substring(i)
    }

    /** A finger that moved less than this (dp) is still a tap or a long-press. */
    const val SLOP = 10f
    const val LONG_PRESS_MS = 550L

    internal fun obj(text: String): JsonObject? = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()

    /** Every pixel is `bare` (within a small step for colour rounding): nothing was drawn there. */
    fun allBare(px: IntArray, bare: Int): Boolean = px.isNotEmpty() && px.all { c ->
        kotlin.math.abs(((c shr 16) and 255) - ((bare shr 16) and 255)) <= 3 &&
            kotlin.math.abs(((c shr 8) and 255) - ((bare shr 8) and 255)) <= 3 &&
            kotlin.math.abs((c and 255) - (bare and 255)) <= 3
    }
}
