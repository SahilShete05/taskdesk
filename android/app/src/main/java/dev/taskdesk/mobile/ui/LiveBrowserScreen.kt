package dev.taskdesk.mobile.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.taskdesk.mobile.Box as LBox
import dev.taskdesk.mobile.Live
import dev.taskdesk.mobile.PickRect
import dev.taskdesk.mobile.LiveBrowser
import dev.taskdesk.mobile.LiveContext
import dev.taskdesk.mobile.LiveState
import dev.taskdesk.mobile.LiveVideo
import dev.taskdesk.mobile.Pt
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * The server browser's live view (the iPhone's LiveBrowserView.swift, ⇧B on the web): the pictures of my browser on the
 * server, with touch (taps, scrolling, swipes, sliders), pinch zoom, a long-press menu, typing, the address bar and tabs.
 * Fit (the default) lays the mobile site out for this screen; the ⋮ menu asks for the desktop site and back.
 * `url`: the page to open in a new tab (a card's sign-in page); null shows what is open.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiveBrowserScreen(api: Api, demo: Boolean, url: String?, taskId: String? = null, onClose: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val density = LocalDensity.current
    val browser = remember(url) { LiveBrowser(api, url, demo, ctx.assets) }
    val video = remember { if (demo) null else LiveVideo(ctx) }
    val state by browser.state.collectAsState()
    val frame by browser.frame.collectAsState()
    val page by browser.page.collectAsState()
    val status by browser.status.collectAsState()
    val error by browser.error.collectAsState()
    val focus by browser.focus.collectAsState()
    val context by browser.context.collectAsState()
    val videoOn by browser.videoOn.collectAsState()
    val haptics = LocalHapticFeedback.current
    val clipboard = LocalClipboardManager.current
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()

    DisposableEffect(browser) {
        video?.let(browser::attach)
        val m = ctx.resources.displayMetrics
        browser.start(m.density, m.widthPixels / m.density, m.heightPixels / m.density)
        onDispose { browser.dispose(); video?.destroy() }
    }
    BackHandler(onBack = onClose)
    // Once the video plays, check that the screen really shows it; if the stage is still bare there, back to frames.
    val bare = p.surfaceStrong.toArgb()
    LaunchedEffect(videoOn) {
        val v = video ?: return@LaunchedEffect
        if (!videoOn) return@LaunchedEffect
        delay(1_500)
        if (videoShowsNothing(v.view, bare)) browser.videoFailed()
    }

    var address by remember { mutableStateOf("") }
    var addressFocused by remember { mutableStateOf(false) }
    LaunchedEffect(state?.url) { if (!addressFocused) address = Live.addressOf(state?.url) }
    var panel by remember { mutableStateOf<ToolSheet?>(null) }
    var marking by remember { mutableStateOf<Mark?>(null) }
    val suggestions by browser.suggestions.collectAsState()
    LaunchedEffect(address, addressFocused) {
        browser.suggest(null)
        if (addressFocused && !demo && address.isNotBlank()) { delay(120); browser.suggest(address) }
    }
    fun togglePause() {
        if (state?.manualPause == true && !demo) panel = ToolSheet.Return
        else {
            val on = state?.manualPause != true
            val body = buildMap<String, Any> {
                put("t", "pause")
                put("on", on)
                if (on && taskId != null) put("task", taskId)
            }
            browser.send(body)
        }
    }
    LiveTools(browser, api, taskId, panel) { panel = null }
    var keyboard by remember { mutableStateOf(false) }
    var autoKeyboard by remember { mutableStateOf(false) }
    var keys by remember { mutableStateOf<KeyInputView?>(null) }
    var fitOn by remember { mutableStateOf(true) }
    var stage by remember { mutableStateOf(IntSize.Zero) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var origin by remember { mutableStateOf(Pt(0f, 0f)) }
    var menu by remember { mutableStateOf(false) }
    var uploading by remember { mutableStateOf(false) }
    var askFiles by remember { mutableStateOf(false) }
    val tabs = state?.tabs.orEmpty()

    fun resetZoom() { zoom = 1f; origin = Pt(0f, 0f); browser.sendZoom(1f) }
    LaunchedEffect(state?.active) { resetZoom() }

    // The keyboard: shown and hidden with the hidden key view; the system's own Back hides it too.
    LaunchedEffect(keyboard, keys) { keys?.let { if (keyboard) it.show() else it.hide() } }
    val imeUp = WindowInsets.isImeVisible
    var imeSeen by remember { mutableStateOf(false) }
    LaunchedEffect(imeUp) {
        if (imeUp && keyboard) imeSeen = true
        if (!imeUp && imeSeen) { imeSeen = false; if (keyboard && !addressFocused) { keyboard = false; autoKeyboard = false } }
    }
    // A tap focused a text field: the keyboard comes up with the keys that fit it; a tap elsewhere puts it away again.
    LaunchedEffect(focus) {
        val f = focus ?: return@LaunchedEffect
        if (f.editable) {
            keys?.kind = f.kind
            if (!keyboard) { keyboard = true; autoKeyboard = true }
        } else if (!f.frame && autoKeyboard) { keyboard = false; autoKeyboard = false }
    }

    // Fit: the mobile site laid out for the stage (dp), a moment after its size settles. Not while the keyboard is up:
    // the page keeps its layout and the keyboard only covers its lower part.
    LaunchedEffect(stage, fitOn) {
        if (!fitOn || stage.width < 50 || stage.height < 50 || keyboard) return@LaunchedEffect
        delay(200)
        browser.sendFit(stage.width / density.density, stage.height / density.density)
    }

    // The page's file chooser: photos or files from the phone, in pieces through the socket.
    val chooser = state?.fileChooser
    LaunchedEffect(chooser) { askFiles = chooser != null; if (chooser == null) uploading = false }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) { browser.sendFiles(emptyList()); return@rememberLauncherForActivityResult }
        uploading = true
        scope.launch {
            val files = withContext(Dispatchers.IO) {
                val list = if (chooser?.multiple == true) uris else uris.take(1)
                list.mapNotNull { u ->
                    val name = ctx.contentResolver.query(u, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: tr("file")
                    ctx.contentResolver.openInputStream(u)?.use { it.readBytes() }?.let { name to it }
                }
            }
            if (files.sumOf { it.second.size.toLong() } > Live.FILES_MAX) {
                browser.error.value = tr("Files up to 50 MB.")
                browser.sendFiles(emptyList()); uploading = false
            } else browser.sendFiles(files)
        }
    }

    Box(Modifier.fillMaxSize().background(p.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            // The address bar.
            Row(Modifier.fillMaxWidth().background(p.surface).padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(Icons.Filled.Close, tr("Close the browser")) }
                IconButton(onClick = { browser.send(mapOf("t" to "back")) }, Modifier.size(36.dp)) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
                Row(
                    Modifier.weight(1f).height(38.dp).background(p.surfaceStrong, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (address.startsWith("https://")) Icon(Icons.Filled.Lock, null, Modifier.size(13.dp), tint = p.inkFaint)
                    else Icon(Glyphs.Globe, null, Modifier.size(13.dp), tint = p.inkFaint)
                    Spacer(Modifier.size(6.dp))
                    BasicTextField(
                        address, { address = it },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = p.ink),
                        cursorBrush = SolidColor(p.ink),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go, autoCorrectEnabled = false),
                        keyboardActions = KeyboardActions(onGo = { browser.send(Live.nav(address)); focusManager.clearFocus() }),
                        // A hardware keyboard's Enter: go there, and the key's release never reaches another control.
                        modifier = Modifier.weight(1f).onPreviewKeyEvent { e ->
                            if (e.key != Key.Enter && e.key != Key.NumPadEnter) false
                            else { if (e.type == KeyEventType.KeyUp) { browser.send(Live.nav(address)); focusManager.clearFocus() }; true }
                        }.onFocusChanged { f ->
                            addressFocused = f.isFocused
                            if (f.isFocused) keyboard = false else address = Live.addressOf(browser.state.value?.url)
                        },
                        decorationBox = { inner -> Box { if (address.isEmpty()) Text(tr("Address"), color = p.inkFaint, style = MaterialTheme.typography.bodyMedium); inner() } },
                    )
                }
                IconButton(onClick = { browser.send(mapOf("t" to "reload")) }, Modifier.size(40.dp)) { Icon(Icons.Filled.Refresh, tr("Reload")) }
                IconButton(onClick = { autoKeyboard = false; keyboard = !keyboard }, Modifier.size(40.dp)) {
                    Icon(if (keyboard) Glyphs.KeyboardHide else Glyphs.Keyboard, if (keyboard) tr("Hide the keyboard") else tr("Type into the page"))
                }
                Box {
                    IconButton(onClick = { menu = true }, Modifier.size(40.dp)) { Icon(Icons.Filled.MoreVert, tr("More")) }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        fun item(label: String, enabled: Boolean = true, act: () -> Unit) =
                            @Composable { DropdownMenuItem(text = { Text(label) }, enabled = enabled, onClick = { menu = false; act() }) }
                        item(tr("Back")) { browser.send(mapOf("t" to "back")) }()
                        item(tr("Forward")) { browser.send(mapOf("t" to "forward")) }()
                        item(tr("Reload")) { browser.send(mapOf("t" to "reload")) }()
                        if (!demo) {
                            item(tr("Downloads")) { panel = ToolSheet.Downloads }()
                            item(tr("Steps")) { panel = ToolSheet.Steps }()
                            if (taskId != null) {
                                item(tr("Pick an element")) { keyboard = false; marking = Mark.Pick }()
                                item(tr("Screenshot of an area")) { keyboard = false; marking = Mark.Area }()
                                item(tr("Pins")) { panel = ToolSheet.Pins }()
                            }
                        }
                        item(tr("New tab")) { browser.send(mapOf("t" to "newtab")) }()
                        if (tabs.size > 1) {
                            HorizontalDivider()
                            tabs.forEach { t ->
                                DropdownMenuItem(
                                    text = { Text(t.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                    leadingIcon = { if (t.id == state?.active) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                                    onClick = { menu = false; browser.send(mapOf("t" to "tab", "id" to t.id)) },
                                )
                            }
                        }
                        HorizontalDivider()
                        item(tr("Zoom in"), zoom < Live.MAX_ZOOM - 0.01f) {
                            val base = Live.imageRect(page.first, page.second, stage.width.toFloat(), stage.height.toFloat())
                            val now = Live.shown(base, zoom, origin, stage.width.toFloat(), stage.height.toFloat())
                            val z = (zoom * 1.5f).coerceAtMost(Live.MAX_ZOOM)
                            origin = Live.zoomAround(base, now, zoom, z, Pt(stage.width / 2f, stage.height / 2f), stage.width.toFloat(), stage.height.toFloat())
                            zoom = z; browser.sendZoom(z)
                        }()
                        item(tr("Whole page"), zoom > 1.01f) { resetZoom() }()
                        // Like a phone's browser: the mobile site; the desktop site is one tap away (and back).
                        item(if (fitOn) tr("Request desktop site") else tr("Request mobile site")) {
                            fitOn = !fitOn
                            if (fitOn) browser.sendFit(stage.width / density.density, stage.height / density.density, reload = true)
                            else browser.sendFit(null, null, reload = true)
                        }()
                        state?.let { s -> item(if (s.manualPause) tr("Hand back") else tr("Pause agents")) { togglePause() }() }
                    }
                }
            }
            HorizontalDivider(color = p.line)
            if (addressFocused) suggestions.take(4).forEach { entry ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).clickable {
                        val tab = tabs.firstOrNull { it.url == entry.url }
                        if (tab == null) browser.send(Live.nav(entry.url)) else browser.send(mapOf("t" to "tab", "id" to tab.id))
                        focusManager.clearFocus()
                    }) {
                        Text(entry.title.ifBlank { entry.url }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (entry.title.isNotBlank()) Text(entry.url, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { browser.forget(entry.url) }) { Icon(Icons.Filled.Close, tr("Forget")) }
                }
            }
            if (tabs.size > 1) TabStrip(tabs, state?.active, browser)
            state?.takeIf { it.agent || it.paused }?.let { AgentBanner(it, ::togglePause) }

            // The picture.
            Box(
                Modifier.weight(1f).fillMaxWidth().background(p.surfaceStrong).clipToBounds()
                    .onSizeChanged { if (!keyboard) stage = it }
                    .pointerInput(browser, marking) { if (marking == null) stageGestures(browser, { stage }, { browser.page.value }, { zoom }, { origin },
                        setZoom = { z, o -> zoom = z; origin = o },
                        zoomDone = { if (zoom < 1.05f) { zoom = 1f; origin = Pt(0f, 0f) }; browser.sendZoom(zoom) },
                        longPress = { dev.taskdesk.mobile.Haptics.longPress(haptics) }) },
            ) {
                val sw = stage.width.toFloat()
                val sh = stage.height.toFloat()
                val base = Live.imageRect(page.first, page.second, sw, sh)
                val r = Live.shown(base, zoom, origin, sw, sh)
                val place = Modifier.offset { IntOffset(r.x.roundToInt(), r.y.roundToInt()) }
                    .size(with(density) { r.w.coerceAtLeast(1f).toDp() }, with(density) { r.h.coerceAtLeast(1f).toDp() })
                // The video lies where the picture is (also zoomed); until it plays it is invisible and the picture shows.
                video?.let { v -> AndroidView({ v.view }, place, update = { it.alpha = if (videoOn) 1f else 0.01f }) }
                val img = frame
                if (!videoOn && img != null) {
                    // Crop from the top: the same as FillBounds for a real frame (same aspect), and cuts the demo's pictures to the area.
                    Image(img.asImageBitmap(), null, place, alignment = Alignment.TopCenter, contentScale = ContentScale.Crop, filterQuality = FilterQuality.High)
                } else if (img == null && !videoOn) {
                    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        // Until the first picture: the status shimmers (an error stays plain).
                        if (error == null) ShimmerText(tr(status), style = MaterialTheme.typography.bodySmall)
                        else Text(error!!, style = MaterialTheme.typography.bodySmall, color = p.danger)
                    }
                }
                AndroidView({ c -> KeyInputView(c).also { k -> k.onText = browser::type; k.onKey = { browser.key(it) }; keys = k } }, Modifier.size(1.dp).alpha(0f))
                if (zoom > 1.01f) {
                    Text(
                        "%.1f×  ".format(zoom) + tr("Whole page"), color = p.onInk, style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.align(Alignment.TopEnd).padding(10.dp).background(p.ink.copy(alpha = 0.78f), CircleShape)
                            .clickable { resetZoom() }.padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
                marking?.let { mode ->
                    MarkOverlay(mode, { marking = null }) { start, end ->
                        marking = null
                        fun point(p: Pt) = Live.toPage(Pt(p.x.coerceIn(r.x, r.right), p.y.coerceIn(r.y, r.bottom)), r, page.first, page.second)
                        val at = point(end)
                        if (mode == Mark.Pick) {
                            browser.send(mapOf("t" to "pick", "what" to "at", "x" to at.x, "y" to at.y))
                        } else {
                            val box = PickRect.between(point(start), at)
                            if (box.w < 3f || box.h < 3f) browser.send(mapOf("t" to "shot"))
                            else browser.send(box.map() + ("t" to "shot"))
                        }
                    }
                }
            }

            // The status line.
            Row(Modifier.fillMaxWidth().background(p.surface).navigationBarsPadding().height(32.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Dot(if (status == "Connected" && error == null) DotTone.ok else DotTone.muted, PartSize.sm)
                Spacer(Modifier.size(8.dp))
                val s = state
                val line = when {
                    error != null -> error!!
                    uploading -> tr("Sending the file to the page…")
                    s != null && !s.running -> tr("The server browser is not running.")
                    else -> s?.title?.ifBlank { null } ?: tr(status)
                }
                Text(line, style = MaterialTheme.typography.labelSmall, color = if (error != null) p.danger else p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }

        // Keys a phone keyboard lacks, right above it.
        if (keyboard) {
            Row(
                Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.ime).fillMaxWidth().background(p.surface)
                    .padding(horizontal = 6.dp, vertical = 5.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                listOf("Tab" to "Tab", "Esc" to "Escape", "←" to "ArrowLeft", "↑" to "ArrowUp", "↓" to "ArrowDown", "→" to "ArrowRight").forEach { (label, key) ->
                    Box(
                        Modifier.weight(1f).height(36.dp).background(p.surfaceStrong, RoundedCornerShape(8.dp)).clickable { browser.key(key) },
                        contentAlignment = Alignment.Center,
                    ) { Text(label, color = p.ink, style = MaterialTheme.typography.labelLarge) }
                }
                Box(
                    Modifier.weight(1f).height(36.dp).background(p.ink, RoundedCornerShape(8.dp)).clickable { autoKeyboard = false; keyboard = false },
                    contentAlignment = Alignment.Center,
                ) { Icon(Glyphs.KeyboardHide, tr("Hide the keyboard"), tint = p.onInk, modifier = Modifier.size(18.dp)) }
            }
        }
    }

    context?.let { c -> ContextMenu(c, browser, onCopy = { clipboard.setText(AnnotatedString(it)) }, onPaste = { clipboard.getText()?.text?.let(browser::type) }) }

    if (askFiles && chooser != null) {
        AlertDialog(
            onDismissRequest = { askFiles = false; browser.sendFiles(emptyList()) },
            title = { Text(if (chooser.multiple) tr("The page asks for files") else tr("The page asks for a file")) },
            text = { Text(tr("Choose from this phone. They go to the page in your server browser.")) },
            confirmButton = { TextButton(onClick = { askFiles = false; pick.launch(arrayOf(chooser.accept.toMimeFilter())) }) { Text(tr("Choose")) } },
            dismissButton = { TextButton(onClick = { askFiles = false; browser.sendFiles(emptyList()) }) { Text(tr("Cancel")) } },
        )
    }
}

/** A file input's `accept` (an image type, ".pdf", …) as the one type the system picker takes; anything else: every file. */
private fun String.toMimeFilter(): String {
    val parts = split(',').map { it.trim() }.filter { it.isNotEmpty() }
    return if (parts.size == 1 && parts[0].contains('/')) parts[0] else "*/*"
}

/**
 * One finger is a real touch on the page (taps, scrolling, swipes, sliders); held still it becomes a right-click (the
 * page's menu or the phone's). Zoomed in, a drag first moves the picture and scrolls the page at its edge. Two fingers
 * zoom the picture and cancel the touch: nothing more reaches the page until every finger is up.
 */
private suspend fun androidx.compose.ui.input.pointer.PointerInputScope.stageGestures(
    browser: LiveBrowser,
    stage: () -> IntSize,
    page: () -> Pair<Float, Float>,
    zoom: () -> Float,
    origin: () -> Pt,
    setZoom: (Float, Pt) -> Unit,
    zoomDone: () -> Unit,
    longPress: () -> Unit,
) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val s = stage()
        val sw = s.width.toFloat(); val sh = s.height.toFloat()
        val (pw, ph) = page()
        fun base() = Live.imageRect(page().first, page().second, sw, sh)
        fun rect() = Live.shown(base(), zoom(), origin(), sw, sh)
        val start = Pt(down.position.x, down.position.y)
        if (!rect().contains(start)) return@awaitEachGesture
        val zoomed = zoom() > 1.001f
        var touching = !zoomed
        var lastSent: Pt? = null
        if (touching) { val pt = Live.toPage(start, rect(), pw, ph); browser.touch("touchStart", pt); lastSent = pt }
        var cancelled = false
        var pinching = false
        var moved = false
        var travel = 0f
        var last = start
        val slop = Live.SLOP * density
        while (true) {
            val left = Live.LONG_PRESS_MS - (android.os.SystemClock.uptimeMillis() - down.uptimeMillis)
            val ev = if (!cancelled && !pinching && travel < slop && left > 0) withTimeoutOrNull(left) { awaitPointerEvent() } else awaitPointerEvent()
            if (ev == null) {
                // Held still: a right-click on the page, the rest of this touch is ignored.
                if (touching) { browser.touch("touchCancel"); touching = false }
                cancelled = true
                browser.contextMenu(Live.toPage(start, rect(), pw, ph))
                longPress()
                continue
            }
            val pressed = ev.changes.filter { it.pressed }
            if (pressed.isEmpty()) {
                if (touching) browser.touch("touchEnd")
                else if (!cancelled && !pinching && !moved) {
                    val up = ev.changes.first().position
                    if (rect().contains(Pt(up.x, up.y))) browser.tap(Live.toPage(Pt(up.x, up.y), rect(), pw, ph))
                }
                if (pinching) zoomDone()
                break
            }
            ev.changes.forEach { it.consume() }
            if (pressed.size >= 2) {
                if (touching) { browser.touch("touchCancel"); touching = false }
                pinching = true; cancelled = true
                val f = ev.calculateZoom()
                val c = ev.calculateCentroid()
                val z = (zoom() * f).coerceIn(1f, Live.MAX_ZOOM)
                if (abs(z - zoom()) > 0.0001f) setZoom(z, Live.zoomAround(base(), rect(), zoom(), z, Pt(c.x, c.y), sw, sh))
                continue
            }
            if (cancelled) continue
            val pos = pressed.first().position
            val now = Pt(pos.x, pos.y)
            travel = maxOf(travel, hypot(now.x - start.x, now.y - start.y))
            if (touching) {
                val pt = Live.toPage(now, rect(), pw, ph)
                if (!Live.same(lastSent, pt)) { browser.touch("touchMove", pt); lastSent = pt }
                continue
            }
            // Zoomed: move the picture, then scroll the page with what is left at its edge.
            if (!moved && travel > slop) moved = true
            if (moved) {
                val (o, rest) = Live.pan(rect(), base(), now.x - last.x, now.y - last.y, sw, sh)
                setZoom(zoom(), o)
                val r = rect()
                val dx = -rest.x * pw / r.w.coerceAtLeast(1f)
                val dy = -rest.y * ph / r.h.coerceAtLeast(1f)
                if (abs(dx) > 0.01f || abs(dy) > 0.01f) browser.scroll(Live.toPage(start, r, pw, ph), dx, dy)
            }
            last = now
        }
    }
}

@Composable
private fun TabStrip(tabs: List<dev.taskdesk.mobile.LiveTab>, active: String?, browser: LiveBrowser) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().background(p.surface).horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        tabs.forEach { t ->
            val on = t.id == active
            Row(
                Modifier.height(30.dp).background(if (on) p.surfaceStrong else p.bg, CircleShape).padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    t.label, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium,
                    color = if (on) p.ink else p.inkMuted,
                    modifier = Modifier.widthIn(max = 150.dp).clickable { browser.send(mapOf("t" to "tab", "id" to t.id)) },
                )
                IconButton(onClick = { browser.send(mapOf("t" to "closetab", "id" to t.id)) }, Modifier.size(26.dp)) {
                    Icon(Icons.Filled.Close, tr("Close tab"), Modifier.size(12.dp), tint = p.inkMuted)
                }
            }
        }
        // A plain circle the height of a tab (IconButton would grow to 48 dp and stick out of the strip).
        Box(
            Modifier.size(30.dp).clip(CircleShape).background(p.bg).clickable(onClickLabel = tr("New tab")) { browser.send(mapOf("t" to "newtab")) },
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.Add, tr("New tab"), Modifier.size(16.dp)) }
    }
}

