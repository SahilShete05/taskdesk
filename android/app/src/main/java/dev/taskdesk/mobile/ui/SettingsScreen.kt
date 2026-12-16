package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BugReports
import dev.taskdesk.mobile.InUseState
import dev.taskdesk.mobile.LinkOpening
import dev.taskdesk.mobile.LiveText
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.ServerInfo
import dev.taskdesk.mobile.SettingsRules
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.TaskdeskApp
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.push.Push

class SettingsActions(
    val autoNext: (Boolean) -> Unit,
    val workingChip: (Boolean) -> Unit,
    val voice: (Boolean) -> Unit,
    /** Settings › Chats › Steps in the chat: the person's choice (TurnFold.kt); the page reads the mode from Me.chatSteps. */
    val setChatSteps: (String) -> Unit = {},
    val refreshUsage: () -> Unit,
    val unpair: () -> Unit,
    val reportBug: () -> Unit = {},
    val bugOffers: (Boolean) -> Unit = {},
    /** A report taken to GitHub: its task opens. */
    val openTask: (String) -> Unit = {},
    /** Settings › Passwords and keys (ProtectedScreen); null in the demo. */
    val passwords: (() -> Unit)? = null,
    val computer: (() -> Unit)? = null,
    /** Settings › AI cost: what the AI work costs (UsageReportScreen). */
    val usageReport: (() -> Unit)? = null,
    /** Add a Claude account or a provider key (AddAccountScreen); a shared server or a single computer (Me.addsAccounts). */
    val addAccount: (() -> Unit)? = null,
    /** Settings › Environments (DevicesScreen). */
    val devices: (() -> Unit)? = null,
    /** Loads the AI providers page's numbers (Store.loadUsage without a check). */
    val loadUsage: () -> Unit = {},
    /** Settings › Connectors (ConnectorsScreen), with how many logins or keys need the person. */
    val connectors: (() -> Unit)? = null,
    val brokenLogins: Int = 0,
    /** The account switcher (AccountSwitchScreen): put another Claude account first. */
    val switchAccount: (() -> Unit)? = null,
    /** Loads the server's version and updates: the Maintenance row's short state (ServerInfo.summary) and its Updates. */
    val loadServer: (suspend () -> ServerState?)? = null,
    /** Settings › Maintenance › Updates: Update now, automatic updates and the channel (POST /api/server-update). */
    val askUpdate: (suspend (Map<String, Any?>) -> dev.taskdesk.mobile.api.ServerUpdate)? = null,
    /** Settings › App › Help › Welcome tour: the server's tour again. */
    val tour: (() -> Unit)? = null,
    /** Settings › Maintenance (CarePage): its status and the person's own care settings; null: the demo (only Bug reports). */
    val loadCare: (suspend () -> dev.taskdesk.mobile.api.CareStatus)? = null,
    val setCare: (suspend (Map<String, Any?>) -> dev.taskdesk.mobile.api.CareStatus)? = null,
    /** Opens a link (a failure's upstream report). */
    val openUrl: (String) -> Unit = {},
    /** Settings › Profile › Your name: saves it, the saved name back (throws with the server's words). */
    val saveName: (suspend (String) -> String)? = null,
    /** Settings › Sessions › New tasks › Task names in the app's language. */
    val namesInAppLanguage: (Boolean) -> Unit = {},
    /** Settings › Sessions: the person's own switches and default folder (GET/POST /api/settings/personal, one key at a time). */
    val loadPersonal: (suspend () -> kotlinx.serialization.json.JsonObject)? = null,
    val savePersonal: (suspend (String, Any?) -> kotlinx.serialization.json.JsonObject)? = null,
    /** Developer (Settings › Optional features, PersonalPrefs.developer): off, Compact long chats at is not shown (the web's). */
    val developer: Boolean = true,
    val folders: (suspend () -> List<dev.taskdesk.mobile.api.Folder>)? = null,
    /** Settings › Profile › Profile picture (a shared server only). */
    val loadPicture: (suspend () -> dev.taskdesk.mobile.api.ProfilePicture)? = null,
    val savePicture: (suspend (Map<String, Any?>) -> dev.taskdesk.mobile.api.ProfilePicture)? = null,
    /** Settings › Voice: languages, dictionary and snippets (GET/POST /api/speech/prefs), and a test recording's text. */
    val loadSpeech: (suspend () -> dev.taskdesk.mobile.api.SpeechState)? = null,
    val saveSpeech: (suspend (Map<String, Any?>) -> dev.taskdesk.mobile.api.SpeechPrefs)? = null,
    /** A test recording: its text before and after the clean-up, the engine, the language and the timings. */
    val testDictation: (suspend (ByteArray) -> dev.taskdesk.mobile.api.SpeechTestResult)? = null,
    /** Settings › Voice's speech service as on the web (GET /api/speech, POST /api/speech/models/<id>/use and /api/speech/key);
     *  null in the demo. The key is passed straight into its call and never kept. */
    val loadSpeechStatus: (suspend () -> dev.taskdesk.mobile.api.SpeechStatus)? = null,
    val useSpeechModel: (suspend (String) -> Unit)? = null,
    val setSpeechKey: (suspend (String, String, String?) -> Boolean)? = null,
    /** A raw call to the phone listener (Api.call): the pages' rows that read and save as the web does. null: the demo. */
    val call: (suspend (String, String, Map<String, Any?>?) -> String)? = null,
    /** Every provider's models (GET /api/models): Settings › AI providers › Preferred AI model. */
    val models: (suspend () -> List<dev.taskdesk.mobile.api.Model>)? = null,
    /** Settings › Agent browser › Live view: the server browser's live view (full screen, also from the Chats screen's globe). */
    val openBrowser: (() -> Unit)? = null,
    /** The app's connection to the server: Settings › AI providers signs a Claude account in again with it (AddClaude). null: the demo. */
    val api: (() -> dev.taskdesk.mobile.api.Api)? = null,
)

