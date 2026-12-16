package dev.taskdesk.mobile.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.webkit.WebView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BrowserDraft
import dev.taskdesk.mobile.BrowserItem
import dev.taskdesk.mobile.BrowserPick
import dev.taskdesk.mobile.BrowserTools
import dev.taskdesk.mobile.LiveBrowser
import dev.taskdesk.mobile.PickRect
import dev.taskdesk.mobile.Pt
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream
import java.util.Base64

internal enum class Mark { Pick, Area }

/** A native layer takes the whole gesture, including the initial down, before it can activate the page. */
@Composable
internal fun MarkOverlay(mode: Mark, cancel: () -> Unit, finish: (Pt, Pt) -> Unit) {
    var area by remember(mode) { mutableStateOf<PickRect?>(null) }
    val color = LocalPalette.current.info
    val currentFinish by rememberUpdatedState(finish)
    BackHandler(onBack = cancel)
    Box(Modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize().pointerInput(mode) {
            awaitEachGesture {
                val start = awaitFirstDown(requireUnconsumed = false)
                start.consume()
                val a = Pt(start.position.x, start.position.y)
                while (true) {
                    val change = awaitPointerEvent().changes.firstOrNull { it.id == start.id } ?: break
                    val b = Pt(change.position.x.coerceIn(0f, size.width.toFloat()), change.position.y.coerceIn(0f, size.height.toFloat()))
                    change.consume()
                    if (!change.pressed) { currentFinish(a, b); break }
                    if (mode == Mark.Area) area = PickRect.between(a, b)
                }
                area = null
            }
        }) {
            drawRect(color, style = Stroke(3.dp.toPx()))
            area?.let {
                drawRect(color.copy(alpha = 0.18f), Offset(it.x, it.y), Size(it.w, it.h))
                drawRect(color, Offset(it.x, it.y), Size(it.w, it.h), style = Stroke(2.dp.toPx()))
            }
        }
        FilledTonalButton(onClick = cancel, modifier = Modifier.align(Alignment.TopCenter).padding(6.dp)) {
            Text(if (mode == Mark.Pick) tr("Pick an element") else tr("Screenshot of an area"))
            Text(" ×")
        }
    }
}

internal fun capturePreview(web: WebView, mode: Mark, a: Pt, b: Pt, scope: CoroutineScope, done: (BrowserDraft?) -> Unit) {
    val width = web.width
    val height = web.height
    val url = web.url
    if (width <= 0 || height <= 0 || url == null) { done(null); return }
    fun capture(rect: PickRect, pick: BrowserPick?) {
        if (web.url != url || web.width != width || web.height != height) { done(null); return }
        val bitmap = runCatching {
            val bmp = Bitmap.createBitmap(rect.w.toInt().coerceAtLeast(1), rect.h.toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
            val canvas = android.graphics.Canvas(bmp)
            canvas.translate(-rect.x - web.scrollX, -rect.y - web.scrollY)
            web.draw(canvas)
            bmp
        }.getOrNull()
        if (bitmap == null) { done(null); return }
        scope.launch {
            val image = withContext(Dispatchers.Default) {
                val bytes = ByteArrayOutputStream()
                if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)) bytes.toByteArray() else null
            }
            done(image?.let { BrowserDraft(url, it, pick) })
        }
    }
    if (mode == Mark.Area) {
        val box = PickRect.between(a, b)
        capture(if (box.w < 3 || box.h < 3) PickRect(0f, 0f, width.toFloat(), height.toFloat()) else box, null)
        return
    }
    val script = web.context.assets.open("mobile-pick.js").bufferedReader().use { it.readText() }
    web.evaluateJavascript(script + "(" + b.x / width + "," + b.y / height + ")") { result ->
        val pick = runCatching { BrowserTools.json.decodeFromString(BrowserPick.serializer(), result) }.getOrNull()
        val rect = pick?.rect?.crop(width, height)
        if (rect == null) done(null) else capture(rect, pick)
    }
}

