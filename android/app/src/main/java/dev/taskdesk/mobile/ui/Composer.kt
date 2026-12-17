package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import android.content.ClipData
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import dev.taskdesk.mobile.Recorder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File

/**
 * The attachment button: photos and videos (the system photo picker, no storage permission), the camera, or any file.
 * Picked files show as chips above the box until they are sent.
 */
@Composable
fun AttachButton(files: List<Uri>, onFiles: (List<Uri>) -> Unit, enabled: Boolean = true, onFolderRef: (() -> Unit)? = null) {
    val ctx = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    var shot by remember { mutableStateOf<Uri?>(null) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { if (it.isNotEmpty()) onFiles(files + it) }
    val docs = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) onFiles(files + it) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> shot?.let { if (ok) onFiles(files + it) } }
    fun takePhoto() { val u = cameraUri(ctx); shot = u; camera.launch(u) }
    // The app declares CAMERA (the pairing scanner), so Android lets the camera app start only once it is granted.
    val allowCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) takePhoto() }
    Box {
        IconButton(onClick = { menu = true }, enabled = enabled) { Icon(Glyphs.Attach, tr("Attach")) }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(tr("Photos and videos")) }, onClick = {
                menu = false; photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
            })
            DropdownMenuItem(text = { Text(tr("Camera")) }, onClick = {
                menu = false
                if (cameraAllowed(ctx)) takePhoto() else allowCamera.launch(Manifest.permission.CAMERA)
            })
            DropdownMenuItem(text = { Text(tr("File")) }, onClick = { menu = false; docs.launch(arrayOf("*/*")) })
            if (onFolderRef != null) DropdownMenuItem(text = { Text(tr("Reference a folder")) }, onClick = { menu = false; onFolderRef() })
            // An image or file on the clipboard (copied in another app): the same as pasting it into the box.
            if (menu && Paste.clipboardHasFile(ctx)) DropdownMenuItem(text = { Text(tr("Paste")) }, onClick = {
                menu = false
                val got = Paste.fromClipboard(ctx)
                if (got.isNotEmpty()) onFiles(files + got)
            })
        }
    }
}

/** A new file in the cache folder the camera app writes into (through the FileProvider). */
private fun cameraUri(ctx: Context): Uri {
    val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
    val f = File(dir, "photo-${System.currentTimeMillis()}.jpg")
    return FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
}

/** A picked or shared file's name (FileNames.kt: the provider's display name, never a gallery's bare id). */
fun displayName(ctx: Context, uri: Uri): String = dev.taskdesk.mobile.FileNames.of(ctx, uri)

/** Whether a picked URI is an image (for `[image #n]` composer chips). */
internal fun isImageUri(ctx: Context, uri: Uri): Boolean {
    val mime = runCatching { ctx.contentResolver.getType(uri) }.getOrNull()
    if (mime != null) return mime.startsWith("image/")
    return dev.taskdesk.mobile.Media.isImage(displayName(ctx, uri))
}

/** The picked files, each with an optional image thumbnail, an `#n` reference chip for images, and a remove button. */
@Composable
fun FileChips(
    files: List<Uri>,
    onFiles: (List<Uri>) -> Unit,
    onInsertRef: ((Int) -> Unit)? = null,
    onRemoveImage: ((Int) -> Unit)? = null,
) {
    if (files.isEmpty()) return
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val imageNums = remember(files) {
        var n = 0
        files.map { u -> if (isImageUri(ctx, u)) ++n else null }
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        files.forEachIndexed { idx, u ->
            val label = remember(u) { displayName(ctx, u) }
            val imgNum = imageNums[idx]
            val thumb by produceState<ImageBitmap?>(null, u) {
                value = withContext(Dispatchers.IO) { dev.taskdesk.mobile.FileNames.thumbnail(ctx, u, 96)?.asImageBitmap() }
            }
            Row(
                Modifier.background(p.surfaceStrong, RoundedCornerShape(8.dp)).padding(start = if (thumb != null) 4.dp else 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (thumb != null) {
                    Image(thumb!!, null, Modifier.size(24.dp).clip(RoundedCornerShape(4.dp)), contentScale = ContentScale.Crop)
                }
                if (imgNum != null) {
                    Text(
                        "#$imgNum",
                        style = MaterialTheme.typography.labelSmall,
                        color = p.ink,
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .background(p.surface)
                            .clickable(enabled = onInsertRef != null) { onInsertRef?.invoke(imgNum) }
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
                Text(label, style = MaterialTheme.typography.labelMedium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 120.dp))
                IconButton(onClick = {
                    onFiles(files - u)
                    if (imgNum != null) onRemoveImage?.invoke(imgNum)
                }, modifier = Modifier.size(32.dp)) { Icon(Icons.Filled.Close, tr("Remove"), Modifier.size(16.dp)) }
            }
        }
    }
}

/**
 * The mic: a tap starts a recording; the bar then has Cancel, Text (dictation into the box) and Send (a voice message
 * that Taskdesk transcribes after it was sent, like WhatsApp). Asks for the mic permission on the first tap.
 */
@Composable
fun MicButton(enabled: Boolean, recording: Boolean, onStart: () -> Unit) {
    val ctx = LocalContext.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) onStart() }
    IconButton(enabled = enabled && !recording, onClick = {
        if (ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) onStart() else ask.launch(Manifest.permission.RECORD_AUDIO)
    }) { Icon(Glyphs.Mic, tr("Record a voice message")) }
}

