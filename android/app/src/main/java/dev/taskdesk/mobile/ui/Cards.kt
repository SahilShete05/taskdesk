package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Check
import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import dev.taskdesk.mobile.RemindTimes
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Cards
import dev.taskdesk.mobile.api.canDismissOffer
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import dev.taskdesk.mobile.MultiAsk
import dev.taskdesk.mobile.api.ChatEvent

/** What the open card can do (Store's actions for the open task). */
class CardActions(
    val pick: (ChatEvent, List<Int>) -> Unit,
    /** "?" under an option or a next step: a question on it (null or empty text: the default "Explain …"); the answer
     *  shows inside the card (CardQA.kt). */
    val explain: (cardId: String, index: Int, text: String?) -> Unit,
    val remindOption: (ChatEvent, Int) -> Unit,
    val remindStep: (Int) -> Unit,
    val run: (ChatEvent, Int) -> Unit,
    val next: (ChatEvent, List<Int>) -> Unit,
    val todo: (Int, Boolean) -> Unit,
    val archive: () -> Unit,
    val openUrl: (String) -> Unit,
    /** The server browser's live view, on the card's sign-in page (null: what is open). */
    val openBrowser: (String?) -> Unit = {},
    /** The card's form sent, or a card with several questions (`more`): the text as one answer to the card (MultiAsk.text). */
    val answer: (ChatEvent, String) -> Unit = { _, _ -> },
    /** The decision stack (StackCards.kt): a pick (`failed` brings the card back when the server refuses it) and undo. */
    val stackPick: (stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard, option: Int, note: String?, skip: List<Int>, failed: () -> Unit) -> Unit = { _, _, _, _, _, _ -> },
    val stackUndo: (stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard) -> Unit = { _, _ -> },
    /** A question on a stack card (`index` null: the whole card); `done` says whether the server took it. */
    val stackAsk: (stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard, text: String, index: Int?, done: (Boolean) -> Unit) -> Unit = { _, _, _, _, _ -> },
    /** Close a decision stack without deciding the rest (optimistic, rolls back on refusal). */
    val stackClose: (stack: ChatEvent) -> Unit = {},
    /** A card's tickbox (Report to Taskdesk on a blocked-site card): the person's tap. */
    val tick: (ChatEvent, Boolean) -> Unit = { _, _ -> },
    val openApproval: (ChatEvent) -> Unit = { card -> card.approval?.let { openUrl(it.url) } },
)

/** The open card folded to one line (Cards.cardFolded): the person sent something while it stays open, so their
 *  message and the agent's answer show right above it. A tap shows the whole card (iPhone DockLine, web FoldedOpenCard). */
@Composable
fun FoldedOpenCard(text: String, onOpen: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).background(p.surface, RoundedCornerShape(14.dp)).border(1.dp, p.line, RoundedCornerShape(14.dp))
            .clickable(onClickLabel = tr("Show the whole card"), onClick = onOpen).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Dot(DotTone.accent)
        Text(text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Icon(Icons.Filled.KeyboardArrowUp, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
    }
}

/** The raised card of the Mac app (Theme.swift raisedCard) with its head. */
@Composable
fun RaisedCard(title: String, strong: Boolean, modifier: Modifier = Modifier, icon: androidx.compose.ui.graphics.vector.ImageVector? = null, trailing: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp))
            .border(0.5.dp, p.line, RoundedCornerShape(12.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (icon != null) Box(Modifier.size(22.dp).background(p.bubble, androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = p.inkMuted, modifier = Modifier.size(14.dp))
            }
            Text(title, modifier = if (trailing != null) Modifier.weight(1f) else Modifier, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = if (strong) p.ink else p.inkMuted)
            trailing?.invoke()
        }
        content()
    }
}