@Composable
private fun AgentBanner(s: LiveState, togglePause: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().background(p.info.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (s.paused) tr("Agents are paused.") else tr("An agent is using this tab."), style = MaterialTheme.typography.bodySmall, color = p.ink, modifier = Modifier.weight(1f))
        TextButton(onClick = togglePause) {
            Text(if (s.manualPause) tr("Hand back") else tr("Pause agents"), fontWeight = FontWeight.SemiBold)
        }
    }
}

/** The phone's menu for what a long-press found (when the page showed no menu of its own). */
@Composable
private fun ContextMenu(c: LiveContext, browser: LiveBrowser, onCopy: (String) -> Unit, onPaste: () -> Unit) {
    val close = { browser.context.value = null }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(c.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall) },
        text = {
            Column {
                @Composable fun row(label: String, act: () -> Unit) = TextButton(onClick = { act(); close() }, Modifier.fillMaxWidth()) {
                    Text(label, Modifier.fillMaxWidth())
                }
                c.link?.let { l ->
                    row(tr("Open in new tab")) { browser.send(mapOf("t" to "newtab", "url" to l)) }
                    row(tr("Open")) { browser.send(Live.nav(l)) }
                    row(tr("Copy link")) { onCopy(l) }
                }
                c.image?.let { i ->
                    row(tr("Open image in new tab")) { browser.send(mapOf("t" to "newtab", "url" to i)) }
                    row(tr("Copy image address")) { onCopy(i) }
                }
                c.text?.let { t -> row(tr("Copy")) { onCopy(t) } }
                if (c.editable) {
                    row(tr("Paste")) { onPaste() }
                    row(tr("Select all")) { browser.send(mapOf("t" to "shortcut", "key" to "a")) }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text(tr("Cancel")) } },
    )
}

