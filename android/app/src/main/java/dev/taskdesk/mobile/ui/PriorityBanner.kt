package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.TaskItem

/**
 * A priority task entered Needs you while its chat is not open (Store.headsUp, Priority.headsUp): a small banner at the
 * top with an amber edge, the bolt, the title and the preview line. Open opens the task; Later hides it for this card
 * (the task stays in Needs you). A tap on the banner opens it too.
 */
@Composable
fun PriorityBanner(t: TaskItem, modifier: Modifier = Modifier, onOpen: () -> Unit, onLater: () -> Unit) {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier.statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth()
            .shadow(6.dp, shape).clip(shape).background(p.surface).border(1.dp, p.line, shape)
            .clickable(onClick = onOpen).height(IntrinsicSize.Min),
    ) {
        // The amber edge.
        Box(Modifier.width(4.dp).fillMaxHeight().background(p.amber))
        Column(Modifier.weight(1f).padding(start = 12.dp, top = 10.dp, end = 4.dp)) {
            IconLabel(
                icon = { Icon(Glyphs.Bolt, tr("Priority"), tint = p.amber, modifier = Modifier.size(IconSize.row)) },
                modifier = Modifier.fillMaxWidth(),
                fill = true,
            ) {
                Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(t.title.ifBlank { tr("New chat") }, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val line = t.preview ?: t.pendingLabel?.let { tr(it) }
                    if (line != null) Text(line, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onLater) { Text(tr("Later"), color = p.inkMuted) }
                TextButton(onClick = onOpen) { Text(tr("Open"), color = p.ink, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