/** The recording bar in the box's place. `started`: when the recording started (its clock goes on when the bar comes back). */
@Composable
fun RecordingBar(recorder: Recorder, level: Float, onCancel: () -> Unit, onText: (ByteArray) -> Unit, onSend: (ByteArray) -> Unit, live: String = "", started: Long = remember { System.currentTimeMillis() }) {
    val p = LocalPalette.current
    // The live preview (Settings › Voice › Live text): the last words, the final text comes from Taskdesk.
    if (live.isNotBlank()) Text(
        if (live.length > 160) "…" + live.takeLast(160).substringAfter(" ") else live, style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, maxLines = 3, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp),
    )
    val secs = recordSeconds(started)
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { recorder.cancel(); onCancel() }) { Icon(Icons.Filled.Close, tr("Cancel")) }
        Box(Modifier.size(10.dp).background(p.danger, CircleShape))
        Text("%d:%02d".format(secs / 60, secs % 60), color = p.ink, modifier = Modifier.padding(horizontal = 8.dp))
        // The loudness of the last moment.
        Box(Modifier.weight(1f).height(6.dp).background(p.surfaceStrong, RoundedCornerShape(3.dp))) {
            Box(Modifier.fillMaxWidth(level.coerceIn(0.03f, 1f)).height(6.dp).background(p.ink, RoundedCornerShape(3.dp)))
        }
        TextButton(onClick = { recorder.stop()?.let(onText) ?: onCancel() }) { Text(tr("Text")) }
        IconButton(onClick = { recorder.stop()?.let(onSend) ?: onCancel() }) { Icon(Icons.AutoMirrored.Filled.Send, tr("Send voice message")) }
    }
}

/** Seconds since `started`, counting on while shown. */
@Composable
private fun recordSeconds(started: Long): Int {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(started) { while (true) { now = System.currentTimeMillis(); delay(250) } }
    return ((now - started) / 1000).toInt().coerceAtLeast(0)
}

/** State of a recording: the recorder while it runs, its loudness and when it started. */
class Recording {
    var recorder by mutableStateOf<Recorder?>(null)
    var level by mutableFloatStateOf(0f)
    /** The live preview while you speak (LiveText.kt); empty when this phone shows none. */
    var live by mutableStateOf("")
    var started by mutableLongStateOf(0L)
    private var transcriber: dev.taskdesk.mobile.LiveTranscriber? = null

    fun start(ctx: Context?): Boolean {
        val t = ctx?.let { c -> dev.taskdesk.mobile.LiveTranscriber(c) { s -> live = s } }
        val r = Recorder({ l -> level = l }, t?.let { lt -> { b, n -> lt.feed(b, n) } })
        if (!r.start()) return false
        recorder = r
        live = ""
        started = System.currentTimeMillis()
        if (t?.start() == true) transcriber = t
        return true
    }

    fun done() { recorder = null; level = 0f; transcriber?.stop(); transcriber = null; live = "" }
}

/**
 * The app's one voice recording, owned here and not by a screen: a card that opens, a turn that ends, the chat moving
 * beside a preview, another task, the list or New task closed never end it (a screen that leaves only stops showing
 * it, and the RecordingPill shows it then). Only the person ends it: Cancel, Text or Send, in the bar or the pill.
 */
