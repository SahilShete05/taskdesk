package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.PeopleTask
import dev.taskdesk.mobile.ViewTask
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Unknown fields are ignored: a newer server adds fields without breaking the app (as on the iPhone). */
val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }

/** The parts of a task the phone needs (server/store.ts `Task`, ios `TaskItem`). */
@Serializable
data class TaskItem(
    override val id: String,
    val title: String = "",
    val cwd: String = "",
    override val status: String = "input",
    override val busy: Boolean = false,
    /** When the running turn started (ms): a working row shows how long it has run. */
    val turnStartedAt: Double? = null,
    override val pending: String? = null,
    override val asking: Boolean? = null,
    override val remindAt: Double? = null,
    val updatedAt: Double = 0.0,
    val viewAt: Double? = null,
    val archivedAt: Double? = null,
    val workflow: Workflow? = null,
    val bot: BotRef? = null,
    val preview: String? = null,
    val incognito: Boolean? = null,
    val now: NowLine? = null,
    /** The agent's step list in work order (server/store.ts syncPlan; null: none, or an older server). */
    val plan: List<dev.taskdesk.mobile.PlanRules.Item>? = null,
    val provider: String? = null,
    val model: String? = null,
    val route: Route? = null,
    /** The picks of the model's options (reasoning, speed, …; ModelOptions), set with the task action `traits`. */
    val traits: Map<String, kotlinx.serialization.json.JsonPrimitive>? = null,
    /** The open to-dos of the newest done card (server Task.openTodos): the To-dos page lists them too. */
    val openTodos: List<OpenTodo>? = null,
    /** The done card's ticked to-dos (server Task.doneTodos): To-dos › Done, where a tap brings one back. */
    val doneTodos: List<DoneTodo>? = null,
    override val owner: String? = null,
    /** Multiplayer: the people who follow a task a Bot started (server store.ts `followersOf`): its cards reach them. */
    override val followers: List<String>? = null,
    /** Priority (server Task.priority, ms epoch): pinned at the top, an amber bolt, its cards push as urgent. Active
     *  while `until` is null or ahead (`isPriority`, Priority.kt). */
    val priority: PriorityMark? = null,
    /** Sort by urgency (server rank.ts, the person's `smartOrder`): 1 = most important in Needs you; null: not ranked. */
    val rank: Int? = null,
    /** Pinned tasks, each person's own (web/pins.ts, Pins.kt): person id → when they pinned it ("" in single-user mode). */
    val pins: Map<String, Double>? = null,
    /** The older one-for-all pin, read as the owner's (Pins.at). Remove after 2027-03-31. */
    val pinned: Double? = null,
    /** When each person last looked at the task (web/unread.ts, Unread.kt): -1 marks it unread. */
    val seen: Map<String, Double>? = null,
    /** A Bot's work list (web/worklist.ts): its one-off work; the routines are `workflow`. */
    val work: List<WorkItem>? = null,
    /** The pages an agent opened in the local browser (server Task.localBrowserPages, newest first): LocalBrowser.kt. */
    val localBrowserPages: List<PreviewRef>? = null,
    /** Legacy key from servers before `localBrowserPages`; kept so older servers still decode. */
    val previews: List<PreviewRef>? = null,
    /** Waiting for room (server/placement.ts): neither the server nor the person's computer has room; Start now starts it on the server. */
    val placeWait: PlaceWait? = null,
    /** Where it runs (a GET /api/places id; null: this machine, "mac"). The chat menu's "Runs on" ticks it. */
    val place: String? = null,
    /** The label of an open approval card (a passkey OK): the row says "Passkey". */
    val approval: String? = null,
    /** Pending "limit" because Claude rejected the login (else a usage limit): the chat's row says "Sign in again". */
    val limitLogin: Boolean? = null,
    val liveMessages: Boolean? = null,
    val limitNoModel: Boolean? = null,
    /** The limit wait follows a failed turn: the name of the provider that could not finish it, for the banner. */
    val limitFailed: String? = null,
    /** The task's provider was removed in Settings: its id, the only name left, for the banner. */
    val limitRemoved: String? = null,
    /** Multiplayer: a Bot offered to someone on its team (server handover.ts); theirs once they take it over. */
    val ownerOffer: OwnerOffer? = null,
    /** A side chat: its main chat's id (server Task.sideOf); a project holds it with its main chat (Projects.kt). */
    override val sideOf: String? = null,
    val createdAt: Double = 0.0,
    val channel: String? = null,
    val contextWindow: Int? = null,
) : ViewTask, PeopleTask, dev.taskdesk.mobile.ProjectChat {
    /** `to`: the person it is offered to; `from`: the owner who offered it; `at`: when (ms). */
    @Serializable data class OwnerOffer(val to: String = "", val from: String? = null, val at: Double? = null, val taken: Boolean? = null)
    @Serializable data class PriorityMark(val at: Double = 0.0, val until: Double? = null)
    /** All local browser pages of this task, preferring `localBrowserPages` and falling back to legacy `previews`. */
    val effectiveLocalBrowserPages: List<PreviewRef> get() = localBrowserPages ?: previews.orEmpty()

    /** One page of the local browser: a task's file (`/local-browser/…` or legacy `/preview/…`) or a web address, the agent's label, when (ms); `path`: a file's path on the server (server/tools.ts `sourcePath`; older servers leave it out). */
    @Serializable data class PreviewRef(val url: String = "", val label: String = "", val at: Double = 0.0, val path: String? = null)
    @Serializable data class PlaceWait(val since: Double = 0.0, val reason: String = "")
    /** One item of a Bot's work list. `status`: backlog | doing | done. */
    @Serializable data class WorkItem(val id: String = "", val title: String = "", val status: String = "backlog", val note: String? = null, val from: String? = null, val url: String? = null, val createdAt: Double = 0.0, val updatedAt: Double = 0.0, val doneAt: Double? = null)
    @Serializable data class DoneTodo(val i: Int = 0, val text: String = "", val at: Double = 0.0)
    @Serializable data class OpenTodo(val i: Int = 0, val text: String = "", val due: String? = null, val group: String? = null, val agentTask: String? = null, val remind: List<Int>? = null)
    @Serializable data class Route(val pick: String? = null, val mode: String? = null)
    @Serializable data class Workflow(val jobs: List<Job> = emptyList()) {
        /** `about`: what each run checks, in plain words; `last`: how the last run ended (quiet | report | failed). */
        @Serializable data class Job(val cron: String = "", val id: String? = null, val title: String? = null, val prompt: String? = null, val about: String? = null, val nextRunAt: Double? = null, val paused: Double? = null, val last: Last? = null)
        @Serializable data class Last(val at: Double = 0.0, val end: String = "report", val text: String = "")
    }
    /** A Bot: its name and, on a shared server, its team, manager and who it asks (`notify`: manager | team). */
    @Serializable data class BotRef(val name: String? = null, val team: List<String>? = null, val manager: String? = null, val notify: String? = null, val face: String? = null)
    /** `text` in English; a step's line also has its label `key` with `vars` (+ `sub`), shown in the app's language. */
    @Serializable data class NowLine(val text: String = "", val step: Int? = null, val of: Int? = null, val key: String? = null, val vars: Map<String, String>? = null, val sub: LabelPart? = null) {
        /** The line in the app's language (web api.ts nowText): a step's key with its vars, else the text (a plan step's
         *  words are the agent's own). */
        fun shown(t: dev.taskdesk.mobile.ToolTr = dev.taskdesk.mobile.ToolGroups.appTr): String {
            val k = key ?: return text
            val v = LinkedHashMap<String, Any?>(vars.orEmpty())
            sub?.let { v["sub"] = t(it.key, it.vars.orEmpty()) }
            return t(k, v)
        }
    }

    override val hasWorkflow: Boolean get() = !workflow?.jobs.isNullOrEmpty()
    override val isBot: Boolean get() = bot != null
    override val botTeam: List<String>? get() = bot?.team
    override val botManager: String? get() = bot?.manager
    override val botNotify: String? get() = bot?.notify
    override val offerTo: String? get() = ownerOffer?.takeIf { it.taken != true && it.to.isNotEmpty() }?.to
    /** The lists sort by it, newest on top: a task keeps its place while it stays in a list. */
    val listTime: Double get() = viewAt ?: updatedAt
    val archivedTime: Double get() = archivedAt ?: updatedAt
    fun isPriority(now: Double = System.currentTimeMillis().toDouble()): Boolean = dev.taskdesk.mobile.Priority.isOn(priority, now)
    val folderName: String get() = if (incognito == true) dev.taskdesk.mobile.tr("Incognito") else cwd.trimEnd('/').substringAfterLast('/')

    val pendingLabel: String?
        get() = when (pending) {
            "ask" -> "Question"; "done" -> "Done"; "reply" -> "Reply"; "stopped" -> "Stopped" // i18n-ignore (English; the screens translate it)
            "error" -> "Error"; "limit" -> "Usage limit"; else -> null // i18n-ignore
        }
}

