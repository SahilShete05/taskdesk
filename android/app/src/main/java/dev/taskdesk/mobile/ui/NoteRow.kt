package dev.taskdesk.mobile.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Share
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Notes
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.gen.Action
import dev.taskdesk.mobile.gen.ActionKey
import dev.taskdesk.mobile.gen.NoticeItem
import dev.taskdesk.mobile.tr

/** The icon of each name the server gives a note (web/noteitem.ts NoteIcon); core icons and Glyphs only. */
fun noteIcon(icon: String?, kind: String): ImageVector = when (icon ?: if (kind == "error") "danger" else if (kind == "user") "retry" else "info") {
    "retry" -> Glyphs.Repeat
    "warn", "danger" -> Glyphs.ErrorCircle
    "computer" -> Glyphs.Laptop
    "folder" -> Glyphs.Folder
    "rewind" -> Glyphs.Reply
    "lock" -> Glyphs.Shield
    "clock" -> Glyphs.Schedule
    "fork", "plug" -> Icons.Filled.Share
    else -> Icons.Filled.Info
}

fun noticeActionLabel(key: ActionKey): String? = when (key) {
    ActionKey.RETRY -> tr("Send again")
    ActionKey.SWITCH_ACCOUNT -> tr("Switch account")
    ActionKey.SIGN_IN -> tr("Sign in")
    ActionKey.MOVE -> tr("Move task")
    ActionKey.PRIORITIZE -> tr("Prioritize")
    ActionKey.UNKNOWN -> null
}

/** Taskdesk's own line in the chat (a status line, an error, a message Taskdesk sent in the person's place: its first
 *  line only): always strictly one line when folded; if shortened (e.g. a verbose error) or clipped by the viewport,
 *  a chevron lets the person expand the full text. */