/** The open question card (or a "Taskdesk suggests" proposal): one tap on an option sends it; a `multi` card ticks
 *  boxes and sends them together; "?" opens a field for a question on an option, answered inside the card under it
 *  (CardQA.kt); reminders are bell chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OpenAskCard(card: ChatEvent, a: CardActions, runSecret: ((Int) -> Unit)? = null) {
    val p = LocalPalette.current
    val clipboard = LocalClipboardManager.current
    val proposal = card.proposal != null
    val multi = card.multi == true && !proposal
    var ticked by rememberSaveable(card.id) { mutableStateOf(listOf<Int>()) }
    var asking by rememberSaveable(card.id) { mutableStateOf<Int?>(null) }
    val opts = card.options.orEmpty()
    val paged = MultiAsk.paged(card)
    RaisedCard(if (card.proposal?.kind == "risky-login" || card.proposal?.kind == "hard-site" || card.proposal?.kind == "site-blocked") tr("Taskdesk warns") else if (proposal) tr("Taskdesk suggests") else tr("Needs you"), strong = true, icon = proposalIcon(card.proposal?.kind),
        trailing = if (card.canDismissOffer) {
            { IconButton(onClick = { a.pick(card, listOf(1)) }) { Icon(Icons.Filled.Close, tr("Not now")) } }
        } else null,
    ) {
        if (!paged) Markdown(card.question.orEmpty(), card = true)
        card.proposal?.splitText?.let { brief ->
            var whole by rememberSaveable(card.id) { mutableStateOf(false) }
            TextButton(onClick = { whole = !whole }) { Text(if (whole) tr("Show less") else tr("Show the whole brief and why")) }
            if (whole) {
                Markdown(brief, card = true)
                card.context?.substringBefore("\n\nThe new chat's brief:")?.substringBefore("\n\nThe new task's brief:")?.let { Markdown(it, muted = true, card = true) }
                TextButton(onClick = { clipboard.setText(AnnotatedString(brief)) }) { Text(tr("Copy the brief")) }
            }
        }
        if (card.proposal?.splitText == null) card.context?.takeIf { it.isNotBlank() }?.let { Markdown(if (card.proposal?.kind == "site-blocked") it.substringBefore("\n\n") else it, muted = true, card = true) }
        if (paged) PagedQuestions(card) { a.answer(card, it) }
        card.fields?.takeIf { it.isNotEmpty() }?.let { CardForm(card.id, it) { text -> a.answer(card, text) } }
        if (!paged && Cards.wantsText(card) && card.fields.isNullOrEmpty()) Text(card.input?.placeholder?.let { tr("Answer below: {hint}", "hint" to it) } ?: tr("Answer in the reply box below."), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
        val choices = opts.mapIndexedNotNull { i, o -> if (o.isRemind) null else i to o }
        val markFirst = card.approval == null && choices.size > 1 && choices.none { RECOMMEND.containsMatchIn(it.second.label + (it.second.description ?: "")) }
        if (!paged && choices.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp))) {
                choices.forEachIndexed { idx, (i, o) ->
                    val on = i in ticked
                    val (label, rec) = recommended(o.label)
                    val first = idx == 0 && card.approval == null
                    val tag = rec || (markFirst && idx == 0)
                    if (idx > 0 && !(idx == 1 && card.approval == null)) {
                        Box(Modifier.fillMaxWidth().padding(0.dp).background(p.line).heightIn(min = 0.5.dp, max = 0.5.dp))
                    }
                    Row(
                        Modifier.fillMaxWidth()
                            .background(if (first) p.ink else if (on) p.bubble else p.surface)
                            .clickable { if (multi) ticked = if (on) ticked - i else (ticked + i).sorted() else a.pick(card, listOf(i)) }
                            .padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (multi) Checkbox(
                            checked = on,
                            onCheckedChange = { ticked = if (on) ticked - i else (ticked + i).sorted() },
                            colors = if (first) androidx.compose.material3.CheckboxDefaults.colors(checkedColor = p.onInk, uncheckedColor = p.onInk.copy(alpha = 0.72f), checkmarkColor = p.ink) else androidx.compose.material3.CheckboxDefaults.colors(),
                        )
                        Column(Modifier.weight(1f).padding(vertical = 2.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(label, fontWeight = FontWeight.Medium, color = if (first) p.onInk else p.ink, modifier = Modifier.weight(1f, fill = false))
                                if (tag) RecommendedTag(onDark = first)
                            }
                            o.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkMuted) }
                        }
                        if (!proposal) IconButton(onClick = { asking = if (asking == i) null else i }) { Icon(Glyphs.Help, tr("Ask about this option"), tint = if (first) p.onInk.copy(alpha = 0.75f) else p.inkFaint.copy(alpha = 0.7f), modifier = Modifier.size(18.dp)) }
                    }
                    if (!proposal && asking == i) AskField(onSend = { a.explain(card.id, i, it) }, onClose = { asking = null }, key = card.id + ":" + i)
                    if (!proposal) QuestionThread(card.qa, i)
                }
            }
        }
        if (multi && ticked.isNotEmpty()) Button(onClick = { a.pick(card, ticked); ticked = emptyList() }) { Text(if (ticked.size == 1) tr("Send") else tr("Send {n}", "n" to ticked.size)) }
        val reminds = opts.indices.filter { opts[it].isRemind }
        if (reminds.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            reminds.forEach { i ->
                val o = opts[i]
                val tag = RemindTimes.preview(o.at, o.atMs) ?: o.label
                AssistChip(onClick = { a.remindOption(card, i) }, label = { Text(tag) }, leadingIcon = { Icon(Icons.Filled.Notifications, null, Modifier.size(16.dp)) })
            }
        }
        card.commands.orEmpty().forEachIndexed { i, c ->
            var copied by remember(card.id, i) { mutableStateOf(false) }
            Row(
                Modifier.fillMaxWidth().background(p.bg, RoundedCornerShape(10.dp)).border(1.dp, p.line, RoundedCornerShape(10.dp))
                    .padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(c.label, fontWeight = FontWeight.Medium, color = p.ink, style = MaterialTheme.typography.bodyMedium)
                    Text(c.command, fontFamily = GeistMono, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    if (c.secret == true && (runSecret == null || c.where == "mac")) Text(tr("Asks for a secret: run it from the web."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                TextButton(
                    onClick = { clipboard.setText(AnnotatedString(c.command)); copied = true },
                    modifier = Modifier.semantics { contentDescription = tr("Copy the command") },
                ) {
                    Text(if (copied) tr("Copied") else tr("Copy"))
                }
                if (c.secret == true && c.where != "mac" && runSecret != null) TextButton(onClick = { runSecret(i) }) { Text(tr("Run")) }
                if (c.secret != true) TextButton(onClick = { a.run(card, i) }) { Text(if (c.where == "mac") tr("Run on computer") else tr("Run"), fontWeight = FontWeight.SemiBold) }
            }
        }
        card.approval?.takeIf { it.done == null }?.let { ap ->
            val clock = { ms: Double -> java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(ms.toLong())) }
            if (ap.gone()) Text(tr("The request expired at {time}. Pick New request below for a fresh one.", "time" to clock(ap.expires ?: ap.expired ?: 0.0)), style = MaterialTheme.typography.bodySmall, color = p.warn)
            else {
                Button(onClick = { a.openApproval(card) }) { Text(ap.label?.let { tr("Approve: {label}", "label" to it) } ?: tr("Open the approval page")) }
                ap.expires?.let { Text(tr("Valid until {time}.", "time" to clock(it)), style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
            }
        }
        card.tick?.let { t ->
            var on by rememberSaveable(card.id + ":tick") { mutableStateOf(t.on) }
            Row(Modifier.fillMaxWidth().clickable { on = !on; a.tick(card, on) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Checkbox(checked = on, onCheckedChange = { on = it; a.tick(card, it) })
                Text(if (t.label == "Report to Taskdesk") tr("Report to Taskdesk") else t.label, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
            }
            t.hint?.let { Text(tr(it), style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
        }
        card.browser?.let { u -> LiveBrowserButton(u) { a.openBrowser(u) } }
        Links(card, a)
    }
}

/** The pages of a several-questions card (ask_user `more`), like the web's and the iPhone's: the question, "‹ 1 of 3 ›",
 *  radio buttons or tick boxes, Other with a text field, Skip, and Next / Submit. Submit sends once. */
