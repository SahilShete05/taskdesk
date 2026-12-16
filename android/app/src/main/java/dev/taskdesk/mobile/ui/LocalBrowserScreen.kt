package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import dev.taskdesk.mobile.api.DevServer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.taskdesk.mobile.Demo
import dev.taskdesk.mobile.BrowserDraft
import dev.taskdesk.mobile.previewAddress
import dev.taskdesk.mobile.Previews
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.TaskItem

/**
 * The chat's Previews button: one page opens at once, several show a list (newest first; the newest 8, then Show more
 * adds 8 at a time) to pick from. `fresh`: the agent just opened a page that is not shown yet (tinted, like the
 * iPhone's). Below the pages the task's dev servers (web/PreviewList.tsx, server/devservers.ts): each with its state,
 * Start, or Restart and Stop; a running one opens in the preview like a page (`onOpenServer`). They load when the
 * button shows and again every 5 s while the list is open; with any, one page shows the list too.
 */
@Composable
fun PreviewsButton(
    previews: List<TaskItem.PreviewRef>,
    fresh: Boolean = false,
    api: Api? = null,
    taskId: String? = null,
    onOpenServer: (TaskItem.PreviewRef) -> Unit = {},
    onOpen: (TaskItem.PreviewRef) -> Unit,
) {
    if (previews.isEmpty()) return
    val p = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    var shown by remember(taskId) { mutableStateOf(PREVIEWS_STEP) }
    var servers by remember(taskId) { mutableStateOf<List<DevServer>>(emptyList()) }
    var busy by remember(taskId) { mutableStateOf<Map<String, String>>(emptyMap()) }
    var failed by remember(taskId) { mutableStateOf<Map<String, String>>(emptyMap()) }
    val scope = rememberCoroutineScope()
    suspend fun load() {
        if (api == null || taskId == null) return
        val list = try { api.devServers(taskId) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; return }
        servers = list.servers.filter { it.configured || it.running }
    }
    LaunchedEffect(taskId) { load() }
    LaunchedEffect(taskId, menu) {
        while (menu) {
            load()
            delay(5_000)
        }
    }
    fun run(s: DevServer, action: String) {
        if (api == null || taskId == null || busy.containsKey(s.name)) return
        busy = busy + (s.name to action)
        failed = failed - s.name
        scope.launch {
            try {
                val r = api.devServer(taskId, s.name, action)
                if (action != "stop") {
                    if (!r.ok) failed = failed + (s.name to (r.error ?: tr("The server did not start.")))
                    else r.url?.let { u -> menu = false; onOpenServer(TaskItem.PreviewRef(u, s.name, System.currentTimeMillis().toDouble())) }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                failed = failed + (s.name to (e.message ?: tr("The server did not start.")))
            }
            busy = busy - s.name
            load()
        }
    }
    Box {
        IconButton(onClick = { if (previews.size == 1 && servers.isEmpty()) onOpen(previews[0]) else menu = true }) {
            Box {
                Icon(Glyphs.Preview, if (previews.size == 1) tr("Open the local browser") else tr("Local browser ({n})", "n" to previews.size), tint = if (fresh) p.info else androidx.compose.ui.graphics.Color.Unspecified)
                // A dot while the agent's newest page was not opened on this phone (#1413).
                if (fresh) Box(
                    Modifier.align(Alignment.TopEnd).offset(x = 3.dp, y = (-3).dp).size(9.dp)
                        .background(p.bg, androidx.compose.foundation.shape.CircleShape).padding(1.5.dp)
                        .background(p.info, androidx.compose.foundation.shape.CircleShape),
                )
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            Text(tr("Local browser"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            val now = System.currentTimeMillis().toDouble()
            previews.take(shown).forEach { pv ->
                DropdownMenuItem(
                    leadingIcon = { Icon(Glyphs.Preview, null, tint = p.inkMuted) },
                    text = {
                        Column {
                            Text(Previews.nameOf(pv.url, pv.label), color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOf(Previews.whereOf(pv.url), shownAgo(pv.at, now)).filter { it.isNotBlank() }.joinToString(" · "),
                                style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    },
                    onClick = { menu = false; onOpen(pv) },
                )
            }
            if (previews.size > shown) DropdownMenuItem(
                text = { Text(tr("Show more"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted) },
                onClick = { shown += PREVIEWS_STEP },
            )
            if (servers.isNotEmpty()) {
                HorizontalDivider(Modifier.padding(vertical = 4.dp))
                Text(tr("Dev servers"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
                servers.forEach { s ->
                    val doing = busy[s.name]
                    DropdownMenuItem(
                        leadingIcon = {
                            Box(
                                Modifier.size(8.dp).background(if (s.running) p.live else p.inkFaint, androidx.compose.foundation.shape.CircleShape)
                                    .semantics { contentDescription = if (s.running) tr("Running") else tr("Stopped") },
                            )
                        },
                        text = {
                            Column {
                                Text(s.name, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    if (s.running) s.port?.let { ":$it" } ?: s.url.orEmpty() else tr("Stopped"),
                                    style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                                failed[s.name]?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.danger, maxLines = 3, overflow = TextOverflow.Ellipsis) }
                            }
                        },
                        trailingIcon = {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                when {
                                    doing != null -> ShimmerMark(Modifier.padding(horizontal = 12.dp), size = 18.dp)
                                    s.running -> {
                                        TextButton(onClick = { run(s, "restart") }) { Text(tr("Restart")) }
                                        TextButton(onClick = { run(s, "stop") }) { Text(tr("Stop")) }
                                    }
                                    else -> TextButton(onClick = { run(s, "start") }, enabled = s.configured) { Text(tr("Start")) }
                                }
                            }
                        },
                        onClick = {
                            val u = s.url
                            if (s.running && u != null) { menu = false; onOpenServer(TaskItem.PreviewRef(u, s.name, now)) }
                        },
                    )
                }
            }
        }
    }
}

/** Pages shown at first and added by each Show more. */
private const val PREVIEWS_STEP = 8

/** Previews.ago in the app's language ("now", "5 min", "2 h", "3 d"; Previews.ago stays English for its tests). */
private fun shownAgo(at: Double, now: Double): String {
    val m = Math.round((now - at) / 60_000.0)
    if (m < 1) return tr("now")
    if (m < 60) return tr("{n} min", "n" to m)
    val h = Math.round(m / 60.0)
    return if (h < 24) tr("{n} h", "n" to h) else tr("{n} d", "n" to Math.round(h / 24.0))
}

/**
 * Pinned at the bottom of the chat, right above the reply box, while the agent's newest page has not been opened on
 * this phone (#1413): it stays until it is opened, also when the person comes to the chat later (a notification, the
 * list, after the background). Open preview shows it full screen (beside the chat where the window has room).
 */
@Composable
fun PreviewPending(preview: TaskItem.PreviewRef, modifier: Modifier = Modifier, open: () -> Unit) {
    val p = LocalPalette.current
    Row(
        modifier.fillMaxWidth().clip(androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).background(p.info.copy(alpha = 0.12f))
            .clickable(onClickLabel = tr("Open local browser"), onClick = open).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Glyphs.Preview, null, tint = p.info, modifier = Modifier.padding(end = 10.dp))
        Column(Modifier.weight(1f)) {
            Text(tr("New in the local browser"), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
            Text(Previews.nameOf(preview.url, preview.label), color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
        androidx.compose.material3.Button(onClick = open) { Text(tr("Open local browser")) }
    }
}

/**
 * One page of the preview (web/Artifact.tsx on the desktop), full screen or beside the chat (`beside`: a foldable
 * open, a tablet; MainActivity): a task's file through the app's own connection (`fileResponse`: Tailscale or the
 * Taskdesk network alike), a share link on its own origin through the same connection (`shareResponse`), a tailnet
 * page or claude.ai in the WebView as it is; a page on the person's computer (localhost) only says so. On the
 * Taskdesk network (NetLinks.kt) a page of the server on another port is shared first (`Api.sharePort`), and any other
 * page of the server says that the desktop app opens it. Back goes back in the page first.
 */
@SuppressLint("SetJavaScriptEnabled")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PreviewScreen(preview: TaskItem.PreviewRef, api: Api?, demo: Boolean, beside: Boolean = false, taskId: String? = null, onClose: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val net = api?.netCtx ?: dev.taskdesk.mobile.NetLinks.NO_CTX
    val kind = Previews.kindOf(preview.url, net)
    // The demo has no server: its task files are pages of the app itself.
    val demoHtml = if (demo && kind == Previews.Kind.TASK_FILE) Demo.previewHtml(preview.url) else null
    // A page on another port of the server (Taskdesk network): no address until the server shared it with the phone.
    var startState by remember(preview.url) { mutableStateOf(if (demoHtml != null) Demo.PREVIEW_BASE + preview.url else Previews.resolve(preview.url, net)) }
    var portError by remember(preview.url) { mutableStateOf<String?>(null) }
    androidx.compose.runtime.LaunchedEffect(preview.url) {
        val port = dev.taskdesk.mobile.NetLinks.routeLink(preview.url, net) as? dev.taskdesk.mobile.NetLinks.Link.Port ?: return@LaunchedEffect
        if (api == null) { portError = tr("not connected"); return@LaunchedEffect }
        try {
            startState = Previews.shareOrigin(api.sharePort(port.port)) + port.path
        } catch (e: Exception) {
            portError = e.message ?: e.javaClass.simpleName
        }
    }
    val start = startState
    var title by remember(preview.url) { mutableStateOf("") }
    var current by remember(preview.url) { mutableStateOf(start) }
    var canBack by remember { mutableStateOf(false) }
    var canForward by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }

    var address by remember(preview.url) { mutableStateOf<String?>(null) }
    var marking by remember(preview.url) { mutableStateOf<Mark?>(null) }
    var draft by remember(preview.url) { mutableStateOf<BrowserDraft?>(null) }
    val scope = rememberCoroutineScope()
    val web = remember(preview.url, start) {
        if (start == null) null else WebView(ctx).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.loadWithOverviewMode = true
            settings.useWideViewPort = true
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            webChromeClient = object : WebChromeClient() {
                override fun onReceivedTitle(view: WebView, t: String?) { title = t.orEmpty() }
            }
            webViewClient = object : WebViewClient() {
                // http(s) stays in the preview; mail, phone and app links go to the app that handles them.
                override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest): Boolean {
                    val scheme = r.url.scheme?.lowercase()
                    if (scheme == "http" || scheme == "https") return false
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, r.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    return true
                }
                // A task's files and shared pages: answered here through the app's connection, never from the network.
                override fun shouldInterceptRequest(view: WebView, r: WebResourceRequest): WebResourceResponse? {
                    val address = r.url.toString()
                    if (r.url.host?.lowercase()?.endsWith(Previews.SHARE_SUFFIX) == true) {
                        val res = shareResponse(api, address, r.method ?: "GET", r.requestHeaders.orEmpty(), r.isForMainFrame)
                        if (r.isForMainFrame && res.responseHeaders?.containsKey(OWN_ERROR) == true) view.post { failed = res.reasonPhrase; loading = false }
                        return res
                    }
                    if (!address.startsWith(Previews.ORIGIN + "/")) return null
                    val res = fileResponse(api, address, r.requestHeaders.orEmpty(), r.isForMainFrame)
                    if (r.isForMainFrame && res.statusCode >= 500) view.post { failed = res.reasonPhrase; loading = false }
                    return res
                }
                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { loading = true; failed = null }
                override fun onPageFinished(view: WebView, url: String?) { loading = false }
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    current = url ?: current
                    canBack = view.canGoBack()
                    canForward = view.canGoForward()
                }
                override fun onReceivedError(view: WebView, r: WebResourceRequest, error: WebResourceError) {
                    if (r.isForMainFrame) { failed = error.description?.toString().orEmpty().ifBlank { "error ${error.errorCode}" }; loading = false }
                }
            }
            if (demoHtml != null) loadDataWithBaseURL(start, demoHtml, "text/html", "utf-8", null) else loadUrl(start)
        }
    }
    DisposableEffect(web) { onDispose { web?.apply { stopLoading(); destroy() } } }
    BackHandler { if (web?.canGoBack() == true) web.goBack() else onClose() }

    // What "Open in browser" and Share give: the page shown now (the agent's page for one on the computer).
    // A task's file has no address outside the app: Share gives its path, Open in browser is not offered.
    // A shared page (and any page of the server on the Taskdesk network) has none a browser could reach: neither is
    // offered, only Copy link with its `taskdesk://netshare/<id>` link, which opens it in the phone and desktop apps.
    val shareUrl = if (kind == Previews.Kind.TASK_FILE) preview.url else (current?.takeUnless { demoHtml != null } ?: start ?: preview.url)
    val shownShare = (current ?: start)?.let { Previews.shareIdOf(it) }
    val appOnly = shownShare != null || kind == Previews.Kind.SHARE || kind == Previews.Kind.PORT || kind == Previews.Kind.SERVER
    val heading = title.takeIf { it.isNotBlank() && it != current && !it.startsWith("http") } ?: Previews.nameOf(preview.url, preview.label)

    if (taskId != null && api != null) draft?.let { BrowserComment(it, api, taskId, { draft = null }) }
    address?.let { input ->
        val destination = previewAddress(input)?.let { Previews.resolve(it, net) }
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { address = null },
            title = { Text(tr("Address")) },
            text = { androidx.compose.material3.OutlinedTextField(input, { address = it }, singleLine = true, placeholder = { Text(tr("Search Google or type an address")) }) },
            confirmButton = { TextButton(enabled = destination != null, onClick = {
                if (destination != null) web?.loadUrl(destination)
                address = null
            }) { Text(tr("Go")) } },
            dismissButton = { TextButton(onClick = { address = null }) { Text(tr("Cancel")) } },
        )
    }

    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.Filled.Close, if (beside) tr("Close the local browser") else tr("Close")) } },
                title = {
                    Column(Modifier.clickable(enabled = web != null && !demo) { address = current?.takeIf { !appOnly && kind == Previews.Kind.WEB }.orEmpty() }) {
                        Text(heading, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                        // The agent's page names its file (a task's file) or host; a page the person went on to, its host.
                        Text(Previews.whereOf(if (start != null && current != null && Previews.away(current, start)) current!! else preview.url), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                    }
                },
                actions = {
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, tr("More")) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            if (web != null && !demo) DropdownMenuItem(text = { Text(tr("Search Google or type an address")) }, onClick = {
                                menu = false
                                address = current?.takeIf { !appOnly && kind == Previews.Kind.WEB }.orEmpty()
                            })
                            if (taskId != null && api != null && !demo) {
                                if (web != null && failed == null) {
                                    DropdownMenuItem(text = { Text(tr("Pick an element")) }, onClick = { menu = false; marking = Mark.Pick })
                                    DropdownMenuItem(text = { Text(tr("Screenshot of an area")) }, onClick = { menu = false; marking = Mark.Area })
                                }
                                DropdownMenuItem(text = { Text(tr("Ask the agent to start it")) }, onClick = {
                                    menu = false
                                    draft = BrowserDraft(preview.url, prompt = tr("Please start or fix this preview and open it again.") + " " + preview.url)
                                })
                            }
                            if (demoHtml == null && kind == Previews.Kind.WEB && !appOnly) {
                                DropdownMenuItem(text = { Text(tr("Open in browser")) }, onClick = {
                                    menu = false
                                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(shareUrl))) }
                                })
                            }
                            if (!appOnly) DropdownMenuItem(text = { Text(tr("Share")) }, onClick = {
                                menu = false
                                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, shareUrl).putExtra(Intent.EXTRA_SUBJECT, heading)
                                runCatching { ctx.startActivity(Intent.createChooser(send, null)) }
                            })
                            val linkId = shownShare ?: (dev.taskdesk.mobile.NetLinks.routeLink(preview.url, net) as? dev.taskdesk.mobile.NetLinks.Link.Share)?.id
                            if (linkId != null) DropdownMenuItem(text = { Text(tr("Copy link")) }, onClick = {
                                menu = false
                                val page = current?.let { c -> runCatching { java.net.URI(c) }.getOrNull()?.takeIf { Previews.shareIdOf(c) == linkId }?.let { u -> u.rawPath.orEmpty() + (u.rawQuery?.let { q -> "?$q" } ?: "") } } ?: "/"
                                val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                cm.setPrimaryClip(android.content.ClipData.newPlainText(heading, dev.taskdesk.mobile.NetLinks.shareLink(linkId, page)))
                                android.widget.Toast.makeText(ctx, tr("Link copied. It opens in the Taskdesk apps."), android.widget.Toast.LENGTH_SHORT).show()
                            })
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
        bottomBar = {
            if (web != null) Column(Modifier.navigationBarsPadding()) {
                HorizontalDivider(color = p.line)
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                    IconButton(onClick = { web.goBack() }, enabled = canBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
                    IconButton(onClick = { web.goForward() }, enabled = canForward) { Icon(Icons.AutoMirrored.Filled.ArrowForward, tr("Forward")) }
                    IconButton(onClick = { failed = null; web.reload() }) { Icon(Icons.Filled.Refresh, tr("Reload")) }
                    // Back to the page the agent opened, once the person went elsewhere.
                    IconButton(
                        onClick = { if (demoHtml != null) web.loadDataWithBaseURL(start, demoHtml, "text/html", "utf-8", null) else start?.let(web::loadUrl) },
                        enabled = start != null && Previews.away(current, start),
                    ) { Icon(Icons.Filled.Home, tr("Back to the page the agent opened")) }
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            if (web == null) {
                Note(
                    when {
                        kind == Previews.Kind.ON_COMPUTER -> tr(Previews.ON_COMPUTER)
                        kind == Previews.Kind.SERVER -> tr(dev.taskdesk.mobile.NetLinks.SERVER_NOTE)
                        kind == Previews.Kind.PORT && portError != null -> tr("This page could not be shared with your phone ({why}).", "why" to portError!!)
                        kind == Previews.Kind.PORT -> tr("Sharing this page with your phone…")
                        else -> tr("This page can't be shown here.")
                    },
                    preview.url,
                    waiting = kind == Previews.Kind.PORT && portError == null,
                )
            } else {
                AndroidView(factory = { web }, modifier = Modifier.fillMaxSize())
                marking?.let { mode ->
                    MarkOverlay(mode, { marking = null }) { a, b ->
                        marking = null
                        capturePreview(web, mode, a, b, scope) { result ->
                            if (result != null) draft = result
                            else android.widget.Toast.makeText(ctx, tr("Nothing to pick there."), android.widget.Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                // WebView gives no real progress here: a thin shimmering bar while the page loads.
                if (loading) Skeleton(Modifier.align(Alignment.TopCenter), height = 3.dp, radius = 0.dp)
                failed?.let { why ->
                    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            if (kind == Previews.Kind.TASK_FILE) tr("This file did not load ({why}). Is your Taskdesk reachable?", "why" to why) else tr("This page did not load ({why}).", "why" to why),
                            color = p.ink, textAlign = TextAlign.Center,
                        )
                        TextButton(onClick = { failed = null; web.reload() }) { Text(tr("Reload")) }
                        if (taskId != null && api != null && !demo) {
                            TextButton(onClick = {
                                draft = BrowserDraft(preview.url, prompt = tr("Please start or fix this preview and open it again.") + " " + preview.url)
                            }) { Text(tr("Ask the agent to start it")) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The answer to one request of the page for a task's file: the server's answer through `api` (status, type, headers
 * like its sandbox CSP), a redirect as a page that goes on (a WebView takes no 3xx here), an error as a 502 page.
 */
private fun fileResponse(api: Api?, address: String, headers: Map<String, String>, mainFrame: Boolean): WebResourceResponse {
    fun page(code: Int, reason: String, html: String) =
        WebResourceResponse("text/html", "utf-8", code, reason, mapOf("Cache-Control" to "no-store"), html.byteInputStream()) // i18n-ignore
    val path = Previews.serverPath(address) ?: return page(404, "Not found", "")
    if (api == null) return page(502, "not connected", "")
    return try {
        api.localBrowserFile(path, Previews.forwarded(headers, mainFrame)).use { resp ->
            val body = resp.body?.bytes() ?: ByteArray(0)
            if (resp.code in 300..399) {
                val next = Previews.redirectPage(resp.header("Location").orEmpty(), address)
                return@use if (next != null) page(200, "OK", next) else page(502, "redirect out of the preview", "")
            }
            val type = resp.header("Content-Type") ?: "application/octet-stream" // i18n-ignore: a MIME type
            val charset = Regex("charset=\"?([^;\"]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)?.trim()
            // OkHttp has already unpacked a compressed body; the length is what the WebView gets.
            val skip = setOf("content-encoding", "content-length", "transfer-encoding", "connection")
            val out = resp.headers.names().filter { it.lowercase() !in skip }.associateWith { resp.headers.values(it).joinToString(", ") }
            WebResourceResponse(type.substringBefore(';').trim(), charset, resp.code, resp.message.ifBlank { "OK" }, out, body.inputStream())
        }
    } catch (e: Exception) {
        page(502, (e.message ?: e.javaClass.simpleName).ifBlank { "no connection" }, "")
    }
}

/** A header on the error pages the preview makes itself (not the shared page's own errors): the page then says it did not load. */
private const val OWN_ERROR = "X-Taskdesk-Preview-Error"

/**
 * The answer to one request of a shared page (`https://<id>.share.taskdesk.invalid/…`): the phone listener's
 * `/s/<id>/…` through `api` (only that share; Previews.sharePath refuses `.`/`..` segments), a redirect within the
 * share as a page that goes on (a WebView takes no 3xx here; `Location: /login` stays on the share's origin), the
 * WebView's cookies of that origin both ways (it does not read Set-Cookie from an intercepted answer itself), an error
 * as a page of our own. `shouldInterceptRequest` gives no request body: only GET and HEAD go out; a form that posts
 * gets a short page that says so.
 */
private fun shareResponse(api: Api?, address: String, method: String, headers: Map<String, String>, mainFrame: Boolean): WebResourceResponse {
    fun page(code: Int, reason: String, html: String) =
        WebResourceResponse("text/html", "utf-8", code, reason, mapOf("Cache-Control" to "no-store", OWN_ERROR to "1"), html.byteInputStream()) // i18n-ignore
    val path = Previews.sharePath(address) ?: return page(404, "Not found", "")
    if (api == null) return page(502, "not connected", "")
    val m = method.uppercase()
    if (m != "GET" && m != "HEAD") return page(405, "Not supported", "<p>" + tr("The local browser in the phone app can only load pages, not send forms.") + "</p>")
    val cookies = android.webkit.CookieManager.getInstance()
    val ask = LinkedHashMap(Previews.forwarded(headers, mainFrame))
    headers.entries.firstOrNull { it.key.equals("Accept-Language", ignoreCase = true) }?.let { ask["Accept-Language"] = it.value }
    cookies.getCookie(address)?.takeIf { it.isNotBlank() }?.let { ask["Cookie"] = it }
    return try {
        api.shareFile(path, m, ask).use { resp ->
            resp.headers("Set-Cookie").forEach { cookies.setCookie(address, it) }
            val body = resp.body?.bytes() ?: ByteArray(0)
            if (resp.code in 300..399 && resp.code != 304) {
                val next = Previews.redirectPage(resp.header("Location").orEmpty(), address)
                return@use if (next != null) WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store"), next.byteInputStream()) // i18n-ignore
                else page(502, "redirect out of the shared page", "")
            }
            val type = resp.header("Content-Type") ?: "application/octet-stream" // i18n-ignore: a MIME type
            val charset = Regex("charset=\"?([^;\"]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)?.trim()
            val skip = setOf("content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie")
            val out = resp.headers.names().filter { it.lowercase() !in skip }.associateWith { resp.headers.values(it).joinToString(", ") }
            WebResourceResponse(type.substringBefore(';').trim(), charset, resp.code, resp.message.ifBlank { "OK" }, out, body.inputStream())
        }
    } catch (e: Exception) {
        page(502, (e.message ?: e.javaClass.simpleName).ifBlank { "no connection" }, "")
    }
}

@Composable
private fun Note(text: String, url: String, waiting: Boolean = false) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Glyphs.Preview, null, tint = p.inkFaint, modifier = Modifier.padding(bottom = 12.dp))
        Text(text, color = p.ink, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.shimmer(waiting))
        Text(url, color = p.inkFaint, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 8.dp))
    }
}
