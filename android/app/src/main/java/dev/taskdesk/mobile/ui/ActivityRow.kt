package dev.taskdesk.mobile.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Activities
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.api.ChatEvent
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** The icon of each name the server gives an activity row (web/activityitem.ts ActIcon); core icons and Glyphs only. */
fun activityIcon(icon: String): ImageVector = when (icon) {
    "globe" -> Glyphs.Globe
    "visual" -> Glyphs.Preview
    "split", "merge" -> Icons.Filled.Share
    "kept" -> Glyphs.Minus
    "closed" -> Icons.Filled.Close
    "account" -> Icons.Filled.AccountCircle
    "model" -> Glyphs.SmartToy
    "server" -> Glyphs.Server
    "repeat" -> Glyphs.Repeat
    "bell", "bellOff" -> Icons.Filled.Notifications
    "archive", "unarchive" -> Glyphs.Archive
    "message" -> Glyphs.Reply
    "stop" -> Glyphs.Pause
    "play" -> Icons.Filled.PlayArrow
    "pencil" -> Icons.Filled.Edit
    "lock" -> Icons.Filled.Lock
    "bug" -> Glyphs.Issues
    "copy" -> Glyphs.Attach
    "priority" -> Glyphs.Bolt
    "import" -> Glyphs.Folder
    else -> Glyphs.Schedule
}

/** "14:05" today, else "3 Dec, 14:05" (the web's and the iPhone's activity time). */
private fun activityTime(at: Double): String {
    val t = Instant.ofEpochMilli(at.toLong()).atZone(ZoneId.systemDefault())
    val pattern = if (t.toLocalDate() == LocalDate.now()) "HH:mm" else "d MMM, HH:mm"
    return t.format(DateTimeFormatter.ofPattern(pattern, I18n.locale))
}

/** What happened to a task, as one quiet line unified with NoteRow (server/activity.ts): icon, text, the task it points
 *  to (a tap opens it), who did it and when. Strictly one line when folded; if clipped by the viewport, a chevron
 *  expands the full text. */
@Composable
fun ActivityRow(e: ChatEvent, openTask: ((String) -> Unit)? = null) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    var overflows by remember(e.id) { mutableStateOf(false) }
    val ref = e.ref?.takeIf { it.id.isNotEmpty() }
    val line = buildAnnotatedString {
        append(Activities.text(e))
        ref?.let { r -> append(" "); withStyle(SpanStyle(color = p.inkMuted, textDecoration = TextDecoration.Underline)) { append(r.title) } }
        Activities.who(e)?.let { append(" $it") }
        withStyle(SpanStyle(color = p.inkFaint.copy(alpha = 0.75f), fontSize = MaterialTheme.typography.labelSmall.fontSize)) { append(" · " + activityTime(e.at)) }
    }
    val expandable = overflows || open
    if (ref != null && openTask != null) {
        Row(
            Modifier.fillMaxWidth().padding(vertical = 2.dp).animateContentSize(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier.weight(1f, fill = false).clickable { openTask(ref.id) },
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(activityIcon(Activities.icon(e)), contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp))
                Text(
                    line,
                    style = MaterialTheme.typography.bodyLarge,
                    color = p.inkFaint,
                    maxLines = if (open) Int.MAX_VALUE else 1,
                    overflow = TextOverflow.Ellipsis,
                    onTextLayout = { if (!open) overflows = it.hasVisualOverflow },
                )
            }
            if (expandable) {
                Icon(
                    Icons.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = p.inkFaint,
                    modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f).clickable { open = !open },
                )
            }
        }
    } else {
        val tap = if (expandable) Modifier.clickable { open = !open } else Modifier
        Row(
            tap.fillMaxWidth().padding(vertical = 2.dp).animateContentSize(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(activityIcon(Activities.icon(e)), contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp))
            Text(
                line,
                style = MaterialTheme.typography.bodyLarge,
                color = p.inkFaint,
                maxLines = if (open) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { if (!open) overflows = it.hasVisualOverflow },
                modifier = Modifier.weight(1f, fill = false),
            )
            if (expandable) {
                Icon(
                    Icons.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = p.inkFaint,
                    modifier = Modifier.size(16.dp).rotate(if (open) 90f else 0f),
                )
            }
        }
    }
}