@Composable
private fun PagedQuestions(card: ChatEvent, send: (String) -> Unit) {
    val p = LocalPalette.current
    val pages = remember(card.id) { MultiAsk.pages(card) }
    // Goes on where it was: the picks, Other texts and the page stay as a draft of this card (Drafts.cardPages).
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val kept = remember(card.id) { dev.taskdesk.mobile.Drafts.cardPages(ctx, card.id)?.takeIf { it.states.size == pages.size } }
    var at by rememberSaveable(card.id) { mutableStateOf((kept?.at ?: 0).coerceIn(0, pages.size - 1)) }
    var states by remember(card.id) { mutableStateOf(kept?.states ?: List(pages.size) { MultiAsk.PageState() }) }
    LaunchedEffect(card.id, at, states) {
        val touched = at > 0 || states.any { it.skipped || it.picked.isNotEmpty() || it.other != null }
        dev.taskdesk.mobile.Drafts.setCardPages(ctx, card.id, if (touched) dev.taskdesk.mobile.Drafts.PagesDraft(at, states) else null)
    }
    var sent by rememberSaveable(card.id) { mutableStateOf(false) }
    val page = pages[at.coerceIn(0, pages.size - 1)]
    val st = states.getOrNull(at) ?: MultiAsk.PageState()
    val last = at == pages.size - 1
    val focus = remember { FocusRequester() }
    fun update(on: Int = at, f: (MultiAsk.PageState) -> MultiAsk.PageState) { states = states.mapIndexed { i, x -> if (i == on) f(x) else x } }
    fun next(skip: Boolean) {
        if (sent) return
        val nextStates = if (skip) states.mapIndexed { i, x -> if (i == at) MultiAsk.PageState(skipped = true) else x } else states
        if (skip) states = nextStates
        if (!last) { at += 1; return }
        sent = true
        send(MultiAsk.text(pages, nextStates))
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Markdown(page.question, card = true) }
        IconButton(onClick = { at -= 1 }, enabled = at > 0) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, tr("Previous question"), tint = if (at > 0) p.ink else p.inkFaint) }
        Text(tr("{n} of {count}", "n" to at + 1, "count" to pages.size), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        IconButton(onClick = { at += 1 }, enabled = !last) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, tr("Next question"), tint = if (!last) p.ink else p.inkFaint) }
    }
    val multi = page.multi == true
    @Composable
    fun row(k: Int, label: String, description: String?) {
        val on = if (k < 0) st.other != null else k in st.picked
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(1.dp, if (on) p.ink else p.line, RoundedCornerShape(10.dp))
                .clickable { update { MultiAsk.pick(page, it, k) } }
                .padding(start = 4.dp, top = 4.dp, bottom = 4.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (multi) Checkbox(checked = on, onCheckedChange = { update { MultiAsk.pick(page, it, k) } })
            else RadioButton(selected = on, onClick = { update { MultiAsk.pick(page, it, k) } })
            Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                Text(label, fontWeight = FontWeight.Medium, color = p.ink)
                description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
            }
        }
    }
    page.options.forEachIndexed { k, o -> row(k, o.label, o.description) }
    row(-1, tr("Other"), null)
    if (st.other != null) {
        // One field per page, its writes bound to its own page: the keyboard commits its text once more when the field
        // loses focus (Next), and that late write must not land on the next page as its Other.
        val here = at
        key(here) {
            OutlinedTextField(
                value = st.other,
                onValueChange = { v -> update(here) { if (it.other == null && here != at) it else it.copy(other = v, skipped = false) } },
                placeholder = { Text(tr("Write your own answer")) },
                maxLines = 6,
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        }
        LaunchedEffect(at) { runCatching { focus.requestFocus() } }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        OutlinedButton(onClick = { next(skip = true) }, enabled = !sent) { Text(tr("Skip")) }
        Button(onClick = { next(skip = false) }, enabled = MultiAsk.answered(st) && !sent) {
            Text(if (sent) tr("Sent") else if (last) tr("Submit") else tr("Next##step"))
        }
    }
}