/** A Linear issue referenced in a chat, with its live status (GET /api/tasks/:id/linear). */
@Serializable data class LinearIssue(
    val identifier: String = "",
    val title: String = "",
    val url: String = "",
    val state: State = State(),
    val assignee: String? = null,
) {
    @Serializable data class State(val name: String = "", val type: String = "", val color: String = "")
}
@Serializable data class LinearIssuesPage(val issues: List<LinearIssue> = emptyList())

/** A ready provider offered on the limit banner ("Continue on {name}", GET /api/providers?offersFor=...). */
@Serializable data class LimitOffer(val id: String = "", val name: String = "", val credit: Boolean? = null, val balance: String? = null)
@Serializable data class LimitOffersPage(val offers: List<LimitOffer>? = null)

@Serializable data class Option(val label: String = "", val description: String? = null, val reply: String? = null, val kind: String? = null, val at: String? = null, val atMs: Double? = null) {
    val isRemind: Boolean get() = kind == "remind"
    /** What picking it sends (web dock.ts): its reply, else its label. */
    val replyText: String get() = reply?.takeIf { it.isNotBlank() } ?: label
}
@Serializable data class NextStep(val label: String = "", val description: String? = null, val kind: String = "here", val reply: String? = null, val prompt: String? = null, val at: String? = null, val atMs: Double? = null) {
    val isRemind: Boolean get() = kind == "remind"
}
@Serializable data class Ref(val id: String = "", val title: String = "")
@Serializable data class Link(val label: String = "", val url: String = "")
@Serializable data class Command(val label: String = "", val command: String = "", val cwd: String? = null, val secret: Boolean? = null, val where: String? = null)
@Serializable data class Todo(val text: String = "", val done: Boolean? = null)
/** An approval card's page; `expires` when the site's request ends, `expired` when Taskdesk saw it end (web/approval.ts). */
@Serializable data class Approval(val url: String = "", val label: String? = null, val done: Double? = null, val expires: Double? = null, val expired: Double? = null) {
    /** The site's request ended: its page has nothing to approve any more (web `approvalGone`). */
    fun gone(nowMs: Double = System.currentTimeMillis().toDouble()): Boolean = done == null && (expired != null || (expires != null && expires <= nowMs))
}
/** "Taskdesk suggests" (merge, split, move, mac, budget, bug, …): any kind parses; the rest of its fields are read only
 *  where the app needs them. `report`: a bug offer's report id (proposal kind "bug"). */
/** A card's tickbox: its label and whether it is ticked (the person's own tap, `card-tick`). */
@Serializable data class CardTick(val label: String = "", val on: Boolean = true, val hint: String? = null)

