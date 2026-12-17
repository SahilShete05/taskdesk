package dev.taskdesk.mobile.ui

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.Attachments
import dev.taskdesk.mobile.ChatLinks
import dev.taskdesk.mobile.Cites
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.LinkCard
import dev.taskdesk.mobile.Media
import dev.taskdesk.mobile.MessageSpeech
import dev.taskdesk.mobile.Picks
import dev.taskdesk.mobile.Quote
import dev.taskdesk.mobile.Quotes
import dev.taskdesk.mobile.Reactions
import dev.taskdesk.mobile.VoiceRules
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.tr

/** Reads one message aloud at a time with Android TextToSpeech; toggling the same message stops it. */
class MessageSpeaker(context: Context) {
    var speakingId by mutableStateOf<String?>(null)
        private set

    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private var queued: Pair<String, String>? = null
    private var tts: TextToSpeech? = null

    init {
        tts = TextToSpeech(context.applicationContext) { status ->
            main.post {
                if (status == TextToSpeech.SUCCESS) {
                    ready = true
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {
                            main.post { if (speakingId == utteranceId) speakingId = null }
                        }
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            main.post { if (speakingId == utteranceId) speakingId = null }
                        }
                        override fun onError(utteranceId: String?, errorCode: Int) {
                            main.post { if (speakingId == utteranceId) speakingId = null }
                        }
                    })
                    queued?.let { (id, text) ->
                        queued = null
                        speakNow(id, text)
                    }
                } else {
                    speakingId = null
                    queued = null
                }
            }
        }
    }

    fun toggle(id: String, text: String) {
        if (speakingId == id) {
            stop()
            return
        }
        stop()
        val clean = MessageSpeech.speakable(text)
        if (clean.isEmpty()) return
        speakingId = id
        if (ready) speakNow(id, clean) else queued = id to clean
    }

    private fun speakNow(id: String, clean: String) {
        val engine = tts ?: return
        runCatching { engine.language = I18n.locale }
        engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, id)
    }

    fun stop() {
        queued = null
        speakingId = null
        runCatching { tts?.stop() }
    }

    fun shutdown() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
    }
}

@Composable
fun rememberMessageSpeaker(): MessageSpeaker {
    val ctx = LocalContext.current
    val speaker = remember(ctx) { MessageSpeaker(ctx) }
    DisposableEffect(speaker) {
        onDispose { speaker.shutdown() }
    }
    return speaker
}

/** Reaction chips under a message: tap to toggle your reaction, plus a quick-pick smiley menu. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReactionChips(
    chips: List<Reactions.Chip>,
    canReact: Boolean,
    onToggle: (String, Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (chips.isEmpty()) return
    val p = LocalPalette.current
    var pickerOpen by remember { mutableStateOf(false) }
    FlowRow(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        chips.forEach { c ->
            val shape = RoundedCornerShape(50)
            Row(
                Modifier
                    .clip(shape)
                    .background(p.bubble)
                    .then(if (c.mine) Modifier.border(1.dp, p.inkFaint, shape) else Modifier)
                    .then(if (canReact) Modifier.clickable { onToggle(c.emoji, !c.mine) } else Modifier)
                    .semantics { contentDescription = tr("React with {emoji}", "emoji" to c.emoji) }
                    .padding(horizontal = 9.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(c.emoji, fontSize = 13.sp)
                Text("${c.count}", style = MaterialTheme.typography.labelSmall, color = if (c.mine) p.ink else p.inkMuted)
            }
        }
        if (canReact) {
            Box {
                Box(
                    Modifier
                        .clip(CircleShape)
                        .background(p.bubble)
                        .clickable { pickerOpen = true }
                        .semantics { contentDescription = tr("Add a reaction") }
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("+", style = MaterialTheme.typography.labelSmall, color = p.inkFaint) // i18n-ignore
                }
                DropdownMenu(expanded = pickerOpen, onDismissRequest = { pickerOpen = false }) {
                    QuickEmojiRow(chips = chips) { emoji, on ->
                        pickerOpen = false
                        onToggle(emoji, on)
                    }
                }
            }
        }
    }
}

@Composable
private fun QuickEmojiRow(
    chips: List<Reactions.Chip>,
    modifier: Modifier = Modifier,
    onPick: (String, Boolean) -> Unit,
) {
    val p = LocalPalette.current
    Row(modifier.padding(horizontal = 6.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Reactions.QUICK_EMOJI.forEach { emoji ->
            val on = chips.any { it.emoji == emoji && it.mine }
            Box(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (on) p.surfaceStrong else Color.Transparent)
                    .clickable { onPick(emoji, !on) }
                    .semantics { contentDescription = tr("React with {emoji}", "emoji" to emoji) }
                    .padding(horizontal = 7.dp, vertical = 5.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(emoji, fontSize = 18.sp)
            }
        }
    }
}

/** Above an assistant message (web/Chat.tsx AgentCites): the part of the task it is about, and the person message it answers. */
@Composable
fun AgentCites(
    cite: Cites.Resolved,
    onJump: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (cite.on == null && cite.quote == null) return
    val p = LocalPalette.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!cite.on.isNullOrBlank()) {
            Text(
                "↳ " + cite.on,
                style = MaterialTheme.typography.labelSmall,
                color = p.inkMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .background(p.bubble, RoundedCornerShape(50))
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
        cite.quote?.let { q ->
            QuoteBlock(q, onClick = cite.sourceId?.let { id -> { onJump(id) } })
        }
    }
}