/** The icon in a "Taskdesk suggests" card's head: a Bot takeover shows the Bot; the other kinds none yet. */
private fun proposalIcon(kind: String?): androidx.compose.ui.graphics.vector.ImageVector? = when (kind) {
    "takeover" -> Glyphs.SmartToy
    "risky-login", "hard-site", "site-blocked" -> Glyphs.ErrorCircle
    else -> null
}

/** A card's link chips: a tap opens the link the set way (Settings › App › Links › Open links in), holding it the other way once. */
@OptIn(ExperimentalLayoutApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun Links(card: ChatEvent, a: CardActions) {
    val links = dev.taskdesk.mobile.CardParts.extraLinks(card.links.orEmpty(), { it.url }, card.question, card.context, card.summary)
    if (links.isEmpty()) return
    val ctx = androidx.compose.ui.platform.LocalContext.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        links.forEach { l ->
            Text(
                l.label.ifBlank { l.url }, maxLines = 1, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.clip(androidx.compose.foundation.shape.RoundedCornerShape(20.dp))
                    .combinedClickable(
                        onClick = { a.openUrl(l.url) },
                        onLongClick = { dev.taskdesk.mobile.LinkOpening.open(ctx, l.url, inApp = !dev.taskdesk.mobile.LinkOpening.inApp.value) },
                        onLongClickLabel = tr("Open it the other way"),
                    )
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            )
        }
    }
}