/** Which page of Settings is open (Profile, Sessions, Notifications, Voice, App, AI providers, Maintenance, its reported bugs,
 *  …); it stays while another tab is open. The other pages (Connectors, Passwords, Environments, …) are MainActivity's. An old
 *  page id (SettingsTree.moved) opens the page that has its rows now. */
object SettingsNav {
    var page by mutableStateOf<String?>(null)
}

/**
 * Settings, the same tree on web, iPhone and Android (web/settings.cases.json, SettingsTree.kt): the profile row, then
 * the groups Preferences, AI agents, Connections and Taskdesk with their sections in the spec's order. A section the app cannot
 * show right now (the demo, no computer paired) is left out, never moved.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    me: Me?,
    autoNext: Boolean,
    accounts: List<AccountUsage>,
    providers: List<ProviderUsage>,
    server: String,
    offline: Boolean,
    usageRefreshing: Boolean,
    actions: SettingsActions,
    bugReports: BugReportsPage? = null,
    pairing: Pairing? = null,
    /** Your computer's connection (the row's hint); null: not known. */
    computerOnline: Boolean? = null,
    /** False until the first usage load answered: AI models shows a skeleton until then. */
    usageLoaded: Boolean = true,
    /** The one account new tasks take (Store.inUse). */
    inUse: InUseState = InUseState.UNKNOWN,
) {
    val demo = pairing?.isDemo ?: server.contains(dev.taskdesk.mobile.Demo.HOST)
    var serverState by remember { mutableStateOf<ServerState?>(null) }
    androidx.compose.runtime.LaunchedEffect(actions.loadServer != null) { serverState = actions.loadServer?.invoke() }
    // Messenger apps: the Personal assistant switch and the messengers the server offers while it is on (loadChatApps); an
    // older server that does not answer: no row.
    var chatApps by remember { mutableStateOf<ChatApps?>(null) }
    var chatAppsSeq by remember { mutableStateOf(0) }
    androidx.compose.runtime.LaunchedEffect(actions.call != null, chatAppsSeq) { chatApps = actions.call?.let { loadChatApps(it) } }
    val isServer = serverState?.isServer ?: (me?.multiplayer == true)
    // The web's amAdmin(): everyone on a single-person install, else the server's admins.
    val admin = me?.multiplayer != true || me.admin == true
    // An old page id (Updates and system, Optional features, Phone app) opens the page that has its rows now.
    val page = SettingsNav.page?.let { SettingsTree.moved[it] ?: it }
    // Environments is MainActivity's page (it needs the pairing and the saved servers); old Network ids land there (moved).
    androidx.compose.runtime.LaunchedEffect(page) { if (page == "places") { SettingsNav.page = null; actions.devices?.invoke() } }
    if (page != null && page != "places") {
        val close = { SettingsNav.page = null }
        BackHandler { if (page == "todo-import") SettingsNav.page = "todos" else close() }
        when (page) {
            "profile" -> ProfilePage(me, offline, actions, close)
            "behavior" -> BehaviorPage(me, autoNext, offline, actions, close)
            "todos" -> actions.call?.let { TodosSettingsPage(it, me?.multiplayer == true, offline, actions, onImport = { SettingsNav.page = "todo-import" }, onBack = close) } ?: close()
            // Import to-dos: a page inside To-dos (the spec's `parent`); back goes to To-dos.
            "todo-import" -> actions.call?.let { TodoImportPage(it, offline) { SettingsNav.page = "todos" } } ?: close()
            "notifications" -> NotificationsPage(demo, close)
            "voice" -> VoicePage(me, serverState?.isServer ?: (me?.multiplayer == true), offline, actions, close)
            "app" -> AppPage(offline, demo, actions, close)
            "keybindings" -> KeybindingsPage(close)
            "accounts" -> AiModelsPage(me, accounts, providers, offline, usageRefreshing, actions, close, loaded = usageLoaded, inUse = inUse)
            "care" -> CarePage(
                actions.loadCare, actions.setCare, offline, bugReports, actions.reportBug,
                showBugs = { SettingsNav.page = "care/bugs" },
                openTask = { id -> close(); actions.openTask(id) },
                loadServer = actions.loadServer,
                askUpdate = actions.askUpdate,
                openUrl = actions.openUrl,
                bugOffers = actions.bugOffers,
                onBack = close,
                call = actions.call,
                isServer = isServer,
            )
            "care/bugs" -> BugReportsListPage(bugReports?.reports.orEmpty(), actions.openTask) { SettingsNav.page = "care" }
            "memory" -> actions.call?.let { MemoryPage(it, offline, close) } ?: close()
            "chats" -> actions.call?.let { ChatAppsPage(it, chatApps?.apps.orEmpty(), offline, onChanged = { chatAppsSeq++ }, onOpen = { id -> SettingsNav.page = "chats/$id" }, onBack = close) } ?: close()
            "chats/whatsapp" -> actions.call?.let { WhatsAppPage(it, me, offline, onChanged = { chatAppsSeq++ }) { SettingsNav.page = "chats" } } ?: close()
            "chats/telegram", "chats/slack", "chats/discord", "chats/email" -> actions.call?.let { MessengerPage(it, page.removePrefix("chats/"), offline, actions.openUrl, onChanged = { chatAppsSeq++ }) { SettingsNav.page = "chats" } } ?: close()
            "secrets" -> actions.call?.let { SecretsPage(it, offline, close) } ?: close()
            "webhooks" -> actions.call?.let { WebhooksPage(it, offline, close) } ?: close()
            "connector-github" -> actions.call?.let { GithubPage(it, offline, actions.openUrl, close) } ?: close()
            "browser" -> actions.call?.let { AgentBrowserPage(it, admin, offline, actions.openBrowser?.let { o -> { close(); o() } }, openUrl = actions.openUrl, server = isServer, computer = actions.computer != null, onBack = close) } ?: close()
            "home-ip" -> actions.call?.let { HomeIpPage(it, admin, offline, actions.openUrl, onBack = close) } ?: close()
            "people" -> actions.call?.let { PeoplePage(it, offline, close) } ?: close()
            else -> close()
        }
        return
    }
    val p = LocalPalette.current
    val linksInApp by LinkOpening.inApp.collectAsState()
    val chatFullWidth by dev.taskdesk.mobile.Wide.fullWidth(androidx.compose.ui.platform.LocalContext.current).collectAsState()
    val liveLang by LiveText.language.collectAsState()
    val ctx = LocalContext.current
    remember { Push.load(ctx) }
    val pushOn by Push.enabled.collectAsState()
    val pushOff by Push.off.collectAsState()
    val osAllowed = rememberSystemNotifications()
    // A section's row: its value on the right and what a tap opens; null: not shown here now.
    fun row(id: String): Pair<String?, () -> Unit>? = when (id) {
        "behavior" -> SettingsRules.behaviorSummary(autoNext, me?.workingChip == true, false, false) to { SettingsNav.page = "behavior" }
        "notifications" -> dev.taskdesk.mobile.push.NotifyKinds.summary(TaskdeskApp.pushBuilt, osAllowed, pushOn, pushOff) to { SettingsNav.page = "notifications" }
        "voice" -> (if (me?.voice == false) tr("Off") else LiveText.name(liveLang)) to { SettingsNav.page = "voice" }
        // App: the app's language, and where links open or the chat's full width when not as by default.
        "app" -> (listOfNotNull(if (dev.taskdesk.mobile.I18n.lang == dev.taskdesk.mobile.Lang.DE) "Deutsch" else "English", if (linksInApp) tr("Links in app") else null, if (chatFullWidth) tr("Chat full width") else null).joinToString(" · ")) to { SettingsNav.page = "app" } // i18n-ignore: language names stay as written
        // Keys on a keyboard: only while one is connected (PhoneKeys.kt).
        "keybindings" -> if (dev.taskdesk.mobile.PhoneKeys.connected(ctx)) null to { SettingsNav.page = "keybindings" } else null
        "accounts" -> null to { SettingsNav.page = "accounts" }
        "connectors" -> actions.connectors?.let { c -> actions.brokenLogins.takeIf { it > 0 }?.let { if (it == 1) tr("1 needs you") else tr("{n} need you", "n" to it) } to c }
        "passwords" -> actions.passwords?.let { null to it }
        "mac" -> actions.computer?.let { c -> computerOnline?.let { if (it) tr("Connected") else tr("Offline") } to c }
        "places" -> actions.devices?.let { null to it }
        "usage" -> actions.usageReport?.let { null to it }
        // Maintenance: the updates' short state first (the server's), then nothing.
        "care" -> serverState.let { st -> if (demo || st == null) null else if (st.track?.mismatch == true) tr("Not on the server's channel") else ServerInfo.summary(offline, st.update, st.behind) } to { SettingsNav.page = "care" }
        // The sections that read and save through the phone listener (SettingsSections.kt): not in the demo (no `call`).
        "memory", "secrets", "webhooks", "connector-github", "todos" -> actions.call?.let { null to { SettingsNav.page = id } }
        // Messenger apps: also while the personal assistant is off, its switch sits on top of the page (the web's `chatApps`).
        "chats" -> chatApps?.takeIf { actions.call != null }?.let { c ->
            (if (!c.assistant) tr("Off") else c.apps.count { it.state == tr("Linked") }.takeIf { it > 0 }?.let { tr("{n} linked", "n" to it) }) to { SettingsNav.page = "chats" }
        }
        // Agent browser: the server's browser, the Taskdesk Chrome, and Your Chrome on a paired computer.
        "browser" -> if (actions.call != null) null to { SettingsNav.page = "browser" } else null
        // Team: admins of a shared server only, as on the web.
        "people" -> if (actions.call != null && me?.multiplayer == true && me.admin == true) null to { SettingsNav.page = "people" } else null
        else -> null
    }
    Scaffold(
        containerColor = p.bg,
        topBar = { TopAppBar(title = { Text(tr("Settings"), fontWeight = FontWeight.SemiBold) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg)) },
    ) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { ProfileRow(me?.name) { SettingsNav.page = SettingsTree.profile.id } }
            SettingsTree.groups.forEach { g ->
                val shown = SettingsTree.sectionsIn(g).mapNotNull { s -> row(s.id)?.let { s to it } }
                if (shown.isNotEmpty()) {
                    item(key = "g-$g") { Head(tr(g)) }
                    shown.forEach { (s, r) -> item(key = "s-" + s.id) { SettingsRow(tr(s.key), value = r.first, onClick = r.second) } }
                }
            }
            if (demo) item { SetFoot(tr("The demo: sample chats, nothing runs. Leave it in Environments.")) }
            item { Spacer8() }
        }
    }
}

