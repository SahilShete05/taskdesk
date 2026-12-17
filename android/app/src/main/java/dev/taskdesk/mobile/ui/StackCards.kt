package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Stacks
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.StackCard
import dev.taskdesk.mobile.tr

/** What the stack's card does: a pick (with its note and the items left out; `failed` brings the card back when the
 *  server refuses it), taking a decision back (or asking the agent to, once it runs), and a question on the card or
 *  one of its options (`index` null: the whole card; `done` says whether the server took it). */
class StackActions(
    val pick: (stack: ChatEvent, card: StackCard, option: Int, note: String?, skip: List<Int>, failed: () -> Unit) -> Unit,
    val undo: (stack: ChatEvent, card: StackCard) -> Unit,
    val openUrl: (String) -> Unit,
    val ask: (stack: ChatEvent, card: StackCard, text: String, index: Int?, done: (Boolean) -> Unit) -> Unit = { _, _, _, _, _ -> },
    val close: (stack: ChatEvent) -> Unit = {},
)

@Composable
private fun stateColor(state: String): Color {
    val p = LocalPalette.current
    return when (state) {
        "back" -> p.warn
        "decided" -> p.inkMuted
        "running" -> p.info
        "done" -> p.live
        "failed" -> p.danger
        else -> p.surfaceStrong
    }
}