object Recordings {
    val owner = dev.taskdesk.mobile.RecordOwner()
    private val rec = Recording()

    /** Starts recording for `box` (a task id or RecordOwner.NEW_TASK); nothing while another box records. */
    fun start(ctx: Context, box: String) {
        if (!owner.mayStart(box) || rec.recorder != null) return
        if (rec.start(ctx.applicationContext)) owner.started(box)
    }

    /** The recording of `box`, while it runs. */
    fun of(box: String): Recording? = rec.takeIf { owner.records(box) && it.recorder != null }

    /** Stops it and gives the WAV (null when nothing was recorded). */
    fun stop(): ByteArray? { val wav = rec.recorder?.stop(); end(); return wav }

    fun cancel() { rec.recorder?.cancel(); end() }

    /** After the bar stopped or cancelled the recorder itself. */
    fun end() { rec.done(); owner.ended() }
}

/** The composer of `box` is on screen while this is in the composition (RecordOwner.show/hide). */
@Composable
fun ShowsRecordingBox(box: String) {
    DisposableEffect(box) {
        Recordings.owner.show(box)
        onDispose { Recordings.owner.hide(box) }
    }
}

/**
 * A recording whose box no screen shows (another task, the list, New task closed): a small pill on top of every page.
 * A tap opens its box; × deletes it; Send (`send`, a task's box only) sends it as a voice message to that task.
 */
@Composable
fun RecordingPill(title: (String) -> String, modifier: Modifier = Modifier, onOpen: (String) -> Unit, send: ((String, ByteArray) -> Unit)?) {
    val box = Recordings.owner.away ?: return
    val rec = Recordings.of(box) ?: return
    val p = LocalPalette.current
    val secs = recordSeconds(rec.started)
    Row(
        modifier.padding(horizontal = 12.dp, vertical = 6.dp).widthIn(max = 360.dp)
            .background(p.surface, RoundedCornerShape(24.dp)).clickable(onClickLabel = tr("Open")) { onOpen(box) }
            .padding(start = 4.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = { Recordings.cancel() }) { Icon(Icons.Filled.Close, tr("Delete recording")) }
        Box(Modifier.size(10.dp).background(p.danger, CircleShape))
        Text("%d:%02d".format(secs / 60, secs % 60), color = p.ink, modifier = Modifier.padding(horizontal = 8.dp))
        Text(title(box), color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).padding(end = 4.dp))
        if (send != null && box != dev.taskdesk.mobile.RecordOwner.NEW_TASK) IconButton(onClick = { Recordings.stop()?.let { send(box, it) } }) {
            Icon(Icons.AutoMirrored.Filled.Send, tr("Send voice message"))
        }
    }
}

