package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.Attachments
import dev.taskdesk.mobile.PreviewSeen
import dev.taskdesk.mobile.PreviewTap
import dev.taskdesk.mobile.LinkCard
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FabPosition
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.Cards
import dev.taskdesk.mobile.ChatHistory
import dev.taskdesk.mobile.ChatLinks
import dev.taskdesk.mobile.ChatScroll
import dev.taskdesk.mobile.Cites
import dev.taskdesk.mobile.Drafts
import dev.taskdesk.mobile.Media
import dev.taskdesk.mobile.PlanRules
import dev.taskdesk.mobile.Priority
import dev.taskdesk.mobile.QueuedEdit
import dev.taskdesk.mobile.Quote
import dev.taskdesk.mobile.Quotes
import dev.taskdesk.mobile.Reactions
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.ToolGroups
import dev.taskdesk.mobile.ToolInputJson
import dev.taskdesk.mobile.TurnFold
import dev.taskdesk.mobile.View
import dev.taskdesk.mobile.ViewRule
import dev.taskdesk.mobile.VoiceOutbox
import dev.taskdesk.mobile.VoiceRules
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.TaskItem
import kotlinx.coroutines.launch

/** The rows the phone shows; empty rows stay out. Orchestrator notes join the step groups (ToolGroups.runs). */
fun shownEvents(events: List<ChatEvent>): List<ChatEvent> =
    events.filter { e ->
        when (e.kind) {
            // A voice message has no text until it is transcribed. A question on a card (server/cardqa.ts) shows in the
            // card with its answer, not as a bubble (while it waits in the queue it stays, to take it back).
            "user" -> (!e.text.isNullOrBlank() || e.voice != null) && (e.cardQ == null || e.queued == true)
            "assistant" -> !e.text.isNullOrBlank()
            "orchestrator" -> true
            // The step list's own tool calls and tool loading (`quiet`): the steps line above the reply box shows the list.
            // A thought that still runs is the working line ("Thinking"), not a second row labelled "Thought".
            "tool" -> e.quiet != true && !ToolGroups.isLiveThought(e)
            else -> true
        }
    }

/** Holds finished/closed decision stacks right above the reply that answered them (or at the end of the chat where
 *  StackDock was), matching web/chatitems.ts and ios/Taskdesk/ChatModel.swift. */
fun orderPastCards(events: List<ChatEvent>): List<ChatEvent> {
    val out = ArrayList<ChatEvent>(events.size)
    val held = ArrayList<ChatEvent>()
    val isReply = { e: ChatEvent -> e.kind == "user" && e.by != "orchestrator" }
    for (e in events) {
        if (isReply(e) && held.isNotEmpty()) {
            out.addAll(held)
            held.clear()
        }
        if (e.kind == "stack" && (!e.closed.isNullOrEmpty() || e.cards.orEmpty().none(dev.taskdesk.mobile.Stacks::waiting))) {
            held.add(e)
        } else {
            out.add(e)
        }
    }
    out.addAll(held)
    return out
}

/** What the chat menu does for the open task. */
class TaskActions(
    val later: (Long) -> Unit,
    val archive: () -> Unit,
    val unarchive: () -> Unit,
    val stop: () -> Unit,
    val resume: () -> Unit,
    val rename: (String) -> Unit,
    /** The model picker: `provider` "auto" for Automatic. */
    val model: (provider: String, model: String?) -> Unit,
    /** The model's options (reasoning, speed, …): the whole set of picks (the task action `traits`). */
    val traits: (Map<String, kotlinx.serialization.json.JsonPrimitive>) -> Unit = {},
    /** Automatic's mode for this chat only (`economy`, `balanced`, `quality`; the task action `route-mode`). */
    val routeMode: (String) -> Unit = {},
    /** Pin or unpin the open chat for me (POST /api/tasks/:id/pin). */
    val pin: (Boolean) -> Unit = {},
    /** Continues a limited chat on another ready provider (POST /api/tasks/:id/model with model ""). */
    val continueOn: (dev.taskdesk.mobile.api.LimitOffer, (Boolean) -> Unit) -> Unit = { _, done -> done(false) },
    /** The person's default Automatic mode (Settings › AI providers › Automatic choice prefers). */
    val personRouteMode: String = "balanced",
    /** Loads Linear issues mentioned in this chat (GET /api/tasks/:id/linear). */
    val loadLinear: (suspend (String) -> List<dev.taskdesk.mobile.api.LinearIssue>)? = null,
    /** Loads ready providers to continue a limited chat (GET /api/providers?offersFor=...). */
    val loadLimitOffers: (suspend (String?, Boolean) -> List<dev.taskdesk.mobile.api.LimitOffer>)? = null,
    val loadModels: () -> Unit,
    /** Report a bug about this task (its steps can go along). */
    val reportBug: () -> Unit = {},
    /** Export as Markdown: the chat as a .md file in the share sheet. */
    val exportMarkdown: () -> Unit = {},
    /** Priority on (`minutes`: null or 0 until turned off) or off (Priority.kt). */
    val priority: (on: Boolean, minutes: Int?) -> Unit = { _, _ -> },
    /** A task that waits for room starts on the server now (POST /api/tasks/:id/start-now). */
    val startNow: () -> Unit = {},
    /** One call of the chat (compact, place, send-now, cancel-queued, unremind); the callback says whether it went through. */
    val act: (name: String, body: Map<String, Any?>, done: (Boolean) -> Unit) -> Unit = { _, _, _ -> },
    /** Reads the places for "Runs on". */
    val loadPlaces: () -> Unit = {},
)