@Composable
fun StackStateTag(state: String) {
    val p = LocalPalette.current
    val quiet = state == "open" || state == "withdrawn"
    Text(
        tr(Stacks.word(state)), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold,
        color = if (quiet) p.inkMuted else p.onInk,
        modifier = Modifier.background(if (quiet) p.bubble else stateColor(state), RoundedCornerShape(50)).padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

/** The decision stack's waiting card at the end of the chat: one card at a time (docs/cards.md "Decision stack"). A tap
 *  on an option picks it and the next card shows at once; Skip marks the card done without an option; swipe or the
 *  arrows only move back and forth between cards; Undo reopens the last skipped or decided card; the header's Overview
 *  lists every card with its state. Custom Instructions on a waiting card count as its answer (done, does not come
 *  back); "?" next to an option sends a question that waits at the end of the queue. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StackDockCard(stack: ChatEvent, a: StackActions) {
    val p = LocalPalette.current
    val cards = stack.cards.orEmpty()
    var at by rememberSaveable(stack.id) { mutableStateOf<String?>(null) }
    var undoIds by rememberSaveable(stack.id) { mutableStateOf(listOf<String>()) }
    var plain by rememberSaveable(stack.id) { mutableStateOf(false) }
    var overview by rememberSaveable(stack.id) { mutableStateOf(false) }
    var note by rememberSaveable(stack.id) { mutableStateOf("") }
    var noteOpen by rememberSaveable(stack.id) { mutableStateOf(false) }
    var leftOut by rememberSaveable(stack.id) { mutableStateOf(listOf<Int>()) }
    // The card on screen stays there while the stack changes under it (an answer brings another card back to its place).
    var pin by rememberSaveable(stack.id) { mutableStateOf<String?>(null) }
    // The question field of an option, by index; null closed.
    var asking by rememberSaveable(stack.id) { mutableStateOf<Int?>(null) }
    // "Asked about x. It comes back with the answer.", shown on the next card (`first`: the card it was asked on).
    var info by rememberSaveable(stack.id) { mutableStateOf<Pair<String, String>?>(null) }
    val pinned = pin?.takeIf { id -> cards.any { it.id == id && Stacks.waiting(it) } }
    val card = Stacks.current(cards, emptyList(), at ?: pinned)
    val canUndo = cards.any { Stacks.undoKind(it) != null }
    LaunchedEffect(card?.id, card?.state) { if (card != null && Stacks.waiting(card) && card.id != pin) pin = card.id }
    LaunchedEffect(card?.id) { note = ""; noteOpen = false; leftOut = emptyList(); plain = false; asking = null }
    // The last waiting card was picked: the card says the answers go to the agent instead of staying as it was until
    // the server's update takes the stack away, so a tap on the last card never looks lost (web/Stack.tsx). It holds the
    // waiting cards at the pick; a stack whose waiting cards differ from them and is not empty (the agent brought one
    // back, a pick was undone) shows the cards again.
    var finishing by remember(stack.id) { mutableStateOf<List<String>?>(null) }
    val waitingIds = cards.filter { Stacks.waiting(it) }.map { it.id }
    LaunchedEffect(waitingIds) { finishing?.let { at0 -> if (waitingIds != at0 && waitingIds.isNotEmpty()) finishing = null } }

    fun pickCard(c: StackCard, option: Int, instructions: String? = null) {
        if (finishing != null || !Stacks.waiting(c)) return
        val n = (instructions ?: note).trim().ifEmpty { null }
        val out = leftOut
        val next = Stacks.next(cards, emptyList(), c.id)
        val last = next == null || next == c.id
        if (last) finishing = waitingIds
        undoIds = undoIds.filter { it != c.id } + c.id
        at = if (!last) next else null
        if (at == null) pin = null
        a.pick(stack, c, option, n, out) {
            finishing = null
            undoIds = undoIds.filter { it != c.id }
            at = c.id
        }
    }
    fun skip() {
        val c = card ?: return
        if (Stacks.waiting(c)) pickCard(c, Stacks.SKIP)
    }
    fun navigate(direction: Int) {
        val next = Stacks.navigate(cards, card?.id, direction) ?: return
        at = next
    }
    fun undoLast() {
        val target = undoIds.asReversed().firstNotNullOfOrNull { id -> cards.firstOrNull { it.id == id && Stacks.undoKind(it) != null } }
            ?: card?.takeIf { Stacks.undoKind(it) != null }
            ?: cards.lastOrNull { Stacks.undoKind(it) != null }
            ?: return
        undoIds = undoIds.filter { it != target.id }
        finishing = null
        overview = false
        at = target.id
        a.undo(stack, target)
    }
    /** A question on the card (`index` null) or one of its options: it goes to the agent, and the person goes on with
     *  the next card; this one comes back with the answer (Stacks.queue). */
    fun ask(text: String, index: Int?) {
        val c = card ?: return
        a.ask(stack, c, text, index) { ok ->
            if (!ok) return@ask
            val next = if (Stacks.waiting(c)) Stacks.next(cards, emptyList(), c.id) else null
            if (next != null && next != c.id) {
                info = c.id to tr("Asked about {card}. It comes back with the answer.", "card" to c.id)
                at = next
            } else info = null
        }
    }

    Column(
        Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).border(1.dp, p.line, RoundedCornerShape(12.dp))
            .pointerInput(stack.id, card?.id) {
                var dx = 0f
                detectHorizontalDragGestures(onDragStart = { dx = 0f }, onDragEnd = { if (dx < -120) navigate(1) else if (dx > 120) navigate(-1) }) { _, d -> dx += d }
            }
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stack.title ?: tr("Decisions"), fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (card != null) {
                val (n, of) = Stacks.position(cards, card.id)
                Text(tr("{n} of {of}", "n" to n, "of" to of) + " · " + tr("{n} wait", "n" to Stacks.counts(cards).waiting), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1)
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { overview = !overview }) { Text(if (overview) tr("Back to the card") else tr("Overview")) }
            if (finishing == null) {
                IconButton(onClick = { a.close(stack) }, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Filled.Close, tr("Close decision stack"), Modifier.size(16.dp), tint = p.inkFaint)
                }
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Stacks.shown(cards).forEach { c ->
                val cur = c.id == card?.id
                Box(
                    Modifier.size(14.dp).background(stateColor(c.state), RoundedCornerShape(3.dp))
                        .border(if (cur) 2.dp else 0.5.dp, if (cur) p.ink else p.line, RoundedCornerShape(3.dp))
                        .clickable(onClickLabel = c.id + ": " + tr(Stacks.word(c.state))) { overview = false; at = c.id },
                    contentAlignment = Alignment.Center,
                ) {
                    // A card with an open question: a small dot in its square.
                    if (Stacks.asking(c)) Box(Modifier.size(5.dp).background(p.ink, RoundedCornerShape(50)))
                }
            }
        }
        when {
            overview -> StackOverview(cards) { id -> overview = false; at = id }
            finishing != null -> ShimmerText(tr("All decided. Sending your answers to the agent…"), Modifier.padding(vertical = 6.dp))
            card == null -> Text(tr("Every card is decided. The agent works on them; their state shows in the overview."), color = p.inkMuted, style = MaterialTheme.typography.bodyMedium)
            else -> {
                val waits = Stacks.waiting(card)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(card.id, fontFamily = GeistMono, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    if (!waits) StackStateTag(card.state)
                }
                if (card.state == "back" && card.note != null) Banner("↩ " + tr("Came back") + ": " + card.note, p.warn.copy(alpha = 0.14f))
                if (waits && card.changed != null) Banner("↻ " + tr("Changed by the agent") + (card.changed.why?.let { ": $it" } ?: ""), p.bubble)
                val blocked = Stacks.waitsFor(cards, card)
                if (blocked.isNotEmpty()) Banner("⏸ " + tr("Waits for {ids}. You can still decide it now.", "ids" to blocked.joinToString(", ")), p.bubble)
                if (Stacks.asking(card)) Banner("? " + tr("Your question is with the agent. The answer shows here; decide the other cards meanwhile."), p.info.copy(alpha = 0.12f))
                info?.let { (from, text) -> if (card.id != from) Banner(text, p.bubble) }
                Markdown(card.question, card = true)
                card.context?.takeIf { it.isNotBlank() }?.let { Markdown(it, muted = true, card = true) }
                card.media?.takeIf { it.isNotEmpty() }?.let { MediaList(it, card.captions) }
                card.links.orEmpty().forEach { l ->
                    Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { a.openUrl(l.url) }.padding(vertical = 2.dp))
                }
                QuestionThread(card.qa, null)
                card.items?.takeIf { it.isNotEmpty() }?.let { items ->
                    Column {
                        items.forEachIndexed { i, it ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(checked = i !in leftOut, enabled = waits, onCheckedChange = { on -> leftOut = if (on) leftOut - i else leftOut + i })
                                Text(it.label, color = p.ink, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                                it.url?.takeIf { url -> android.util.Patterns.WEB_URL.matcher(url).matches() && (url.startsWith("https://", true) || url.startsWith("http://", true)) }?.let { url ->
                                    TextButton(onClick = { a.openUrl(url) }) { Text(tr("Open")) }
                                }
                            }
                        }
                    }
                }
                if (plain) PlainWords(card) { ask("", null) }
                if (waits) {
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp))) {
                        card.options.forEachIndexed { k, o ->
                            if (k > 0) Box(Modifier.fillMaxWidth().background(p.line).heightIn(min = 0.5.dp, max = 0.5.dp))
                            val first = k == 0
                            Row(
                                Modifier.fillMaxWidth().background(if (first) p.ink else p.surface).clickable(enabled = finishing == null) {
                                    pickCard(card, k)
                                }.padding(start = 12.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                                    Text(if (note.isNotBlank()) tr("{label} + instructions", "label" to o.label) else o.label, fontWeight = FontWeight.Medium, color = if (first) p.onInk else p.ink)
                                    o.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkMuted) }
                                }
                                if (first) Text(tr("Recommended"), style = MaterialTheme.typography.labelSmall, color = p.onInk.copy(alpha = 0.72f))
                                IconButton(onClick = { asking = if (asking == k) null else k }) {
                                    Icon(Glyphs.Help, tr("Ask about this option"), tint = if (first) p.onInk.copy(alpha = 0.75f) else p.inkFaint.copy(alpha = 0.7f), modifier = Modifier.size(18.dp))
                                }
                            }
                            if (asking == k) AskField(onSend = { ask(it, k) }, onClose = { asking = null }, key = stack.id + ":" + card.id + ":" + k)
                            QuestionThread(card.qa, k)
                        }
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(card.decision?.let { tr("Your answer: {label}", "label" to it.label) } ?: tr(Stacks.word(card.state)), color = p.ink, style = MaterialTheme.typography.bodyMedium)
                        card.note?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
                        card.link?.let { l -> Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, modifier = Modifier.clickable { a.openUrl(l.url) }) }
                        Stacks.undoKind(card)?.let { k ->
                            OutlinedButton(onClick = { a.undo(stack, card) }) { Text(if (k == "undo") tr("Change answer") else tr("Ask to undo")) }
                        }
                    }
                }
                // Custom Instructions (web Stack.tsx): on a waiting card, Send counts as the card's answer (done, does
                // not come back); on a decided card it asks the agent; a pick takes the text along. Closing empties it.
                if (noteOpen) Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedTextField(
                        note, { note = it }, Modifier.fillMaxWidth(),
                        placeholder = { Text(if (waits) tr("Send instructions or pick an option to attach them") else tr("Write instructions")) }, maxLines = 4,
                    )
                    OutlinedButton(onClick = {
                        val text = note.trim()
                        if (text.isNotEmpty()) {
                            note = ""; noteOpen = false
                            if (waits) pickCard(card, Stacks.SKIP, text) else ask(text, null)
                        }
                    }, enabled = note.isNotBlank()) { Text(tr("Send instructions")) }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(onClick = { plain = !plain }) { Text(if (plain) tr("Hide plain words") else tr("Plain words")) }
                        TextButton(onClick = { if (noteOpen) note = ""; noteOpen = !noteOpen }) { Text(tr("Custom Instructions")) }
                        if (waits) TextButton(onClick = ::skip) { Text(tr("Skip")) }
                        if (canUndo) TextButton(onClick = ::undoLast) { Text(tr("Undo")) }
                    }
                    if (Stacks.shown(cards).size > 1) {
                        IconButton(onClick = { navigate(-1) }, modifier = Modifier.size(36.dp)) {
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, tr("Previous card"), tint = p.inkMuted, modifier = Modifier.size(20.dp))
                        }
                        IconButton(onClick = { navigate(1) }, modifier = Modifier.size(36.dp)) {
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, tr("Next card"), tint = p.inkMuted, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Banner(text: String, fill: Color) {
    val p = LocalPalette.current
    Text(text, style = MaterialTheme.typography.bodySmall, color = p.ink, modifier = Modifier.fillMaxWidth().background(fill, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 6.dp))
}

@Composable
private fun PlainWords(card: StackCard, onExplain: () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().background(p.bubble, RoundedCornerShape(10.dp)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(if (card.explain == null) tr("The agent wrote no plain words for this card.") else tr("In plain words"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted)
        card.explain?.let { Markdown(it, card = true) }
        if (card.qa.orEmpty().none { it.option == null && it.q == "Explain this card before I decide." }) {
            TextButton(onClick = onExplain, enabled = !Stacks.asking(card)) { Text(tr("Ask the agent to explain more")) }
        }
        card.risks?.takeIf { it.isNotEmpty() }?.let { r ->
            Text(tr("Risks"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.padding(top = 4.dp))
            r.forEach { Text("• $it", color = p.ink, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}

/** Every card with its state and answer: the dock's overview and, folded in the chat, the stack's row. */
@Composable
fun StackOverview(cards: List<StackCard>, allowWithdrawn: Boolean = false, onGo: ((String) -> Unit)? = null) {
    val p = LocalPalette.current
    Column {
        cards.forEach { c ->
            val go = onGo != null && (allowWithdrawn || c.state != "withdrawn")
            Row(
                Modifier.fillMaxWidth().then(if (go) Modifier.clickable { onGo?.invoke(c.id) } else Modifier).padding(vertical = 7.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                StackStateTag(c.state)
                Column(Modifier.weight(1f)) {
                    Text(c.question, color = p.ink, style = MaterialTheme.typography.bodyMedium)
                    c.note?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
                }
                c.decision?.let { d ->
                    Column(horizontalAlignment = Alignment.End) {
                        Text(d.label, color = p.inkMuted, style = MaterialTheme.typography.labelMedium)
                        d.note?.takeIf { it.isNotBlank() }?.let { Text(it, color = p.inkFaint, style = MaterialTheme.typography.bodySmall) }
                    }
                }
            }
            Box(Modifier.fillMaxWidth().background(p.line).heightIn(min = 0.5.dp, max = 0.5.dp))
        }
    }
}

/** One card of a past decision stack, opened read-only from StackRow so every detail stays inspectable afterwards. */
@Composable
private fun PastStackCard(cards: List<StackCard>, card: StackCard, openUrl: (String) -> Unit, onBack: () -> Unit, onGo: (String) -> Unit) {
    val p = LocalPalette.current
    val idx = cards.indexOfFirst { it.id == card.id }.coerceAtLeast(0)
    val skipped = card.decision?.skip.orEmpty().toSet()
    fun step(dir: Int) {
        if (cards.size < 2) return
        onGo(cards[(idx + dir + cards.size) % cards.size].id)
    }
    Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.fillMaxWidth().background(p.line).heightIn(min = 0.5.dp, max = 0.5.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.clickable { onBack() }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = p.inkMuted, modifier = Modifier.size(16.dp))
                Text(tr("Overview"), color = p.inkMuted, style = MaterialTheme.typography.labelMedium)
            }
            Spacer(Modifier.weight(1f))
            Text(tr("{n} of {of}", "n" to (idx + 1), "of" to cards.size), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            if (cards.size > 1) {
                IconButton(onClick = { step(-1) }, modifier = Modifier.size(28.dp)) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, tr("Previous card"), tint = p.inkMuted, modifier = Modifier.size(18.dp))
                }
                IconButton(onClick = { step(1) }, modifier = Modifier.size(28.dp)) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, tr("Next card"), tint = p.inkMuted, modifier = Modifier.size(18.dp))
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(card.id, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), color = p.inkFaint)
            StackStateTag(card.state)
        }
        Markdown(card.question, card = true)
        card.context?.takeIf { it.isNotBlank() }?.let { Markdown(it, muted = true, card = true) }
        card.media?.takeIf { it.isNotEmpty() }?.let { MediaList(it, card.captions) }
        card.links.orEmpty().forEach { l ->
            Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { openUrl(l.url) }.padding(vertical = 2.dp))
        }
        QuestionThread(card.qa, null)
        card.items?.takeIf { it.isNotEmpty() }?.let { items ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items.forEachIndexed { i, it ->
                    val leftOut = i in skipped
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (leftOut) Spacer(Modifier.size(IconSize.inline))
                        else Icon(Icons.Filled.Check, null, Modifier.size(IconSize.inline), tint = p.ink)
                        Text(
                            it.label,
                            color = if (leftOut) p.inkFaint else p.ink,
                            style = MaterialTheme.typography.bodyMedium,
                            textDecoration = if (leftOut) TextDecoration.LineThrough else TextDecoration.None,
                            modifier = if (it.url != null) Modifier.clickable { openUrl(it.url) } else Modifier,
                        )
                    }
                }
            }
        }
        if (card.options.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                card.options.forEachIndexed { k, o ->
                    val picked = card.decision?.option == k
                    IconLabel(icon = {
                        if (picked) Icon(Icons.Filled.Check, tr("Selected"), Modifier.size(IconSize.inline), tint = p.ink)
                        else Spacer(Modifier.size(IconSize.inline))
                    }, style = MaterialTheme.typography.bodyMedium) {
                        Text(
                            o.label + (o.description?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
                            color = if (picked) p.ink else p.inkFaint,
                            fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Normal,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                    QuestionThread(card.qa, k)
                }
            }
        }
        if (card.decision?.option == Stacks.SKIP || !card.decision?.note.isNullOrBlank() || !card.note.isNullOrBlank() || card.link != null) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                card.decision?.takeIf { it.option == Stacks.SKIP }?.let {
                    Text(tr("Your answer: {label}", "label" to it.label), color = p.ink, style = MaterialTheme.typography.bodyMedium)
                }
                card.decision?.note?.takeIf { it.isNotBlank() }?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
                card.note?.takeIf { it.isNotBlank() }?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
                card.link?.let { l ->
                    Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { openUrl(l.url) })
                }
            }
        }
        if (!card.explain.isNullOrBlank() || !card.risks.isNullOrEmpty()) {
            Column(Modifier.fillMaxWidth().background(p.bubble, RoundedCornerShape(10.dp)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                card.explain?.takeIf { it.isNotBlank() }?.let {
                    Text(tr("In plain words"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted)
                    Markdown(it, card = true)
                }
                card.risks?.takeIf { it.isNotEmpty() }?.let { r ->
                    Text(tr("Risks"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.padding(top = 4.dp))
                    r.forEach { Text("• $it", color = p.ink, style = MaterialTheme.typography.bodyMedium) }
                }
            }
        }
    }
}

/** Where the stack stays in the chat once finished or closed: one line with the counts; a tap shows every card and lets
 *  the person inspect each card in full. */
@Composable
fun StackRow(e: ChatEvent, openUrl: (String) -> Unit = {}) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    var selectedId by rememberSaveable(e.id) { mutableStateOf<String?>(null) }
    val cards = e.cards.orEmpty()
    val selected = selectedId?.let { id -> cards.firstOrNull { it.id == id } }
    Column(Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).border(0.5.dp, p.line, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 9.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable {
                if (open) selectedId = null
                open = !open
            },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(tr("Decisions") + " · " + e.title.orEmpty(), fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(Stacks.shownLine(cards) + (e.closed?.takeIf { it.isNotEmpty() }?.let { " · $it" } ?: ""), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1)
            Icon(if (open) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown, null, tint = p.inkFaint, modifier = Modifier.size(18.dp))
        }
        if (open) {
            if (selected != null) PastStackCard(cards, selected, openUrl, onBack = { selectedId = null }, onGo = { selectedId = it })
            else StackOverview(cards, onGo = { selectedId = it }, allowWithdrawn = true)
        }
    }
}