@Composable
internal fun BrowserComment(draft: BrowserDraft, api: Api, taskId: String, close: () -> Unit, sent: (String) -> Unit = {}) {
    val scope = rememberCoroutineScope()
    var note by remember(draft) { mutableStateOf(draft.prompt) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var uploadedPath by remember(draft) { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { Text(tr("Send to agent")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                draft.image?.let { data ->
                    remember(data) { BitmapFactory.decodeByteArray(data, 0, data.size, BitmapFactory.Options().apply { inSampleSize = 2 }) }?.let {
                        Image(it.asImageBitmap(), tr("Screenshot"), Modifier.fillMaxWidth().heightIn(max = 180.dp))
                    }
                }
                Text(draft.url, style = MaterialTheme.typography.labelSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                draft.pick?.let { Text(it.selector, style = MaterialTheme.typography.bodySmall) }
                OutlinedTextField(note, { note = it }, label = { Text(tr("Comment")) }, enabled = !busy)
                error?.let { Text(it, color = LocalPalette.current.danger) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && (draft.image != null || draft.pick != null || note.isNotBlank()), onClick = {
                busy = true
                scope.launch {
                    try {
                        val path = uploadedPath ?: draft.image?.let { api.upload(it, "screenshot.png").path.also { p -> uploadedPath = p } }
                        api.reply(taskId, draft.message(note, path))
                        sent(note.trim())
                        close()
                    } catch (e: Exception) {
                        if (e is CancellationException) throw e
                        error = e.localizedMessage ?: tr("Could not send")
                    } finally { busy = false }
                }
            }) { Text(tr("Send")) }
        },
        dismissButton = { TextButton(onClick = close, enabled = !busy) { Text(tr("Cancel")) } },
    )
}

internal enum class ToolSheet { Downloads, Steps, Pins, Return }

@Composable
internal fun LiveTools(browser: LiveBrowser, api: Api, taskId: String?, panel: ToolSheet?, close: () -> Unit) {
    val downloads by browser.downloads.collectAsState()
    val steps by browser.steps.collectAsState()
    val pins by browser.pins.collectAsState()
    val page by browser.state.collectAsState()
    val file by browser.file.collectAsState()
    val capture by browser.capture.collectAsState()
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var draft by remember(taskId) { mutableStateOf<BrowserDraft?>(null) }
    var note by remember(panel) { mutableStateOf("") }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri -> // i18n-ignore: MIME type
        val data = file?.data
        browser.file.value = null
        if (uri != null && data != null) scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    checkNotNull(ctx.contentResolver.openOutputStream(uri)).use { it.write(Base64.getDecoder().decode(data)) }
                }
            } catch (e: Exception) { browser.error.value = e.message }
        }
    }
    LaunchedEffect(file) { file?.name?.let { save.launch(it.substringAfterLast('/')) } }
    LaunchedEffect(capture) {
        val c = capture ?: return@LaunchedEffect
        val image = withContext(Dispatchers.Default) { (c.shot ?: c.data)?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() } }
        if (c.info == null && image == null) browser.error.value = tr("Nothing to pick there.")
        else draft = BrowserDraft(c.info?.url ?: page?.url.orEmpty(), image, c.info)
        browser.capture.value = null
    }
    if (taskId != null) draft?.let { d ->
        BrowserComment(d, api, taskId, { draft = null }) { comment ->
            if (comment.isNotEmpty()) d.pick?.let { pick ->
                browser.send(mapOf("t" to "pin", "task" to taskId, "url" to pick.url.ifBlank { d.url }, "selector" to pick.selector, "rect" to pick.rect.map(), "note" to comment))
            }
        }
    }
    if (panel == null) return
    val items = when (panel) {
        ToolSheet.Return -> emptyList()
        ToolSheet.Steps -> steps.filter { taskId == null || it.task == taskId }.takeLast(20).reversed()
        ToolSheet.Downloads -> downloads.filter { taskId == null || it.task == null || it.task == taskId }.reversed()
        ToolSheet.Pins -> pins.filter { it.task == taskId && it.url.substringBefore('#') == page?.url?.substringBefore('#') }.sortedBy { it.n }
    }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(when (panel) {
            ToolSheet.Return -> tr("Hand back")
            ToolSheet.Steps -> tr("Steps")
            ToolSheet.Downloads -> tr("Downloads")
            ToolSheet.Pins -> tr("Pins")
        }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (panel == ToolSheet.Return) OutlinedTextField(note, { note = it }, label = { Text(tr("Note for the agent")) })
                else if (items.isEmpty()) Text(tr("Nothing here yet."))
                for (d in items) {
                    when (panel) {
                        ToolSheet.Steps -> {
                            d.thumb?.let { b64 ->
                                remember(b64) {
                                    runCatching {
                                        val raw = Base64.getDecoder().decode(b64)
                                        BitmapFactory.decodeByteArray(raw, 0, raw.size)
                                    }.getOrNull()
                                }?.let { bmp ->
                                    Image(bmp.asImageBitmap(), tr("Screenshot"), Modifier.fillMaxWidth().heightIn(max = 140.dp))
                                }
                            }
                            Text(d.tool.replace('_', ' '), style = MaterialTheme.typography.labelLarge)
                            Text(d.url, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        ToolSheet.Downloads -> {
                            Text(d.name)
                            if (d.state == "done") Row {
                                TextButton(onClick = { browser.send(mapOf("t" to "getdownload", "id" to d.id)); close() }) { Text(tr("Save")) }
                                if (taskId != null && d.path != null) TextButton(onClick = {
                                    draft = BrowserDraft(d.url, prompt = "The server browser downloaded a file: " + d.path) // i18n-ignore: agent prompt
                                    close()
                                }) { Text(tr("Send to agent")) }
                            } else Text(if (d.state == "progress") tr("Downloading…") else tr("Canceled"))
                        }
                        ToolSheet.Pins -> {
                            Text(d.n.toString() + ". " + d.note)
                            TextButton(onClick = { d.id.toIntOrNull()?.let { id -> browser.send(mapOf("t" to "unpin", "id" to id)) } }) { Text(tr("Fixed")) }
                        }
                        ToolSheet.Return -> Unit
                    }
                    HorizontalDivider()
                }
                if (panel == ToolSheet.Pins && items.isNotEmpty() && taskId != null && !page?.url.isNullOrBlank()) {
                    TextButton(onClick = { browser.send(mapOf("t" to "unpin", "task" to taskId, "url" to page?.url.orEmpty())) }) { Text(tr("All fixed")) }
                }
            }
        },
        confirmButton = {
            if (panel == ToolSheet.Return) TextButton(onClick = { browser.send(mapOf("t" to "pause", "on" to false, "note" to note.trim())); close() }) { Text(tr("Hand back")) }
            else TextButton(onClick = close) { Text(tr("Done")) }
        },
        dismissButton = { if (panel == ToolSheet.Return) TextButton(onClick = close) { Text(tr("Cancel")) } },
    )
}
