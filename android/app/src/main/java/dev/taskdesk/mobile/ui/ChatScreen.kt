package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.PreviewSeen
import dev.taskdesk.mobile.PreviewTap
import dev.taskdesk.mobile.LinkCard
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.remember
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.FabPosition
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.material.icons.filled.KeyboardArrowDown
import dev.taskdesk.mobile.ChatScroll
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.collectAsState
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.HorizontalDivider
import androidx.compose.foundation.layout.Spacer
import dev.taskdesk.mobile.ChatHistory
import dev.taskdesk.mobile.Drafts
import dev.taskdesk.mobile.VoiceOutbox
import dev.taskdesk.mobile.VoiceRules
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.material.icons.filled.Close
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import dev.taskdesk.mobile.Attachments
import dev.taskdesk.mobile.Quote
import dev.taskdesk.mobile.Quotes
import kotlinx.coroutines.launch
import dev.taskdesk.mobile.Cards
import dev.taskdesk.mobile.Media
import dev.taskdesk.mobile.Picks
import dev.taskdesk.mobile.PlanRules
import dev.taskdesk.mobile.ToolGroups
import dev.taskdesk.mobile.TurnFold
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.View
import dev.taskdesk.mobile.ViewRule
import dev.taskdesk.mobile.Priority
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.TaskItem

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
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val p = LocalPalette.current
    val archived = task?.status == "archived"
    val loadState = dev.taskdesk.mobile.ChatLoad.state(chatLoaded, events.isNotEmpty(), loadError)
    // The open card (web/dock.ts): drawn whole as the last thing in the chat, right above the reply box.
    val dock = Cards.dockOf(events, task != null && !archived, me)
    val answers = Cards.cardAnswers(events)
    val doneAnswers = Cards.doneAnswers(events)
    // A message that only picked an option or a step is not shown again as a bubble: its card shows the pick.
    val picks = answers.values.filter { it.picked.isNotEmpty() }.map { it.evId }.toSet() + doneAnswers.values.map { it.evId }
    var cancelled by remember(task?.id) { mutableStateOf(emptySet<String>()) }
    // A Bot takeover card is only for the person it is offered to (Cards.proposalShown); for everyone else it is not shown.
    val rowsAll = shownEvents(events).filter { it.id != dock.card?.id && it.id !in picks && it.hidden == null && it.id !in cancelled && (it.kind != "ask" || Cards.proposalShown(it.proposal, me)) }
    // Tool calls and commands in a row show as one group (ToolGroups.kt, ui/ToolSteps.kt): the run's first row stands for it.
    val toolRuns = remember(rowsAll) { ToolGroups.runs(rowsAll) }
    val rows = remember(rowsAll, toolRuns) { ToolGroups.collapse(rowsAll, toolRuns) }
    val archiveUnder = if (task == null) null else Cards.replyArchive(events, dock, task.busy, task.status)
    // The person's "Steps in the chat" (TurnFold.kt, web/turnfold.ts): finished turns fold into one line "Worked for
    // 2m 3s", or steps leave the chat. A turn that still runs never folds.
    val live = task != null && (task.busy || task.status == "working")
    val stepsMode = TurnFold.Mode.of(chatSteps) ?: TurnFold.Mode.FOLD
    val shown = remember(rows, toolRuns, stepsMode, live, task?.turnStartedAt) { TurnFold.shown(rows, toolRuns, stepsMode, live, task?.turnStartedAt) }
    val turnFiles = remember(rows, toolRuns, shown, live, task?.turnStartedAt) { TurnFold.turnFiles(rows, toolRuns, shown, live, task?.turnStartedAt) }
    var openTurns by remember(task?.id) { mutableStateOf(emptySet<String>()) }
    var loadedFolds by remember(task?.id) { mutableStateOf<Map<String, List<ChatEvent>>>(emptyMap()) }
    var loadingFolds by remember(task?.id) { mutableStateOf<Set<String>>(emptySet()) }
    var changesDialogFiles by remember(task?.id) { mutableStateOf<List<String>?>(null) }
    // The agent's step list as the server keeps it (Task.plan).
    val steps = task?.plan
    // One scroll state per chat, never kept from another task or an earlier visit: a chat always opens at its bottom.
    val list = remember(task?.id) { LazyListState() }
    // The draft and its quote are kept per task on this phone (Drafts.kt): leaving the task or the app keeps them.
    var draft by remember(task?.id) { mutableStateOf(task?.let { Drafts.get(ctx, it.id) }.orEmpty()) }
    LaunchedEffect(task?.id, draft) { task?.let { Drafts.set(ctx, it.id, draft) } }
    var menu by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    val taskId = task?.id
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
    var files by remember(task?.id) { mutableStateOf<List<android.net.Uri>>(emptyList()) }
    // A share sent into this task: the files attached, the text in the box, ready for my message (like WhatsApp).
    LaunchedEffect(task?.id, sharedIn) {
        val s = sharedIn ?: return@LaunchedEffect
        if (task == null) return@LaunchedEffect
        if (s.text.isNotBlank()) draft = if (draft.isBlank()) s.text else draft.trimEnd() + "\n\n" + s.text
        files = files + s.uris.filter { it !in files }
        onSharedTaken()
    }
    // Reply to one earlier message (web/quote.ts, like WhatsApp): the quote sits above the reply box until it is sent or
    // removed, and is kept per task like the draft.
    val savedQuote = remember(task?.id) { task?.let { Drafts.quote(ctx, it.id) } }
    var quoteWho by remember(task?.id) { mutableStateOf(savedQuote?.who) }
    var quoteText by remember(task?.id) { mutableStateOf(savedQuote?.excerpt.orEmpty()) }
    var quoteId by remember(task?.id) { mutableStateOf(savedQuote?.eventId.orEmpty()) }
    val quote = quoteWho?.let { Quote(it, quoteText) }
    fun setQuote(q: Quote?, id: String = "") {
        quoteWho = q?.who; quoteText = q?.excerpt.orEmpty(); quoteId = id
        task?.let { Drafts.setQuote(ctx, it.id, q?.let { Drafts.SavedQuote(it.who, it.excerpt, id) }) }
    }
    var remindAt by remember { mutableStateOf(false) }
    // Queued messages: Send now waits for the agent to take it (the row then loses its queued mark); Cancel hides it at once.
    var sendingNow by remember(task?.id) { mutableStateOf(emptySet<String>()) }
    // Voice bubbles whose Cancel or Transcribe again was tapped and has not come back yet.
    var voiceBusy by remember(task?.id) { mutableStateOf(emptySet<String>()) }
    val outbox by VoiceOutbox.items.collectAsState()
    val unsent = task?.let { t -> outbox.filter { it.taskId == t.id && it.newTask == null && !it.sent } }.orEmpty()
    val scope = rememberCoroutineScope()
    // Reply on a message: the box gets the keyboard once the quote is above it.
    val boxFocus = remember { androidx.compose.ui.focus.FocusRequester() }
    var focusAsk by remember { mutableStateOf(0) }
    LaunchedEffect(focusAsk) { if (focusAsk > 0) runCatching { boxFocus.requestFocus() } }
    LaunchedEffect(replyFocus) { if (replyFocus > 0) focusAsk++ }
    // H: the ⋯ menu with Later's times on top; a pick there then shows no shortcut hint.
    var menuByKey by remember { mutableStateOf(false) }
    LaunchedEffect(keyLater) { if (keyLater > 0 && task != null && !archived) { menuByKey = true; menu = true } }
    // 1…9: the open card's option or next step, as the card numbers them (reminders are chips, not numbered).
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
    val checkpoints = remember(events, task?.provider) { if (task == null) emptyList() else events.filter { ChatHistory.checkpoint(task, it) }.asReversed() }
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
    if (deleting && editable) DeleteChatDialog(task, { deleting = false }, deleteChat)
    if (handover && editable) HandoverDialog(task, people, { handover = false }) {
        actions.act("handover", mapOf("to" to it)) {}
    }
    if (clear && editable) ClearChatDialog({ clear = false }) {
        val previous = draft
        actions.act("clear", emptyMap()) { if (it && previous == draft && previous.startsWith("/")) draft = "" }
    }
    if (help) HelpCommandsDialog(commands.orEmpty()) { help = false }
    if (choosing && editable) CheckpointDialog(checkpoints, { choosing = false }) { rewind = it }
    if (editable) rewind?.let { event ->
        RewindDialog(previewApi, boxId, event, { rewind = null }) { text ->
            if (text != null) { draft = Drafts.merge(text, draft); focusAsk++ }
            rewind = null
            onRetryLoad()
        }
    }
    // A tap on a quote: the chat scrolls to the message it quotes (by id, else the newest with that excerpt before the
    // reply `reply` that carries it).
    fun showQuoted(q: Quote, id: String = "", reply: String? = null) {
        val at = rows.indexOfFirst { it.id == id }.takeIf { it >= 0 }
            ?: Quotes.sourceOf(rows.filter { it.kind == "user" || it.kind == "assistant" }, q, reply)?.let { src -> rows.indexOfFirst { it.id == src.id } }
            ?: -1
        val target = rows.getOrNull(at)?.id ?: return
        // Its place in what the chat shows (a message inside a folded turn: that turn's, opened). The rows above the
        // messages (the Bot's tiles, the loading look) come first.
        val i = shown.indexOfFirst { it.id == target || (it is TurnFold.Shown.Turn && it.events.any { e -> e.id == target }) }
        (shown.getOrNull(i) as? TurnFold.Shown.Turn)?.let { openTurns = openTurns + it.id }
        if (i >= 0) scope.launch { list.animateScrollToItem(i) }
    }
    // The agent's newest page until it is opened on this phone (PreviewSeen, kept per task; #1413): the Preview button
    // has a dot and an "Open preview" row sits right above the reply box, also when the person comes to the chat later.
    // A page the agent opens while the chat is open and the preview stands beside it shows there at once (like the
    // desktop app, which opens it next to the chat).
    val newest = task?.effectiveLocalBrowserPages?.firstOrNull()
    var openedAt by remember(task?.id) { mutableStateOf(task?.let { PreviewSeen.seen(ctx, it.id) }) }
    val previewSince = remember { PreviewSeen.since(ctx) }
    val unseen = PreviewSeen.unseen(task?.effectiveLocalBrowserPages.orEmpty(), openedAt, previewSince)
    fun showPreview(pv: TaskItem.PreviewRef) {
        val t = task ?: return
        PreviewSeen.mark(ctx, t.id, pv.at)
        openedAt = PreviewSeen.seen(ctx, t.id)
        openPreview?.invoke(pv)
    }
    var seenAt by remember(task?.id) { mutableStateOf<Double?>(null) }
    LaunchedEffect(task?.id, newest?.at) {
        val at = newest?.at ?: return@LaunchedEffect
        val seen = seenAt
        seenAt = maxOf(at, seen ?: at)
        if (seen == null || at <= seen || openPreview == null) return@LaunchedEffect
        if (previewBeside) showPreview(newest)
    }
    // A tapped link in the chat or on a card: a path on the server opens the task's preview of it, or a short note
    // says it is on the server (#1413); anything else as before (the root's LocalUriHandler, LinkOpening.kt).
    val outerLinks = androidx.compose.ui.platform.LocalUriHandler.current
    // A link of the server (a share link `/s/<id>/…` or `taskdesk://netshare/<id>`, a task's files, on the Taskdesk
    // network a page of the server) opens in the app's preview, also before a path on the server says "on the server".
    fun openLink(url: String) {
        val r = PreviewTap.of(url, task?.effectiveLocalBrowserPages.orEmpty())
        if (r !is PreviewTap.Result.Open && dev.taskdesk.mobile.LinkOpening.openInApp(url)) return
        when (r) {
            is PreviewTap.Result.Open -> if (openPreview != null) showPreview(r.preview) else runCatching { outerLinks.openUri(url) }
            PreviewTap.Result.ServerFile -> android.widget.Toast.makeText(ctx, tr("This file is on the server; ask the agent to open it in the local browser."), android.widget.Toast.LENGTH_LONG).show()
            PreviewTap.Result.Other -> runCatching { outerLinks.openUri(url) }
        }
    }
    val chatLinks = remember(task?.id, task?.localBrowserPages, task?.previews, openPreview, outerLinks) {
        object : androidx.compose.ui.platform.UriHandler { override fun openUri(uri: String) = openLink(uri) }
    }
    // The open card folds to one line once the person sent something while it stays open (a message in the reply box):
    // their message and the agent's answer show right above it (web/dock.ts sentAfterCard). A tap opens it again. A
    // question on the card itself (cardQ, CardQA.kt) never folds it: the answer shows inside the card.
    var cardFold by remember(task?.id) { mutableStateOf<String?>(null) }
    var cardOpened by remember(task?.id) { mutableStateOf<String?>(null) }
    var cardOpenedAt by remember(task?.id) { mutableStateOf(0) }
    val sentAfter = dock.card?.let { c -> Cards.sentAfterCard(events, c.id) } ?: 0
    val folded = dock.card?.let { Cards.cardFolded(it.id, sent = sentAfter, fold = cardFold, opened = cardOpened, openedAt = cardOpenedAt) } ?: false
    val openCards = remember(cards, chatLinks) {
        CardActions({ c, i -> dev.taskdesk.mobile.KeyHints.tapped(ctx, "option"); cards.pick(c, i) }, cards.explain, cards.remindOption, cards.remindStep, cards.run, cards.next, cards.todo, { dev.taskdesk.mobile.KeyHints.tapped(ctx, "archive"); cards.archive() }, { url -> if (PreviewTap.of(url, task?.effectiveLocalBrowserPages.orEmpty()) == PreviewTap.Result.Other) cards.openUrl(url) else chatLinks.openUri(url) }, cards.openBrowser, cards.answer, cards.stackPick, cards.stackUndo, cards.stackAsk, cards.stackClose, cards.tick, cards.openApproval)
    }
    val total = shown.size + (if (dock.card != null) 1 else 0)
    // The chat holds still while the person reads (ChatScroll.kt, web/chatscroll.ts): only at the very bottom does it
    // follow new rows. Dragging away from the bottom stops following; reaching the bottom again starts it. `leftAt`:
    // how many rows there were when the person left, so the pill counts what came in since.
    var follow by remember(task?.id) { mutableStateOf(true) }
    var leftAt by remember(task?.id) { mutableStateOf<Int?>(null) }
    val dragged by list.interactionSource.collectIsDraggedAsState()
    val rowsNow by rememberUpdatedState(rows)
    LaunchedEffect(list) {
        snapshotFlow { list.canScrollForward to dragged }.collect { (more, drag) ->
            if (!more) { follow = true; leftAt = null }
            else if (drag && follow) { follow = false; leftAt = rowsNow.size }
        }
    }
    // The person's own message always shows: it follows again.
    val lastMine = rows.lastOrNull()?.let { it.kind == "user" && it.id.startsWith("local-") } == true
    // New rows scroll to the end while it follows; a new card that is taller than the chat shows from its top. A fold
    // or an unfold (the same rows) keeps where the chat was. Opening the chat goes to the very end, also under a tall
    // card: opened higher up, it counted as scrolled up and every new message showed the pill.
    var scrolledFor by remember(task?.id) { mutableStateOf("") }
    var cardFor by remember(task?.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(total, dock.card?.id, folded, lastMine) {
        val at = "$total/${dock.card?.id}/$folded"
        val first = scrolledFor.isEmpty()
        if (lastMine) { follow = true; leftAt = null }
        if (total > 0 && at != scrolledFor && (follow || first)) {
            val newCard = !first && dock.card?.id?.let { it != cardFor } == true
            // The card's top (clamped to the end when it fits); else the very end.
            if (newCard) list.animateScrollToItem(total - 1) else list.scrollToItem(total - 1, Int.MAX_VALUE / 4)
        }
        cardFor = dock.card?.id
        scrolledFor = at
    }
    // Links inside the chat (Markdown) go through `openLink` (#1413).
    androidx.compose.runtime.CompositionLocalProvider(androidx.compose.ui.platform.LocalUriHandler provides chatLinks) {
    Scaffold(
        modifier = Modifier.fileDrop(task != null && !archived) { dropped -> files = files + dropped.filterNot { it in files } },
        containerColor = p.bg,
        // "2 new messages" above the reply box while the chat is scrolled up; a tap goes to the newest.
        floatingActionButtonPosition = FabPosition.Center,
        floatingActionButton = {
            val n = if (follow) 0 else ChatScroll.newSince(rows.map { it.kind to (it.hidden != null) }, leftAt)
            if (n > 0) NewMessagesPill(ChatScroll.pillText(n)) {
                follow = true; leftAt = null
                scope.launch { list.scrollToItem(total - 1, Int.MAX_VALUE / 4) }
            }
        },
        topBar = {
            Column(Modifier.background(p.bg)) {
            TopAppBar(
                title = {
                    Column {
                        Text(task?.title ?: "", maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium.copy(lineHeight = 20.sp))
                        if (task != null) {
                            val v = ViewRule.viewOf(task)
                            val waiting = task.placeWait
                            Text(
                                when {
                                    // Waiting for room (server/placement.ts): the web's chip (its reason is in the chat's status row).
                                    waiting != null -> tr("Waiting for room")
                                    v == View.WORKING -> task.now?.shown() ?: tr("Working")
                                    // A teammate's task: whose it is.
                                    else -> owner?.let { tr("{name}'s chat · {folder}", "name" to it.name, "folder" to task.folderName) } ?: task.folderName
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (waiting != null) p.inkMuted else if (v == View.WORKING) p.live else p.inkFaint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                navigationIcon = {
                    if (wide != null) IconButton(onClick = wide.toggle) { Icon(wide.icon, wide.label) }
                    else IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
                },
                actions = {
                    setupAction?.invoke()
                    if (task != null && openPreview != null) PreviewsButton(task.effectiveLocalBrowserPages, unseen != null, previewApi, task.id, onOpenServer = { pv -> openPreview(pv) }) { pv -> showPreview(pv) }
                    openBrowser?.let { IconButton(onClick = it) { Icon(Glyphs.Globe, tr("Server browser")) } }
                    if (task != null) {
                        if (task.placeWait != null && !archived) TextButton(onClick = actions.startNow, enabled = !offline) { Text(tr("Start now")) }
                        if (archived) TextButton(onClick = actions.unarchive) { Text(tr("Unarchive")) } else IconButton(onClick = { dev.taskdesk.mobile.KeyHints.tapped(ctx, "archive"); actions.archive() }) { Icon(Glyphs.Archive, tr("Archive##verb")) }
                        Box {
                            IconButton(onClick = { menuByKey = false; menu = true; actions.loadPlaces() }) { Icon(Icons.Filled.MoreVert, tr("More")) }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                if (!archived) RemindTimes.presets().forEach { pr ->
                                    DropdownMenuItem(text = { Text(tr("Remind me: {when}", "when" to tr(pr.label))) }, onClick = { menu = false; if (!menuByKey) dev.taskdesk.mobile.KeyHints.tapped(ctx, "later"); actions.later(pr.at) })
                                }
                                if (!archived) DropdownMenuItem(text = { Text(tr("Remind me later…")) }, onClick = { menu = false; remindAt = true })
                                if ((task.remindAt ?: 0.0) > System.currentTimeMillis()) DropdownMenuItem(
                                    text = { Text(tr("Unremind")) },
                                    onClick = { menu = false; actions.act("unremind", emptyMap()) {} },
                                )
                                if (!archived && task.channel == null) {
                                    val pinned = dev.taskdesk.mobile.Pins.isPinned(task, me.orEmpty())
                                    DropdownMenuItem(
                                        text = { Text(if (pinned) tr("Unpin") else tr("Pin")) },
                                        enabled = !offline,
                                        onClick = { menu = false; actions.pin(!pinned) },
                                    )
                                }
                                if (linearIssues.isNotEmpty()) DropdownMenuItem(
                                    text = { Text(tr("Linear ({n})", "n" to linearIssues.size)) },
                                    onClick = { menu = false; showLinear = true },
                                )
                                // Priority: pinned at the top, its cards push as urgent (Priority.kt).
                                if (task.isPriority()) DropdownMenuItem(
                                    text = { Text(tr("Priority off")) },
                                    leadingIcon = { Icon(Glyphs.Bolt, null, tint = p.amber) },
                                    onClick = { menu = false; actions.priority(false, null) },
                                ) else if (!archived) Priority.CHOICES.forEach { c ->
                                    DropdownMenuItem(
                                        text = { Text(tr("Make priority: {how}", "how" to tr(c.label).replaceFirstChar { it.lowercase() })) },
                                        leadingIcon = { Icon(Glyphs.Bolt, null, tint = p.amber) },
                                        onClick = { menu = false; actions.priority(true, c.minutes.takeIf { it > 0 }) },
                                    )
                                }
                                if (ChatMenu.stops(task)) DropdownMenuItem(text = { Text(tr("Stop")) }, onClick = { menu = false; actions.stop() })
                                else if (task.pending in setOf("stopped", "error", "limit")) DropdownMenuItem(text = { Text(tr("Resume")) }, onClick = { menu = false; actions.resume() })
                                if (task.isBot && botSheet != null) DropdownMenuItem(text = { Text(tr("Bot settings")) }, onClick = { menu = false; working = true })
                                if (canAdd) DropdownMenuItem(text = { Text(tr("New side chat")) }, onClick = { menu = false; branch(null) })
                                if (editable) {
                                    if (task.incognito != true && (task.provider ?: "claude") == "claude") {
                                        val full = task.contextWindow?.let { it >= 1_000_000 } ?: (fullContext && task.channel != "whatsapp")
                                        DropdownMenuItem(text = { Text(if (full) tr("Context window: 400k for this chat") else tr("Context window: 1M for this chat")) },
                                            onClick = { menu = false; actions.act("context", mapOf("window" to if (full) "default" else "full")) {} })
                                    }
                                    if (task.incognito != true && task.channel == null && !task.isBot && task.owner != null && people.any { it.id != task.owner })
                                        DropdownMenuItem(text = { Text(tr("Hand over to…")) }, onClick = { menu = false; handover = true })
                                    DropdownMenuItem(text = { Text(tr("Rewind")) }, onClick = { menu = false; choosing = true })
                                    if (task.incognito != true) DropdownMenuItem(text = { Text(tr("Clear conversation")) }, onClick = { menu = false; clear = true })
                                }
                                DropdownMenuItem(text = { Text(tr("Rename")) }, onClick = { menu = false; renaming = true })
                                // Compact the session now (Claude Code's /compact), only while the agent is idle.
                                if (developer && ChatMenu.compacts(task)) DropdownMenuItem(
                                    text = { Text(tr("Compact chat")) },
                                    enabled = !offline,
                                    onClick = { menu = false; actions.act("compact", emptyMap()) {} },
                                )
                                // Runs on: another place starts a new session there with a handover (Run this task on…).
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
                                            onClick = { menu = false; if (!here) actions.act("place", mapOf("place" to pl.id)) {} },
                                        )
                                    }
                                    HorizontalDivider()
                                }
                                if (!archived && task.incognito != true) DropdownMenuItem(text = { Text(tr("Model…")) }, onClick = { menu = false; actions.loadModels(); picking = true })
                                DropdownMenuItem(text = { Text(tr("Export as Markdown")) }, onClick = { menu = false; actions.exportMarkdown() })
                                if (editable) DropdownMenuItem(text = { Text(tr("Delete"), color = p.danger) }, onClick = { menu = false; deleting = true })
                                DropdownMenuItem(text = { Text(tr("Report a bug")) }, onClick = { menu = false; actions.reportBug() })
                            }
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
            SideTabs(tabs, boxId, openChat, if (editable) archiveSide else null, if (canAdd) ({ branch(null) }) else null)
            if (linearIssues.isNotEmpty()) LinearBar(linearIssues) { issue -> openLink(issue.url) }
            }
        },
        bottomBar = {
            Column(Modifier.background(p.bg).navigationBarsPadding().imePadding().fillMaxWidth().wrapContentWidth().widthIn(max = dev.taskdesk.mobile.Wide.READABLE.dp).fillMaxWidth()) {
                if (error != null && !(loadState == dev.taskdesk.mobile.ChatLoad.State.FAILED && error == loadError)) {
                    Text(error, color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp))
                }
                if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                // The agent's newest page, until it is opened here (#1413).
                if (unseen != null && openPreview != null) PreviewPending(unseen, Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { showPreview(unseen) }
                // The agent's steps (Claude Code's own list, PlanRules.kt), from two on, while one is open.
                // Only while the agent works, like the web (web/Chat.tsx): an idle task has no step in progress to show.
                if (task != null && (task.busy || task.status == "working") && PlanRules.shows(steps)) StepStrip(steps!!, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
                quote?.let { q ->
                    QuoteBlock(q, onClick = { showQuoted(q, quoteId) }, onRemove = { setQuote(null) }, modifier = Modifier.padding(start = 16.dp, end = 8.dp, top = 6.dp))
                }
                if (slash) {
                    slashError?.let { Text(it, color = p.danger, modifier = Modifier.padding(horizontal = 16.dp)) }
                    ChatCommandMenu(ChatHistory.matches(draft, commands.orEmpty()), ::pick)
                }
                ReplyBox(
                    placeholder = dock.ask?.let { a -> a.input?.placeholder ?: tr("Answer") } ?: tr("Reply"),
                    text = draft,
                    onText = { draft = it },
                    files = files,
                    onFiles = { files = it },
                    canSend = !sending && !offline && task != null && !(slash && commands == null && slashError == null),
                    voice = voiceOn,
                    // The box answers the open question card (askId), as on the web; else a plain reply. Text that was not
                    // sent comes back into the box.
                    // The quote goes first (Quotes.withQuote); text that was not sent comes back with its quote above the box.
                    onSend = send@{
                        if (slash) ChatHistory.local(draft, commands.orEmpty())?.let { pick(it); return@send }
                        val text = Quotes.withQuote(draft.trim(), quote)
                        reply.send(text, dock.ask?.id, files, null) { back ->
                            val (q, rest) = Quotes.split(back)
                            if (q != null && quoteWho == null) setQuote(q)
                            val b = if (q != null) rest.trim() else back
                            draft = Drafts.merge(b, draft)
                            // Also when this chat is closed by now: the saved draft gets it (merge skips it when it is there).
                            task?.let { Drafts.restore(ctx, it.id, b) }
                        }
                        draft = ""; files = emptyList(); setQuote(null)
                    },
                    onVoice = { wav -> reply.send(Quotes.withQuote("", quote).trim(), dock.ask?.id, emptyList(), wav) {}; setQuote(null) },
                    focus = boxFocus,
                    box = boxId,
                    onDictate = { wav -> reply.dictate(wav) { t -> if (t.isNotBlank()) draft = if (draft.isBlank()) t else draft.trimEnd() + " " + t } },
                )
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
        val showLimitCard = task != null && !archived && task.status == "input" && task.pending == "limit" && onAccounts != null
        val activeNoticeIds = remember(events, live, showLimitCard) {
            if (live) emptySet() else buildSet {
                for (ev in events.asReversed()) {
                    if (ev.kind == "user" || ev.kind == "assistant") break
                    val n = ev.item as? dev.taskdesk.mobile.gen.NoticeItem
                    val act = n?.action
                    if ((ev.kind == "status" || ev.kind == "error") && act != null) {
                        if (showLimitCard && (act.key == dev.taskdesk.mobile.gen.ActionKey.SWITCH_ACCOUNT || act.key == dev.taskdesk.mobile.gen.ActionKey.SIGN_IN)) continue
                        add(ev.id)
                    }
                }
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
                dev.taskdesk.mobile.gen.ActionKey.UNKNOWN -> {}
            }
        }
        // One row of the chat (a row inside a folded turn too).
        val eventRow: @Composable (ChatEvent) -> Unit = { e ->
            when (e.kind) {
                "ask" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { PastAskCard(e, answers[e.id]); MediaList(Media.of(e)) }
                "done" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { PastDoneCard(e, doneAnswers[e.id]); MediaList(Media.of(e)) }
                "stack" -> StackRow(e)
                "activity" -> LinkCard.of(e)?.let { LinkCardRow(e, it) } ?: ActivityRow(e, openTask)
                "tool", "command", "orchestrator" -> ToolGroup(toolRuns[e.id] ?: listOf(e), live = live && e.id == rows.lastOrNull()?.id)
                else -> EventRow(
                    e,
                    // Shared server: the name above a message someone else typed.
                    author = if (e.kind == "user" && e.by == "person" && e.person != null && me != null && e.person != me) nameOf(e.person) else null,
                    onFork = if (editable && task.incognito != true && ChatHistory.message(e)) ({ branch(e.id) }) else null,
                    onRewind = if (editable && ChatHistory.checkpoint(task, e)) ({ rewind = e }) else null,
                    onQuote = { q -> showQuoted(q, reply = e.id) },
                    onReply = if (task != null && !archived && !offline && Quotes.quotable(e, picks)) ({
                        setQuote(Quote(Quotes.whoOf(e.kind, e.by, e.person, me, nameOf), Quotes.excerptOf(e.text.orEmpty())), e.id)
                        focusAsk++
                    }) else null,
                    canActNotice = !live && !offline && activeNoticeIds.contains(e.id),
                    onNoticeAction = handleNoticeAction,
                    openTask = openTask,
                    jobNameOf = { jobId ->
                        when {
                            jobId.isNullOrEmpty() -> null
                            jobId == "inbox" -> tr("Inbox")
                            jobId == "setup" -> tr("Setup")
                            else -> task?.workflow?.jobs?.firstOrNull { it.id == jobId }?.prompt?.lineSequence()?.firstOrNull()?.trim()?.take(48)
                        }
                    },
                    onOpenSchedule = if (task?.workflow != null && botSheet != null) ({ working = true }) else null,
                )
            }
            // A voice message on the service: Cancel while it transcribes, Transcribe again once it failed, was
            // cancelled or heard nothing (POST voice-cancel / voice-retry {event}; VoiceRules.kt, as on the web; #1254).
            val voiceAction = e.voice?.let { VoiceRules.look(it).action }
            if (e.kind == "user" && voiceAction != null && task != null && !archived && !e.id.startsWith("local-")) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                VoiceActionBar(
                    cancel = voiceAction == VoiceRules.Action.CANCEL,
                    busy = e.id in voiceBusy,
                    enabled = !offline,
                    onClick = {
                        voiceBusy = voiceBusy + e.id
                        actions.act(if (voiceAction == VoiceRules.Action.CANCEL) "voice-cancel" else "voice-retry", mapOf("event" to e.id)) { voiceBusy = voiceBusy - e.id }
                    },
                )
            }
            // A message the agent has not read yet: Send now or take it back (POST send-now / cancel-queued).
            if (e.kind == "user" && e.queued == true && task != null && !archived && !e.id.startsWith("local-")) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                QueuedBar(
                    sendingNow = e.id in sendingNow,
                    enabled = !offline,
                    onSendNow = {
                        sendingNow = sendingNow + e.id
                        actions.act("send-now", mapOf("eventId" to e.id)) { ok -> if (!ok) sendingNow = sendingNow - e.id }
                    },
                    onCancel = {
                        cancelled = cancelled + e.id
                        actions.act("cancel-queued", mapOf("eventId" to e.id)) { ok -> if (!ok) cancelled = cancelled - e.id }
                    },
                )
            }
            if (e.id == archiveUnder) TextButton(onClick = actions.archive) { Text(tr("Archive##verb")) }
        }
        LazyColumn(
            // A wide window (the chat full width, a tablet): a readable line length in the middle (iOS `Readable.width`).
            Modifier.weight(1f).fillMaxWidth().wrapContentWidth().widthIn(max = dev.taskdesk.mobile.Wide.READABLE.dp).fillMaxWidth(),
            state = list,
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (bot != null) item(key = "bot-tiles") { BotTiles(bot) { working = true } }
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
                        is TurnFold.Shown.One -> eventRow(r.e)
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
                                    if (opening && r.events.isEmpty() && fid != null && fid !in loadedFolds && fid !in loadingFolds && previewApi != null && task != null) {
                                        loadingFolds = loadingFolds + fid
                                        scope.launch {
                                            val fetched = runCatching { previewApi.foldEvents(task.id, fid) }.getOrDefault(emptyList())
                                                .filter { !ToolGroups.isLiveThought(it) }
                                            loadedFolds = loadedFolds + (fid to fetched)
                                            loadingFolds = loadingFolds - fid
                                        }
                                    }
                                },
                            ) {
                                if (r.events.isNotEmpty()) r.events.forEach { eventRow(it) }
                                else innerRows.forEach { ev ->
                                    val run = innerRuns[ev.id]
                                    if (run != null) ToolGroup(run, live = false) else eventRow(ev)
                                }
                            }
                        }
                    }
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
            // The agent works (or a reply is on its way to it): the Working line, as on the web and the iPhone, so a sent
            // message never looks unanswered while the agent thinks.
            if (task != null && !archived && (sending || task.busy || task.status == "working")) {
                item(key = "working") {
                    val thinkingNow = remember(events, task) {
                        if (!task.busy) false else {
                            val since = task.turnStartedAt ?: 0.0
                            var found = false
                            for (ev in events.asReversed()) {
                                if (ev.at < since) break
                                if (ev.kind == "tool") {
                                    val r = ev.item as? dev.taskdesk.mobile.gen.ReasoningItem
                                    found = if (r != null) r.status == dev.taskdesk.mobile.gen.ItemStatus.RUNNING else (ev.act == "think" && ev.running == true)
                                    break
                                }
                                if (ev.kind == "assistant") break
                            }
                            found
                        }
                    }
                    WorkingLine(task, enabled = !offline, onStop = actions.stop, onStartNow = actions.startNow, thinking = thinkingNow)
                }
            }
            // The agent stopped (the person's Stop, or an error it could not get past after its own tries): the web's
            // "The agent stopped · Resume" line; Resume lets it go on where it was (POST /api/tasks/:id/resume).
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
            // The task waits for a usage limit or an expired Claude login: the web's row, with ready providers to
            // continue on and the account switch.
            if (task != null && !archived && task.status == "input" && task.pending == "limit" && onAccounts != null) {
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
                                    if (idx == 0) androidx.compose.material3.Button(onClick = click, enabled = !offline && switchingTo == null) { Text(label) }
                                    else OutlinedButton(onClick = click, enabled = !offline && switchingTo == null) { Text(label) }
                                }
                                if (limitOffers.isEmpty()) androidx.compose.material3.Button(onClick = { onAccounts(login) }, enabled = !offline && switchingTo == null) { Text(tr(button)) }
                                else OutlinedButton(onClick = { onAccounts(login) }, enabled = !offline && switchingTo == null) { Text(tr(button)) }
                            }
                        }
                    }
                }
            }
            // Voice messages this phone still holds (VoiceOutbox.kt): on their way, or not sent with Retry and Delete.
            items(unsent, key = { VoiceOutbox.PREFIX + it.id }) { o ->
                OutboxBubble(o, onRetry = { VoiceOutbox.retry(ctx, o.id) }, onDelete = { VoiceOutbox.discard(o.id) })
            }
            approvals?.let { a -> item(key = "approvals") { a() } }
            dock.card?.let { c ->
                item(key = "open-" + c.id) {
                    if (folded) FoldedOpenCard(Cards.foldLineText(c)) { cardFold = null; cardOpened = c.id; cardOpenedAt = sentAfter }
                    else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        MediaList(Media.of(c))
                        when (c.kind) {
                            "done" -> OpenDoneCard(c, openCards)
                            "stack" -> StackDockCard(c, StackActions(openCards.stackPick, openCards.stackUndo, openCards.openUrl, openCards.stackAsk, openCards.stackClose))
                            else -> OpenAskCard(c, openCards)
                        }
                    }
                }
            }
        }
        }
    }
    }
    if (working && task != null) botSheet?.invoke { working = false }
    if (remindAt && task != null) RemindAtDialog(onPick = { at -> remindAt = false; actions.later(at) }, onDismiss = { remindAt = false })
    if (picking && task != null) {
        ModelSheet(
            currentOf(task), models, providers, favorites, onToggleFavorite,
            onDismiss = { picking = false },
            traits = task.traits,
            onTraits = actions.traits,
            autoMode = task.route?.mode,
            personMode = actions.personRouteMode,
            onAutoMode = actions.routeMode,
            loaded = modelsLoaded,
        ) { prov, m -> picking = false; actions.model(prov, m) }
    }
    if (showLinear && linearIssues.isNotEmpty()) {
        LinearIssuesSheet(linearIssues, onOpen = { showLinear = false; openLink(it.url) }, onDismiss = { showLinear = false })
    }
    if (changesDialogFiles != null) {
        val changedList = changesDialogFiles.orEmpty()
        AlertDialog(
            onDismissRequest = { changesDialogFiles = null },
            title = { Text(TurnFold.filesChangedLabel(changedList.size, ToolGroups.appTr)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    changedList.forEach { path ->
                        Text(
                            path,
                            style = MaterialTheme.typography.bodySmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                            color = p.ink,
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { changesDialogFiles = null }) { Text(tr("Done")) } },
        )
    }
    if (renaming && task != null) {
        var title by rememberSaveable(task.id) { mutableStateOf(task.title) }
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text(tr("Rename")) },
            text = { OutlinedTextField(value = title, onValueChange = { title = it }, singleLine = true) },
            confirmButton = { TextButton(onClick = { renaming = false; actions.rename(title) }) { Text(tr("Rename")) } },
            dismissButton = { TextButton(onClick = { renaming = false }) { Text(tr("Cancel")) } },
        )
    }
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

