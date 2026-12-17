package dev.taskdesk.mobile.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.AccountBox
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Done
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.StepSub
import dev.taskdesk.mobile.ToolGroups
import dev.taskdesk.mobile.ToolInputJson
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The icon of each name the server gives (web/toolitem.ts ToolIcon); material-icons-core only. */
fun toolIcon(icon: String?): ImageVector = when (icon) {
    "terminal" -> Icons.Filled.PlayArrow
    "file" -> Icons.Filled.Menu
    "pencil" -> Icons.Filled.Edit
    "search" -> Icons.Filled.Search
    "globe" -> Icons.Filled.Place
    "cursor" -> Icons.Filled.Done
    "monitor" -> Icons.Filled.AccountBox
    "robot" -> Icons.Filled.Person
    "sparkle" -> Icons.Filled.Star
    "list" -> Icons.AutoMirrored.Filled.List
    "plug" -> Icons.Filled.Share
    else -> Icons.Filled.Build
}

/** Lines added and removed by an edit (or a group of steps), shown in developer view only. */
@Composable
private fun DiffStat(added: Int, removed: Int) {
    if (added > 0) Text("+$added", style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.live)
    if (removed > 0) Text("−$removed", style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.danger)
}

/** A subagent's progress after its step's label; its time goes on each second while it runs. */
@Composable
private fun SubMeta(sub: StepSub) {
    var now by remember { mutableStateOf(System.currentTimeMillis().toDouble()) }
    if (sub.status == "running") LaunchedEffect(sub) {
        while (true) {
            delay(1000)
            now = System.currentTimeMillis().toDouble()
        }
    }
    val text = StepSub.meta(sub, now) { k, v -> tr(k, *v.toList().toTypedArray()) }
    if (text.isNotEmpty()) Text(text, style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.inkFaint, maxLines = 1, softWrap = false)
}

/** One step: closed, its icon and label; tap to see its arguments, command and output. */
@Composable
fun ToolStepRow(e: ChatEvent, live: Boolean = false, developer: Boolean = false, onCopyInput: (suspend (ChatEvent) -> String)? = null) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val failed = ToolGroups.failed(e)
    val running = live && ToolGroups.running(e)
    // The server's label (web/stepnote.ts, "You ran: …"); an older server's command by who ran it and its label.
    val text = if (e.kind == "command" && e.labelKey == null) (if (e.where == "mac") tr("On the computer") else tr("You ran")) + ": " + ToolGroups.label(e) else ToolGroups.label(e)
    // An orchestrator note without a reason or text has nothing to open.
    val opens = e.kind != "orchestrator" || !e.reason.isNullOrBlank() || !e.text.isNullOrBlank()
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth().then(if (opens) Modifier.clickable { open = !open } else Modifier), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(if (e.kind == "orchestrator") Glyphs.Repeat else toolIcon(if (e.kind == "command") "terminal" else e.icon), contentDescription = null, tint = if (failed) p.danger else p.inkFaint, modifier = Modifier.size(14.dp))
            Text(text, style = MaterialTheme.typography.bodyLarge, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (running) Dot(DotTone.ok, PartSize.sm, label = tr("Running"))
            if (developer) DiffStat(e.added ?: 0, e.removed ?: 0)
            e.sub?.let { SubMeta(it) }
            if (failed) Dot(DotTone.bad, PartSize.sm, label = tr("A step failed"))
        }
        if (open && e.kind == "orchestrator") OrchestratorDetail(e, Modifier.padding(start = 20.dp))
        else if (open) StepDetail(e, running, Modifier.padding(start = 20.dp), onCopyInput = onCopyInput)
    }
}

/** A compaction of the session (web Chat.tsx CompactRow, iOS CompactRow): one muted line with its name and sizes
 *  (web/stepnote.ts, set by the server); a tap shows the summary the agent keeps from now on (a first version of the
 *  row has none yet: then it does not open). */
@Composable
fun CompactRow(e: ChatEvent) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val summary = e.summary?.trim().orEmpty()
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.then(if (summary.isNotEmpty()) Modifier.clickable(onClickLabel = tr("Show the summary the agent keeps")) { open = !open } else Modifier), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Glyphs.Compact, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(14.dp))
            Text(ToolGroups.label(e).ifEmpty { tr("Auto-compacted") }, style = MaterialTheme.typography.bodyLarge, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            ToolGroups.sizeText(e)?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = p.inkFaint, maxLines = 1) }
            if (summary.isNotEmpty()) Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f))
        }
        if (open && summary.isNotEmpty()) Box(Modifier.padding(start = 20.dp).fillMaxWidth().background(p.bubble, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) { Markdown(summary) }
    }
}

/** An opened orchestrator note: why it acted, and what it wrote to the agent. */
@Composable
private fun OrchestratorDetail(e: ChatEvent, modifier: Modifier) {
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth().background(p.bubble, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        e.reason?.trim()?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = p.inkMuted) }
        e.text?.trim()?.takeIf { it.isNotEmpty() }?.let { Markdown(it) }
    }
}