/** Dialog listing every link of the chat ("Open a link…", web/LinkPicker.tsx). */
@Composable
fun LinkPickerDialog(
    links: List<ChatLinks.Item>,
    onOpen: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Links")) },
        text = {
            if (links.isEmpty()) {
                Text(tr("This chat has no links yet."), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
            } else {
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp)) {
                    items(links, key = { it.url }) { item ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clickable { onOpen(item.url) }
                                .padding(vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(item.label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(item.host, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Text("↗", style = MaterialTheme.typography.bodyMedium, color = p.inkFaint) // i18n-ignore
                        }
                        HorizontalDivider(color = p.line)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(tr("Close")) } },
    )
}

/** A quoted earlier message (web QuoteBlock): a bar on the left, whose ("Agent", "You", a name) and up to 3 lines.
 *  A tap shows the quoted message; in the composer an × removes the quote. */
@Composable
fun QuoteBlock(quote: Quote, onClick: (() -> Unit)?, onRemove: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Row(
        modifier
            .height(IntrinsicSize.Min)
            .background(p.surfaceStrong.copy(alpha = 0.55f), RoundedCornerShape(8.dp))
            .then(if (onClick != null) Modifier.clickable(onClickLabel = tr("Show this message"), onClick = onClick) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(p.inkFaint, RoundedCornerShape(topStart = 8.dp, bottomStart = 8.dp)))
        Column(Modifier.weight(1f, fill = onRemove != null).padding(horizontal = 8.dp, vertical = 5.dp)) {
            Text(quoteLabel(quote), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.inkMuted, maxLines = 1)
            Text(quote.excerpt, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        if (onRemove != null) IconButton(onClick = onRemove, modifier = Modifier.size(36.dp)) { Icon(Icons.Filled.Close, tr("Remove the quote"), Modifier.size(16.dp)) }
    }
}

/** The name above a quote block in the app's language: "Agent" and "You" translated, a person's name as it is. */
private fun quoteLabel(q: Quote): String = when (q.who) {
    "the agent's message" -> tr("Agent") // i18n-ignore
    "my message" -> tr("You") // i18n-ignore
    else -> q.label
}

/** A long press on a message: quick emoji reactions, Fork, Rewind, Reply (quote it above the reply box), Copy, and Read aloud (assistant). */
@Composable
internal fun ReplyMenu(
    text: String,
    onReply: (() -> Unit)?,
    onFork: (() -> Unit)? = null,
    onRewind: (() -> Unit)? = null,
    chips: List<Reactions.Chip> = emptyList(),
    onReact: ((String, Boolean) -> Unit)? = null,
    speaking: Boolean = false,
    onSpeak: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    if (onReply == null && onRewind == null && onFork == null && onReact == null && onSpeak == null) { content(); return }
    var open by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    val clipboard = LocalClipboardManager.current
    val p = LocalPalette.current
    Box(Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { dev.taskdesk.mobile.Haptics.longPress(haptic); open = true }) }) {
        content()
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (onReact != null) {
                QuickEmojiRow(chips = chips, modifier = Modifier.padding(horizontal = 2.dp, vertical = 2.dp)) { emoji, on ->
                    open = false
                    onReact(emoji, on)
                }
                HorizontalDivider(color = p.line)
            }
            if (onFork != null) DropdownMenuItem(text = { Text(tr("Fork")) }, onClick = { open = false; onFork() })
            if (onRewind != null) DropdownMenuItem(text = { Text(tr("Rewind")) }, onClick = { open = false; onRewind() })
            if (onReply != null) {
                DropdownMenuItem(text = { Text(tr("Reply")) }, leadingIcon = { Icon(Glyphs.Reply, null) }, onClick = { open = false; onReply() })
            }
            DropdownMenuItem(text = { Text(tr("Copy")) }, onClick = { open = false; clipboard.setText(AnnotatedString(text)) })
            if (onSpeak != null) {
                DropdownMenuItem(
                    text = { Text(if (speaking) tr("Stop reading") else tr("Read aloud")) },
                    onClick = { open = false; onSpeak() },
                )
            }
        }
    }
}

@Composable
internal fun EventRow(
    e: ChatEvent,
    author: String? = null,
    onQuote: (Quote) -> Unit = {},
    onReply: (() -> Unit)? = null,
    onFork: (() -> Unit)? = null,
    onRewind: (() -> Unit)? = null,
    canActNotice: Boolean = false,
    onNoticeAction: ((dev.taskdesk.mobile.gen.Action) -> Unit)? = null,
    openTask: ((String) -> Unit)? = null,
    jobNameOf: (String?) -> String? = { null },
    onOpenSchedule: (() -> Unit)? = null,
    cite: Cites.Resolved? = null,
    onJump: (String) -> Unit = {},
    replyCount: Int = 0,
    onShowReplies: (() -> Unit)? = null,
    reactionChips: List<Reactions.Chip> = emptyList(),
    canReact: Boolean = false,
    onReact: ((String, Boolean) -> Unit)? = null,
    speaking: Boolean = false,
    onSpeak: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    val origin = (e.item as? dev.taskdesk.mobile.gen.UserMessageItem)?.origin
    if (e.kind == "user" && origin?.kind == dev.taskdesk.mobile.gen.OriginKind.AUTOMATION) {
        AutomationRow(e, jobName = jobNameOf(origin.jobId), onOpenSchedule = onOpenSchedule)
        return
    }
    if (e.kind == "user" && origin?.kind == dev.taskdesk.mobile.gen.OriginKind.AGENT) {
        AgentSentRow(e, taskTitle = agentSenderTitle(e.text.orEmpty(), tr("another task")))
        return
    }
    // Status lines, errors and Taskdesk's messages in the person's place: one note line (NoteRow.kt), like the web.
    if (dev.taskdesk.mobile.Notes.isNote(e)) { NoteRow(e, canAct = canActNotice, onAction = onNoticeAction); return }
    when (e.kind) {
        // A teammate's message (author set) sits on the left with its name on top; mine stay on the right (web/Chat.tsx).
        "user" -> UserEventBubble(
            e = e,
            author = author,
            onQuote = onQuote,
            onReply = onReply,
            onFork = onFork,
            onRewind = onRewind,
            replyCount = replyCount,
            onShowReplies = onShowReplies,
            reactionChips = reactionChips,
            canReact = canReact,
            onReact = onReact,
        )
        "assistant" -> AssistantEventBlock(
            e = e,
            onReply = onReply,
            cite = cite,
            onJump = onJump,
            reactionChips = reactionChips,
            canReact = canReact,
            onReact = onReact,
            speaking = speaking,
            onSpeak = onSpeak,
        )
        "tool" -> ToolGroup(listOf(e))
        "command" -> Text("$ " + (e.label ?: e.command.orEmpty()) + (e.exitCode?.let { " · " + tr("exit {code}", "code" to it) } ?: ""), style = MaterialTheme.typography.bodyLarge, color = p.inkFaint)
        "orchestrator" -> ToolGroup(listOf(e))
        "compact" -> CompactRow(e)
        // A page the agent opened or a visual it made: a card with Open (LinkCard.kt), else the activity row.
        "activity" -> LinkCard.of(e)?.let { LinkCardRow(e, it) } ?: ActivityRow(e)
        "slash" -> SlashOutput(e)
        else -> {
            val text = e.text ?: e.summary ?: return
            Text(text, style = MaterialTheme.typography.labelMedium, color = p.inkFaint, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun UserEventBubble(
    e: ChatEvent,
    author: String?,
    onQuote: (Quote) -> Unit,
    onReply: (() -> Unit)?,
    onFork: (() -> Unit)?,
    onRewind: (() -> Unit)?,
    replyCount: Int,
    onShowReplies: (() -> Unit)?,
    reactionChips: List<Reactions.Chip>,
    canReact: Boolean,
    onReact: ((String, Boolean) -> Unit)?,
) {
    val p = LocalPalette.current
    val rawText = e.text.orEmpty()
    Box(Modifier.fillMaxWidth(), contentAlignment = if (author == null) Alignment.CenterEnd else Alignment.CenterStart) {
        val (whole, attached) = Attachments.split(rawText)
        // A reply to an earlier message (web/quote.ts): the quote shows as a block above the text.
        val (quote, rest) = remember(whole) { Quotes.split(whole) }
        // Elements picked in the desktop app's preview: a short list under the text, never the block the agent reads.
        val (unpicked, picked) = remember(rest) { Picks.split(rest) }
        val body = if (quote != null) unpicked.trim() else unpicked
        val refs = remember(rawText) { Attachments.imageRefs(rawText) }
        Column(horizontalAlignment = if (author == null) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            author?.let { Text(it, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
            ReplyMenu(body, onReply, onFork = onFork, onRewind = onRewind, chips = reactionChips, onReact = onReact) {
                Column(Modifier.widthIn(max = 320.dp).background(p.bubble, RoundedCornerShape(16.dp)).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    quote?.let { q -> QuoteBlock(q, onClick = { onQuote(q) }) }
                    e.voice?.let { v ->
                        if (v.id != null) VoicePlay(v.id, v.seconds)
                        // The line under it (VoiceRules.kt, the web's and the iPhone's rule); its button sits under the bubble.
                        when (VoiceRules.look(v).note) {
                            VoiceRules.Note.TRANSCRIBING -> Text(tr("Transcribing…"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                            VoiceRules.Note.EMPTY -> Text(tr("Nothing heard"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                            VoiceRules.Note.CANCELLED -> Text(tr("Cancelled · the agent has the audio"), style = MaterialTheme.typography.labelSmall, color = p.danger)
                            VoiceRules.Note.STOPPED -> Text(tr("Stopped · not sent to the agent"), style = MaterialTheme.typography.labelSmall, color = p.danger)
                            VoiceRules.Note.FAILED -> Text(tr("Could not transcribe"), style = MaterialTheme.typography.labelSmall, color = p.danger)
                            VoiceRules.Note.TEXT -> {}
                        }
                    }
                    if (body.isNotBlank()) {
                        if (refs.isEmpty()) Text(body, color = p.ink) else RefText(body, refs, attached.filter(Media::isMedia), p.ink)
                    }
                    if (picked.isNotEmpty()) PickedList(picked)
                    attached.filterNot(Media::isMedia).forEach { Text("📎 " + it.substringAfterLast('/'), style = MaterialTheme.typography.labelMedium, color = p.inkMuted) }
                }
            }
            MediaList(attached.filter(Media::isMedia))
            if (reactionChips.isNotEmpty()) {
                ReactionChips(reactionChips, canReact = canReact, onToggle = { emoji, on -> onReact?.invoke(emoji, on) })
            }
            if (replyCount > 0 && onShowReplies != null) {
                Text(
                    if (replyCount == 1) tr("1 reply") else tr("{n} replies", "n" to replyCount),
                    style = MaterialTheme.typography.labelSmall,
                    color = p.inkFaint,
                    modifier = Modifier
                        .clickable(onClickLabel = tr("Show the agent's answer"), onClick = onShowReplies)
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
            }
        }
    }
}

@Composable
private fun AssistantEventBlock(
    e: ChatEvent,
    onReply: (() -> Unit)?,
    cite: Cites.Resolved?,
    onJump: (String) -> Unit,
    reactionChips: List<Reactions.Chip>,
    canReact: Boolean,
    onReact: ((String, Boolean) -> Unit)?,
    speaking: Boolean,
    onSpeak: (() -> Unit)?,
) {
    val p = LocalPalette.current
    val bodyText = cite?.body ?: e.text.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (cite != null) {
            AgentCites(cite, onJump = onJump)
        }
        ReplyMenu(bodyText, onReply, chips = reactionChips, onReact = onReact, speaking = speaking, onSpeak = onSpeak) {
            Markdown(bodyText, Modifier.fillMaxWidth())
        }
        MediaList(Media.of(e))
        if (speaking && onSpeak != null) {
            TextButton(onClick = onSpeak, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text(tr("Stop reading"), style = MaterialTheme.typography.labelMedium, color = p.ink)
            }
        }
        if (reactionChips.isNotEmpty()) {
            ReactionChips(reactionChips, canReact = canReact, onToggle = { emoji, on -> onReact?.invoke(emoji, on) })
        }
    }
}

/** A slash command's printed result (server/slashout.ts): the command's name on top, then its whole output in
 *  monospace; a line wider than the chat scrolls sideways (the web's `.slash-out`). */
@Composable
internal fun SlashOutput(e: ChatEvent) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().border(1.dp, p.line, RoundedCornerShape(10.dp)).background(p.surface, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        e.name?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
        SelectionContainer {
            Text(e.text.orEmpty(), style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace, color = p.ink, softWrap = false, modifier = Modifier.horizontalScroll(rememberScrollState()))
        }
    }
}

/** The elements a message picked in the desktop app's preview (web/Chat.tsx `PickedList`): one row each. */
@Composable
internal fun PickedList(picks: List<Picks.Shown>) {
    val p = LocalPalette.current
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        picks.forEach { pk ->
            Row(Modifier.background(p.surface, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.Top) {
                Icon(Glyphs.Picked, tr("Picked element"), tint = p.inkMuted, modifier = Modifier.padding(end = 6.dp).size(16.dp))
                Column {
                    Text(
                        (if (pk.n > 0) tr("image #{n}", "n" to pk.n) + " · " else "") + pk.what,
                        style = MaterialTheme.typography.labelMedium, color = p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    if (pk.source.isNotBlank()) Text(
                        pk.source, style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                        color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