@Serializable data class Proposal(
    val kind: String = "",
    val report: kotlinx.serialization.json.JsonElement? = null,
    /** kind "takeover": the person the Bot is offered to (only they see the card, Cards.proposalShown). */
    val to: String? = null,
    /** kind "takeover": the owner who offers it (a person id); kind "budget": the budget before (a number). */
    val from: kotlinx.serialization.json.JsonElement? = null,
    val title: String? = null,
    val brief: String? = null,
) {
    val splitText: String? get() = if (kind == "split" && title != null && brief != null) "$title\n\n$brief" else null
    val reportId: String? get() = (report as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
    /** `from` as a person id (kind "takeover"); null when it is not text. */
    val fromPerson: String? get() = (from as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
}
@Serializable data class InputField(val placeholder: String? = null)
/** One box of a card's form (`fields` of ask_user): kind "long" is several lines, "code" a one-time code. */
@Serializable data class CardFieldItem(val label: String, val placeholder: String? = null, val value: String? = null, val kind: String? = null)
/** One more question on a card (ask_user `more`): one page each, answered together (MultiAsk.kt). */
@Serializable data class AskPage(val question: String = "", val options: List<Option> = emptyList(), val multi: Boolean? = null)
@Serializable data class VoiceMeta(val state: String? = null, val id: String? = null, val seconds: Double? = null, /** why it failed; "Cancelled" after Cancel (server voice.ts) */ val error: String? = null)

/** Decodes a JSON string primitive and returns null for null or non-string values (e.g. a status note's `action: { key, arg }` object). */
@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
object LossyStringSerializer : kotlinx.serialization.KSerializer<String?> {
    override val descriptor = kotlinx.serialization.json.JsonElement.serializer().descriptor
    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): String? {
        val d = decoder as? kotlinx.serialization.json.JsonDecoder ?: return decoder.decodeString()
        val el = d.decodeJsonElement()
        return (el as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
    }
    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: String?) {
        if (value == null) encoder.encodeNull() else encoder.encodeString(value)
    }
}

/** One row of a task's chat (server/store.ts `ChatEvent`; tools come slim from the phone listener). */
@Serializable
data class ChatEvent(
    val id: String,
    val at: Double = 0.0,
    val kind: String = "",
    val text: String? = null,
    val name: String? = null,
    val summary: String? = null,
    val isError: Boolean? = null,
    val question: String? = null,
    val context: String? = null,
    val options: List<Option>? = null,
    val answered: Boolean? = null,
    /** The orchestrator answered it in the person's place, not the person: "Answered by Taskdesk". */
    val byOrchestrator: Boolean? = null,
    val closed: String? = null,
    val deciding: Boolean? = null,
    val multi: Boolean? = null,
    /** More questions on the same card (ask_user `more`), shown as pages (MultiAsk.kt, ui/Cards.kt). */
    val more: List<AskPage>? = null,
    val input: InputField? = null,
    val fields: List<CardFieldItem>? = null,
    val links: List<Link>? = null,
    val commands: List<Command>? = null,
    val offer: Boolean? = null,
    val shellBlocks: List<String>? = null,
    val browser: String? = null,
    val approval: Approval? = null,
    val proposal: Proposal? = null,
    /** A tickbox under a card's buttons (a blocked-site card's Report to Taskdesk, server/siteblock.ts). */
    val tick: CardTick? = null,
    val nextSteps: List<NextStep>? = null,
    val todos: List<Todo>? = null,
    val chosen: Int? = null,
    val chosenMany: List<Int>? = null,
    @Serializable(with = LossyStringSerializer::class)
    val action: String? = null,
    /** orchestrator notes: why it acted (shown only when the note is opened) */
    val reason: String? = null,
    val label: String? = null,
    val command: String? = null,
    val exitCode: Int? = null,
    val queued: Boolean? = null,
    val sendingNow: Boolean? = null,
    val uuid: String? = null,
    val act: String? = null,
    val ref: Ref? = null,
    /** A page the agent opened (act "page") or a visual it made (act "widget", its title in `title`): its address, a
     *  visual's page in the task's preview (`/preview/…`) (LinkCard.kt). */
    val url: String? = null,
    val who: String? = null,
    /** An activity row's "by Alice" (web/activityitem.ts): its key and vars, set by the server. */
    val whoKey: String? = null,
    val whoVars: Map<String, String>? = null,
    val dir: String? = null,
    /** user rows: who wrote it (person, coordinator, system, orchestrator) and how (continue, wait) */
    val by: String? = null,
    /** Multiplayer: who typed a message (a person id). */
    val person: String? = null,
    val mode: String? = null,
    val explain: Boolean? = null,
    val asks: Boolean? = null,
    /** Taskdesk's note of a person's act (a merge): closes the done card like their message (web/dock.ts movesOn). */
    val handover: Boolean? = null,
    val hidden: String? = null,
    val voice: VoiceMeta? = null,
    /** Images and videos of a card (paths on the Taskdesk machine, read through /media?path=). */
    val media: List<String>? = null,
    /** The step list's tools (TaskCreate, TaskUpdate, TodoWrite) keep their input and result (server/mobile.ts
     *  slimEvents) for older apps; this one shows Task.plan. */
    val args: String? = null,
    val result: String? = null,
    /** A decision stack (kind "stack", server/stack.ts; Stack.kt): its title and cards. `closed` says why it closed. */
    val title: String? = null,
    val cards: List<StackCard>? = null,
    /** Questions on an ask card's options or a done card's next steps, and the agent's answers (server/cardqa.ts). */
    val qa: List<CardQuestion>? = null,
    /** user rows: a question on a card (server/cardqa.ts); the card shows it with its answer, the chat leaves it out. */
    val cardQ: CardQ? = null,
    /** A tool call's item model (web/toolitem.ts, set by the server; ToolGroups.kt): its label as an i18n key with its
     *  vars (`labelSub` fills `{sub}`), the icon's name and the integration it came from. `label` and `act` above. */
    val labelKey: String? = null,
    val labelVars: Map<String, String>? = null,
    val labelSub: LabelPart? = null,
    val icon: String? = null,
    val source: ToolSource? = null,
    /** Status lines, errors and Taskdesk's messages in the person's place (web/noteitem.ts; Notes.kt): `labelKey` +
     *  `labelVars` above, `labelSubs` vars that are lines of their own (translated first), `icon` above and `tone`
     *  (info, retry, warn, danger: a warning and an error never fold). */
    val labelSubs: Map<String, NotePart>? = null,
    val tone: String? = null,
    /** An opened step (server/mobile.ts slimEvents): its arguments as lines (ArgRow), its command, and whether it still runs. */
    val kv: List<ArgRow>? = null,
    val cmd: String? = null,
    val running: Boolean? = null,
    /** Lines an edit added and removed. */
    val added: Int? = null,
    val removed: Int? = null,
    /** A subagent's step: its progress (StepSub.kt, web/stepsub.ts). */
    val sub: dev.taskdesk.mobile.StepSub? = null,
    /** The step list's bookkeeping and tool loading (web/toolitem.ts QUIET_TOOLS): no step in the chat. */
    val quiet: Boolean? = null,
    /** A server-folded finished turn placeholder (GET /api/tasks/:id/events?folded=1): expands on demand via `?fold=<foldId>`. */
    val foldId: String? = null,
    val ms: Double? = null,
    val stopped: Boolean? = null,
    val count: Int? = null,
    val from: String? = null,
    val to: String? = null,
    val files: List<String>? = null,
    /** command rows: where it ran ("mac": on the person's computer) and what it printed. */
    val where: String? = null,
    val output: String? = null,
    val approvedBy: String? = null,
    /** A compaction (kind "compact", web/stepnote.ts): the label is `labelKey`, its sizes `sizeKey` + `sizeVars`
     *  ("{before} → {after} tokens"), the summary the agent keeps is `summary`. */
    val sizeKey: String? = null,
    val sizeVars: Map<String, String>? = null,
    /** The event as a typed item (shared/contracts/chatitem.schema.json, gen/ChatItem.kt), sent next to the older
     *  fields. Decoded only for now: the screens still read the older fields. An unknown or broken item reads as
     *  UnknownItem and never fails the chat. */
    val item: dev.taskdesk.mobile.gen.ChatItem? = null,
    /** Emoji reactions on this message (web/reactions.ts): the person's and the agent's. */
    val reactions: List<Reaction>? = null,
)

/** A part of a note (web/noteitem.ts NotePart): its key, vars and subs. */
@Serializable data class NotePart(val key: String = "", val vars: Map<String, String>? = null, val subs: Map<String, NotePart>? = null)

/** An emoji reaction on a chat message (web/reactions.ts). */
@Serializable data class Reaction(val emoji: String = "", val by: String = "", val who: String? = null, val at: Double = 0.0)

/** An i18n key with its vars (web/toolitem.ts LabelPart). */
@Serializable data class LabelPart(val key: String = "", val vars: Map<String, String>? = null)
/** One line of an opened step (web/toolitem.ts ArgRow): `d` its depth, `label` a sub-step's own label. */
@Serializable data class ArgRow(val k: String = "", val v: String = "", val d: Int? = null, val label: RowLabel? = null)
@Serializable data class RowLabel(val key: String = "", val vars: Map<String, String>? = null, val sub: LabelPart? = null)
/** The integration a tool call came from ("Linear", "Computer"). */
@Serializable data class ToolSource(val name: String = "")

/** A question on a card and the agent's answer (server/cardqa.ts): `option` the option (or next step) it is about, null
 *  the whole card; `a` null while the agent has not answered. */
@Serializable data class CardQuestion(
    val id: String = "",
    val q: String = "",
    val option: Int? = null,
    val by: String? = null,
    val at: Double = 0.0,
    val a: String? = null,
    val aAt: Double? = null,
    val media: List<String>? = null,
    val fromChat: Boolean? = null,
)
@Serializable data class CardQ(val card: String = "", val stackCard: String? = null, val q: String = "")

@Serializable data class StackItem(val label: String = "", val url: String? = null)
@Serializable data class StackDecision(val option: Int = 0, val label: String = "", val reply: String? = null, val note: String? = null, val skip: List<Int>? = null, val by: String? = null, val at: Double? = null, val sent: Boolean? = null)
@Serializable data class StackChanged(val at: Double? = null, val why: String? = null)
/** One card of a decision stack; `state`: open, back, decided, running, done, failed, withdrawn. */
@Serializable data class StackCard(
    val id: String,
    val question: String = "",
    val context: String? = null,
    val links: List<Link>? = null,
    val options: List<Option> = emptyList(),
    val explain: String? = null,
    val risks: List<String>? = null,
    val after: List<String>? = null,
    val items: List<StackItem>? = null,
    val rev: Int = 1,
    val state: String = "open",
    val decision: StackDecision? = null,
    val note: String? = null,
    val link: Link? = null,
    val changed: StackChanged? = null,
    /** Screenshots or videos (a UI change: before and after) with a caption each ("" for none). */
    val media: List<String>? = null,
    val captions: List<String>? = null,
    /** Questions on the card; an open one moves it to the end of the queue (Stacks.queue). */
    val qa: List<CardQuestion>? = null,
)

/** A folder for a new task (GET /api/folders). */
@Serializable data class Folder(val path: String = "", val recent: Boolean = false) {
    val name: String get() = path.trimEnd('/').substringAfterLast('/')
}

/** Where an agent runs (GET /api/places): "auto", this server, another machine, the person's Mac. */
@Serializable data class Place(
    val id: String = "",
    val name: String = "",
    val default: Boolean = false,
    /** Unarchived tasks that run there (Settings › Environments); null for Auto. */
    val tasks: Int? = null,
    val status: Status? = null,
    /** An SSH place's host (alias or user@host); null for this server, the person's computer and Auto. */
    val ssh: String? = null,
    /** The person's own computer as a place (never the default; picked per task). */
    val mac: Boolean? = null,
) {
    @Serializable data class Status(val ok: Boolean = true, val memAvailableMb: Double? = null, val memTotalMb: Double? = null, val error: String? = null)
    val isAuto: Boolean get() = id == "auto"
    /** The line under its name: how much memory is free there, or why it cannot be reached. */
    val subtitle: String get() {
        val s = status ?: return ""
        if (!s.ok) return s.error ?: dev.taskdesk.mobile.tr("Not reachable")
        if (s.memAvailableMb != null && s.memTotalMb != null) return dev.taskdesk.mobile.tr("{free} of {total} GB free", "free" to "%.1f".format(dev.taskdesk.mobile.I18n.locale, s.memAvailableMb / 1024), "total" to "%.0f".format(s.memTotalMb / 1024))
        return ""
    }
}

/** GET /api/mesh: is the Taskdesk network on, and the person's devices on it (server/mesh.ts). */
@Serializable data class MeshPage(val on: Boolean = false, val devices: List<MeshDevice> = emptyList())
/** `place`: the place id when the server found this device to be the person's computer running tasks (shown once, as that place; DeviceGroups.kt). */
@Serializable data class MeshDevice(val id: String = "", val name: String = "", val ip: String? = null, val online: Boolean = false, val lastSeen: String? = null, val place: String? = null, val kind: String? = null, val self: Boolean? = null)
/** POST /api/mesh/join: a one-time code (valid once, until `expires`). */
@Serializable data class MeshJoin(val code: String = "", val expires: String = "")
/** Settings › Environments › Load (GET /api/system/history, server/loadhistory.ts; web/Load.tsx's LoadHistory): the last
 *  1, 7 or 30 days of one-minute samples as chart buckets, the stats and the verdict. */
@Serializable data class LoadHistory(
    val days: Int = 7,
    val buckets: List<Bucket> = emptyList(),
    val stats: Stats = Stats(),
    val advice: Advice = Advice(),
    /** A server with a paired computer: its name (`machine=computer` gives its history); null without one. */
    val computer: Computer? = null,
) {
    @Serializable data class Bucket(val at: Double = 0.0, val cpu: Double = 0.0, val mem: Double = 0.0, val busy: Double = 0.0)
    @Serializable data class Stats(
        val minutes: Double = 0.0, val cpuBusyShare: Double = 0.0, val memTightShare: Double = 0.0, val cpuP95: Double = 0.0,
        val loadP95: Double = 0.0, val tasksMax: Double = 0.0, val disk: Double = 0.0, val cores: Double = 0.0, val memGb: Double = 0.0,
    )
    @Serializable data class Reason(val kind: String = "", val share: Double? = null, val pct: Double? = null)
    @Serializable data class Suggest(val cores: Double? = null, val memGb: Double? = null, val disk: Boolean? = null)
    @Serializable data class Advice(val verdict: String = "collecting", val reasons: List<Reason> = emptyList(), val suggest: Suggest = Suggest())
    @Serializable data class Computer(val name: String = "")
}

/** Who the phone acts as (GET /api/me), with the person's own switches the phone may change. */
@Serializable data class Me(
    val person: String? = null,
    val name: String? = null,
    /** Multiplayer: an admin also owns the tasks without an owner (from before multiplayer). */
    val admin: Boolean? = null,
    val multiplayer: Boolean = false,
    /** The app adds Claude accounts and provider keys here (a single computer or a shared server); null from an older server: shared server only. */
    val addsAccounts: Boolean? = null,
    val workingChip: Boolean = false,
    /** "Steps in the chat" in effect: fold, all or hide (web/turnfold.ts); null from an older server: fold, row hidden. */
    val chatSteps: String? = null,
    /** The person's own choice; null: the default (Hide steps while Developer tools are off). */
    val chatStepsSet: String? = null,
    /** Voice input (the mic); null from an older server: on. */
    val voice: Boolean? = null,
    /** The person's UI language, "en" or "de" (web/i18n.ts, I18n.kt); null from an older server. */
    val language: String? = null,
    val caps: Caps? = null,
    /** This server has the incognito box (server/incognito.ts): New task offers the Incognito switch. */
    val incognito: Boolean? = null,
    /** New tasks are named in the app's language (web Settings › Profile); null: an older server that does not say it. */
    val namesInAppLanguage: Boolean? = null,
) {
    /** `dictation`: speech to text works on the server (whisper.cpp or a cloud key); false: no mic anywhere. */
    @Serializable data class Caps(val bots: Boolean? = null, val dictation: Boolean? = null)

    /** The mic shows: voice input is on and speech to text works on the server. null (an older server): yes, as before. */
    val micShown: Boolean get() = voice != false && caps?.dictation != false
}

/** Settings › Profile › Profile picture (GET/POST /api/profile-picture): `mode` upload | sso | initials; `sso`: the sign-in account has a picture; `from`: whose (GitHub, Google; null from a server before it). */
@Serializable data class ProfilePicture(val mode: String = "initials", val sso: Boolean = false, val from: String? = null)

/** Settings › Voice (GET /api/speech, server/routes/speech.ts): the person's own languages, dictionary and snippets. */
@Serializable data class SpeechWord(val term: String = "", val aliases: List<String> = emptyList(), val learned: Boolean? = null)
@Serializable data class SpeechSnippet(val cue: String = "", val text: String = "")
/** The person's dictation choices (server/speech/prefs.ts). `engine` (auto, local, apple, cloud, off), `model`, `cloud` and the
 *  Advanced switches are null from a server before the phone's Speech service. */
@Serializable data class SpeechPrefs(
    val languages: List<String> = emptyList(), val words: List<SpeechWord> = emptyList(), val snippets: List<SpeechSnippet> = emptyList(),
    val engine: String? = null, val model: String? = null, val cloud: SpeechCloudPref? = null,
    val filterSilence: Boolean? = null, val removeFillers: Boolean? = null, val cleanup: SpeechCleanup? = null,
)
/** The cloud service speech goes to (`custom`: an OpenAI-compatible address of the person's own). */
@Serializable data class SpeechCloudPref(val provider: String = "", val model: String? = null, val url: String? = null)
/** A provider's model, for the clean-up. */
@Serializable data class SpeechModelRef(val provider: String = "", val model: String = "")
@Serializable data class SpeechCleanup(val on: Boolean = true, val model: SpeechModelRef? = null)
/** `appLanguage`: the language dictation expects while no languages are picked. */
@Serializable data class SpeechState(val prefs: SpeechPrefs = SpeechPrefs(), val appLanguage: String? = null)

/** GET /api/speech: Settings › Voice as the web shows it (server/routes/speech.ts): what speech goes to now, the local
 *  models of the server or computer (`state`: downloadable, downloading, verifying, installed; `role`: recommended,
 *  faster, accurate), the cloud services (`key`: the key's name in the server's env file) and the clean-up's models. */
@Serializable data class SpeechStatus(
    val supported: Boolean = false, val canDownload: Boolean = false, val prefs: SpeechPrefs = SpeechPrefs(), val appLanguage: String? = null,
    val route: Route = Route(), val models: List<Model> = emptyList(), val apple: Apple? = null, val cloud: List<Cloud> = emptyList(),
    val keysHere: Boolean = false, val cleanupChoices: List<Choice> = emptyList(), val cleanupDefault: SpeechModelRef? = null,
) {
    @Serializable data class Route(val engine: String = "none", val label: String = "", val slow: Boolean? = null)
    @Serializable data class Model(
        val id: String = "", val name: String = "", val size: Double = 0.0, val languages: List<String> = emptyList(), val state: String = "downloadable",
        val downloaded: Double? = null, val error: String? = null, val active: Boolean = false, val role: String? = null,
    )
    @Serializable data class Apple(val available: Boolean = false)
    @Serializable data class Cloud(val id: String = "", val label: String = "", val key: String = "", val hasKey: Boolean = false)
    @Serializable data class Choice(val provider: String = "", val name: String = "", val kind: String = "", val models: List<String> = emptyList(), val labels: Map<String, String> = emptyMap())
}

/** POST /api/speech/test: a test recording's text before and after the clean-up, and how long each took. */
@Serializable data class SpeechTestResult(val raw: String = "", val text: String = "", val ms: Double = 0.0, val cleanupMs: Double = 0.0, val engine: String = "", val language: String? = null)
@Serializable data class SpeechSaved(val prefs: SpeechPrefs = SpeechPrefs())

/** One model of a provider (GET /api/models). */
/** `isDefault`: the provider's recommended model (the model picker shows it as "Recommended"). */
@Serializable data class Model(
    val provider: String = "", val id: String = "", val label: String = "", val isDefault: Boolean? = null,
    /** What the model lets the person set besides itself: Reasoning, Speed, Ultracode, … (ModelOptions). */
    val options: List<dev.taskdesk.mobile.ModelOptions.Descriptor>? = null,
)

/** A provider with its state and usage limits (GET /api/providers, read only). */
@Serializable data class ProviderUsage(
    val id: String = "",
    val kind: String = "",
    val name: String = "",
    /** An ACP provider's agent (its own logo in the model picker). */
    val agent: String? = null,
    val email: String? = null,
    /** The subscription the sign-in reports, in words ("ChatGPT Plus"): an account row's subtitle, like a Claude
     *  account's plan. Null: not known. */
    val plan: String? = null,
    val runningTasks: Int? = null,
    val checkedAt: Double? = null,
    val emailReported: Boolean? = null,
    val baseUrl: String? = null,
    val keyless: Boolean? = null,
    val models: List<String> = emptyList(),
    val editableUrl: Boolean? = null,
    val loginCommand: String? = null,
    val ready: Boolean = false,
    val status: String = "",
    val usage: List<Window>? = null,
    val limitedUntil: Double? = null,
    /** The name of its key (OpenRouter, an API endpoint); null: it needs none. */
    val key: String? = null,
    /** Signs in with an account of its own ("ChatGPT", "Google") instead of a key. */
    val signIn: String? = null,
    /** A shared server: the people's own accounts of this provider and who may use each (Sharing, admins only). */
    val accountGrants: List<AccountGrant>? = null,
    /** My order of those accounts (the first one my tasks use). */
    val accountOrder: List<String>? = null,
    /** The person whose account my tasks use here, when it is not my own. */
    val sharedFrom: String? = null,
    /** One provider per agent: an agent with more than one account (Codex, Antigravity) carries each account's own
     *  status here, itself first, in my order, and their ids. A task's `provider` may name one of these ids. */
    val accounts: List<ProviderUsage>? = null,
    val accountIds: List<String>? = null,
    /** A Codex, Antigravity or plan sign-in's usage cap (whole percents), like a Claude account's. */
    val cap: AccountUsage.Cap? = null,
    /** An ACP agent signed in with its plan (Grok Build on SuperGrok or X Premium), signed in or not; null with an API key. */
    val subscription: Boolean? = null,
    val caps: Caps? = null,
) {
    @Serializable data class Caps(val liveMessages: Boolean? = null)
    /** The accounts listed under the agent (two or more); empty: the agent is its one account. */
    val accountList: List<ProviderUsage> get() = accounts?.takeIf { it.size > 1 }.orEmpty()

    /** Whether it shows as account rows, drawn like the Claude accounts (web ProviderAccounts.tsx `showsAccounts`):
     *  Codex and Antigravity signed in with a subscription, one account or several, and an ACP agent on its plan (Grok
     *  Build with SuperGrok or X Premium, [subscription]). An API key instead of a sign-in keeps its provider card. */
    val showsAccounts: Boolean get() =
        (takesAccounts(kind) && ((accounts?.size ?: 0) > 1 || !status.contains("API key", ignoreCase = true))) ||
            (kind == "acp" && subscription == true)

    /** The account rows in my order: its accounts, else the provider itself (one sign-in, one row). */
    val accountRows: List<ProviderUsage> get() = accounts?.takeIf { it.isNotEmpty() } ?: listOf(this)

    companion object {
        /** Agents that take further accounts of their own (codex-2, antigravity-2, …): Add account on their card. */
        fun takesAccounts(kind: String): Boolean = kind == "codex" || kind == "antigravity"

        /** The agent a task's provider belongs to (server/providers.ts baseIdOf): the provider of that id, else the one
         *  whose `accountIds` hold it (`codex-3` → OpenAI Codex). Null: no such provider here. */
        fun agentOf(id: String, list: List<ProviderUsage>): ProviderUsage? =
            list.firstOrNull { it.id == id } ?: list.firstOrNull { id in it.accountIds.orEmpty() }

        /** The agent's id for a task's provider (`codex-3` → `codex`); the id itself when no provider here claims it. */
        fun agentId(id: String, list: List<ProviderUsage>): String = agentOf(id, list)?.id ?: id
    }

    /** One account of a provider on a shared server: whose it is (`source`), its owner (a person or "company") and who it is shared with ("*": everyone). */
    @Serializable data class AccountGrant(val id: String = "", val source: String = "", val owner: String = "", val sharedWith: List<String> = emptyList(), val email: String? = null)
    @Serializable data class Window(val group: String = "", val window: String = "", val pct: Double = 0.0, val resetsAt: Double? = null)
}
/** GET /api/providers. [inUse]: the one account across every agent that new tasks take (web/inuse.ts, worked out by
 *  the server), read by Api.providersPage from the raw answer, since JSON null (none) and a missing field (a server
 *  from before it) differ there (InUseState.of). */
@Serializable data class ProvidersPage(val providers: List<ProviderUsage> = emptyList(), @kotlinx.serialization.Transient val inUse: dev.taskdesk.mobile.InUseState = dev.taskdesk.mobile.InUseState.UNKNOWN)

@Serializable data class CatalogEntry(
    val kind: String = "",
    val agent: String? = null,
    val label: String = "",
    val hint: String = "",
    val vendor: String? = null,
    val docs: String? = null,
    val installed: Boolean? = null,
    val install: String? = null,
    val multi: Boolean = false,
    val account: Boolean? = null,
) {
    val entryId: String get() = if (kind == "acp") "acp:${agent.orEmpty()}" else kind
}

@Serializable data class ProviderStub(
    val id: String = "",
    val kind: String = "",
    val name: String = "",
    val agent: String? = null,
)

@Serializable data class ProviderCatalog(
    val entries: List<CatalogEntry> = emptyList(),
    val existing: List<ProviderStub> = emptyList(),
    val admin: Boolean = false,
    val canEdit: Boolean = true,
    val server: Boolean = false,
    val shared: Boolean = false,
)

@Serializable data class ProviderSignInState(
    val url: String? = null,
    val code: String? = null,
    val pasteCode: Boolean = false,
    val verify: Boolean = false,
    val done: Boolean = false,
    val ok: Boolean = false,
    val error: String? = null,
)

/** One "add a Claude account" sign-in on a shared server (accounts.ts `SetupView`, the web's `AddFlow`).
 *  `state`: starting | url | code-sent | done | failed | cancelled. */
@Serializable data class AddAccountFlow(val id: String = "", val state: String = "", val url: String? = null, val message: String? = null) {
    val running: Boolean get() = state == "starting" || state == "url" || state == "code-sent"
}

/** A Claude account and its usage (GET /api/accounts; never a token). */
@Serializable data class AccountUsage(
    val id: String? = null,
    val email: String = "",
    val name: String? = null,
    val plan: String? = null,
    val active: Boolean? = null,
    val expired: Boolean? = null,
    val usage: Usage? = null,
    val limitedUntil: Double? = null,
    val state: String? = null,
    val problem: String? = null,
    /** Settings › AI providers (UsageView.swift): whether this person's tasks may use it, its place in their order, when it was
     *  checked and the tasks running on it now. */
    val mayUse: Boolean? = null,
    val rank: Int? = null,
    val checkedAt: Double? = null,
    val tasks: List<TaskRef>? = null,
    /** A shared server: a person id or "company", and who it is shared with (person ids, "*": everyone). */
    val owner: String? = null,
    val sharedWith: List<String>? = null,
    /** Its usage cap per window (%): tasks stop using it there; null: none. */
    val cap: Cap? = null,
    /** A full login of its owner: their tasks get their claude.ai connectors. */
    val connectors: Boolean? = null,
    val org: String? = null,
    /** Whether a token is stored for it; null from an older server. */
    val hasToken: Boolean? = null,
    /** Past its usage cap now (state "capped"): which window and until when (ms; null: not known). */
    val capped: Capped? = null,
) {
    @Serializable data class Capped(val window: String? = null, val until: Double? = null)
    @Serializable data class TaskRef(val id: String = "", val title: String = "")
    @Serializable data class Cap(val fiveHour: Int? = null, val sevenDay: Int? = null)
    /** Extra usage on claude.ai: on or off and, when known, what it used and its limit (in the currency's minor unit). */
    @Serializable data class Extra(val enabled: Boolean = false, val usedMinor: Long? = null, val limitMinor: Long? = null, val currency: String? = null)
    @Serializable data class Usage(val fiveHour: Win? = null, val sevenDay: Win? = null, val noFiveHour: Boolean? = null, val at: Double? = null, val extra: Extra? = null)
    @Serializable data class Win(val pct: Double = 0.0, val resetsAt: Double? = null)
    val title: String get() = name ?: email
    /** ok | limited | problem | rejected | no-token: as a shared server says it, else from the other fields (a single computer). */
    fun effectiveState(now: Double = System.currentTimeMillis().toDouble()): String =
        state ?: if (expired == true) "rejected" else if ((limitedUntil ?: 0.0) > now) "limited" else "ok"
}

/** The person's own to-dos and groups (GET /api/todos, server/todos.ts). */
@Serializable data class TodoGroup(val id: String = "", val name: String = "", val color: String = "")
@Serializable data class OwnTodo(
    val id: String = "",
    val text: String = "",
    val notes: String? = null,
    val group: String? = null,
    val due: String? = null,
    /** Reminder steps: minutes before the due time (web/todos.ts `REMIND_STEPS`); the due time itself always reminds. */
    val remind: List<Int>? = null,
    val done: Boolean? = null,
    val doneAt: Double? = null,
    val taskId: String? = null,
    /** The task an agent does it in ("Let an agent do it"). */
    val agentTask: String? = null,
    val at: Double = 0.0,
    /** 0 none, 1 urgent … 4 low (the issue's; older servers leave it out). */
    val priority: Int = 0,
)
/** One issue (server/issues.ts `Issue`, GET /api/issues). `assignee`: a person id, "agent" or null (nobody yet). */
@Serializable data class IssueActivity(val at: Double = 0.0, val by: String = "", val text: String = "")
@Serializable data class IssueSource(val url: String? = null, val github: String? = null, val linear: String? = null)
@Serializable data class Issue(
    val activity: List<IssueActivity> = emptyList(),
    val ext: IssueSource? = null,
    val id: String = "",
    /** "TD-12": the group's key and a number. */
    val key: String = "",
    val text: String = "",
    val notes: String? = null,
    /** backlog | todo | progress | review | done | canceled */
    val status: String = "backlog",
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
    val priority: Int = 0,
    val labels: List<String> = emptyList(),
    val group: String? = null,
    val assignee: String? = null,
    val creator: String = "",
    val due: String? = null,
    /** Reminder steps, minutes before the due time (server/todos.ts sends them). */
    val remind: List<Int>? = null,
    val doneAt: Double? = null,
    /** The task it came from. */
    val taskId: String? = null,
    /** The task an agent does it in. */
    val agentTask: String? = null,
    val order: Double = 0.0,
    val at: Double = 0.0,
    val updatedAt: Double = 0.0,
)
/** `owner`: who made it; `shared`: everyone of a shared server sees it (Settings › To-dos › Groups). */
@Serializable data class IssueGroup(val id: String = "", val name: String = "", val color: String = "", val key: String = "", val owner: String = "", val shared: Boolean = false)

// Settings › To-dos › Import to-dos (server/issueimport.ts, routes/issues.ts): what a run brought in, the runs and counts per
// source, and what each source offers to pick.
@Serializable data class IssueImportResult(val added: Int = 0, val updated: Int = 0, val skipped: Int = 0, val groups: List<String> = emptyList())
@Serializable data class IssueImportRun(
    val source: String = "", val at: Long = 0, val what: List<String> = emptyList(),
    val added: Int = 0, val updated: Int = 0, val skipped: Int = 0, val groups: List<String> = emptyList(),
)
/** One source: the to-dos from it here (`all`, `open`) and its last runs, newest first. */
@Serializable data class IssueImportSource(val all: Int = 0, val open: Int = 0, val runs: List<IssueImportRun> = emptyList())
/** GET /api/issues/import. */
@Serializable data class IssueImportStatus(
    val linear: IssueImportSource = IssueImportSource(), val github: IssueImportSource = IssueImportSource(), val csv: IssueImportSource = IssueImportSource(),
) {
    fun of(source: String): IssueImportSource = when (source) { "linear" -> linear; "github" -> github; else -> csv }
}
@Serializable data class LinearTeam(val key: String = "", val name: String = "")
/** GET /api/issues/import/linear; `own`: false when the server's key reads for the person. */
@Serializable data class LinearTeams(val teams: List<LinearTeam> = emptyList(), val own: Boolean = true)
@Serializable data class GithubRepo(val name: String = "", @kotlinx.serialization.SerialName("private") val isPrivate: Boolean = false, val open: Int = 0)
@Serializable data class GithubRepos(val repos: List<GithubRepo> = emptyList())
@Serializable data class CsvSample(val key: String = "", val text: String = "", val status: String = "backlog")
/** POST /api/issues/import/csv with `preview`: the columns found, the rows, the open ones and the first rows. */
@Serializable data class CsvPreview(
    val columns: Map<String, String> = emptyMap(), val rows: Int = 0, val open: Int = 0,
    val groups: List<String> = emptyList(), val sample: List<CsvSample> = emptyList(),
)
@Serializable data class IssueLabel(val name: String = "", val color: String = "")
@Serializable data class IssuePerson(val id: String = "", val name: String = "")
/** GET /api/issues: the issues the person sees, their groups, the labels in use, the people and who "me" is. */
@Serializable data class IssueList(
    val issues: List<Issue> = emptyList(),
    val groups: List<IssueGroup> = emptyList(),
    val labels: List<IssueLabel> = emptyList(),
    val people: List<IssuePerson> = emptyList(),
    val me: String = "",
)

@Serializable data class TodosPage(val todos: List<OwnTodo> = emptyList(), val groups: List<TodoGroup> = emptyList())

/** One Bot with its stats (GET /api/bots, server bots.ts). */
@Serializable data class BotStats(
    val id: String = "",
    val title: String = "",
    val bot: Info = Info(),
    val spent: Double = 0.0,
    val budget: Double = 0.0,
    val budgetState: String = "ok",
    val shipped: Int = 0,
    val lastWake: Double? = null,
    val nextWake: Double? = null,
    val needsYou: Boolean = false,
    val stuck: Stuck? = null,
    val working: Boolean = false,
    val channel: String? = null,
    /** Inbox manager stats (channel == "inbox", server/inboxmanager.ts). */
    val ib: InboxStats? = null,
    /** AI use this week, information only. */
    val aiCost: Double? = null,
) {
    /** `company` and `unit` (its team in the org, "Engineering / Platform") group the Bots; on a shared server `team`
     *  (other people), `manager` (null: the owner) and `notify` (manager | team) say who works with it and who it asks. */
    @Serializable data class Info(
        val name: String = "", val face: String = "", val job: String = "", val budget: Double = 0.0, val level: Int = 0,
        val company: String? = null, val unit: String? = null, val team: List<String>? = null, val manager: String? = null,
        val notify: String? = null, val metric: Metric? = null,
    )
    /** The Bot's outcome in a few words (the first of its tiles). */
    @Serializable data class Metric(val text: String = "", val at: Double = 0.0)
    @Serializable data class Stuck(val why: String = "", val since: Double = 0.0)
    @Serializable data class InboxStats(
        val on: Boolean = false, val waiting: Int = 0, val looked: Int = 0,
        val archived: Int = 0, val drafts: Int = 0, val needs: Int = 0, val lastAt: Double? = null,
    )
}

/** A saved attachment (POST /api/upload) and a saved voice recording (POST /api/voice). */
@Serializable data class Upload(val path: String = "", val name: String = "", val size: Long = 0)

@Serializable data class ArchiveCounts(val total: Int? = null, val mine: Int? = null)

/** One page of the archive (GET /api/tasks/archive, server/tasklist.ts): newest first; `next` null at the end. */
@Serializable data class ArchivePage(val tasks: List<TaskItem> = emptyList(), val next: String? = null)
@Serializable data class VoiceUpload(val id: String = "", val seconds: Double = 0.0)
@Serializable data class Switch(val on: Boolean = false)
@Serializable data class NameReply(val name: String = "")

/** Bug reports to the Taskdesk team (GET /api/bug-reports, routes/reports.ts): the person's sent ones and their switches. */
@Serializable data class BugReportsPage(
    val sending: Boolean = true,
    val offers: Boolean = true,
    val reports: List<BugReportRow> = emptyList(),
    /** Where "Take it to GitHub" opens the issue, e.g. "taskdeskdev/taskdesk". */
    val repo: String? = null,
    /** The person's GitHub login, null when not signed in (the agent then asks). */
    val github: String? = null,
)
@Serializable data class BugReportRow(
    val id: String = "",
    val at: Double = 0.0,
    val kind: String = "bug",
    val source: String = "manual",
    val status: String = "",
    val text: String = "",
    val summary: String? = null,
    val task: String? = null,
    /** status "github": the task that takes it to GitHub. */
    val githubTask: String? = null,
)
/** The answer of POST /api/bug-reports. */
@Serializable data class BugSent(val id: String = "", val status: String = "", val error: String? = null)
/** An offered report (GET /api/bug-reports/<id>): its summary for the sheet. */
@Serializable data class OfferedReport(val id: String = "", val status: String = "", val task: String? = null, val report: Summary? = null) {
    @Serializable data class Summary(val summary: String? = null)
}

/** Settings › AI cost of the web (GET /api/usage?days=N or ?month=YYYY-MM, server/usagelog.ts `UsageSummary` and
 *  `costSplit` + routes/usage.ts): what you pay (plans + pay per use), by provider, per day, per person and per task.
 *  Read only; admins see everyone, others their own tasks. A server from before the split sends no `providers`: the
 *  page then shows only the total. */
@Serializable data class UsageSummary(
    val days: Int = 7,
    val scope: String = "mine",
    val total: Total = Total(),
    val fees: List<Fee> = emptyList(),
    val feesEditable: Boolean = false,
    val plans: Map<String, PlanList> = emptyMap(),
    val providers: List<Provider> = emptyList(),
    val perDay: List<Day> = emptyList(),
    val perPerson: List<Share> = emptyList(),
    val perTask: List<Share> = emptyList(),
    val otherAgents: List<String> = emptyList(),
    val actual: Breakdown? = null,
    val plansPending: Boolean = false,
    /** The vendors whose plans are still being read (server routes/usage.ts `plansLoading`): their subscriptions are
     *  missing from this answer, so their rows, the totals and the paid splits show as loading. */
    val plansLoading: List<String> = emptyList(),
) {
    @Serializable data class Breakdown(val perDay: List<Day>, val perPerson: List<Share>, val perTask: List<Share>)

    fun showing(showActual: Boolean): UsageSummary {
        val split = actual ?: return this
        if (showActual) return copy(perDay = split.perDay, perPerson = split.perPerson, perTask = split.perTask)
        val listProviders = providers.map { p ->
            p.copy(cost = p.value, share = if (total.cost > 0) p.value / total.cost else 0.0)
        }.sortedWith(compareBy<Provider> { it.paidAs == "local" }.thenByDescending { it.cost })
        return copy(providers = listProviders)
    }

    /** `tokens`: a person's tokens in the period (perPerson only). */
    @Serializable data class Share(val id: String = "", val label: String = "", val person: String? = null, val cost: Double = 0.0, val share: Double = 0.0, val tokens: Double = 0.0)
    @Serializable data class Total(val cost: Double = 0.0, val paid: Double = 0.0, val perUse: Double = 0.0, val subscriptions: Double = 0.0, val calls: Double = 0.0)
    /** `source`: api (the vendor says the plan) or manual (picked by hand, maybe out of date); `monthly` null: unknown. */
    @Serializable data class Fee(val id: String = "", val vendor: String? = null, val label: String = "", val plan: String? = null, val planName: String? = null, val source: String? = null, val setAt: Double? = null, val monthly: Double? = null, val inPeriod: Double = 0.0)
    /** `stale`: the list is older than 3 days (every refresh failed); its last prices still count, with a note. `list`:
     *  the vendor's plans (server/fees.ts), what Pick plan offers. */
    @Serializable data class PlanList(val source: String = "", val fetched: Double? = null, val error: String? = null, val stale: Boolean = false, val list: List<Plan> = emptyList())
    @Serializable data class Plan(val id: String = "", val name: String = "", val monthly: Double = 0.0)
    /** One provider (server/usagelog.ts `ProviderCost`): `paidAs` subscription, perUse, mixed or local. */
    @Serializable data class Provider(val kind: String = "", val label: String = "", val paidAs: String = "subscription", val cost: Double = 0.0, val share: Double = 0.0, val calls: Double = 0.0, val value: Double = 0.0)
    /** `byPerson`: the same work per person; `tokensByPerson`: each person's tokens that day (servers before 2026-12-14
     *  send neither: null, and Per person keeps the share rows). */
    @Serializable data class Day(val day: String = "", val cost: Double = 0.0, val byProvider: Map<String, Double> = emptyMap(), val byPerson: Map<String, Double> = emptyMap(), val tokensByPerson: Map<String, Double>? = null)
}

/** GET /api/server-update (server/serverupdate.ts `ServerUpdate`, with `admin`, `admins` and `version`); the iPhone's
 *  ServerUpdate. */
@Serializable data class ServerUpdate(
    val installed: Boolean = false,
    val running: String? = null,
    val channel: String? = null,
    val auto: Boolean? = null,
    val state: String? = null,
    val message: String? = null,
    val checkedAt: Double? = null,
    val updatedAt: Double? = null,
    val working: Int? = null,
    val waitUntil: Double? = null,
    val pending: Boolean? = null,
    val admin: Boolean? = null,
    val admins: List<String>? = null,
    val version: VersionInfo? = null,
)

/** GET /api/track (server/track.ts `TrackReport`): SERVER = DESKTOP = MOBILE. Whether this app's build can be on the
 *  server's channel and, when not, the warning and what to do about it; the iPhone's TrackReport. */
@Serializable data class TrackReport(
    val server: String = "stable",
    val state: String = "unknown",
    val warning: String? = null,
    val actions: List<Action> = emptyList(),
) {
    /** kind: `switch` (the server and the desktop app to `channel`) or `link` (`url`: a store, an opt-in page or a mailto). */
    @Serializable data class Action(val kind: String = "link", val label: String = "", val channel: String? = null, val url: String? = null)
    val mismatch: Boolean get() = state == "mismatch"
}

/** GET /api/version (server/serverversion.ts): the code this Taskdesk runs and how far it is behind its channel. */
@Serializable data class VersionInfo(
    val mode: String? = null,
    val channel: String? = null,
    /** The Taskdesk version (package.json), the same name on every platform (docs/RELEASING.md, "Version names"). */
    val version: String? = null,
    val commit: String? = null,
    val at: Double? = null,
    val behind: Behind? = null,
) {
    @Serializable data class Behind(val commits: Int = 0, val days: Double? = null, val latest: String? = null, val stale: Boolean? = null)
}

/** GET /api/care (server/routes/care.ts `careStatus`): Settings › Maintenance's one status; the web's `CareStatus`
 *  (web/care.ts) and the iPhone's CareStatus. */
@Serializable data class CareStatus(
    val settings: Settings = Settings(),
    val nightly: Nightly = Nightly(),
    val update: Update = Update(),
    val summary: Summary = Summary(),
    val failures: List<CareFailure> = emptyList(),
    val repo: String = "",
    val github: String? = null,
    val sending: Boolean = false,
) {
    @Serializable data class Settings(val repair: Boolean = true, val reports: String = "issue")
    @Serializable data class Nightly(
        val available: Boolean = false,
        val on: Boolean = false,
        val taskId: String? = null,
        val cron: String? = null,
        val nextRunAt: Double? = null,
        val lastRunAt: Double? = null,
        val last: String? = null,
        val why: String? = null,
        val summary: String? = null,
        val summaryAt: Double? = null,
    )
    @Serializable data class Update(
        val mode: String = "server",
        val installed: Boolean? = null,
        val auto: Boolean? = null,
        val state: String? = null,
        val channel: String? = null,
        val message: String? = null,
        val version: VersionInfo? = null,
    )
    @Serializable data class Summary(val total: Int = 0, val open: Int = 0, val fixed: Int = 0, val repairs: Int = 0, val reported: Int = 0, val taskdesk: Int = 0)
}

/** One entry of the failure log (server/care.ts `Failure`). */
@Serializable data class CareFailure(
    val id: String,
    val at: Double = 0.0,
    val last: Double = 0.0,
    val count: Int = 1,
    val kind: String = "",
    val task: String = "",
    val title: String = "",
    val job: String? = null,
    val cron: String? = null,
    val text: String = "",
    val repair: Repair? = null,
    val cause: String? = null,
    val note: String? = null,
    val fixedAt: Double? = null,
    val report: Report? = null,
) {
    @Serializable data class Repair(val state: String, val at: Double = 0.0, val why: String? = null)
    @Serializable data class Report(val at: Double = 0.0, val via: String = "", val url: String? = null, val status: String? = null)
}

/** GET /api/tasks/<id>/devservers (server/devservers.ts): the dev servers of the task's .taskdesk/launch.json and their state. */
@Serializable data class DevServerList(val servers: List<DevServer> = emptyList())
@Serializable data class DevServer(val name: String = "", val configured: Boolean = false, val running: Boolean = false, val port: Int? = null, val url: String? = null)
/** POST …/devservers/<name>/start|restart: whether it runs now, its address, else why not. */
@Serializable data class DevServerResult(val ok: Boolean = false, val url: String? = null, val error: String? = null)

val ChatEvent.canDismissOffer: Boolean
    get() = offer == true && options.orEmpty().size >= 2 && commands.isNullOrEmpty()

@Serializable data class BotTemplate(val id: String, val name: String, val job: String, val tagline: String, val area: String)
