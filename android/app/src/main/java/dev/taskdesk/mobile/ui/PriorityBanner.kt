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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.TaskItem
import kotlinx.coroutines.launch

/** Quick answer callbacks for the priority heads-up banner (web/Peek.tsx). */
class PeekActions(
    val loadAsk: suspend (String) -> Pair<String, String?>?,
    val reply: suspend (text: String, askId: String) -> String?,
)

/**
 * A priority task entered Needs you while its chat is not open (Store.headsUp, Priority.headsUp): a small banner at the
 * top with an amber edge, the bolt, the title, the preview line, and Quick answer when an ask card is open
 * (web/Peek.tsx). Open opens the task; Later hides it for this card (the task stays in Needs you).
 */
@Composable
fun PriorityBanner(
    t: TaskItem,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
    onLater: () -> Unit,
    peek: PeekActions? = null,
    offline: Boolean = false,
) {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(12.dp)
    val scope = rememberCoroutineScope()
    val bannerKey = "${t.id}:${t.viewAt}:${t.updatedAt}"
    var askId by remember(bannerKey) { mutableStateOf<String?>(null) }
    var cardQuestion by remember(bannerKey) { mutableStateOf<String?>(null) }
    var answer by remember(bannerKey) { mutableStateOf("") }
    var sending by remember(bannerKey) { mutableStateOf(false) }
    var sendError by remember(bannerKey) { mutableStateOf<String?>(null) }
    LaunchedEffect(bannerKey, peek) {
        val ask = peek?.loadAsk?.invoke(t.id)
        askId = ask?.first
        cardQuestion = ask?.second
    }
    fun sendQuickAnswer(aid: String) {
        val trimmed = answer.trim()
        val pActs = peek ?: return
        if (trimmed.isEmpty() || sending || offline) return
        sending = true
        sendError = null
        scope.launch {
            val err = pActs.reply(trimmed, aid)
            sending = false
            if (err != null) sendError = err else answer = ""
        }
    }
    Row(
        modifier.statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth()
            .shadow(6.dp, shape).clip(shape).background(p.surface).border(1.dp, p.line, shape)
            .height(IntrinsicSize.Min),
    ) {
        // The amber edge.
        Box(Modifier.width(4.dp).fillMaxHeight().background(p.amber))
        Column(Modifier.weight(1f).padding(start = 12.dp, top = 10.dp, end = 4.dp)) {
            Row(Modifier.fillMaxWidth().clickable(onClick = onOpen), verticalAlignment = Alignment.Top) {
                Icon(Glyphs.Bolt, tr("Priority"), tint = p.amber, modifier = Modifier.padding(top = 1.dp).size(18.dp))
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f).padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(t.title.ifBlank { tr("New chat") }, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val line = cardQuestion?.takeIf { it.isNotBlank() } ?: t.preview ?: t.pendingLabel?.let { tr(it) }
                    if (line != null) Text(line, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            val aid = askId
            if (aid != null && peek != null) {
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth().padding(end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val desc = tr("Quick answer")
                    OutlinedTextField(
                        value = answer,
                        onValueChange = { answer = it },
                        placeholder = { Text(tr("Quick answer…"), style = MaterialTheme.typography.bodySmall) },
                        singleLine = true,
                        enabled = !sending && !offline,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { sendQuickAnswer(aid) }),
                        textStyle = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.weight(1f).semantics { contentDescription = desc },
                    )
                    val canSend = answer.isNotBlank() && !sending && !offline
                    IconButton(
                        onClick = { sendQuickAnswer(aid) },
                        enabled = canSend,
                        modifier = Modifier.size(36.dp).clip(CircleShape).background(if (canSend) p.ink else p.surfaceStrong),
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Send, tr("Send"), tint = if (canSend) p.onInk else p.inkFaint, modifier = Modifier.size(18.dp))
                    }
                }
                sendError?.let { err ->
                    Text(err, style = MaterialTheme.typography.labelSmall, color = p.danger, modifier = Modifier.padding(top = 4.dp, end = 8.dp))
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onLater) { Text(tr("Later"), color = p.inkMuted) }
                TextButton(onClick = onOpen) { Text(tr("Open"), color = p.ink, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
