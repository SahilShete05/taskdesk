package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import android.graphics.BitmapFactory
import android.media.MediaPlayer
import android.util.LruCache
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.Attachments
import androidx.compose.ui.window.DialogProperties
import dev.taskdesk.mobile.Media
import dev.taskdesk.mobile.api.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest

/**
 * Reads the agents' images and videos and the voice recordings from the Taskdesk (`/media`, with the phone's token),
 * images kept in memory, videos and recordings in the app's cache folder.
 */
class MediaLoader(private val api: Api?, private val cacheDir: File) {
    private val images = LruCache<String, ImageBitmap>(24)

    suspend fun image(path: String, maxSide: Int = 2048): ImageBitmap? {
        images.get(path)?.let { return it }
        val f = file("path", path) ?: return null
        return withContext(Dispatchers.IO) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.path, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxSide) sample *= 2
            BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
        }?.also { images.put(path, it) }
    }

    /** A person's profile picture (`/avatar/<id>?v=…`, server/avatars.ts), kept in memory: its address changes with the
     *  picture, so a kept one never goes stale. Null when it does not load (the badge keeps the initial). */
    suspend fun avatar(path: String): ImageBitmap? {
        images.get(path)?.let { return it }
        val a = api ?: return null
        return withContext(Dispatchers.IO) {
            runCatching {
                Api.http.newCall(a.avatarRequest(path)).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val bytes = r.body?.bytes() ?: return@use null
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                }
            }.getOrNull()
        }?.also { images.put(path, it) }
    }

    /** The file of `/media?<query>=<value>` in the cache folder (fetched once). */
    suspend fun file(query: String, value: String): File? {
        val a = api ?: return null
        val ext = if (query == "voice") "wav" else value.substringAfterLast('.', "bin").take(5)
        val name = MessageDigest.getInstance("SHA-256").digest("$query:$value".toByteArray()).joinToString("") { "%02x".format(it) }.take(32)
        val dir = File(cacheDir, "media").apply { mkdirs() }
        val f = File(dir, "$name.$ext")
        if (f.exists() && f.length() > 0) return f
        return withContext(Dispatchers.IO) {
            runCatching {
                Api.http.newCall(a.mediaRequest(query, value)).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val tmp = File(dir, "$name.part")
                    r.body?.byteStream()?.use { input -> tmp.outputStream().use { input.copyTo(it) } }
                    tmp.renameTo(f)
                    f
                }
            }.getOrNull()
        }
    }
}

val LocalMedia = staticCompositionLocalOf { MediaLoader(null, File("/tmp")) }

/** The images and videos of a message or a card; a tap opens them full screen. `captions`: a caption per file under it
 *  (a decision stack card's "Before" / "After", "" for none); two or more captioned ones stand side by side where the
 *  card is wide enough (web Chat.tsx MediaList `compare`), else one below the other. */
@Composable
fun MediaList(paths: List<String>, captions: List<String>? = null) {
    if (paths.isEmpty()) return
    var open by remember { mutableStateOf<Int?>(null) }
    val captioned = captions.orEmpty().any { it.isNotBlank() }
    @Composable
    fun item(i: Int, path: String, modifier: Modifier) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            MediaThumb(path, if (captioned) Modifier.fillMaxWidth() else Modifier.widthIn(max = 320.dp)) { open = i }
            captions?.getOrNull(i)?.trim()?.takeIf { it.isNotEmpty() }?.let {
                Text(it, style = MaterialTheme.typography.labelMedium, color = LocalPalette.current.inkMuted)
            }
        }
    }
    if (captioned && paths.size > 1) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // Side by side only when each image keeps at least 150 dp.
            if (maxWidth >= (150 * paths.size + 8 * (paths.size - 1)).dp) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                paths.forEachIndexed { i, path -> item(i, path, Modifier.weight(1f)) }
            } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                paths.forEachIndexed { i, path -> item(i, path, Modifier.widthIn(max = 320.dp)) }
            }
        }
    } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        paths.forEachIndexed { i, path -> item(i, path, if (captioned) Modifier.widthIn(max = 320.dp) else Modifier) }
    }
    open?.let { MediaViewer(paths, it) { open = null } }
}

/**
 * A sent message's text with each "[image #n]" as a chip with that image's thumbnail, like the web (Chat.tsx
 * withRefChips) and Conductor; a tap opens the image full screen among the message's media. `refs`: number → path.
 */
@Composable
fun RefText(body: String, refs: Map<Int, String>, paths: List<String>, color: Color) {
    var open by remember { mutableStateOf<Int?>(null) }
    val parts = remember(body) { Attachments.refParts(body) }
    val text = buildAnnotatedString {
        parts.forEach { (t, n) -> if (n != null && refs[n] != null) appendInlineContent("ref$n", t) else append(t) }
    }
    val inline = refs.mapNotNull { (n, path) ->
        val i = paths.indexOf(path).takeIf { it >= 0 } ?: return@mapNotNull null
        // The chip's room in the line: thumbnail, "image #n" and the padding.
        "ref$n" to InlineTextContent(Placeholder((66 + 7 * n.toString().length).sp, 20.sp, PlaceholderVerticalAlign.Center)) { RefChip(path, n) { open = i } }
    }.toMap()
    Text(text, color = color, inlineContent = inline)
    open?.let { MediaViewer(paths, it) { open = null } }
}