/** The reply box's side: send (text, files, a voice message) and dictation. */
class ReplyActions(
    val send: (text: String, askId: String?, files: List<android.net.Uri>, voice: ByteArray?, failed: (String) -> Unit) -> Unit,
    val dictate: (ByteArray, (String) -> Unit) -> Unit,
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ChatScreen(
    task: TaskItem?,
    events: List<ChatEvent>,
    sending: Boolean,
    error: String?,
    cards: CardActions,
    actions: TaskActions,
    reply: ReplyActions,
    offline: Boolean,
    voiceOn: Boolean,
    models: List<Model>,
    onBack: () -> Unit,
    /** False until the model list answered: the model picker shows loading rows until then. */
    modelsLoaded: Boolean = true,
    /** The providers (their logos and names in the model picker) and the favourite models (♥ in the picker). */
    providers: List<dev.taskdesk.mobile.api.ProviderUsage> = emptyList(),
    favorites: List<dev.taskdesk.mobile.ModelRows.Pick> = emptyList(),
    onToggleFavorite: (dev.taskdesk.mobile.ModelRows.Pick) -> Unit = {},
    approvals: (@Composable () -> Unit)? = null,
    /** The server browser's live view (only when the server has one). */
    openBrowser: (() -> Unit)? = null,
    /** Opens a page of the preview (the task's `previews`): beside the chat or full screen (MainActivity). */
    openPreview: ((TaskItem.PreviewRef) -> Unit)? = null,
    /** Opens another task (an activity row's link: the task a split made, the one it merged into). */
    openTask: ((String) -> Unit)? = null,
    /** For the Previews list's dev servers (GET/POST /api/tasks/:id/devservers); null: no Dev servers section. */
    previewApi: dev.taskdesk.mobile.api.Api? = null,
    /** Who this phone acts as (a person id): a reply to their own message quotes "my message". */
    me: String? = null,
    /** The preview stands beside the chat (a foldable, two screens, a tablet): a page the agent opens shows there at once. */
    previewBeside: Boolean = false,
    /** The places for "Runs on" (read when the menu opens). */
    places: List<dev.taskdesk.mobile.api.Place> = emptyList(),
    /** Developer (Settings › Optional features, PersonalPrefs.developer): off, no Compact session and no Runs on in the
     *  menu, like the web, where both are Developer details. */
    developer: Boolean = true,
    /** The task's Bot stats when it is a Bot: its tiles show at the top of the chat. */
    bot: dev.taskdesk.mobile.api.BotStats? = null,
    /** A Bot's sheet (BotSheet): settings, work list and routines; shown while `working` is set. */
    botSheet: (@Composable (onDismiss: () -> Unit) -> Unit)? = null,
    /** Shared server: a person's name by id (GET /api/people), for quotes and the author above someone else's message. */
    nameOf: (String) -> String = { it },
    /** Shared server: the owner of a teammate's task (null for my own tasks). */
    owner: dev.taskdesk.mobile.api.PersonItem? = null,
    /** The limit row's button: the account switcher (`login`: the task waits for an expired login). */
    onAccounts: ((login: Boolean) -> Unit)? = null,
    /** A wide screen: the top-left button hides or shows the list instead of going back (WideFrame.kt). */
    wide: WideToggle? = null,
    /** Counts up when Ctrl+R asks for the reply box (a hardware keyboard, Wide.kt `Shortcuts`). */
    replyFocus: Int = 0,
    /** Counts up when H asks for Later's times (a hardware keyboard, PhoneKeys.kt): the ⋯ menu opens. */
    keyLater: Int = 0,
    /** A card's number pressed (PhoneKeys.kt): (a count that goes up, the number 1…9). */
    keyPick: Pair<Int, Int>? = null,
    /** Shared into this task from another app ("Share to…", SharePickerScreen.kt): its text and files go into the reply box. */
    sharedIn: dev.taskdesk.mobile.Store.Shared? = null,
    onSharedTaken: () -> Unit = {},
    /** The chat has been read from the server at least once (#1417). */
    chatLoaded: Boolean = true,
    /** First load failed with nothing cached: shown in place of placeholders with Try again (#1417). */
    loadError: String? = null,
    /** Tapped "Try again" after a failed first load (#1417). */
    onRetryLoad: () -> Unit = {},
    /** The setup session's checklist (setup/SetupChecklist.kt): its top bar action, shown only in that task's chat. */
    setupAction: (@Composable () -> Unit)? = null,
    /** The open task's id, also before its row is loaded: the reply box's recording belongs to it (Recordings). */
    boxId: String = task?.id.orEmpty(),
    /** The person's "Steps in the chat" in effect (Me.chatSteps: fold, all or hide; null from an older server: fold). */
    chatSteps: String? = null,
    tabs: List<TaskItem>,
    own: Boolean,
    fullContext: Boolean,
    people: List<dev.taskdesk.mobile.api.PersonItem>,
    openChat: (String) -> Unit,
    archiveSide: (TaskItem) -> Unit,
    branch: (String?) -> Unit,
    deleteChat: () -> Unit,
    navigate: (String) -> Unit,
) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    // Hoist nullable properties into plain locals so remember/LaunchedEffect varargs stay flat for Kotlin K2 DFA.
    val taskId = task?.id
    val taskTurnStartedAt = task?.turnStartedAt
    val taskProvider = task?.provider
    val taskLocalPages = task?.localBrowserPages
    val taskPreviews = task?.previews
    val taskPages = task?.effectiveLocalBrowserPages.orEmpty()
    val archived = task?.status == "archived"
    val loadState = dev.taskdesk.mobile.ChatLoad.state(chatLoaded, events.isNotEmpty(), loadError)
    // The open card (web/dock.ts): drawn whole as the last thing in the chat, right above the reply box.
    val dock = Cards.dockOf(events, task != null && !archived, me)
    val dockCard = dock.card
    val dockCardId = dockCard?.id
    val answers = Cards.cardAnswers(events)
    val doneAnswers = Cards.doneAnswers(events)
    // A message that only picked an option or a step is not shown again as a bubble: its card shows the pick.
    val picks = answers.values.filter { it.picked.isNotEmpty() }.map { it.evId }.toSet() + doneAnswers.values.map { it.evId }
    var cancelled by remember(taskId) { mutableStateOf(emptySet<String>()) }
    // A Bot takeover card is only for the person it is offered to (Cards.proposalShown); for everyone else it is not shown.
    val rowsAll = orderPastCards(shownEvents(events).filter { it.id != dockCardId && it.id !in picks && it.hidden == null && it.id !in cancelled && (it.kind != "ask" || Cards.proposalShown(it.proposal, me)) })
    // Tool calls and commands in a row show as one group (ToolGroups.kt, ui/ToolSteps.kt): the run's first row stands for it.
    val toolRuns = remember(rowsAll) { ToolGroups.runs(rowsAll) }
    val rows = remember(rowsAll, toolRuns) { ToolGroups.collapse(rowsAll, toolRuns) }
    val archiveUnder = if (task == null) null else Cards.replyArchive(events, dock, task.busy, task.status)
    // The person's "Steps in the chat" (TurnFold.kt, web/turnfold.ts): finished turns fold into one line "Worked for
    // 2m 3s", or steps leave the chat. A turn that still runs never folds.
    val live = task != null && (task.busy || task.status == "working")
    val stepsMode = TurnFold.Mode.of(chatSteps) ?: TurnFold.Mode.FOLD
    val shown = remember(rows, toolRuns, stepsMode, live, taskTurnStartedAt) { TurnFold.shown(rows, toolRuns, stepsMode, live, taskTurnStartedAt) }
    val turnFiles = remember(rows, toolRuns, shown, live, taskTurnStartedAt) { TurnFold.turnFiles(rows, toolRuns, shown, live, taskTurnStartedAt) }
    var openTurns by remember(taskId) { mutableStateOf(emptySet<String>()) }
    var loadedFolds by remember(taskId) { mutableStateOf<Map<String, List<ChatEvent>>>(emptyMap()) }
    var loadingFolds by remember(taskId) { mutableStateOf<Set<String>>(emptySet()) }
    var changesDialogFiles by remember(taskId) { mutableStateOf<List<String>?>(null) }
    // One scroll state per chat, never kept from another task or an earlier visit: a chat always opens at its bottom.
    val list = remember(taskId) { LazyListState() }
    // The draft and its quote are kept per task on this phone (Drafts.kt): leaving the task or the app keeps them.
    var draft by remember(taskId) { mutableStateOf(if (taskId != null) Drafts.get(ctx, taskId) else "") }
    LaunchedEffect(taskId, draft) { if (taskId != null) Drafts.set(ctx, taskId, draft) }
    var menu by remember { mutableStateOf(false) }
    var details by remember(boxId) { mutableStateOf(false) }
    var terminal by remember(boxId) { mutableStateOf<Map<String, Any?>?>(null) }
    var folderRef by remember(boxId) { mutableStateOf(false) }
    var folderRefFromAt by remember(boxId) { mutableStateOf(false) }
    val own = task != null && (task.owner == null || task.owner == me)
    val canRun = own && previewApi != null && !offline && !archived && task?.incognito != true && (task?.place == null || task.place == "mac")
    var renaming by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    val switchKey = if (task == null) "" else "${task.id}:${task.pending}:${task.provider}"
    val limitKey = if (task == null) "" else "${task.id}:${task.pending}:${task.status}:${task.provider}:${task.place}:${owner == null}"
    var linearIssues by remember(taskId) { mutableStateOf<List<dev.taskdesk.mobile.api.LinearIssue>>(emptyList()) }
    var showLinear by remember(taskId) { mutableStateOf(false) }
    var limitOffers by remember(taskId) { mutableStateOf<List<dev.taskdesk.mobile.api.LimitOffer>>(emptyList()) }
    var switchingTo by remember(switchKey) { mutableStateOf<String?>(null) }
    LaunchedEffect(taskId, events.size, actions.loadLinear) {
        val id = taskId ?: return@LaunchedEffect
        val loader = actions.loadLinear ?: return@LaunchedEffect
        kotlinx.coroutines.delay(250)
        linearIssues = loader(id)
    }
    LaunchedEffect(limitKey, actions.loadLimitOffers) {
        switchingTo = null
        val t = task
        val loader = actions.loadLimitOffers
        if (t == null || archived || t.status != "input" || t.pending != "limit" || t.incognito == true || t.limitLogin == true || owner != null || loader == null) {
            limitOffers = emptyList()
            return@LaunchedEffect
        }
        val away = t.place != null && t.place != "mac"
        limitOffers = loader(t.provider, away)
    }
    var showLinks by remember { mutableStateOf(false) }
    var files by remember(taskId) { mutableStateOf<List<android.net.Uri>>(emptyList()) }
    val speaker = rememberMessageSpeaker()
    var pendingReacts by remember(taskId) { mutableStateOf<Map<String, List<Reactions.Pending>>>(emptyMap()) }
    var editingQueued by remember(taskId) { mutableStateOf(emptySet<String>()) }
    val replies = remember(events) { Cites.repliesTo(events) }
    val cites = remember(events, me, nameOf) { Cites.resolveAll(events, me, nameOf) }
    // A share sent into this task: the files attached, the text in the box, ready for my message (like WhatsApp).
    LaunchedEffect(taskId, sharedIn) {
        val s = sharedIn ?: return@LaunchedEffect
        if (taskId == null) return@LaunchedEffect
        if (s.text.isNotBlank()) draft = if (draft.isBlank()) s.text else draft.trimEnd() + "\n\n" + s.text
        files = files + s.uris.filter { it !in files }
        onSharedTaken()
    }
    // Reply to one earlier message (web/quote.ts, like WhatsApp): the quote sits above the reply box until it is sent or
    // removed, and is kept per task like the draft.
    val savedQuote = remember(taskId) { if (taskId != null) Drafts.quote(ctx, taskId) else null }
    var quoteWho by remember(taskId) { mutableStateOf(savedQuote?.who) }
    var quoteText by remember(taskId) { mutableStateOf(savedQuote?.excerpt.orEmpty()) }
    var quoteId by remember(taskId) { mutableStateOf(savedQuote?.eventId.orEmpty()) }
    val quote = quoteWho?.let { Quote(it, quoteText) }
    fun setQuote(q: Quote?, id: String = "") {
        quoteWho = q?.who; quoteText = q?.excerpt.orEmpty(); quoteId = id
        if (taskId != null) Drafts.setQuote(ctx, taskId, q?.let { Drafts.SavedQuote(it.who, it.excerpt, id) })
    }
    var remindAt by remember { mutableStateOf(false) }
    var sendingNow by remember(taskId) { mutableStateOf(emptySet<String>()) }
    var voiceBusy by remember(taskId) { mutableStateOf(emptySet<String>()) }
    val outbox by VoiceOutbox.items.collectAsState()
    val unsent = if (taskId != null) outbox.filter { it.taskId == taskId && it.newTask == null && !it.sent } else emptyList()
    val scope = rememberCoroutineScope()
    val boxFocus = remember { FocusRequester() }
    var focusAsk by remember { mutableStateOf(0) }
    LaunchedEffect(focusAsk) { if (focusAsk > 0) runCatching { boxFocus.requestFocus() } }
    LaunchedEffect(replyFocus) { if (replyFocus > 0) focusAsk++ }
    var menuByKey by remember { mutableStateOf(false) }
    LaunchedEffect(keyLater) { if (keyLater > 0 && taskId != null && !archived) { menuByKey = true; menu = true } }
    LaunchedEffect(keyPick) {
        val i = (keyPick ?: return@LaunchedEffect).second - 1
        dock.ask?.let { a ->
            val opts = a.options.orEmpty()
            opts.indices.filter { !opts[it].isRemind }.getOrNull(i)?.let { cards.pick(a, listOf(it)) }
            return@LaunchedEffect
        }
        dock.proposal?.let { pr -> if (i in pr.options.orEmpty().indices) cards.pick(pr, listOf(i)); return@LaunchedEffect }
        dock.done?.let { d ->
            val st = d.nextSteps.orEmpty()
            st.indices.filter { !st[it].isRemind }.getOrNull(i)?.let { cards.next(d, listOf(it)) }
        }
    }
    val editable = task != null && own && !offline && previewApi != null
    val canAdd = editable && !archived && task?.channel == null && task?.incognito != true
    var deleting by remember(boxId) { mutableStateOf(false) }
    var handover by remember(boxId) { mutableStateOf(false) }
    var clear by remember(boxId) { mutableStateOf(false) }
    var help by remember(boxId) { mutableStateOf(false) }
    var rewind by remember(boxId) { mutableStateOf<ChatEvent?>(null) }
    var choosing by remember(boxId) { mutableStateOf(false) }
    val checkpoints = remember(events, taskProvider) { if (task == null) emptyList() else events.filter { ChatHistory.checkpoint(task, it) }.asReversed() }
    val slash = editable && quote == null && files.isEmpty() && draft.startsWith("/")
    var commands by remember(boxId) { mutableStateOf<List<ChatHistory.Command>?>(null) }
    var slashError by remember(boxId) { mutableStateOf<String?>(null) }
    LaunchedEffect(slash, boxId) {
        val api = previewApi
        if (slash && api != null) {
            slashError = null
            try { commands = api.slashCommands(boxId) }
            catch (e: Exception) { slashError = e.message ?: tr("Try again") }
        }
    }
    fun pick(command: ChatHistory.Command) {
        val text = draft
        fun submit(action: String, data: Map<String, Any?> = emptyMap()) {
            actions.act(action, data) { if (it && draft == text) draft = "" }
        }
        when (command.run.kind) {
            "agent" -> draft = "/" + command.name + " "
            "output" -> submit("slash", mapOf("name" to command.name))
            "clear" -> clear = true
            "command" -> {
                when (command.run.id) {
                    "compact" -> return submit("compact")
                    "rewind" -> choosing = true
                    "model" -> { actions.loadModels(); picking = true }
                    "report-bug" -> actions.reportBug()
                    "account" -> navigate("accounts")
                    "settings" -> navigate("")
                    "connectors", "search" -> navigate(command.run.id)
                    "help" -> help = true
                    else -> { slashError = tr("Open this command on your computer."); return }
                }
                draft = ""
            }
        }
    }
    fun scrollToEvent(id: String) {
        val i = shown.indexOfFirst { it.id == id || (it is TurnFold.Shown.Turn && it.events.any { e -> e.id == id }) }
        (shown.getOrNull(i) as? TurnFold.Shown.Turn)?.let { openTurns = openTurns + it.id }
        if (i >= 0) scope.launch { list.animateScrollToItem(i) }
    }
    fun showQuoted(q: Quote, id: String = "", replyId: String? = null) {
        val at = rows.indexOfFirst { it.id == id }.takeIf { it >= 0 }
            ?: Quotes.sourceOf(rows.filter { it.kind == "user" || it.kind == "assistant" }, q, replyId)?.let { src -> rows.indexOfFirst { it.id == src.id } }
            ?: -1
        val target = rows.getOrNull(at)?.id ?: return
        scrollToEvent(target)
    }
    fun reactTo(eventId: String, emoji: String, on: Boolean) {
        if (offline || taskId == null || archived) return
        val pItem = Reactions.Pending(emoji, on)
        pendingReacts = pendingReacts + (eventId to (pendingReacts[eventId].orEmpty() + pItem))
        actions.act("react", mapOf("eventId" to eventId, "emoji" to emoji, "on" to on)) {
            val cur = pendingReacts[eventId].orEmpty()
            val idx = cur.indexOf(pItem)
            if (idx >= 0) {
                val next = cur.toMutableList().apply { removeAt(idx) }
                pendingReacts = if (next.isEmpty()) pendingReacts - eventId else pendingReacts + (eventId to next)
            }
        }
    }
    fun editQueuedMessage(e: ChatEvent) {
        if (offline || taskId == null || e.id in editingQueued) return
        editingQueued = editingQueued + e.id
        actions.act("cancel-queued", mapOf("eventId" to e.id)) { ok ->
            editingQueued = editingQueued - e.id
            if (ok) {
                cancelled = cancelled + e.id
                val restored = QueuedEdit.restore(e.text.orEmpty(), events, e.id)
                if (restored.quote != null) setQuote(restored.quote, restored.sourceId)
                if (restored.text.isNotEmpty()) {
                    draft = if (draft.isBlank()) restored.text else restored.text + "\n\n" + draft
                }
                focusAsk++
            }
        }
    }
    val newest = taskPages.firstOrNull()
    val newestAt = newest?.at
    var openedAt by remember(taskId) { mutableStateOf(if (taskId != null) PreviewSeen.seen(ctx, taskId) else null) }
    val previewSince = remember { PreviewSeen.since(ctx) }
    val unseen = PreviewSeen.unseen(taskPages, openedAt, previewSince)
    fun showPreview(pv: TaskItem.PreviewRef) {
        val tid = taskId ?: return
        PreviewSeen.mark(ctx, tid, pv.at)
        openedAt = PreviewSeen.seen(ctx, tid)
        openPreview?.invoke(pv)
    }
    var seenAt by remember(taskId) { mutableStateOf<Double?>(null) }
    LaunchedEffect(taskId, newestAt) {
        val at = newestAt ?: return@LaunchedEffect
        val seen = seenAt
        seenAt = maxOf(at, seen ?: at)
        if (seen == null || at <= seen || openPreview == null) return@LaunchedEffect
        if (previewBeside && newest != null) showPreview(newest)
    }
    val outerLinks = LocalUriHandler.current
    fun openLink(url: String) {
        val r = PreviewTap.of(url, taskPages)
        if (r !is PreviewTap.Result.Open && dev.taskdesk.mobile.LinkOpening.openInApp(url)) return
        when (r) {
            is PreviewTap.Result.Open -> if (openPreview != null) showPreview(r.preview) else runCatching { outerLinks.openUri(url) }
            PreviewTap.Result.ServerFile -> android.widget.Toast.makeText(ctx, tr("This file is on the server; ask the agent to open it in the local browser."), android.widget.Toast.LENGTH_LONG).show()
            PreviewTap.Result.Other -> runCatching { outerLinks.openUri(url) }
        }
    }
    val chatLinks = remember(taskId, taskLocalPages, taskPreviews, openPreview, outerLinks) {
        object : UriHandler { override fun openUri(uri: String) = openLink(uri) }
    }
    var cardFold by remember(taskId) { mutableStateOf<String?>(null) }
    var cardOpened by remember(taskId) { mutableStateOf<String?>(null) }
    var cardOpenedAt by remember(taskId) { mutableStateOf(0) }
    val sentAfter = dockCardId?.let { Cards.sentAfterCard(events, it) } ?: 0
    val folded = dockCardId?.let { Cards.cardFolded(it, sent = sentAfter, fold = cardFold, opened = cardOpened, openedAt = cardOpenedAt) } ?: false
    val openCards = remember(cards, chatLinks) {
        CardActions(
            { c, i -> dev.taskdesk.mobile.KeyHints.tapped(ctx, "option"); cards.pick(c, i) },
            cards.explain, cards.remindOption, cards.remindStep, cards.run, cards.next, cards.todo,
            { dev.taskdesk.mobile.KeyHints.tapped(ctx, "archive"); cards.archive() },
            { url -> if (PreviewTap.of(url, taskPages) == PreviewTap.Result.Other) cards.openUrl(url) else chatLinks.openUri(url) },
            cards.openBrowser, cards.answer, cards.stackPick, cards.stackUndo, cards.stackAsk, cards.stackClose, cards.tick, cards.openApproval,
        )
    }
    val total = shown.size + (if (dockCard != null) 1 else 0)
    var follow by remember(taskId) { mutableStateOf(true) }
    var leftAt by remember(taskId) { mutableStateOf<Int?>(null) }
    val dragged by list.interactionSource.collectIsDraggedAsState()
    val rowsNow by rememberUpdatedState(rows)
    LaunchedEffect(list) {
        snapshotFlow { list.canScrollForward to dragged }.collect { (more, drag) ->
            if (!more) { follow = true; leftAt = null }
            else if (drag && follow) { follow = false; leftAt = rowsNow.size }
        }
    }
    val lastMine = rows.lastOrNull()?.let { it.kind == "user" && it.id.startsWith("local-") } == true
    var scrolledFor by remember(taskId) { mutableStateOf("") }
    var cardFor by remember(taskId) { mutableStateOf<String?>(null) }
    LaunchedEffect(total, dockCardId, folded, lastMine) {
        val at = "$total/$dockCardId/$folded"
        val first = scrolledFor.isEmpty()
        if (lastMine) { follow = true; leftAt = null }
        if (total > 0 && at != scrolledFor && (follow || first)) {
            val newCard = !first && dockCardId != null && dockCardId != cardFor
            if (newCard) list.animateScrollToItem(total - 1) else list.scrollToItem(total - 1, Int.MAX_VALUE / 4)
        }
        cardFor = dockCardId
        scrolledFor = at
    }
    val showLimitCard = task != null && !archived && task.status == "input" && task.pending == "limit" && onAccounts != null
    val waitingRoom = task != null && !archived && task.placeWait != null && !task.busy
    val activeNoticeIds = remember(events, live, waitingRoom, showLimitCard) { activeNoticeIdsOf(events, live, waitingRoom, showLimitCard) }
    val hasPrioritizeNotice = remember(events, activeNoticeIds, waitingRoom) {
        waitingRoom && events.any { ev ->
            ev.id in activeNoticeIds && (ev.item as? dev.taskdesk.mobile.gen.NoticeItem)?.action?.key == dev.taskdesk.mobile.gen.ActionKey.PRIORITIZE
        }
    }
    val handleNoticeAction: (dev.taskdesk.mobile.gen.Action) -> Unit = { a ->
        when (a.key) {
            dev.taskdesk.mobile.gen.ActionKey.RETRY -> if (!a.arg.isNullOrEmpty()) reply.send(a.arg, null, emptyList(), null) {}
            dev.taskdesk.mobile.gen.ActionKey.SWITCH_ACCOUNT -> onAccounts?.invoke(false)
            dev.taskdesk.mobile.gen.ActionKey.SIGN_IN -> onAccounts?.invoke(true)
            dev.taskdesk.mobile.gen.ActionKey.MOVE -> {
                val target = places.firstOrNull { !it.isAuto && it.id != (task?.place ?: "mac") }
                if (target != null) actions.act("place", mapOf("place" to target.id)) {}
            }
            dev.taskdesk.mobile.gen.ActionKey.PRIORITIZE -> actions.startNow()
            dev.taskdesk.mobile.gen.ActionKey.UNKNOWN -> {}
        }
    }
    val copyStepInput: (suspend (ChatEvent) -> String)? = if (taskId != null && previewApi != null) {
        { ev -> runCatching { previewApi.toolInput(taskId, ev.id) }.getOrElse { ToolInputJson.fallback(ev) } }
    } else null
    val canReact = task != null && !archived && !offline
    val liveQueue = task?.liveMessages
        ?: providers.firstOrNull { it.id == (task?.provider ?: "claude") }?.caps?.liveMessages
        ?: (task?.provider == null || task?.provider == "claude")
    val lastRowId = rows.lastOrNull()?.id
    val renderEvent: @Composable (ChatEvent) -> Unit = { ev ->
        ChatEventItem(
            e = ev, task = task, archived = archived, offline = offline, editable = editable, live = live,
            liveQueue = liveQueue, developer = developer,
            lastRowId = lastRowId, me = me, nameOf = nameOf, picks = picks, answers = answers, doneAnswers = doneAnswers,
            toolRuns = toolRuns, activeNoticeIds = activeNoticeIds, cites = cites, replies = replies,
            pendingReacts = pendingReacts, canReact = canReact, speakingId = speaker.speakingId,
            voiceBusy = voiceBusy, sendingNow = sendingNow, editingQueued = editingQueued, archiveUnder = archiveUnder,
            hasBotSheet = botSheet != null, openTask = openTask, copyStepInput = copyStepInput,
            onFork = branch, onRewind = { rewind = it },
            onQuote = { q, rid -> showQuoted(q, replyId = rid) },
            onReply = { target ->
                setQuote(Quote(Quotes.whoOf(target.kind, target.by, target.person, me, nameOf), Quotes.excerptOf(target.text.orEmpty())), target.id)
                focusAsk++
            },
            onNoticeAction = handleNoticeAction, onOpenSchedule = { working = true },
            onJump = ::scrollToEvent, onReact = ::reactTo,
            onSpeak = { id, text -> speaker.toggle(id, text) },
            onVoiceAct = { evId, actionName ->
                voiceBusy = voiceBusy + evId
                actions.act(actionName, mapOf("event" to evId)) { voiceBusy = voiceBusy - evId }
            },
            onSendNow = { evId ->
                sendingNow = sendingNow + evId
                actions.act("send-now", mapOf("eventId" to evId)) { ok -> if (!ok) sendingNow = sendingNow - evId }
            },
            onCancelQueued = { evId ->
                cancelled = cancelled + evId
                actions.act("cancel-queued", mapOf("eventId" to evId)) { ok -> if (!ok) cancelled = cancelled - evId }
            },
            onEditQueued = ::editQueuedMessage, onArchive = actions.archive,
            canRun = canRun,
            onRunShellBlock = { evId, block -> terminal = mapOf("kind" to "block", "eventId" to evId, "block" to block) },
        )
    }

    CompositionLocalProvider(LocalUriHandler provides chatLinks) {
        Scaffold(
            modifier = Modifier.fileDrop(task != null && !archived) { dropped -> files = files + dropped.filterNot { it in files } },
            containerColor = p.bg,
            floatingActionButtonPosition = FabPosition.Center,
            floatingActionButton = {
                val n = if (follow) 0 else ChatScroll.newSince(rows.map { it.kind to (it.hidden != null) }, leftAt)
                if (n > 0) NewMessagesPill(ChatScroll.pillText(n)) {
                    follow = true; leftAt = null
                    scope.launch { list.scrollToItem(total - 1, Int.MAX_VALUE / 4) }
                }
            },
            topBar = {
                ChatTopBar(
                    task = task,
                    bot = bot,
                    archived = archived,
                    offline = offline,
                    owner = owner,
                    wide = wide,
                    onBack = onBack,
                    setupAction = setupAction,
                    openPreview = openPreview,
                    unseen = unseen != null,
                    previewApi = previewApi,
                    showPreview = ::showPreview,
                    openBrowser = openBrowser,
                    actions = actions,
                    menu = menu,
                    menuByKey = menuByKey,
                    onOpenMenu = { menuByKey = false; menu = true; actions.loadPlaces() },
                    onDismissMenu = { menu = false },
                    onRemindAt = { remindAt = true },
                    me = me,
                    linearIssues = linearIssues,
                    onShowLinear = { showLinear = true },
                    onOpenLink = ::openLink,
                    hasBotSheet = (task?.isBot == true || bot != null) && botSheet != null,
                    onOpenBotSheet = { working = true },
                    canAdd = canAdd,
                    editable = editable,
                    fullContext = fullContext,
                    people = people,
                    developer = developer,
                    places = places,
                    branch = branch,
                    onHandover = { handover = true },
                    onChooseRewind = { choosing = true },
                    onClear = { clear = true },
                    onRename = { renaming = true },
                    onShowDetails = if (previewApi != null) ({ details = true }) else null,
                    onOpenTerminal = if (previewApi != null && developer && canRun) ({ terminal = mapOf("kind" to "shell") }) else null,
                    onPickModel = { actions.loadModels(); picking = true },
                    onShowLinks = { showLinks = true },
                    onDelete = { deleting = true },
                    tabs = tabs,
                    boxId = boxId,
                    openChat = openChat,
                    archiveSide = archiveSide,
                )
            },
            bottomBar = {
                ChatBottomBar(
                    task = task,
                    sending = sending,
                    offline = offline,
                    voiceOn = voiceOn,
                    error = error,
                    loadError = loadError,
                    loadState = loadState,
                    unseen = unseen,
                    openPreview = openPreview,
                    showPreview = ::showPreview,
                    quote = quote,
                    onShowQuote = { q -> showQuoted(q, quoteId) },
                    onClearQuote = { setQuote(null) },
                    slash = slash,
                    slashError = slashError,
                    commands = commands,
                    onPickCommand = ::pick,
                    dock = dock,
                    draft = draft,
                    onDraft = { next ->
                        val grew = next.length == draft.length + 1
                        draft = next
                        if (grew && dev.taskdesk.mobile.FolderRefs.atTrigger(next) && previewApi != null && !offline && task?.incognito != true) {
                            folderRefFromAt = true
                            folderRef = true
                        }
                    },
                    files = files,
                    onFiles = { next ->
                        val added = if (next.size > files.size) next.drop(files.size) else emptyList()
                        var n = files.count { isImageUri(ctx, it) }
                        var updated = draft
                        added.forEach { u -> if (isImageUri(ctx, u)) updated = Attachments.insertRef(updated, ++n) }
                        draft = updated
                        files = next
                    },
                    onFolderRef = if (previewApi != null && !offline && task?.incognito != true) ({ folderRefFromAt = false; folderRef = true }) else null,
                    onInsertRef = { n -> draft = Attachments.insertRef(draft, n) },
                    onRemoveImage = { n -> draft = Attachments.dropRef(draft, n) },
                    modelTrigger = if (task != null && !archived && task.incognito != true && developer) ({
                        ModelTrigger(task, models, providers) { actions.loadModels(); picking = true }
                    }) else null,
                    boxFocus = boxFocus,
                    boxId = boxId,
                    onSend = send@{
                        if (slash) {
                            val localCmd = ChatHistory.local(draft, commands.orEmpty())
                            if (localCmd != null) { pick(localCmd); return@send }
                        }
                        val text = Quotes.withQuote(draft.trim(), quote)
                        reply.send(text, dock.ask?.id, files, null) { back ->
                            val (q, rest) = Quotes.split(back)
                            if (q != null && quoteWho == null) setQuote(q)
                            val b = if (q != null) rest.trim() else back
                            draft = Drafts.merge(b, draft)
                            if (taskId != null) Drafts.restore(ctx, taskId, b)
                        }
                        draft = ""; files = emptyList(); setQuote(null)
                    },
                    onVoice = { wav ->
                        reply.send(Quotes.withQuote("", quote).trim(), dock.ask?.id, emptyList(), wav) {}
                        setQuote(null)
                    },
                    onDictate = { wav ->
                        reply.dictate(wav) { t -> if (t.isNotBlank()) draft = if (draft.isBlank()) t else draft.trimEnd() + " " + t }
                    },
                )
            },
        ) { pad ->
            Column(Modifier.padding(pad).fillMaxSize()) {
                LazyColumn(
                    Modifier.weight(1f).fillMaxWidth().wrapContentWidth().widthIn(max = dev.taskdesk.mobile.Wide.READABLE.dp).fillMaxWidth(),
                    state = list,
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (bot != null) item(key = "bot-tiles") { BotTiles(bot) { if (bot.channel == null) working = true } }
                    when (loadState) {
                        dev.taskdesk.mobile.ChatLoad.State.LOADING -> item(key = "chat-skeleton") { ChatSkeleton() }
                        dev.taskdesk.mobile.ChatLoad.State.FAILED -> item(key = "chat-load-failed") {
                            ChatLoadFailed(loadError.orEmpty(), onRetryLoad)
                        }
                        dev.taskdesk.mobile.ChatLoad.State.CONTENT -> Unit
                    }
                    items(shown, key = { it.id }) { r ->
                        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            when (r) {
                                is TurnFold.Shown.One -> renderEvent(r.e)
                                is TurnFold.Shown.Turn -> {
                                    val fid = r.foldId
                                    val innerEvents = if (r.events.isNotEmpty()) r.events else fid?.let { loadedFolds[it] }.orEmpty()
                                    val innerRuns = remember(innerEvents) { ToolGroups.runs(innerEvents) }
                                    val innerRows = remember(innerEvents, innerRuns) { ToolGroups.collapse(innerEvents, innerRuns) }
                                    val isLoading = fid != null && fid in loadingFolds
                                    TurnFoldLine(
                                        TurnFold.label(r.ms, r.stopped, ToolGroups.appTr),
                                        open = r.id in openTurns,
                                        loading = isLoading,
                                        onToggle = {
                                            val opening = r.id !in openTurns
                                            openTurns = if (opening) openTurns + r.id else openTurns - r.id
                                            if (opening && r.events.isEmpty() && fid != null && fid !in loadedFolds && fid !in loadingFolds && previewApi != null && taskId != null) {
                                                loadingFolds = loadingFolds + fid
                                                scope.launch {
                                                    val fetched = runCatching { previewApi.foldEvents(taskId, fid) }.getOrDefault(emptyList())
                                                        .filter { !ToolGroups.isLiveThought(it) }
                                                    loadedFolds = loadedFolds + (fid to fetched)
                                                    loadingFolds = loadingFolds - fid
                                                }
                                            }
                                        },
                                    ) {
                                        val listItems = if (r.events.isNotEmpty()) r.events else innerRows
                                        listItems.forEach { ev ->
                                            val run = if (r.events.isEmpty()) innerRuns[ev.id] else null
                                            if (run != null) ToolGroup(run, live = false, developer = developer, onCopyInput = copyStepInput)
                                            else renderEvent(ev)
                                        }
                                    }
                                }
                            }
                            if (developer) {
                                val changed = turnFiles[r.id]
                                if (!changed.isNullOrEmpty()) {
                                    Row(
                                        Modifier.clickable { changesDialogFiles = changed }.padding(vertical = 2.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(
                                            TurnFold.filesChangedLabel(changed.size, ToolGroups.appTr),
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = p.inkFaint,
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (task != null && !archived && (sending || task.busy || (task.status == "working" && !hasPrioritizeNotice))) {
                        item(key = "working") {
                            val thinkingNow = remember(events, task) { isThinkingNow(events, task) }
                            WorkingLine(task, enabled = !offline, onStop = actions.stop, onStartNow = actions.startNow, thinking = thinkingNow)
                        }
                    }
                    if (task != null && !archived && !task.busy && task.status == "input" && task.pending in setOf("error", "stopped")) {
                        item(key = "resume") {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    if (task.pending == "error") tr("The agent stopped after an error") else tr("The agent stopped"),
                                    style = MaterialTheme.typography.bodySmall, color = p.inkMuted, modifier = Modifier.weight(1f),
                                )
                                OutlinedButton(onClick = actions.resume, enabled = !offline) { Text(tr("Resume")) }
                            }
                        }
                    }
                    if (showLimitCard && task != null && onAccounts != null) {
                        item(key = "limit") {
                            val login = task.limitLogin == true
                            val creditOnly = !login && task.limitNoModel != true && task.limitRemoved == null && task.limitFailed == null && limitOffers.isNotEmpty() && limitOffers.all { it.credit == true }
                            val (rawText, button) = dev.taskdesk.mobile.AccountRules.limitRow(login, task.limitNoModel == true, task.limitFailed, task.limitRemoved)
                            val text = if (creditOnly) tr("Usage limit reached on all resetting providers. Continue with a credit-based provider or switch account.") else tr(rawText)
                            Notice(NoticeTone.danger) {
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Text(text, style = MaterialTheme.typography.bodySmall, color = p.ink)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        limitOffers.forEachIndexed { idx, offer ->
                                            val label = if (switchingTo == offer.id) tr("Switching to {name}…", "name" to offer.name)
                                            else tr("Continue on {name}", "name" to offer.name) + (offer.balance?.let { " ($it)" } ?: "")
                                            val click = {
                                                switchingTo = offer.id
                                                actions.continueOn(offer) { ok -> if (!ok) switchingTo = null }
                                            }
                                            if (idx == 0) Button(onClick = click, enabled = !offline && switchingTo == null) { Text(label) }
                                            else OutlinedButton(onClick = click, enabled = !offline && switchingTo == null) { Text(label) }
                                        }
                                        if (limitOffers.isEmpty()) Button(onClick = { onAccounts(login) }, enabled = !offline && switchingTo == null) { Text(tr(button)) }
                                        else OutlinedButton(onClick = { onAccounts(login) }, enabled = !offline && switchingTo == null) { Text(tr(button)) }
                                    }
                                }
                            }
                        }
                    }
                    items(unsent, key = { VoiceOutbox.PREFIX + it.id }) { o ->
                        OutboxBubble(o, onRetry = { VoiceOutbox.retry(ctx, o.id) }, onDelete = { VoiceOutbox.discard(o.id) })
                    }
                    approvals?.let { a -> item(key = "approvals") { a() } }
                    dockCard?.let { c ->
                        item(key = "open-" + c.id) {
                            if (folded) FoldedOpenCard(Cards.foldLineText(c)) { cardFold = null; cardOpened = c.id; cardOpenedAt = sentAfter }
                            else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                MediaList(Media.of(c))
                                when (c.kind) {
                                    "done" -> OpenDoneCard(c, openCards)
                                    "stack" -> StackDockCard(c, StackActions(openCards.stackPick, openCards.stackUndo, openCards.openUrl, openCards.stackAsk, openCards.stackClose))
                                    else -> OpenAskCard(c, openCards, if (canRun) { index ->
                                        val cmd = c.commands.orEmpty()[index]
                                        terminal = mapOf("kind" to "secret", "askId" to c.id, "index" to index, "command" to cmd.command)
                                    } else null)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    ChatDialogs(
        task = task,
        events = events,
        boxId = boxId,
        editable = editable,
        previewApi = previewApi,
        people = people,
        actions = actions,
        models = models,
        modelsLoaded = modelsLoaded,
        providers = providers,
        favorites = favorites,
        onToggleFavorite = onToggleFavorite,
        botSheet = botSheet,
        deleting = deleting,
        onDismissDelete = { deleting = false },
        deleteChat = deleteChat,
        handover = handover,
        onDismissHandover = { handover = false },
        clear = clear,
        onDismissClear = { clear = false },
        onConfirmClear = {
            val previous = draft
            actions.act("clear", emptyMap()) { if (it && previous == draft && previous.startsWith("/")) draft = "" }
        },
        help = help,
        commands = commands.orEmpty(),
        onDismissHelp = { help = false },
        choosing = choosing,
        checkpoints = checkpoints,
        onDismissChoosing = { choosing = false },
        onPickCheckpoint = { rewind = it },
        rewind = rewind,
        onDismissRewind = { rewind = null },
        onRewound = { text ->
            if (text != null) { draft = Drafts.merge(text, draft); focusAsk++ }
            rewind = null
            onRetryLoad()
        },
        working = working,
        onDismissWorking = { working = false },
        remindAt = remindAt,
        onDismissRemindAt = { remindAt = false },
        picking = picking,
        onDismissPicking = { picking = false },
        changesDialogFiles = changesDialogFiles,
        onDismissChanges = { changesDialogFiles = null },
        showLinks = showLinks,
        onOpenLink = { url -> showLinks = false; openLink(url) },
        onDismissLinks = { showLinks = false },
        linearIssues = linearIssues,
        showLinear = showLinear,
        onOpenLinear = { issue -> showLinear = false; openLink(issue.url) },
        onDismissLinear = { showLinear = false },
        renaming = renaming,
        onDismissRename = { renaming = false },
    )
    if (previewApi != null && task != null) {
        if (details) ChatDetails(previewApi, task, own, developer, places.find { it.id == ChatMenu.current(task) }?.name ?: task.place ?: tr("Default")) { details = false }
        terminal?.let { request -> PhoneTerminal(previewApi, task.id, request) { terminal = null } }
        if (folderRef) FolderRefPicker(previewApi, task.cwd, onPick = { label ->
            draft = dev.taskdesk.mobile.FolderRefs.insertFolder(draft, label, folderRefFromAt)
            folderRefFromAt = false
        }, onDismiss = { folderRef = false; folderRefFromAt = false })
    }
}

private fun activeNoticeIdsOf(events: List<ChatEvent>, live: Boolean, waitingRoom: Boolean, showLimitCard: Boolean): Set<String> {
    if (live && !waitingRoom) return emptySet()
    return buildSet {
        var sawTurn = false
        var addedPrioritize = false
        for (ev in events.asReversed()) {
            if (ev.kind == "user" || ev.kind == "assistant") {
                sawTurn = true
                if (!waitingRoom || addedPrioritize) break
                continue
            }
            val n = ev.item as? dev.taskdesk.mobile.gen.NoticeItem
            val act = n?.action
            if ((ev.kind == "status" || ev.kind == "error") && act != null) {
                if (act.key == dev.taskdesk.mobile.gen.ActionKey.PRIORITIZE) {
                    if (waitingRoom && !addedPrioritize) {
                        add(ev.id)
                        addedPrioritize = true
                    }
                    continue
                }
                if (sawTurn || live) continue
                if (showLimitCard && (act.key == dev.taskdesk.mobile.gen.ActionKey.SWITCH_ACCOUNT || act.key == dev.taskdesk.mobile.gen.ActionKey.SIGN_IN)) continue
                add(ev.id)
            }
        }
    }
}

private fun isThinkingNow(events: List<ChatEvent>, task: TaskItem): Boolean {
    if (!task.busy) return false
    val since = task.turnStartedAt ?: 0.0
    for (ev in events.asReversed()) {
        if (ev.at < since) break
        if (ev.kind == "tool") {
            val r = ev.item as? dev.taskdesk.mobile.gen.ReasoningItem
            return if (r != null) r.status == dev.taskdesk.mobile.gen.ItemStatus.RUNNING else (ev.act == "think" && ev.running == true)
        }
        if (ev.kind == "assistant") break
    }
    return false
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatTopBar(
    task: TaskItem?,
    bot: dev.taskdesk.mobile.api.BotStats?,
    archived: Boolean,
    offline: Boolean,
    owner: dev.taskdesk.mobile.api.PersonItem?,
    wide: WideToggle?,
    onBack: () -> Unit,
    setupAction: (@Composable () -> Unit)?,
    openPreview: ((TaskItem.PreviewRef) -> Unit)?,
    unseen: Boolean,
    previewApi: dev.taskdesk.mobile.api.Api?,
    showPreview: (TaskItem.PreviewRef) -> Unit,
    openBrowser: (() -> Unit)?,
    actions: TaskActions,
    menu: Boolean,
    menuByKey: Boolean,
    onOpenMenu: () -> Unit,
    onDismissMenu: () -> Unit,
    onRemindAt: () -> Unit,
    me: String?,
    linearIssues: List<dev.taskdesk.mobile.api.LinearIssue>,
    onShowLinear: () -> Unit,
    onOpenLink: (String) -> Unit,
    hasBotSheet: Boolean,
    onOpenBotSheet: () -> Unit,
    canAdd: Boolean,
    editable: Boolean,
    fullContext: Boolean,
    people: List<dev.taskdesk.mobile.api.PersonItem>,
    developer: Boolean,
    places: List<dev.taskdesk.mobile.api.Place>,
    branch: (String?) -> Unit,
    onHandover: () -> Unit,
    onChooseRewind: () -> Unit,
    onClear: () -> Unit,
    onRename: () -> Unit,
    onShowDetails: (() -> Unit)?,
    onOpenTerminal: (() -> Unit)?,
    onPickModel: () -> Unit,
    onShowLinks: () -> Unit,
    onDelete: () -> Unit,
    tabs: List<TaskItem>,
    boxId: String,
    openChat: (String) -> Unit,
    archiveSide: (TaskItem) -> Unit,
) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    Column {
        TopAppBar(
            title = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (task != null && (bot != null || task.bot != null)) {
                        BotFace(
                            face = bot?.bot?.face ?: task.bot?.face ?: dev.taskdesk.mobile.BotRules.DEFAULT_FACE,
                            state = bot?.let { BotAvatarState.from(it) } ?: BotAvatarState.from(dev.taskdesk.mobile.RowStatus.mark(dev.taskdesk.mobile.RowStatus.input(task, ViewRule.viewOf(task)))),
                            size = 28.dp,
                        )
                    }
                    Column {
                        Text(task?.title ?: "", maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium.copy(lineHeight = 20.sp))
                        if (task != null) {
                            val v = ViewRule.viewOf(task)
                            val waiting = task.placeWait
                            Text(
                                when {
                                    waiting != null -> tr("Waiting for room")
                                    v == View.WORKING -> task.now?.shown() ?: tr("Working")
                                    else -> owner?.let { tr("{name}'s chat · {folder}", "name" to it.name, "folder" to task.folderName) } ?: task.folderName
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (waiting != null) p.inkMuted else if (v == View.WORKING) p.live else p.inkFaint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            },
            navigationIcon = {
                if (wide != null) IconButton(onClick = wide.toggle) { Icon(wide.icon, wide.label) }
                else IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
            },
            actions = {
                setupAction?.invoke()
                if (task != null && openPreview != null) PreviewsButton(task.effectiveLocalBrowserPages, unseen, previewApi, task.id, onOpenServer = { pv -> openPreview(pv) }) { pv -> showPreview(pv) }
                openBrowser?.let { IconButton(onClick = it) { Icon(Glyphs.Globe, tr("Server browser")) } }
                if (task != null) {
                    if (task.placeWait != null && !archived) TextButton(onClick = actions.startNow, enabled = !offline) { Text(tr("Start now")) }
                    if (archived) TextButton(onClick = actions.unarchive) { Text(tr("Unarchive")) }
                    else IconButton(onClick = { dev.taskdesk.mobile.KeyHints.tapped(ctx, "archive"); actions.archive() }) { Icon(Glyphs.Archive, tr("Archive##verb")) }
                    Box {
                        IconButton(onClick = onOpenMenu) { Icon(Icons.Filled.MoreVert, tr("More")) }
                        ChatOverflowMenu(
                            task = task,
                            expanded = menu,
                            menuByKey = menuByKey,
                            archived = archived,
                            offline = offline,
                            canAdd = canAdd,
                            editable = editable,
                            fullContext = fullContext,
                            people = people,
                            developer = developer,
                            places = places,
                            hasBotSheet = hasBotSheet,
                            actions = actions,
                            onDismiss = onDismissMenu,
                            onRemindAt = onRemindAt,
                            me = me,
                            linearCount = linearIssues.size,
                            onShowLinear = onShowLinear,
                            onOpenBotSheet = onOpenBotSheet,
                            onBranch = { branch(null) },
                            onHandover = onHandover,
                            onChooseRewind = onChooseRewind,
                            onClear = onClear,
                            onRename = onRename,
                            onShowDetails = onShowDetails,
                            onOpenTerminal = onOpenTerminal,
                            onPickModel = onPickModel,
                            onShowLinks = onShowLinks,
                            onDelete = onDelete,
                        )
                    }
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
        )
        SideTabs(tabs, boxId, openChat, if (editable) archiveSide else null, if (canAdd) ({ branch(null) }) else null)
        if (linearIssues.isNotEmpty()) LinearBar(linearIssues) { issue -> onOpenLink(issue.url) }
    }
}

@Composable
private fun ChatOverflowMenu(
    task: TaskItem,
    expanded: Boolean,
    menuByKey: Boolean,
    archived: Boolean,
    offline: Boolean,
    canAdd: Boolean,
    editable: Boolean,
    fullContext: Boolean,
    people: List<dev.taskdesk.mobile.api.PersonItem>,
    developer: Boolean,
    places: List<dev.taskdesk.mobile.api.Place>,
    hasBotSheet: Boolean,
    actions: TaskActions,
    onDismiss: () -> Unit,
    onRemindAt: () -> Unit,
    me: String?,
    linearCount: Int,
    onShowLinear: () -> Unit,
    onOpenBotSheet: () -> Unit,
    onBranch: () -> Unit,
    onHandover: () -> Unit,
    onChooseRewind: () -> Unit,
    onClear: () -> Unit,
    onRename: () -> Unit,
    onShowDetails: (() -> Unit)?,
    onOpenTerminal: (() -> Unit)?,
    onPickModel: () -> Unit,
    onShowLinks: () -> Unit,
    onDelete: () -> Unit,
) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        if (!archived) RemindTimes.presets().forEach { pr ->
            DropdownMenuItem(
                text = { Text(tr("Remind me: {when}", "when" to tr(pr.label))) },
                onClick = { onDismiss(); if (!menuByKey) dev.taskdesk.mobile.KeyHints.tapped(ctx, "later"); actions.later(pr.at) },
            )
        }
        if (!archived) DropdownMenuItem(text = { Text(tr("Remind me later…")) }, onClick = { onDismiss(); onRemindAt() })
        if ((task.remindAt ?: 0.0) > System.currentTimeMillis()) DropdownMenuItem(
            text = { Text(tr("Unremind")) },
            onClick = { onDismiss(); actions.act("unremind", emptyMap()) {} },
        )
        if (!archived && task.channel == null) {
            val pinned = dev.taskdesk.mobile.Pins.isPinned(task, me.orEmpty())
            DropdownMenuItem(
                text = { Text(if (pinned) tr("Unpin") else tr("Pin")) },
                enabled = !offline,
                onClick = { onDismiss(); actions.pin(!pinned) },
            )
        }
        if (linearCount > 0) DropdownMenuItem(
            text = { Text(tr("Linear ({n})", "n" to linearCount)) },
            onClick = { onDismiss(); onShowLinear() },
        )
        if (task.isPriority()) DropdownMenuItem(
            text = { Text(tr("Priority off")) },
            leadingIcon = { Icon(Glyphs.Bolt, null, tint = p.amber) },
            onClick = { onDismiss(); actions.priority(false, null) },
        ) else if (!archived) Priority.CHOICES.forEach { c ->
            DropdownMenuItem(
                text = { Text(tr("Make priority: {how}", "how" to tr(c.label).replaceFirstChar { it.lowercase() })) },
                leadingIcon = { Icon(Glyphs.Bolt, null, tint = p.amber) },
                onClick = { onDismiss(); actions.priority(true, c.minutes.takeIf { it > 0 }) },
            )
        }
        if (ChatMenu.stops(task)) DropdownMenuItem(text = { Text(tr("Stop")) }, onClick = { onDismiss(); actions.stop() })
        else if (task.pending in setOf("stopped", "error", "limit")) DropdownMenuItem(text = { Text(tr("Resume")) }, onClick = { onDismiss(); actions.resume() })
        if (hasBotSheet) DropdownMenuItem(text = { Text(tr("Bot settings")) }, onClick = { onDismiss(); onOpenBotSheet() })
        if (canAdd) DropdownMenuItem(text = { Text(tr("New side chat")) }, onClick = { onDismiss(); onBranch() })
        if (editable) {
            if (task.incognito != true && (task.provider ?: "claude") == "claude") {
                val full = task.contextWindow?.let { it >= 1_000_000 } ?: (fullContext && task.channel != "whatsapp")
                DropdownMenuItem(
                    text = { Text(if (full) tr("Context window: 400k for this chat") else tr("Context window: 1M for this chat")) },
                    onClick = { onDismiss(); actions.act("context", mapOf("window" to if (full) "default" else "full")) {} },
                )
            }
            if (task.incognito != true && task.channel == null && !task.isBot && task.owner != null && people.any { it.id != task.owner })
                DropdownMenuItem(text = { Text(tr("Hand over to…")) }, onClick = { onDismiss(); onHandover() })
            DropdownMenuItem(text = { Text(tr("Rewind")) }, onClick = { onDismiss(); onChooseRewind() })
            if (task.incognito != true) DropdownMenuItem(text = { Text(tr("Clear conversation")) }, onClick = { onDismiss(); onClear() })
        }
        DropdownMenuItem(text = { Text(tr("Rename")) }, onClick = { onDismiss(); onRename() })
        if (onShowDetails != null) {
            DropdownMenuItem(text = { Text(tr("Chat details")) }, enabled = !offline, onClick = { onDismiss(); onShowDetails() })
            if (onOpenTerminal != null) DropdownMenuItem(text = { Text(tr("Terminal in the chat folder")) }, onClick = { onDismiss(); onOpenTerminal() })
        }
        if (developer && ChatMenu.compacts(task)) DropdownMenuItem(
            text = { Text(tr("Compact chat")) },
            enabled = !offline,
            onClick = { onDismiss(); actions.act("compact", emptyMap()) {} },
        )
        val runsOn = if (developer) ChatMenu.placesFor(task, places) else emptyList()
        if (runsOn.isNotEmpty()) {
            HorizontalDivider()
            Text(tr("Runs on"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
            runsOn.forEach { pl ->
                val here = pl.id == ChatMenu.current(task)
                DropdownMenuItem(
                    text = { Text(pl.name) },
                    leadingIcon = { if (here) Icon(Icons.Filled.Check, tr("Current")) else Spacer(Modifier.size(24.dp)) },
                    enabled = !offline,
                    onClick = { onDismiss(); if (!here) actions.act("place", mapOf("place" to pl.id)) {} },
                )
            }
            HorizontalDivider()
        }
        if (!archived && task.incognito != true) DropdownMenuItem(text = { Text(tr("Model…")) }, onClick = { onDismiss(); onPickModel() })
        DropdownMenuItem(text = { Text(tr("Open a link…")) }, onClick = { onDismiss(); onShowLinks() })
        DropdownMenuItem(text = { Text(tr("Export as Markdown")) }, onClick = { onDismiss(); actions.exportMarkdown() })
        if (editable) DropdownMenuItem(text = { Text(tr("Delete"), color = p.danger) }, onClick = { onDismiss(); onDelete() })
        DropdownMenuItem(text = { Text(tr("Report a bug")) }, onClick = { onDismiss(); actions.reportBug() })
    }
}

@Composable
private fun ChatBottomBar(
    task: TaskItem?,
    sending: Boolean,
    offline: Boolean,
    voiceOn: Boolean,
    error: String?,
    loadError: String?,
    loadState: dev.taskdesk.mobile.ChatLoad.State,
    unseen: TaskItem.PreviewRef?,
    openPreview: ((TaskItem.PreviewRef) -> Unit)?,
    showPreview: (TaskItem.PreviewRef) -> Unit,
    quote: Quote?,
    onShowQuote: (Quote) -> Unit,
    onClearQuote: () -> Unit,
    slash: Boolean,
    slashError: String?,
    commands: List<ChatHistory.Command>?,
    onPickCommand: (ChatHistory.Command) -> Unit,
    dock: dev.taskdesk.mobile.Dock,
    draft: String,
    onDraft: (String) -> Unit,
    files: List<android.net.Uri>,
    onFiles: (List<android.net.Uri>) -> Unit,
    onFolderRef: (() -> Unit)?,
    onInsertRef: (Int) -> Unit,
    onRemoveImage: (Int) -> Unit,
    modelTrigger: (@Composable () -> Unit)?,
    boxFocus: FocusRequester,
    boxId: String,
    onSend: () -> Unit,
    onVoice: (ByteArray) -> Unit,
    onDictate: (ByteArray) -> Unit,
) {
    val p = LocalPalette.current
    val steps = task?.plan
    Column(Modifier.background(p.bg).navigationBarsPadding().imePadding().fillMaxWidth().wrapContentWidth().widthIn(max = dev.taskdesk.mobile.Wide.READABLE.dp).fillMaxWidth()) {
        if (error != null && !(loadState == dev.taskdesk.mobile.ChatLoad.State.FAILED && error == loadError)) {
            Text(error, color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp))
        }
        if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
        if (unseen != null && openPreview != null) PreviewPending(unseen, Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { showPreview(unseen) }
        if (task != null && (task.busy || task.status == "working") && PlanRules.shows(steps)) StepStrip(steps!!, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        quote?.let { q ->
            QuoteBlock(q, onClick = { onShowQuote(q) }, onRemove = onClearQuote, modifier = Modifier.padding(start = 16.dp, end = 8.dp, top = 6.dp))
        }
        if (slash) {
            slashError?.let { Text(it, color = p.danger, modifier = Modifier.padding(horizontal = 16.dp)) }
            ChatCommandMenu(ChatHistory.matches(draft, commands.orEmpty()), onPickCommand)
        }
        ReplyBox(
            placeholder = dock.ask?.let { a -> a.input?.placeholder ?: tr("Answer") } ?: tr("Reply"),
            text = draft,
            onText = onDraft,
            files = files,
            onFiles = onFiles,
            canSend = !sending && !offline && task != null && !(slash && commands == null && slashError == null),
            voice = voiceOn,
            onSend = onSend,
            onVoice = onVoice,
            focus = boxFocus,
            box = boxId,
            onDictate = onDictate,
            onFolderRef = onFolderRef,
            onInsertRef = onInsertRef,
            onRemoveImage = onRemoveImage,
            modelTrigger = modelTrigger,
        )
    }
}

@Composable
private fun ChatEventItem(
    e: ChatEvent,
    task: TaskItem?,
    archived: Boolean,
    offline: Boolean,
    editable: Boolean,
    live: Boolean,
    liveQueue: Boolean,
    developer: Boolean,
    lastRowId: String?,
    me: String?,
    nameOf: (String) -> String,
    picks: Set<String>,
    answers: Map<String, Cards.Answer>,
    doneAnswers: Map<String, Cards.DoneAnswer>,
    toolRuns: Map<String, List<ChatEvent>>,
    activeNoticeIds: Set<String>,
    cites: Map<String, Cites.Resolved>,
    replies: Map<String, List<String>>,
    pendingReacts: Map<String, List<Reactions.Pending>>,
    canReact: Boolean,
    speakingId: String?,
    voiceBusy: Set<String>,
    sendingNow: Set<String>,
    editingQueued: Set<String>,
    archiveUnder: String?,
    hasBotSheet: Boolean,
    openTask: ((String) -> Unit)?,
    copyStepInput: (suspend (ChatEvent) -> String)?,
    onFork: (String?) -> Unit,
    onRewind: (ChatEvent) -> Unit,
    onQuote: (Quote, String) -> Unit,
    onReply: (ChatEvent) -> Unit,
    onNoticeAction: (dev.taskdesk.mobile.gen.Action) -> Unit,
    onOpenSchedule: () -> Unit,
    onJump: (String) -> Unit,
    onReact: (String, String, Boolean) -> Unit,
    onSpeak: (String, String) -> Unit,
    onVoiceAct: (String, String) -> Unit,
    onSendNow: (String) -> Unit,
    onCancelQueued: (String) -> Unit,
    onEditQueued: (ChatEvent) -> Unit,
    onArchive: () -> Unit,
    canRun: Boolean,
    onRunShellBlock: (String, String) -> Unit,
) {
    val links = LocalUriHandler.current
    when (e.kind) {
        "ask" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { PastAskCard(e, answers[e.id], openUrl = { links.openUri(it) }); MediaList(Media.of(e)) }
        "done" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { PastDoneCard(e, doneAnswers[e.id], openUrl = { links.openUri(it) }); MediaList(Media.of(e)) }
        "stack" -> StackRow(e, openUrl = { links.openUri(it) })
        "activity" -> LinkCard.of(e)?.let { LinkCardRow(e, it) } ?: ActivityRow(e, openTask)
        "tool", "command", "orchestrator" -> ToolGroup(toolRuns[e.id] ?: listOf(e), live = live && e.id == lastRowId, developer = developer, onCopyInput = copyStepInput)
        else -> {
            val isLocal = e.id.startsWith("local-")
            val reactAllowed = canReact && !isLocal && e.queued != true
            val shownReacts = Reactions.applying(e.reactions, pendingReacts[e.id].orEmpty(), me)
            val chips = Reactions.chips(shownReacts, me)
            val cite = cites[e.id]
            val replyIds = replies[e.id].orEmpty()
            EventRow(
                e = e,
                author = if (e.kind == "user" && e.by == "person" && e.person != null && me != null && e.person != me) nameOf(e.person) else null,
                onFork = if (editable && task != null && task.incognito != true && ChatHistory.message(e)) ({ onFork(e.id) }) else null,
                onRewind = if (editable && task != null && ChatHistory.checkpoint(task, e)) ({ onRewind(e) }) else null,
                onQuote = { q -> onQuote(q, e.id) },
                onReply = if (task != null && !archived && !offline && Quotes.quotable(e, picks)) ({ onReply(e) }) else null,
                canActNotice = !offline && activeNoticeIds.contains(e.id),
                onNoticeAction = onNoticeAction,
                openTask = openTask,
                jobNameOf = { jobId ->
                    when {
                        jobId.isNullOrEmpty() -> null
                        jobId == "inbox" -> tr("Inbox")
                        jobId == "setup" -> tr("Setup")
                        else -> task?.workflow?.jobs?.firstOrNull { it.id == jobId }?.prompt?.lineSequence()?.firstOrNull()?.trim()?.take(48)
                    }
                },
                onOpenSchedule = if (task?.workflow != null && hasBotSheet) onOpenSchedule else null,
                cite = cite,
                onJump = onJump,
                replyCount = replyIds.size,
                onShowReplies = replyIds.firstOrNull()?.let { target -> { onJump(target) } },
                reactionChips = chips,
                canReact = reactAllowed,
                onReact = if (reactAllowed) ({ emoji, on -> onReact(e.id, emoji, on) }) else null,
                speaking = speakingId == e.id,
                onSpeak = if (e.kind == "assistant") ({ onSpeak(e.id, cite?.body ?: e.text.orEmpty()) }) else null,
            )
        }
    }
    if (canRun && e.kind == "assistant") {
        e.shellBlocks.orEmpty().forEachIndexed { index, block ->
            OutlinedButton(onClick = { onRunShellBlock(e.id, block) }) {
                Text(tr("Run") + " " + (index + 1) + " · " + block.lineSequence().first().take(44), maxLines = 1)
            }
        }
    }
    val voiceAction = e.voice?.let { VoiceRules.look(it).action }
    if (e.kind == "user" && voiceAction != null && task != null && !archived && !e.id.startsWith("local-")) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            VoiceActionBar(
                cancel = voiceAction == VoiceRules.Action.CANCEL,
                busy = e.id in voiceBusy,
                enabled = !offline,
                onClick = { onVoiceAct(e.id, if (voiceAction == VoiceRules.Action.CANCEL) "voice-cancel" else "voice-retry") },
            )
        }
    }
    if (e.kind == "user" && e.queued == true && task != null && !archived && !e.id.startsWith("local-")) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            val editableQueued = e.voice == null && !e.text.isNullOrBlank()
            QueuedBar(
                sendingNow = e.id in sendingNow || e.sendingNow == true,
                liveQueue = liveQueue,
                busy = task.busy == true,
                enabled = !offline,
                onSendNow = { onSendNow(e.id) },
                onCancel = { onCancelQueued(e.id) },
                editing = e.id in editingQueued,
                onEdit = if (editableQueued) ({ onEditQueued(e) }) else null,
            )
        }
    }
    if (e.id == archiveUnder) TextButton(onClick = onArchive) { Text(tr("Archive##verb")) }
}

@Composable
private fun ChatDialogs(
    task: TaskItem?,
    events: List<ChatEvent>,
    boxId: String,
    editable: Boolean,
    previewApi: dev.taskdesk.mobile.api.Api?,
    people: List<dev.taskdesk.mobile.api.PersonItem>,
    actions: TaskActions,
    models: List<Model>,
    modelsLoaded: Boolean,
    providers: List<dev.taskdesk.mobile.api.ProviderUsage>,
    favorites: List<dev.taskdesk.mobile.ModelRows.Pick>,
    onToggleFavorite: (dev.taskdesk.mobile.ModelRows.Pick) -> Unit,
    botSheet: (@Composable (onDismiss: () -> Unit) -> Unit)?,
    deleting: Boolean,
    onDismissDelete: () -> Unit,
    deleteChat: () -> Unit,
    handover: Boolean,
    onDismissHandover: () -> Unit,
    clear: Boolean,
    onDismissClear: () -> Unit,
    onConfirmClear: () -> Unit,
    help: Boolean,
    commands: List<ChatHistory.Command>,
    onDismissHelp: () -> Unit,
    choosing: Boolean,
    checkpoints: List<ChatEvent>,
    onDismissChoosing: () -> Unit,
    onPickCheckpoint: (ChatEvent) -> Unit,
    rewind: ChatEvent?,
    onDismissRewind: () -> Unit,
    onRewound: (String?) -> Unit,
    working: Boolean,
    onDismissWorking: () -> Unit,
    remindAt: Boolean,
    onDismissRemindAt: () -> Unit,
    picking: Boolean,
    onDismissPicking: () -> Unit,
    changesDialogFiles: List<String>?,
    onDismissChanges: () -> Unit,
    showLinks: Boolean,
    onOpenLink: (String) -> Unit,
    onDismissLinks: () -> Unit,
    linearIssues: List<dev.taskdesk.mobile.api.LinearIssue>,
    showLinear: Boolean,
    onOpenLinear: (dev.taskdesk.mobile.api.LinearIssue) -> Unit,
    onDismissLinear: () -> Unit,
    renaming: Boolean,
    onDismissRename: () -> Unit,
) {
    val p = LocalPalette.current
    if (deleting && editable && task != null) DeleteChatDialog(task, onDismissDelete, deleteChat)
    if (handover && editable && task != null) HandoverDialog(task, people, onDismissHandover) {
        actions.act("handover", mapOf("to" to it)) {}
    }
    if (clear && editable) ClearChatDialog(onDismissClear, onConfirmClear)
    if (help) HelpCommandsDialog(commands, onDismissHelp)
    if (choosing && editable) CheckpointDialog(checkpoints, onDismissChoosing, onPickCheckpoint)
    if (editable && previewApi != null && rewind != null) {
        RewindDialog(previewApi, boxId, rewind, onDismissRewind, onRewound)
    }
    if (working && task != null) botSheet?.invoke(onDismissWorking)
    if (remindAt && task != null) RemindAtDialog(onPick = { at -> onDismissRemindAt(); actions.later(at) }, onDismiss = onDismissRemindAt)
    if (picking && task != null) {
        ModelSheet(
            currentOf(task), models, providers, favorites, onToggleFavorite,
            onDismiss = onDismissPicking,
            traits = task.traits,
            onTraits = actions.traits,
            autoMode = task.route?.mode,
            personMode = actions.personRouteMode,
            onAutoMode = actions.routeMode,
            loaded = modelsLoaded,
        ) { prov, m -> onDismissPicking(); actions.model(prov, m) }
    }
    if (showLinear && linearIssues.isNotEmpty()) {
        LinearIssuesSheet(linearIssues, onOpen = onOpenLinear, onDismiss = onDismissLinear)
    }
    if (changesDialogFiles != null) {
        AlertDialog(
            onDismissRequest = onDismissChanges,
            title = { Text(TurnFold.filesChangedLabel(changesDialogFiles.size, ToolGroups.appTr)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    changesDialogFiles.forEach { path ->
                        Text(path, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), color = p.ink)
                    }
                }
            },
            confirmButton = { TextButton(onClick = onDismissChanges) { Text(tr("Done")) } },
        )
    }
    if (showLinks && task != null) {
        LinkPickerDialog(
            links = remember(events) { ChatLinks.extract(events) },
            onOpen = onOpenLink,
            onDismiss = onDismissLinks,
        )
    }
    if (renaming && task != null) {
        var title by rememberSaveable(task.id) { mutableStateOf(task.title) }
        AlertDialog(
            onDismissRequest = onDismissRename,
            title = { Text(tr("Rename")) },
            text = { OutlinedTextField(value = title, onValueChange = { title = it }, singleLine = true) },
            confirmButton = { TextButton(onClick = { onDismissRename(); actions.rename(title) }) { Text(tr("Rename")) } },
            dismissButton = { TextButton(onClick = onDismissRename) { Text(tr("Cancel")) } },
        )
    }
}

/** Loading placeholders while an uncached chat's first load is in flight (#1417, like iOS ChatSkeleton): the shared shimmer. */
@Composable
private fun ChatSkeleton() {
    Column(
        Modifier.fillMaxWidth().padding(vertical = 8.dp).semantics { contentDescription = tr("Loading the chat") },
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { Skeleton(width = 190.dp, height = 40.dp, radius = 16.dp) }
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Skeleton(width = 8.dp, height = 8.dp, radius = 4.dp)
                Skeleton(width = 150.dp, height = 11.dp)
            }
            listOf(0.95f, 0.8f, 0.85f, 0.4f).forEach { w -> Skeleton(Modifier.fillMaxWidth(w), height = 13.dp) }
        }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { Skeleton(width = 150.dp, height = 36.dp, radius = 16.dp) }
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            listOf(0.9f, 0.6f).forEach { w -> Skeleton(Modifier.fillMaxWidth(w), height = 13.dp) }
        }
    }
}

/** In place of the placeholders when the chat's first load failed (#1417, like iOS ChatLoadFailed #1322). */
@Composable
private fun ChatLoadFailed(message: String, onRetry: () -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().padding(vertical = 40.dp, horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            tr("The chat did not load"),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = p.ink,
            textAlign = TextAlign.Center,
        )
        if (message.isNotBlank()) {
            Text(
                message,
                style = MaterialTheme.typography.bodySmall,
                color = p.inkMuted,
                textAlign = TextAlign.Center,
            )
        }
        OutlinedButton(onClick = onRetry) { Text(tr("Try again")) }
    }
}

/** The new-messages pill (ChatScroll.kt): a dark capsule with an arrow, like the web's and the iPhone's. */
@Composable
private fun NewMessagesPill(text: String, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier
            .shadow(6.dp, RoundedCornerShape(50))
            .clip(RoundedCornerShape(50))
            .background(p.ink.copy(alpha = 0.92f))
            .clickable(onClickLabel = tr("Goes to the newest message"), onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(Icons.Filled.KeyboardArrowDown, null, tint = p.onInk, modifier = Modifier.size(16.dp))
        Text(text, color = p.onInk, style = MaterialTheme.typography.labelMedium)
    }
}

/** Compact horizontal strip of Linear issues mentioned in this chat (GET /api/tasks/:id/linear). */
@Composable
private fun LinearBar(issues: List<dev.taskdesk.mobile.api.LinearIssue>, onOpen: (dev.taskdesk.mobile.api.LinearIssue) -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().background(p.bg)) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            issues.forEach { issue ->
                val dot = groupColor(issue.state.color, p.inkMuted)
                Row(
                    Modifier
                        .clip(RoundedCornerShape(50))
                        .background(p.surface)
                        .border(1.dp, p.line, RoundedCornerShape(50))
                        .clickable { onOpen(issue) }
                        .padding(horizontal = 9.dp, vertical = 5.dp),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
                    Text(
                        issue.identifier,
                        style = MaterialTheme.typography.labelSmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                        fontWeight = FontWeight.SemiBold,
                        color = p.ink,
                    )
                    Text(
                        issue.title,
                        style = MaterialTheme.typography.labelSmall,
                        color = p.inkMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 160.dp),
                    )
                    if (issue.state.name.isNotBlank()) Text(
                        issue.state.name,
                        style = MaterialTheme.typography.labelSmall,
                        color = dot,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                    )
                }
            }
        }
        HorizontalDivider(color = p.line)
    }
}

/** Full list of Linear issues referenced in a chat, opened from the chat's overflow menu. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LinearIssuesSheet(
    issues: List<dev.taskdesk.mobile.api.LinearIssue>,
    onOpen: (dev.taskdesk.mobile.api.LinearIssue) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Text("Linear", style = MaterialTheme.typography.titleMedium, color = p.ink, modifier = Modifier.padding(start = 20.dp, bottom = 8.dp)) // i18n-ignore: product name
        LazyColumn(Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
            items(issues, key = { it.identifier }) { issue ->
                val dot = groupColor(issue.state.color, p.inkMuted)
                Row(
                    Modifier.fillMaxWidth().clickable { onOpen(issue) }.padding(horizontal = 20.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Box(Modifier.padding(top = 5.dp).size(9.dp).clip(CircleShape).background(dot))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                issue.identifier,
                                style = MaterialTheme.typography.labelMedium.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                                fontWeight = FontWeight.SemiBold,
                                color = p.ink,
                            )
                            if (issue.state.name.isNotBlank()) Text(
                                issue.state.name,
                                style = MaterialTheme.typography.labelSmall,
                                color = dot,
                                modifier = Modifier.border(1.dp, dot, RoundedCornerShape(50)).padding(horizontal = 6.dp, vertical = 1.dp),
                            )
                        }
                        Text(issue.title, style = MaterialTheme.typography.bodyMedium, color = p.ink)
                        issue.assignee?.takeIf { it.isNotBlank() }?.let {
                            Text(it, style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
                        }
                    }
                }
                HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 39.dp))
            }
        }
    }
}