/** A long press on a message: Reply (quote it above the reply box) and Copy. */
@Composable
private fun ReplyMenu(text: String, onReply: (() -> Unit)?, onFork: (() -> Unit)? = null, onRewind: (() -> Unit)? = null, content: @Composable () -> Unit) {
    if (onReply == null && onRewind == null && onFork == null) { content(); return }
    var open by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    val clipboard = LocalClipboardManager.current
    Box(Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { dev.taskdesk.mobile.Haptics.longPress(haptic); open = true }) }) {
        content()
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (onFork != null) DropdownMenuItem(text = { Text(tr("Fork")) }, onClick = { open = false; onFork() })
            if (onRewind != null) DropdownMenuItem(text = { Text(tr("Rewind")) }, onClick = { open = false; onRewind() })
            if (onReply != null) DropdownMenuItem(text = { Text(tr("Reply")) }, leadingIcon = { Icon(Glyphs.Reply, null) }, onClick = { open = false; onReply() })
            DropdownMenuItem(text = { Text(tr("Copy")) }, onClick = { open = false; clipboard.setText(AnnotatedString(text)) })
        }
    }
}

@Composable
private fun EventRow(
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
) {
    val p = LocalPalette.current
    val origin = (e.item as? dev.taskdesk.mobile.gen.UserMessageItem)?.origin
    if (e.kind == "user" && origin?.kind == dev.taskdesk.mobile.gen.OriginKind.AUTOMATION) {
        AutomationRow(e, jobName = jobNameOf(origin.jobId), onOpenSchedule = onOpenSchedule)
        return
    }
    if (e.kind == "user" && origin?.kind == dev.taskdesk.mobile.gen.OriginKind.AGENT) {
        AgentSentRow(e, taskTitle = agentSenderTitle(e.text.orEmpty(), tr("another task")), taskId = origin.taskId, onOpenTask = openTask)
        return
    }
    // Status lines, errors and Taskdesk's messages in the person's place: one note line (NoteRow.kt), like the web.
    if (dev.taskdesk.mobile.Notes.isNote(e)) { NoteRow(e, canAct = canActNotice, onAction = onNoticeAction); return }
    when (e.kind) {
        // A teammate's message (author set) sits on the left with its name on top; mine stay on the right (web/Chat.tsx).
        "user" -> Box(Modifier.fillMaxWidth(), contentAlignment = if (author == null) Alignment.CenterEnd else Alignment.CenterStart) {
            val (whole, attached) = Attachments.split(e.text.orEmpty())
            // A reply to an earlier message (web/quote.ts): the quote shows as a block above the text.
            val (quote, rest) = remember(whole) { Quotes.split(whole) }
            // Elements picked in the desktop app's preview: a short list under the text, never the block the agent reads.
            val (unpicked, picked) = remember(rest) { Picks.split(rest) }
            val body = if (quote != null) unpicked.trim() else unpicked
            val refs = remember(e.text) { Attachments.imageRefs(e.text.orEmpty()) }
            Column(horizontalAlignment = if (author == null) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                author?.let { Text(it, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
                ReplyMenu(body, onReply, onFork, onRewind) {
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
                    attached.filterNot(Media::isMedia).forEach { path ->
                        IconLabel(icon = { Icon(Glyphs.Attach, null, Modifier.size(IconSize.inline), tint = p.inkMuted) }, style = MaterialTheme.typography.labelMedium) {
                            Text(path.substringAfterLast('/'), style = MaterialTheme.typography.labelMedium, color = p.inkMuted)
                        }
                    }
                }
                }
                MediaList(attached.filter(Media::isMedia))
            }
        }
        "assistant" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ReplyMenu(e.text.orEmpty(), onReply) { Markdown(e.text.orEmpty(), Modifier.fillMaxWidth()) }
            MediaList(Media.of(e))
        }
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

/** A slash command's printed result (server/slashout.ts): the command's name on top, then its whole output in
 *  monospace; a line wider than the chat scrolls sideways (the web's `.slash-out`). */
@Composable
private fun SlashOutput(e: ChatEvent) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().border(1.dp, p.line, RoundedCornerShape(10.dp)).background(p.surface, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        e.name?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
        androidx.compose.foundation.text.selection.SelectionContainer {
            Text(e.text.orEmpty(), style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace, color = p.ink, softWrap = false, modifier = Modifier.horizontalScroll(rememberScrollState()))
        }
    }
}

/** The name above a quote block in the app's language: "Agent" and "You" translated, a person's name as it is. */
private fun quoteLabel(q: Quote): String = when (q.who) {
    "the agent's message" -> tr("Agent") // i18n-ignore
    "my message" -> tr("You") // i18n-ignore
    else -> q.label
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

/** The elements a message picked in the desktop app's preview (web/Chat.tsx `PickedList`): one row each. */
@Composable
private fun PickedList(picks: List<Picks.Shown>) {
    val p = LocalPalette.current
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        picks.forEach { pk ->
            Row(Modifier.background(p.surface, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.Top) {
                androidx.compose.material3.Icon(Glyphs.Picked, tr("Picked element"), tint = p.inkMuted, modifier = Modifier.padding(end = 6.dp).size(16.dp))
                Column {
                    Text(
                        (if (pk.n > 0) tr("image #{n}", "n" to pk.n) + " · " else "") + pk.what,
                        style = MaterialTheme.typography.labelMedium, color = p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    if (pk.source.isNotBlank()) Text(
                        pk.source, style = MaterialTheme.typography.labelSmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                        color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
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