/** The first row of Settings, a row like the others: the person's initial in a small circle, "Profile settings" and a
 *  chevron (the web's profile row; its picture shows on the Profile page). */
@Composable
private fun ProfileRow(name: String?, onClick: () -> Unit) {
    val p = LocalPalette.current
    val n = name?.trim().orEmpty()
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(28.dp).background(p.surfaceStrong, androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
            Text(n.firstOrNull()?.uppercase() ?: "?", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = p.ink) // i18n-ignore: an initial
        }
        Text(tr(SettingsTree.profile.label), color = p.ink, modifier = Modifier.weight(1f).padding(start = 12.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.padding(start = 4.dp).size(IconSize.row))
    }
}

/** Live text's language: a row that opens the three choices. */
@Composable
internal fun LanguageRow(current: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsRow(tr(SettingsTree.Voice.LIVE_TEXT), value = LiveText.name(current), onClick = { open = true }, chevron = false)
        DropdownMenu(open, onDismissRequest = { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            LiveText.languages.forEach { (id, name) ->
                DropdownMenuItem(
                    text = { Text(name, fontWeight = if (id == current) FontWeight.SemiBold else null) },
                    onClick = { open = false; onPick(id) },
                )
            }
        }
    }
}

// Rows shared by Settings and its pages (SettingsPages.kt): one look, like the iPhone's grouped Form.