/** The reply box: attachments, text, mic and send. Used by the chat. */
@Composable
fun ReplyBox(
    placeholder: String,
    text: String,
    onText: (String) -> Unit,
    files: List<Uri>,
    onFiles: (List<Uri>) -> Unit,
    canSend: Boolean,
    voice: Boolean,
    onSend: () -> Unit,
    onVoice: (ByteArray) -> Unit,
    onDictate: (ByteArray) -> Unit,
    /** Focuses the text field from outside (Reply on a message). */
    focus: androidx.compose.ui.focus.FocusRequester? = null,
    /** The box this composer records for (the task id): its recording lives in `Recordings`, not here. */
    box: String = "",
    /** Opens the `@` folder reference picker. */
    onFolderRef: (() -> Unit)? = null,
    /** Tap an image chip `#n` to insert `[image #n]`. */
    onInsertRef: ((Int) -> Unit)? = null,
    /** Removing an image drops and renumbers `[image #n]` in the text. */
    onRemoveImage: ((Int) -> Unit)? = null,
    /** Optional model trigger pill rendered in the composer bar. */
    modelTrigger: (@Composable () -> Unit)? = null,
) {
    val ctx = LocalContext.current
    ShowsRecordingBox(box)
    val rec = Recordings.of(box)
    // A light tick when a message goes (Settings › App › This device › Haptics).
    val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
    val send = { dev.taskdesk.mobile.Haptics.send(haptic); onSend() }
    Column {
        FileChips(files, onFiles, onInsertRef = onInsertRef, onRemoveImage = onRemoveImage)
        if (modelTrigger != null && rec == null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                modelTrigger()
            }
        }
        val r = rec?.recorder
        if (rec != null && r != null) {
            RecordingBar(r, rec.level, onCancel = Recordings::end, onText = { Recordings.end(); onDictate(it) }, onSend = { Recordings.end(); onVoice(it) }, live = rec.live, started = rec.started)
        } else {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.Bottom) {
                AttachButton(files, onFiles, enabled = canSend, onFolderRef = onFolderRef)
                PasteField(
                    text = text,
                    onText = onText,
                    placeholder = placeholder,
                    onPasted = { if (canSend) onFiles(files + it) },
                    modifier = Modifier.weight(1f).then(if (focus != null) Modifier.focusRequester(focus) else Modifier)
                        // Ctrl+Enter on a hardware keyboard sends (Enter alone adds a line), like ⌘↩ on the iPad.
                        .onPreviewKeyEvent { e ->
                            val sends = e.type == androidx.compose.ui.input.key.KeyEventType.KeyDown &&
                                dev.taskdesk.mobile.Shortcuts.sends(e.nativeKeyEvent.keyCode, e.isCtrlPressed)
                            if (sends && canSend && (text.isNotBlank() || files.isNotEmpty())) send()
                            sends
                        },
                )
                if (voice && text.isBlank() && files.isEmpty()) MicButton(canSend && Recordings.owner.mayStart(box), false) { Recordings.start(ctx, box) }
                else IconButton(enabled = canSend && (text.isNotBlank() || files.isNotEmpty()), onClick = send) { Icon(Icons.AutoMirrored.Filled.Send, tr("Send")) }
            }
        }
    }
}

/**
 * The reply box's text field: an outlined field like the rest of the app that also takes images and files pasted into it
 * (the keyboard's image insert, a long press › Paste of a copied image); they join the picked files. Its text follows
 * `text` both ways.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun PasteField(text: String, onText: (String) -> Unit, placeholder: String, onPasted: (List<Uri>) -> Unit, modifier: Modifier) {
    val ctx = LocalContext.current
    val state = androidx.compose.foundation.text.input.rememberTextFieldState(text)
    val latest = androidx.compose.runtime.rememberUpdatedState(text)
    val pasted = androidx.compose.runtime.rememberUpdatedState(onPasted)
    // From outside (another task's draft, a dictation, text that was not sent) into the field …
    LaunchedEffect(text) { if (state.text.toString() != text) state.setTextAndPlaceCursorAtEnd(text) }
    // … and what is typed out to the draft.
    LaunchedEffect(state) {
        androidx.compose.runtime.snapshotFlow { state.text.toString() }.collect { if (it != latest.value) onText(it) }
    }
    val interaction = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val p = LocalPalette.current
    androidx.compose.foundation.text.BasicTextField(
        state = state,
        modifier = modifier.heightIn(min = 56.dp).contentReceiver { content ->
            if (!content.hasMediaType(androidx.compose.foundation.content.MediaType.All)) return@contentReceiver content
            val files = mutableListOf<Uri>()
            val rest = content.consume { item -> item.uri != null && Paste.files(ctx, ClipData("pasted", arrayOf("*/*"), item)).also { files += it }.isNotEmpty() }
            if (files.isNotEmpty()) pasted.value(files)
            rest
        },
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.ink),
        cursorBrush = androidx.compose.ui.graphics.SolidColor(p.ink),
        lineLimits = androidx.compose.foundation.text.input.TextFieldLineLimits.MultiLine(maxHeightInLines = 6),
        interactionSource = interaction,
        decorator = { inner ->
            androidx.compose.material3.OutlinedTextFieldDefaults.DecorationBox(
                value = state.text.toString(),
                innerTextField = inner,
                enabled = true,
                singleLine = false,
                visualTransformation = androidx.compose.ui.text.input.VisualTransformation.None,
                interactionSource = interaction,
                placeholder = { Text(placeholder) },
                container = {
                    androidx.compose.material3.OutlinedTextFieldDefaults.Container(
                        enabled = true, isError = false, interactionSource = interaction,
                        colors = androidx.compose.material3.OutlinedTextFieldDefaults.colors(),
                        shape = RoundedCornerShape(20.dp),
                    )
                },
            )
        },
    )
}