/** "Open server browser" on a card that names a sign-in page (the iPhone's LiveBrowserButton). */
@Composable
fun LiveBrowserButton(url: String?, onOpen: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().height(44.dp).background(p.ink, RoundedCornerShape(10.dp)).clickable(onClick = onOpen).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Glyphs.Globe, null, Modifier.size(18.dp), tint = p.onInk)
        Spacer(Modifier.size(8.dp))
        Text(tr("Open server browser"), color = p.onInk, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Live.hostOf(url)?.let { Text(it, color = p.onInk.copy(alpha = 0.7f), style = MaterialTheme.typography.labelSmall, maxLines = 1) }
    }
}

/** True when the screen inside `view` is all `bare` (the stage's own colour): the WebView did not draw its video. */
private suspend fun videoShowsNothing(view: android.view.View, bare: Int): Boolean {
    val window = generateSequence(view.context) { (it as? android.content.ContextWrapper)?.baseContext }
        .filterIsInstance<android.app.Activity>().firstOrNull()?.window ?: return false
    val at = IntArray(2).also(view::getLocationInWindow)
    val w = view.width.coerceAtMost(400); val h = view.height.coerceAtMost(400)
    if (w < 8 || h < 8) return false
    val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    val ok = kotlinx.coroutines.suspendCancellableCoroutine<Boolean> { c ->
        android.view.PixelCopy.request(window, android.graphics.Rect(at[0], at[1], at[0] + w, at[1] + h), bmp,
            { r -> c.resume(r == android.view.PixelCopy.SUCCESS) {} }, android.os.Handler(android.os.Looper.getMainLooper()))
    }
    if (!ok) return false
    val px = IntArray(w * h).also { bmp.getPixels(it, 0, w, 0, 0, w, h) }
    bmp.recycle()
    return Live.allBare(px, bare)
}