/** A group: its rows, then the footer's help text. */
internal fun LazyListScope.group(footer: String? = null, rows: LazyListScope.() -> Unit) {
    item { Spacer8() }
    rows()
    if (footer != null) item { SetFoot(footer) }
}

@Composable
internal fun Spacer8() = Box(Modifier.size(8.dp))

@Composable
internal fun Head(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp))
}

/** The help under a group. */
@Composable
internal fun SetFoot(text: String) {
    HelpText(text, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 4.dp))
}

@Composable
internal fun Plain(text: String) {
    Text(text, color = LocalPalette.current.ink, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp))
}

/** A row that opens something: its title, a short state on the right (`value`) and a chevron. */
@Composable
internal fun SettingsRow(title: String, value: String? = null, danger: Boolean = false, chevron: Boolean = true, enabled: Boolean = true, loading: Boolean = false, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(start = 16.dp, end = 12.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, color = if (danger) p.danger else if (enabled) p.ink else p.inkFaint, modifier = if (value == null) Modifier.weight(1f) else Modifier)
        if (value != null) Text(
            value, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End,
            modifier = Modifier.weight(1f).padding(start = 12.dp).shimmer(loading),
        )
        if (chevron) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.padding(start = 4.dp).size(IconSize.row))
    }
}

@Composable
internal fun SwitchRow(title: String, sub: String?, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = p.ink)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Switch(checked = on, onCheckedChange = onChange, enabled = enabled, colors = tdSwitchColors())
    }
}