/** The open done card: the summary, the to-dos, the next steps as one list with boxes (one tap ticks, Go on sends the
 *  ticked ones together), "?" per step, reminders as bell chips, Archive below. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OpenDoneCard(card: ChatEvent, a: CardActions) {
    val p = LocalPalette.current
    val steps = card.nextSteps.orEmpty()
    val s = Cards.doneSteps(steps)
    var ticked by rememberSaveable(card.id) { mutableStateOf(listOf<Int>()) }
    var asking by rememberSaveable(card.id) { mutableStateOf<Int?>(null) }
    RaisedCard(tr("Done"), strong = true) {
        Markdown(card.summary.orEmpty(), card = true)
        Links(card, a)
        if (!card.todos.isNullOrEmpty()) Section(tr("Your to-dos"))
        card.todos.orEmpty().forEachIndexed { i, t ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = t.done == true, onCheckedChange = { a.todo(i, it) })
                Text(t.text, color = if (t.done == true) p.inkFaint else p.ink, style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (s.primary != null) Section(tr("Next steps"))
        val ordered = listOfNotNull(s.primary).plus(s.more)
        if (ordered.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp))) {
                ordered.forEachIndexed { idx, i ->
                    val st = steps[i]
                    val on = i in ticked
                    val first = i == s.primary
                    if (idx > 0 && !(idx == 1 && ordered.first() == s.primary)) {
                        Box(Modifier.fillMaxWidth().background(p.line).heightIn(min = 0.5.dp, max = 0.5.dp))
                    }
                    Row(
                        Modifier.fillMaxWidth()
                            .background(if (first) p.ink else if (on) p.bubble else p.surface)
                            .clickable { ticked = if (on) ticked - i else (ticked + i).sorted() }
                            .padding(end = 4.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = on,
                            onCheckedChange = { ticked = if (on) ticked - i else (ticked + i).sorted() },
                            colors = if (first) androidx.compose.material3.CheckboxDefaults.colors(checkedColor = p.onInk, uncheckedColor = p.onInk.copy(alpha = 0.72f), checkmarkColor = p.ink) else androidx.compose.material3.CheckboxDefaults.colors(),
                        )
                        Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(recommended(st.label).first, fontWeight = FontWeight.Medium, color = if (first) p.onInk else p.ink, modifier = Modifier.weight(1f, fill = false))
                                if (first && steps.size > 1) RecommendedTag(onDark = true)
                            }
                            st.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkMuted) }
                            if (st.kind == "new") Text(tr("New chat"), style = MaterialTheme.typography.labelSmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkFaint)
                        }
                        IconButton(onClick = { asking = if (asking == i) null else i }) { Icon(Glyphs.Help, tr("Ask about this next step"), tint = if (first) p.onInk.copy(alpha = 0.75f) else p.inkFaint.copy(alpha = 0.7f), modifier = Modifier.size(18.dp)) }
                    }
                    if (asking == i) AskField(onSend = { a.explain(card.id, i, it) }, onClose = { asking = null }, placeholder = tr("Your question on this next step. Empty asks for an explanation"), key = card.id + ":" + i)
                    QuestionThread(card.qa, i)
                }
            }
        }
        // With only reminders the first one is the main button, before Archive (an archived task gets no reminder;
        // web/dock.ts doneSteps `main`).
        val remindMain = s.primary == null && s.remind.isNotEmpty()
        val chips = if (remindMain) s.remind.drop(1) else s.remind
        if (chips.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            chips.forEach { i ->
                val st = steps[i]
                val tag = RemindTimes.preview(st.at, st.atMs) ?: st.label
                AssistChip(onClick = { a.remindStep(i) }, label = { Text(tag) }, leadingIcon = { Icon(Icons.Filled.Notifications, null, Modifier.size(16.dp)) })
            }
        }
        // Wrap between buttons first. At large font sizes the reminder itself can grow taller.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (ticked.isNotEmpty()) Button(onClick = { a.next(card, ticked); ticked = emptyList() }) { Text(if (ticked.size == 1) tr("Go on") else tr("Go on with {n}", "n" to ticked.size)) }
            if (remindMain) Button(onClick = { a.remindStep(s.remind[0]) }) {
                Icon(Icons.Filled.Notifications, null, Modifier.size(16.dp))
                // The time the server read when the card went up ("Remind me tomorrow 9:00"), else the agent's label.
                val first = steps[s.remind[0]]
                Text(" " + (RemindTimes.preview(first.at, first.atMs)?.let { tr("Remind me {when}", "when" to it) } ?: first.label), textAlign = TextAlign.Center)
            }
            OutlinedButton(onClick = a.archive) { Text(tr("Archive##verb")) }
        }
    }
}

/** A past question card, folded to the question and how it was answered; a tap shows it whole with the pick ticked. */
@Composable
fun PastAskCard(e: ChatEvent, answer: Cards.Answer?, openUrl: (String) -> Unit = {}) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val opts = e.options.orEmpty()
    val how = when {
        e.closed != null -> tr("Closed: {reason}", "reason" to e.closed)
        e.byOrchestrator == true -> tr("Answered by Taskdesk")
        answer == null && e.answered != true -> tr("Not answered")
        answer == null -> tr("Answered")
        answer.picked.isNotEmpty() -> answer.picked.joinToString(", ") { opts[it].label }
        else -> tr("You replied below")
    }
    Column(
        Modifier.fillMaxWidth().border(0.5.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = !open }.padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (open) Markdown(e.question.orEmpty()) else Text(e.question.orEmpty().replace(Regex("[*_`#]"), ""), color = p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (open) {
            e.context?.takeIf { it.isNotBlank() }?.let { Markdown(it, muted = true, card = true) }
            QuestionThread(e.qa, null)
            opts.forEachIndexed { i, o ->
                if (!o.isRemind) {
                    val picked = answer?.picked?.contains(i) == true
                    IconLabel(icon = {
                        if (picked) Icon(Icons.Filled.Check, tr("Selected"), Modifier.size(IconSize.inline), tint = p.ink)
                        else Spacer(Modifier.size(IconSize.inline))
                    }, style = MaterialTheme.typography.bodyMedium) {
                        Text(o.label, color = if (picked) p.ink else p.inkFaint, style = MaterialTheme.typography.bodyMedium)
                    }
                    QuestionThread(e.qa, i)
                }
            }
            e.links.orEmpty().forEach { l ->
                Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { openUrl(l.url) }.padding(vertical = 2.dp))
            }
        }
        AnswerLine(how, arrow = answer?.picked?.isNotEmpty() == true)
        answer?.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
    }
}