/** An opened step: `key  value` lines, the command in a shell block, then the output; Copy gives the input as JSON. */
@Composable
private fun StepDetail(e: ChatEvent, running: Boolean, modifier: Modifier, onCopyInput: (suspend (ChatEvent) -> String)? = null) {
    val p = LocalPalette.current
    if (e.act == "think") {
        // The agent's thinking: its text as written, no arguments (web/toolitem.ts THINKING_TOOL).
        SelectionContainer(modifier) {
            Row(Modifier.height(IntrinsicSize.Min)) {
                Box(Modifier.width(2.dp).fillMaxHeight().background(p.line))
                Text(e.result?.takeIf { it.isNotEmpty() } ?: tr("(no output)"), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, modifier = Modifier.padding(start = 8.dp))
            }
        }
        return
    }
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1200); copied = false } }
    val block = Modifier.fillMaxWidth().background(p.surfaceStrong.copy(alpha = 0.6f), RoundedCornerShape(6.dp)).padding(8.dp)
    SelectionContainer(modifier) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (e.kind == "tool") {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(e.name.orEmpty(), style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    TextButton(
                        onClick = {
                            if (!e.args.isNullOrBlank()) {
                                clip.setText(AnnotatedString(e.args))
                                copied = true
                            } else {
                                scope.launch {
                                    val json = onCopyInput?.invoke(e) ?: ToolInputJson.fallback(e)
                                    clip.setText(AnnotatedString(json))
                                    copied = true
                                }
                            }
                        },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                        modifier = Modifier.semantics { contentDescription = if (copied) tr("Copied") else tr("Copy the input as JSON") },
                    ) {
                        Text(if (copied) tr("Copied") else tr("Copy"), style = MaterialTheme.typography.labelSmall, color = if (copied) p.live else p.inkFaint)
                    }
                }
            }
            for (row in e.kv.orEmpty()) Row(Modifier.padding(start = (12 * (row.d ?: 0)).dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(row.k, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.widthIn(max = 110.dp))
                Text(ToolGroups.rowText(row), style = MaterialTheme.typography.labelSmall, color = p.inkMuted, maxLines = 6, overflow = TextOverflow.Ellipsis)
            }
            val cmd = if (e.kind == "command") e.command else e.cmd
            if (!cmd.isNullOrEmpty()) Text("$ $cmd", style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = p.ink, modifier = block)
            val summary = e.sub?.summary
            if (!summary.isNullOrEmpty()) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(tr("Subagent result"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                Text(summary, style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
            }
            val output = if (e.kind == "command") e.output else e.result
            if (running && output.isNullOrEmpty() && summary.isNullOrEmpty()) {
                ShimmerText(tr("Running…"), style = MaterialTheme.typography.labelSmall)
            } else {
                Text(output?.takeIf { it.isNotEmpty() } ?: tr("(no output)"), style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = p.inkMuted, maxLines = 30, overflow = TextOverflow.Ellipsis, modifier = block)
            }
        }
    }
}

/** Tool calls in a row as one quiet line; tap to see each step. One step shows as that step. While the agent works on
 *  the last step, the line shows that step's label with a calm live dot. */
@Composable
fun ToolGroup(tools: List<ChatEvent>, live: Boolean = false, developer: Boolean = false, onCopyInput: (suspend (ChatEvent) -> String)? = null) {
    if (tools.size == 1) return ToolStepRow(tools[0], live, developer, onCopyInput)
    val p = LocalPalette.current
    var open by rememberSaveable(tools.first().id) { mutableStateOf(false) }
    val added = tools.sumOf { it.added ?: 0 }
    val removed = tools.sumOf { it.removed ?: 0 }
    val last = tools.last()
    val working = live && ToolGroups.running(last)
    val lang = I18n.lang
    val title = if (working) ToolGroups.label(last) else remember(tools, lang) { ToolGroups.text(tools.map(ToolGroups::step), lang, ToolGroups.appTr) }
    val chevron by androidx.compose.animation.core.animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable { open = !open }.semantics { contentDescription = title },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(14.dp).rotate(chevron))
            Text(title, style = MaterialTheme.typography.bodyLarge, color = if (working) p.inkMuted else p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (working) Dot(DotTone.ok, PartSize.sm, label = tr("Running"))
            if (developer) DiffStat(added, removed)
            if (tools.any(ToolGroups::failed)) Dot(DotTone.bad, PartSize.sm, label = tr("A step failed"))
        }
        if (open) Column(Modifier.padding(start = 20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            tools.forEachIndexed { i, t -> ToolStepRow(t, live && i == tools.lastIndex, developer, onCopyInput) }
        }
    }
}

/** A finished turn's line in the chat (TurnFold.kt): "Worked for 2m 3s" at body size, muted, like a step group; a tap
 *  shows what it holds (steps and texts) right below it. */
@Composable
fun TurnFoldLine(label: String, open: Boolean, loading: Boolean = false, onToggle: () -> Unit, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    val chevron by androidx.compose.animation.core.animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onToggle).semantics { contentDescription = label },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(14.dp).rotate(chevron))
            Text(label, style = MaterialTheme.typography.bodyLarge, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (open) Column(Modifier.padding(start = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (loading) ShimmerText(tr("Loading…"), style = MaterialTheme.typography.labelSmall)
            else content()
        }
    }
}