/** A line that only says how something is (no action). */
@Composable
internal fun InfoRow(title: String, value: String, loading: Boolean = false) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = p.ink, modifier = Modifier.padding(end = 12.dp))
        Text(value, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.weight(1f).shimmer(loading), textAlign = TextAlign.End)
    }
}


@Composable
internal fun Divider() = HorizontalDivider(color = LocalPalette.current.line, modifier = Modifier.padding(start = 16.dp))

/** A page of Settings: the back arrow, its title, and its content at a readable width on a wide screen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingsPage(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}, content: @Composable (androidx.compose.foundation.layout.PaddingValues) -> Unit) {
    val p = LocalPalette.current
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(title, fontWeight = FontWeight.SemiBold) },
                navigationIcon = { androidx.compose.material3.IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                actions = { actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().background(p.bg), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.widthIn(max = 720.dp).fillMaxWidth()) { content(pad) }
        }
    }
}

// Words of the tested rule files (NotifyKinds, BugReports), which stay English, shown in the app's
// language. The numbers are read back out of the English, so the rules need no change.

/** NotifyKinds.summary: "Off", "All", "3 of 7", … */
internal fun notifySummaryText(s: String): String =
    Regex("""^(\d+) of (\d+)$""").find(s)?.let { m -> tr("{n} of {total}", "n" to m.groupValues[1], "total" to m.groupValues[2]) } ?: tr(s)

/** BugReports.githubLine: "Signed in as <login>" or not signed in. */
internal fun githubLineText(github: String?): String =
    github?.takeIf { it.isNotBlank() }?.let { tr("Signed in as {name}", "name" to it) } ?: tr("Not signed in (the agent asks when needed)")