/** An older done card: the summary's first sentence and the picked step(s) with the note; a tap shows it whole. */
@Composable
fun PastDoneCard(e: ChatEvent, answer: Cards.DoneAnswer?, openUrl: (String) -> Unit = {}) {
    val p = LocalPalette.current
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    val steps = e.nextSteps.orEmpty()
    val pickedIndices = (if (!e.chosenMany.isNullOrEmpty()) e.chosenMany else listOfNotNull(e.chosen)).toSet()
    val picked = pickedIndices.mapNotNull { steps.getOrNull(it)?.label }
    Column(
        Modifier.fillMaxWidth().border(0.5.dp, p.line, RoundedCornerShape(12.dp)).clickable { open = !open }.padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(tr("Done"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted, fontWeight = FontWeight.SemiBold)
        if (open) Markdown(e.summary.orEmpty()) else Text(Cards.firstSentence(e.summary.orEmpty()), color = p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (picked.isNotEmpty()) AnswerLine(picked.joinToString(", "))
        answer?.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
        if (open) {
            QuestionThread(e.qa, null)
            e.todos?.takeIf { it.isNotEmpty() }?.let { todos ->
                todos.forEach { t ->
                    val done = t.done == true
                    IconLabel(icon = {
                        if (done) Icon(Icons.Filled.Check, tr("Done"), Modifier.size(IconSize.inline), tint = p.ink)
                        else Spacer(Modifier.size(IconSize.inline))
                    }, style = MaterialTheme.typography.bodyMedium) {
                        Text(t.text, color = if (done) p.inkMuted else p.ink, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            steps.forEachIndexed { i, st ->
                val on = i in pickedIndices
                IconLabel(icon = {
                    if (on) Icon(Icons.Filled.Check, tr("Selected"), Modifier.size(IconSize.inline), tint = p.ink)
                    else Spacer(Modifier.size(IconSize.inline))
                }, style = MaterialTheme.typography.bodyMedium) {
                    Text(st.label, color = if (on) p.ink else p.inkFaint, style = MaterialTheme.typography.bodyMedium)
                }
                QuestionThread(e.qa, i)
            }
            e.links.orEmpty().forEach { l ->
                Text(l.label, color = p.ink, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { openUrl(l.url) }.padding(vertical = 2.dp))
            }
        }
    }
}

@Composable
private fun Section(label: String) {
    Text(label.uppercase(), style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.inkFaint, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(top = 6.dp))
}

private val RECOMMEND = Regex("recommend", RegexOption.IGNORE_CASE)
private val RECOMMEND_SUFFIX = Regex("\\s*[(\\[]\\s*recommended\\s*[)\\]]\\s*$|\\s*[·-]\\s*recommended\\s*$", RegexOption.IGNORE_CASE)

/** An option label without its "(Recommended)" suffix, and whether it had one: the card shows a tag instead. */
internal fun recommended(label: String): Pair<String, Boolean> {
    val m = RECOMMEND_SUFFIX.find(label) ?: return label to false
    return label.removeRange(m.range).trimEnd() to true
}

/** The small "Recommended" tag of the web's dock (dock-rec). */
@Composable
private fun RecommendedTag(onDark: Boolean = false) {
    val p = LocalPalette.current
    Text(tr("Recommended"), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = if (onDark) p.onInk.copy(alpha = 0.72f) else p.inkFaint)
}

/** A card's form (`fields`): one box per value only the person has, Send answers the card with "label: value" lines. */
@Composable
private fun CardForm(cardId: String, fields: List<dev.taskdesk.mobile.api.CardFieldItem>, send: (String) -> Unit) {
    val p = LocalPalette.current
    // What was typed stays as a draft of this card (Drafts.cardFields): leaving the task never loses it.
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var values by rememberSaveable(cardId) {
        mutableStateOf(dev.taskdesk.mobile.Drafts.cardFields(ctx, cardId)?.takeIf { it.size == fields.size } ?: fields.map { it.value.orEmpty() })
    }
    LaunchedEffect(cardId, values) { dev.taskdesk.mobile.Drafts.setCardFields(ctx, cardId, values.takeIf { v -> v.any { it.isNotBlank() } }) }
    val ready = values.any { it.isNotBlank() }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        fields.forEachIndexed { i, f ->
            androidx.compose.material3.OutlinedTextField(
                value = values.getOrElse(i) { "" },
                onValueChange = { v -> values = values.toMutableList().also { it[i] = v } },
                label = { Text(f.label) },
                placeholder = f.placeholder?.let { { Text(it, color = p.inkFaint) } },
                singleLine = f.kind != "long",
                minLines = if (f.kind == "long") 3 else 1,
                textStyle = if (f.kind == "code") MaterialTheme.typography.bodyLarge.copy(fontFamily = GeistMono) else MaterialTheme.typography.bodyLarge,
                keyboardOptions = if (f.kind == "code") androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Ascii, autoCorrectEnabled = false) else androidx.compose.foundation.text.KeyboardOptions.Default,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Button(enabled = ready, onClick = { send(dev.taskdesk.mobile.CardParts.fieldsReply(fields.map { it.label }, values)) }) { Text(tr("Send")) }
        }
    }
}

@Composable
private fun AnswerLine(text: String, arrow: Boolean = true, muted: Boolean = false) {
    val p = LocalPalette.current
    val style = if (muted) MaterialTheme.typography.bodySmall else MaterialTheme.typography.labelMedium
    val color = if (muted) p.inkFaint else p.ink
    val label: @Composable () -> Unit = { Text(text, style = style, color = color, fontWeight = if (muted) null else FontWeight.Medium) }
    if (arrow) IconLabel(icon = { Icon(Icons.AutoMirrored.Filled.ArrowForward, null, Modifier.size(IconSize.inline), tint = color) }, style = style, text = label)
    else label()
}