@Composable
private fun RefChip(path: String, n: Int, onClick: () -> Unit) {
    val p = LocalPalette.current
    val loader = LocalMedia.current
    val img by produceState<ImageBitmap?>(null, path) { value = loader.image(path, 1024) }
    Row(
        // The card colour with a hairline, so the chip stands out from the bubble.
        Modifier.fillMaxSize().padding(horizontal = 1.dp).clip(RoundedCornerShape(6.dp)).background(p.surface)
            .border(1.dp, p.inkFaint.copy(alpha = 0.35f), RoundedCornerShape(6.dp)).clickable(onClick = onClick).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(width = 16.dp, height = 12.dp).clip(RoundedCornerShape(2.dp)).background(p.line)) {
            img?.let { Image(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        }
        Text(tr("image #{n}", "n" to n), color = p.ink, fontSize = 11.sp, maxLines = 1, modifier = Modifier.padding(start = 4.dp))
    }
}

@Composable
private fun MediaThumb(path: String, size: Modifier = Modifier.widthIn(max = 320.dp), onClick: () -> Unit) {
    val p = LocalPalette.current
    val loader = LocalMedia.current
    val shape = RoundedCornerShape(10.dp)
    if (Media.isVideo(path)) {
        Row(
            size.clip(shape).background(p.surfaceStrong).clickable(onClick = onClick).padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.PlayArrow, null, tint = p.ink)
            Text(path.substringAfterLast('/'), color = p.ink, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = 8.dp))
        }
        return
    }
    var tried by remember(path) { mutableStateOf(false) }
    val img by produceState<ImageBitmap?>(null, path) { value = loader.image(path, 1024); tried = true }
    Box(size.heightIn(min = 80.dp, max = 360.dp).clip(shape).background(p.surfaceStrong).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        val b = img
        // While it loads, the picture's place shimmers; one that did not load shows its name.
        if (b == null && !tried) Skeleton(height = 160.dp, radius = 0.dp)
        else if (b == null) Text(path.substringAfterLast('/'), color = p.inkMuted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(12.dp))
        else Image(b, path.substringAfterLast('/'), contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth())
    }
}

/** Full screen: swipe between the media, pinch or double-tap to zoom, X to close (like the iPhone's MediaViewer). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MediaViewer(paths: List<String>, start: Int, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val pager = rememberPagerState(initialPage = start) { paths.size }
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            HorizontalPager(pager, Modifier.fillMaxSize()) { i ->
                val path = paths[i]
                if (Media.isVideo(path)) VideoPage(path) else ZoomImage(path)
            }
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(Icons.Filled.Close, tr("Close"), tint = Color.White) }
                if (paths.size > 1) Text("${pager.currentPage + 1} / ${paths.size}", color = Color.White)
            }
        }
    }
}

@Composable
private fun ZoomImage(path: String) {
    val loader = LocalMedia.current
    var tried by remember(path) { mutableStateOf(false) }
    val img by produceState<ImageBitmap?>(null, path) { value = loader.image(path); tried = true }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    Box(
        Modifier.fillMaxSize()
            .pointerInput(path) { detectTapGestures(onDoubleTap = { if (scale > 1f) { scale = 1f; offset = Offset.Zero } else scale = 2.5f }) }
            .pointerInput(path) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, 6f)
                    offset = if (scale == 1f) Offset.Zero else offset + pan
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val b = img
        if (b == null && !tried) ShimmerMark(size = 28.dp)
        else if (b == null) Text(path.substringAfterLast('/'), color = Color.White)
        else Image(b, null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize().graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y))
    }
}

@Composable
private fun VideoPage(path: String) {
    val loader = LocalMedia.current
    var tried by remember(path) { mutableStateOf(false) }
    val file by produceState<File?>(null, path) { value = loader.file("path", path); tried = true }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val f = file
        if (f == null && !tried) ShimmerMark(size = 28.dp)
        else if (f == null) Text(path.substringAfterLast('/'), color = Color.White)
        else AndroidView(
            factory = { c -> VideoView(c).apply { setMediaController(MediaController(c).also { it.setAnchorView(this) }); setVideoPath(f.path); start() } },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** A voice message's recording: play / pause, read from the Taskdesk on the first tap. */
@Composable
fun VoicePlay(id: String, seconds: Double?) {
    val p = LocalPalette.current
    val loader = LocalMedia.current
    val scope = rememberCoroutineScope()
    var player by remember { mutableStateOf<MediaPlayer?>(null) }
    var playing by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    DisposableEffect(id) { onDispose { player?.release() } }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable {
        val mp = player
        when {
            mp != null && playing -> { mp.pause(); playing = false }
            mp != null -> { mp.start(); playing = true }
            !loading -> {
                loading = true
                scope.launch {
                    val f = loader.file("voice", id)
                    loading = false
                    if (f != null) player = MediaPlayer().apply {
                        setDataSource(f.path); prepare(); setOnCompletionListener { playing = false; seekTo(0) }; start()
                    }.also { playing = true }
                }
            }
        }
    }.padding(vertical = 2.dp)) {
        if (loading) ShimmerMark(size = 18.dp)
        else Icon(if (playing) Glyphs.Pause else Icons.Filled.PlayArrow, if (playing) tr("Pause") else tr("Play"), tint = p.ink, modifier = Modifier.size(IconSize.row))
        Text(
            seconds?.let { tr("Voice message · {time}", "time" to "%d:%02d".format(it.toInt() / 60, it.toInt() % 60)) } ?: tr("Voice message"),
            style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.padding(start = 6.dp),
        )
    }
}