@Composable
fun NoteRow(e: ChatEvent, canAct: Boolean = false, onAction: ((Action) -> Unit)? = null) {
    val p = LocalPalette.current
    var acted by rememberSaveable(e.id) { mutableStateOf(false) }
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val tone = Notes.tone(e)
    val raw = Notes.text(e)
    val fullText = if (e.kind == "user") raw.substringBefore('\n') else raw
    val foldedText = if (e.kind == "error" && e.labelKey == null) ErrorSummary.of(fullText).ifEmpty { fullText } else fullText.substringBefore('\n')
    val hasDetail = foldedText != fullText
    var overflows by remember(e.id, foldedText) { mutableStateOf(false) }
    val expandable = hasDetail || overflows || open
    val lineText = if (open && !hasDetail) fullText else foldedText
    val ink = when (tone) { "danger" -> p.danger; "warn" -> p.inkMuted; else -> p.inkFaint }
    val iconTint = when (tone) { "danger" -> p.danger; "warn" -> p.warn; else -> p.inkFaint }
    val action = (e.item as? NoticeItem)?.action
    val actionLabel = if (canAct && !acted && onAction != null && action != null) noticeActionLabel(action.key) else null
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            val mainMod = if (expandable) Modifier.weight(1f).clickable { open = !open } else Modifier.weight(1f)
            Row(mainMod, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(noteIcon(e.icon, e.kind), contentDescription = null, tint = iconTint, modifier = Modifier.size(16.dp))
                val textNode: @Composable () -> Unit = {
                    Text(
                        lineText,
                        style = MaterialTheme.typography.bodyLarge,
                        color = ink,
                        maxLines = if (open && !hasDetail) Int.MAX_VALUE else 1,
                        overflow = TextOverflow.Ellipsis,
                        onTextLayout = { if (!open) overflows = it.hasVisualOverflow },
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
                if (expandable) textNode() else SelectionContainer(Modifier.weight(1f, fill = false)) { textNode() }
                if (expandable) {
                    Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = ink, modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f))
                }
            }
            if (actionLabel != null && action != null && onAction != null) {
                OutlinedButton(
                    onClick = { acted = true; onAction(action) },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                ) {
                    Text(actionLabel, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        if (open && hasDetail) {
            SelectionContainer(
                Modifier
                    .fillMaxWidth()
                    .padding(start = 22.dp)
                    .background(if (tone == "danger") p.dangerSoft else p.surface, RoundedCornerShape(8.dp))
                    .border(1.dp, p.line, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            ) {
                Text(fullText, style = MaterialTheme.typography.bodySmall, color = if (tone == "danger") p.danger else p.inkMuted)
            }
        }
    }
}

private val AGENT_NOTE_REGEX = Regex("""^\[A note from the agent of the task "([^"]+)"[^\]]*]\n?""")

fun agentSenderTitle(text: String, fallback: String): String =
    AGENT_NOTE_REGEX.find(text)?.groupValues?.getOrNull(1)?.takeIf { it.isNotEmpty() } ?: fallback

private fun stripAgentPrefix(text: String): String =
    AGENT_NOTE_REGEX.replaceFirst(text, "").trim().ifEmpty { text }

/** Automation-sent message: folded bubble with "Automation" + job name, first line summary, tap opens full text, "Open schedule" action. */
@Composable
fun AutomationRow(e: ChatEvent, jobName: String? = null, onOpenSchedule: (() -> Unit)? = null) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val raw = e.text.orEmpty()
    val firstLine = AutomationSummary.of(raw)
    Column(
        Modifier
            .fillMaxWidth()
            .background(p.surface, RoundedCornerShape(12.dp))
            .border(1.dp, p.line, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .animateContentSize(),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(tr("Automation"), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
            if (!jobName.isNullOrBlank()) {
                Text(jobName, style = MaterialTheme.typography.labelMedium, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            }
            Spacer(Modifier.weight(1f))
            if (onOpenSchedule != null) {
                TextButton(onClick = onOpenSchedule, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                    Text(tr("Open schedule"), style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Row(Modifier.fillMaxWidth().clickable { open = !open }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(firstLine, style = MaterialTheme.typography.bodyLarge, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f))
        }
        if (open) {
            HorizontalDivider(color = p.line)
            Markdown(raw)
        }
    }
}

/** Agent-sent message: one folded line "Received a message from <task title>"; tap opens full text. */
@Composable
fun AgentSentRow(e: ChatEvent, taskTitle: String) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth().clickable { open = !open }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Icons.Filled.Person, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp))
            Text(
                tr("Received a message from {title}", "title" to taskTitle),
                style = MaterialTheme.typography.bodyLarge,
                color = p.inkFaint,
                maxLines = if (open) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f))
        }
        if (open) {
            Column(Modifier.padding(start = 22.dp)) {
                Markdown(stripAgentPrefix(e.text.orEmpty()))
            }
        }
    }
}

/** The one-line summary of an automation's message (shared/items/originsummary.ts, the same cases): the first line
 *  that is not blank; a prompt that opens with Taskdesk's bracketed header ("[Taskdesk Inbox: a round of 10
 *  conversations…] Work…") shows the header's words without the brackets; a standalone preamble line skips to the
 *  next non-blank line. */
object AutomationSummary {
    private val header = Regex("""^\[Taskdesk(?: [^:\]\n]{1,40})?:\s*([^\]\n]*)\]""")

    fun of(text: String): String {
        val lines = text.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        val first = lines.firstOrNull() ?: return ""
        val m = header.find(first) ?: return first
        if (m.value.length == first.length && lines.size > 1) return lines[1]
        val rawInner = m.groupValues[1].trim()
        val dot = rawInner.indexOf(". ")
        val inner = if (dot > 0) rawInner.substring(0, dot + 1) else rawInner
        if (inner.isEmpty()) return first
        return inner.substring(0, 1).uppercase() + inner.substring(1)
    }
}

/** Short one-line summary for a freeform error row when folded; expanding reveals the full error text.
 *  Matches shared/items/originsummary.ts errorSummary and runs errorCases in originsummary.cases.json. */
object ErrorSummary {
    private val hasUrl = Regex("""https?://""", RegexOption.IGNORE_CASE)
    private val urlCut = Regex("""(?: (?:for|to|from|at|on|in|fetching|loading|reaching|calling|opening|getting|posting))?\s+https?://\S.*$""", RegexOption.IGNORE_CASE)
    private val jsonCut = Regex("""\s+[\{\[].*$""")
    private val dashCut = Regex("""\s+[—–]\s+.*$""")
    private val parenCut = Regex("""\s+\([^)]{20,}.*$""")
    private val colonCut = Regex(""":\s+.{25,}$""")
    private val trailPunct = Regex("""[:;,—–-]+\s*$""")

    fun of(text: String): String {
        val first = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return ""
        var s = first
        fun apply(re: Regex) {
            val next = s.replace(re, "").replace(trailPunct, "").trim()
            if (next.length >= 4) s = next
        }
        if (hasUrl.containsMatchIn(s)) apply(urlCut)
        if (s.length > 60) {
            apply(jsonCut)
            apply(dashCut)
            apply(parenCut)
            apply(colonCut)
        }
        return s
    }
}
