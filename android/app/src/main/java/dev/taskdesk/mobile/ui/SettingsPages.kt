package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.AccountMenu
import dev.taskdesk.mobile.InUseState
import dev.taskdesk.mobile.ProviderMenu
import dev.taskdesk.mobile.SearchMatch
import dev.taskdesk.mobile.ProviderModels
import dev.taskdesk.mobile.ModelRows
import dev.taskdesk.mobile.api.PersonRef
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.HorizontalDivider
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedButton
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import dev.taskdesk.mobile.BugReports
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.Lang
import dev.taskdesk.mobile.LinkOpening
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.SettingsRules
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.TaskdeskApp
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.BugReportRow
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.push.Push
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Whether Android shows this app's notifications, read again each time the app comes back (from system settings). */
@Composable
internal fun rememberSystemNotifications(): Boolean {
    val ctx = LocalContext.current
    var on by remember { mutableStateOf(Push.osAllowed(ctx)) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) on = Push.osAllowed(ctx) }
        owner.lifecycle.addObserver(o)
        onDispose { owner.lifecycle.removeObserver(o) }
    }
    return on
}

/** Settings › Profile, like the web's and the iPhone's ProfileView: who you are. Your name, your picture (a shared
 *  server) and who is signed in. */
@Composable
internal fun ProfilePage(me: Me?, offline: Boolean, actions: SettingsActions, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    var name by remember(me?.name) { mutableStateOf(me?.name.orEmpty()) }
    var note by remember { mutableStateOf<dev.taskdesk.mobile.vault.Note?>(null) }
    fun save() {
        val n = name.trim()
        val saveName = actions.saveName ?: return
        if (n.isEmpty() || n == me?.name) return
        scope.launch {
            runCatching { saveName(n) }
                .onSuccess { note = dev.taskdesk.mobile.vault.Note(true, tr("Agents call you {name} from their next turn.", "name" to it)) }
                .onFailure { note = dev.taskdesk.mobile.vault.Note(false, it.message ?: tr("Did not work")) }
        }
    }
    SettingsPage(tr(SettingsTree.profile.label), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            note?.let { n -> item { NoteRow(n) } }
            item { Spacer8() }
            item {
                OutlinedTextField(
                    value = name, onValueChange = { name = it },
                    label = { Text(tr(SettingsTree.Profile.NAME)) },
                    singleLine = true, enabled = me != null && !offline && actions.saveName != null,
                    keyboardOptions = KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Done),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { focus.clearFocus() }),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
                        .onFocusChanged { if (!it.isFocused) save() },
                )
            }
            // A shared server only (the web's): the picture everyone sees next to your tasks and messages.
            if (me?.multiplayer == true) item {
                ProfilePictureRow(actions.loadPicture, actions.savePicture, offline) { note = it }
            }
            if (me?.multiplayer == true && me.name != null) item {
                InfoRow(tr(SettingsTree.Profile.SIGNED_IN_AS), if (me.admin == true) "${me.name} · ${tr("admin")}" else me.name)
            }
            item { SetFoot(tr("Your name is what agents call you.")) }
            item { Spacer8() }
        }
    }
}

/** Settings › Notifications: this phone's push (the switch, its status and a test) and the kinds that reach it. */
@Composable
internal fun NotificationsPage(demo: Boolean, onBack: () -> Unit) {
    SettingsPage(tr(SettingsTree.section("notifications").key), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { NotificationsSection(demo) }
            item { Spacer8() }
        }
    }
}

/** Settings › Chats, like the iPhone's BehaviorView: the task list, what needs you, and how new tasks start. */
@Composable
internal fun BehaviorPage(me: Me?, autoNext: Boolean, offline: Boolean, actions: SettingsActions, onBack: () -> Unit) {
    val b = SettingsTree.Behavior
    val personal = rememberPersonalSettings(actions)
    SettingsPage(tr(SettingsTree.section("behavior").key), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { NoteRow(personal.note) }
            item { Head(tr(b.TASK_LIST)) }
            if (me != null) item { SwitchRow(tr(b.WORKING_SEPARATELY), tr("On: the segments Needs you and Working. Off: one list, Active, with Working below Needs you. On all your devices."), me.workingChip, !offline, actions.workingChip) }
            item { PersonalSwitch(personal, "bots", true, tr(b.SHOW_BOTS), tr("Bots: chats with a schedule that wake up on their own; off hides them for you, your Bots keep waking up"), offline) }
            // A shared server only (the web's): hides the Mine / Everyone switch.
            if (me?.multiplayer == true) item { PersonalSwitch(personal, "onlyMine", false, tr(b.ONLY_MINE), tr("Hides the Mine / Everyone switch; your own setting"), offline) }

            // In the chat › Steps in the chat (TurnFold.kt, web/turnfold.ts); an older server does not send it.
            me?.chatSteps?.let { mode ->
                item { Head(tr(b.IN_CHAT)) }
                item { Text(tr(b.CHAT_STEPS), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 12.dp)) }
                dev.taskdesk.mobile.TurnFold.Mode.entries.forEach { m -> item { RadioRow(tr(m.label), mode == m.id) { if (!offline) actions.setChatSteps(m.id) } } }
                item { SetFoot(tr("How much of the agent's work the chat shows: a finished turn as one line, every step, or only messages and cards") + ". " + tr("On all your devices.")) }
            }
            item { Head(tr(b.NEEDS_YOU)) }
            item { PersonalSwitch(personal, "smartOrder", false, tr(b.SORT_URGENCY), tr("Quietly puts the most important chats in Needs you at the top"), offline, undo = b.SORT_URGENCY) }
            item { SwitchRow(tr(b.NEXT_TASK), tr("Off: the chat stays open and its note has a Next button. This device only."), autoNext, true, actions.autoNext) }
            item { PersonalSwitch(personal, "quietFyi", true, tr(b.QUIET_FYI), tr("On (default): a scheduled run or a Bot's wake-up with only a low-impact report (an FYI, routine work) goes back to Scheduled or Bots; the report stays in its chat"), offline) }

            item { Head(tr(b.NEW_TASKS)) }
            item { DefaultFolderRow(personal, actions.folders, offline) }
            item { SetFoot(tr("New chats with the Automatic folder start here when your message names no project; a project you name still wins. None: your Source folder")) }
            item { PersonalSwitch(personal, "sameTask", false, tr(b.SAME_TASK), tr("Agents keep follow-ups in the current chat and skip split proposals"), offline) }
            // An older server does not say it and has no phone route for it: no switch.
            me?.namesInAppLanguage?.let { on ->
                item { SwitchRow(tr(b.NAMES_IN_APP_LANGUAGE), tr("On all your devices."), on, !offline, actions.namesInAppLanguage) }
            }
            item { Spacer8() }
        }
    }
}

/** Settings › Voice: the mic on or off, who makes the final text of a dictation (the server's speech service as on the web,
 *  VoiceSpeech.kt), a test with its details, the languages you speak, the phone's live preview while you speak, your
 *  dictionary and snippets, and Advanced. The Speech service and Languages open pages of their own. */
@Composable
internal fun VoicePage(me: Me?, isServer: Boolean, offline: Boolean, actions: SettingsActions, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val liveLang by dev.taskdesk.mobile.LiveText.language.collectAsState()
    val v = SettingsTree.Voice
    val speech = rememberSpeechSettings(actions)
    var sub by remember { mutableStateOf<String?>(null) }
    var askGemini by remember { mutableStateOf<dev.taskdesk.mobile.api.SpeechStatus.Cloud?>(null) }
    androidx.activity.compose.BackHandler(enabled = sub != null) { sub = null }
    when (sub) {
        "service" -> return SpeechServicePage(speech, isServer, offline) { sub = null }
        "languages" -> return LanguagesPage(speech, offline) { sub = null }
    }
    SettingsPage(tr(SettingsTree.section("voice").key), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { Spacer8() }
            if (me != null) item { SwitchRow(tr(v.VOICE_INPUT), tr("The mic in the reply box and in New chat. Off when you dictate with another tool. On all your devices."), me.voice != false, !offline, actions.voice) }
            item {
                Column {
                    SpeechServiceRow(speech, isServer, offline, open = { sub = "service" }) {
                        scope.launch { pickSpeech(speech, "cloud:" + dev.taskdesk.mobile.SpeechRules.RECOMMENDED_CLOUD) { askGemini = it } }
                    }
                }
            }
            item { Column { TestDictationRow(actions.testDictation, offline, speech.prefs.cleanup?.on ?: true) } }
            item { Column { LanguagesRow(speech, offline) { sub = "languages" } } }
            item { LanguageRow(liveLang) { dev.taskdesk.mobile.LiveText.set(ctx, it) } }
            item { SetFoot(tr("Live text: while you speak, this phone shows a quick preview; the final text from Taskdesk replaces it. This device only.")) }
            item { NoteRow(speech.note) }
            item { Column { DictionaryBlock(speech, offline) } }
            item { Column { SnippetsBlock(speech, offline) } }
            item { Column { VoiceAdvancedBlock(speech, offline) } }
            item { Spacer8() }
        }
    }
    askGemini?.let { c ->
        SpeechKeyDialog(speech, c, "", picking = true, onClose = { askGemini = null }) {
            scope.launch { speech.put(mapOf("engine" to "cloud", "cloud" to mapOf("provider" to c.id)), speech.prefs.copy(engine = "cloud", cloud = dev.taskdesk.mobile.api.SpeechCloudPref(c.id))) }
        }
    }
}

/** Settings › App: the app's language and Developer tools, where links open, this device (wide screen, haptics) and
 *  help (the welcome tour, the privacy policy). */
@Composable
internal fun AppPage(offline: Boolean, demo: Boolean, actions: SettingsActions, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val linksWhere by LinkOpening.where.collectAsState()
    val serverBrowser by LinkOpening.serverBrowser.collectAsState()
    val haptics by dev.taskdesk.mobile.Haptics.on.collectAsState()
    val themeMode by dev.taskdesk.mobile.AppTheme.mode.collectAsState()
    val full by dev.taskdesk.mobile.Wide.fullWidth(ctx).collectAsState()
    val hiddenSections by dev.taskdesk.mobile.SideHide.hidden.collectAsState()
    val a = SettingsTree.App
    SettingsPage(tr(SettingsTree.section("app").key), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { Spacer8() }
            // The app's language, the person's own setting (the web's): here at once, then on the server.
            item { Text(tr(a.LANGUAGE), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 12.dp)) }
            item { RadioRow("English", I18n.lang == Lang.EN) { setLanguage(ctx, "en") } } // i18n-ignore: language names stay as written
            item { RadioRow("Deutsch", I18n.lang == Lang.DE) { setLanguage(ctx, "de") } } // i18n-ignore: language names stay as written
            item { Text(tr(a.APPEARANCE), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 12.dp)) }
            item { RadioRow(tr("System"), themeMode == dev.taskdesk.mobile.AppTheme.SYSTEM) { dev.taskdesk.mobile.AppTheme.set(ctx, dev.taskdesk.mobile.AppTheme.SYSTEM) } }
            item { RadioRow(tr("Light"), themeMode == dev.taskdesk.mobile.AppTheme.LIGHT) { dev.taskdesk.mobile.AppTheme.set(ctx, dev.taskdesk.mobile.AppTheme.LIGHT) } }
            item { RadioRow(tr("Dark"), themeMode == dev.taskdesk.mobile.AppTheme.DARK) { dev.taskdesk.mobile.AppTheme.set(ctx, dev.taskdesk.mobile.AppTheme.DARK) } }
            // Developer tools: the module's switch (web/features.ts "developer"); not in the demo.
            actions.call?.let { c -> item { Column { FeatureSwitch(c, "developer", offline) } } }
            // Agents may use the clipboard (clipboard_set): the person's own, on all their devices; this phone copies while open.
            actions.call?.let { c -> item { ClipboardRow(c, offline) } }
            item { SetFoot(tr("On all your devices.")) }

            item { Head(tr(a.SIDEBAR)) }
            dev.taskdesk.mobile.SideRow.sidebarGroup.forEach { row ->
                item(key = "side-${row.id}") {
                    SwitchRow(tr(row.label), null, dev.taskdesk.mobile.SideHide.isShown(hiddenSections, row), true) { on ->
                        dev.taskdesk.mobile.SideHide.setHidden(ctx, row, !on)
                    }
                }
            }
            item { SetFoot(tr("These switches control which sections appear on this device.")) }

            item { Head(tr(a.LINKS)) }
            item { Text(tr(a.OPEN_LINKS), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 12.dp)) }
            // The web's choices (Ask each time, Server browser) plus the phone's two; the server browser only where there is one.
            item { RadioRow(tr("Ask each time"), linksWhere == LinkOpening.ASK) { LinkOpening.setWhere(ctx, LinkOpening.ASK) } }
            if (serverBrowser || linksWhere == LinkOpening.SERVER) item { RadioRow(tr("Server browser"), linksWhere == LinkOpening.SERVER) { LinkOpening.setWhere(ctx, LinkOpening.SERVER) } }
            item { RadioRow(tr("In the app"), linksWhere == LinkOpening.APP) { LinkOpening.setWhere(ctx, LinkOpening.APP) } }
            item { RadioRow(tr("In your browser"), linksWhere == LinkOpening.BROWSER) { LinkOpening.setWhere(ctx, LinkOpening.BROWSER) } }
            item { SetFoot(tr("Links on cards and in messages. Hold a link on a card to open it another way once. This device only.")) }

            item { Head(tr(a.THIS_DEVICE)) }
            // Wide screen (WideFrame.kt): kept by Wide.kt like the iPhone's chatFullscreen.
            item { SwitchRow(tr(a.FULL_WIDTH), tr("A tablet, an opened foldable or the phone turned: the chat over the full width, the list hidden."), full, true) { dev.taskdesk.mobile.Wide.setFullWidth(ctx, it) } }
            item { SwitchRow(tr(a.HAPTICS), tr("A light tick when you send, and on a long press."), haptics, true) { dev.taskdesk.mobile.Haptics.set(ctx, it) } }
            item { SetFoot(tr("This device only.")) }

            item { Head(tr(a.HELP)) }
            // The server's welcome tour again (its name, use, model and GitHub steps, then the setup); not in the demo.
            if (!demo) actions.tour?.let { t -> item { SettingsRow(tr(a.WELCOME_TOUR), value = tr("Start##verb"), chevron = false, onClick = t) } }
            item { SettingsRow(tr(a.PRIVACY), chevron = false, onClick = { openPrivacy(ctx) }) }
            actions.call?.let { c ->
                item { Head(tr(a.ADVANCED)) }
                item { InboxSettings(c, offline) }
            }
            item { Spacer8() }
        }
    }
}

@Composable
private fun RadioRow(title: String, selected: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(selected = selected, onClick = onClick)
        Text(title, color = LocalPalette.current.ink)
    }
}

/** Settings › AI providers, like the iPhone's: every AI provider as an equal, Claude accounts and the others by vendor, then
 *  Advanced (Compact long chats at). Each Claude account and each shared provider has the web's ⋯ menu (ModelsPage.tsx
 *  `accountRow`, AccountMenu), and each vendor's title folds its section on this device. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AiModelsPage(me: Me?, accounts: List<AccountUsage>, providers: List<ProviderUsage>, offline: Boolean, refreshing: Boolean, actions: SettingsActions, onBack: () -> Unit, loaded: Boolean = true, inUse: InUseState = InUseState.UNKNOWN) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { actions.loadUsage() }
    var catalogModels by remember { mutableStateOf<List<dev.taskdesk.mobile.api.Model>>(emptyList()) }
    var modelsLoading by remember { mutableStateOf(actions.models != null) }
    LaunchedEffect(Unit) {
        val fetch = actions.models
        if (fetch != null) {
            runCatching { fetch() }.onSuccess { catalogModels = it }
            modelsLoading = false
        }
    }
    val viewer = AccountMenu.Viewer(me?.multiplayer == true, me?.person, me?.admin == true)
    // Remove is instant: the card goes at once; a failure brings it back with the error.
    var removed by remember { mutableStateOf(setOf<String>()) }
    var removedProviders by remember { mutableStateOf(setOf<String>()) }
    val all = accounts.filter { AccountMenu.idOf(it) !in removed }
    val visibleProviders = providers.filter { it.id !in removedProviders }
    val shown = SettingsRules.shownAccounts(all)
    val sections = SettingsRules.usageSections(shown, visibleProviders)
    val personal = rememberPersonalSettings(actions)
    val call = actions.call
    val api = remember(actions.api) { actions.api?.invoke() }
    var people by remember { mutableStateOf<List<PersonRef>>(emptyList()) }
    var subs by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(viewer.multiplayer) { if (viewer.multiplayer && call != null) people = runCatching { call.read<List<PersonRef>>("/api/people") }.getOrNull().orEmpty() }
    LaunchedEffect(providers) {
        if (call != null) {
            runCatching { dev.taskdesk.mobile.api.json.parseToJsonElement(call("/api/providers?fast=1", "GET", null)).jsonObject }.onSuccess { o ->
                (o["subscriptions"] as? JsonArray)?.let { a -> subs = a.mapNotNull { it.jsonPrimitive.contentOrNull } }
            }
        }
    }
    var note by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    // The form open in a card: an account's (or provider's) id and which form ("cap", "sharing", "again", "upgrade", "email", "key", "edit", "signin").
    var open by remember { mutableStateOf<Pair<String, String>?>(null) }
    var confirmRemove by remember { mutableStateOf<AccountUsage?>(null) }
    var confirmRemoveProvider by remember { mutableStateOf<ProviderUsage?>(null) }
    val prefs = remember { ctx.getSharedPreferences("behavior", 0) }
    var folded by remember { mutableStateOf(AccountMenu.foldedOf(prefs.getString(AccountMenu.FOLDED_KEY, null))) }
    fun fold(id: String) {
        folded = AccountMenu.toggleFold(folded, id)
        prefs.edit().putString(AccountMenu.FOLDED_KEY, AccountMenu.foldedJson(folded)).apply()
    }
    // One call of a card's menu, then the page's numbers again; its words (or the error) above the cards.
    fun act(work: suspend (SettingsCall) -> String?) {
        val c = call ?: return
        scope.launch {
            runCatching { work(c) }.onSuccess { m -> m?.let { note = it }; error = null }.onFailure { error = it.message ?: tr("Failed.") }
            actions.loadUsage()
        }
    }
    fun toggleForm(id: String, form: String) { open = if (open == id to form) null else id to form }
    fun reorder(a: AccountUsage, delta: Int) {
        val before = shown.map { AccountMenu.idOf(it) }
        val ids = AccountMenu.moveInOrder(before, AccountMenu.idOf(a), delta)
        if (ids == before) return
        act { c -> c("/api/accounts/order", "POST", mapOf("order" to ids)); null }
    }
    fun remove(a: AccountUsage) {
        val id = AccountMenu.idOf(a)
        removed = removed + id
        act { c ->
            runCatching { c("/api/accounts/${encPath(id)}/delete", "POST", emptyMap()) }.onFailure { removed = removed - id }.getOrThrow()
            tr("{name} removed.", "name" to a.title)
        }
    }
    fun useClaudeForNew(a: AccountUsage) {
        act { c ->
            if (!viewer.multiplayer && a.active != true) c("/api/accounts/switch", "POST", mapOf("email" to a.email))
            c("/api/providers/in-use", "POST", mapOf("agent" to "claude", "account" to AccountMenu.idOf(a)))
            tr("New chats use {name}.", "name" to a.title)
        }
    }
    fun accountMenu(a: AccountUsage, pos: Int): List<MenuEntry> = AccountMenu.items(a, viewer, shown, all, inUse = inUse.claude(a.active == true)).mapNotNull { item ->
        val id = AccountMenu.idOf(a)
        when (item) {
            AccountMenu.Item.USE_FOR_NEW -> MenuEntry(tr("Use for new chats"), pickAccount = true) { useClaudeForNew(a) }
            AccountMenu.Item.MOVE_UP -> MenuEntry(tr("Move up"), enabled = !AccountMenu.moveDisabled(item, pos, shown.size)) { reorder(a, -1) }
            AccountMenu.Item.MOVE_DOWN -> MenuEntry(tr("Move down"), enabled = !AccountMenu.moveDisabled(item, pos, shown.size)) { reorder(a, 1) }
            AccountMenu.Item.CHECK_AGAIN -> MenuEntry(tr("Check again")) { act { c -> c("/api/accounts/${encPath(id)}/check", "POST", emptyMap()); null } }
            AccountMenu.Item.SIGN_IN_AGAIN -> api?.let { MenuEntry(tr("Sign in again")) { open = id to "again" } }
            AccountMenu.Item.BRING_CONNECTORS -> api?.let { MenuEntry(tr("Bring my claude.ai connectors")) { open = id to "upgrade" } }
            AccountMenu.Item.USAGE_CAP -> MenuEntry(AccountMenu.capLabel(a)) { toggleForm(id, "cap") }
            AccountMenu.Item.SHARING -> MenuEntry(tr("Sharing")) { toggleForm(id, "sharing") }
            AccountMenu.Item.MORE_USAGE -> MenuEntry(AccountMenu.moreUsageLabel(a)) { actions.openUrl(AccountMenu.CLAUDE_USAGE_URL) }
            AccountMenu.Item.REMOVE -> MenuEntry(tr("Remove"), danger = true) { confirmRemove = a }
        }
    }
    @Composable
    fun accountForm(a: AccountUsage) {
        val id = AccountMenu.idOf(a)
        when (open?.takeIf { it.first == id }?.second) {
            "cap" -> CapForm(a.cap, onCancel = { open = null }) { five, week ->
                open = null
                act { c ->
                    val r = c.send<CapReply>("/api/accounts/${encPath(id)}/cap", mapOf("fiveHour" to five, "sevenDay" to week))
                    AccountMenu.capSaved(a.title, r.cap)
                }
            }
            "sharing" -> SharingEditor(
                a.owner ?: "company", a.sharedWith.orEmpty(), people,
                save = { ch -> call?.invoke("/api/accounts/${encPath(id)}/sharing", "POST", ch.body()) },
                onSaved = { actions.loadUsage() }, onError = { error = it }, onClose = { open = null },
            )
            "again", "upgrade" -> api?.let { client ->
                val again = open?.second == "again"
                AddClaude(client, shared = true, again = a.takeIf { again }, upgrade = a.takeIf { !again }, me = viewer.me, onCancel = { open = null }) { email, _ ->
                    open = null; error = null
                    note = if (again) tr("{name} is signed in again.", "name" to a.title) else tr("{email} added. Your chats now get your claude.ai connectors.", "email" to email)
                    actions.loadUsage()
                }
            }
        }
    }
    fun removeProvider(pr: ProviderUsage) {
        removedProviders = removedProviders + pr.id
        act { c ->
            runCatching { c("/api/providers/${encPath(pr.id)}/delete", "POST", emptyMap()) }.onFailure { removedProviders = removedProviders - pr.id }.getOrThrow()
            tr("{name} removed.", "name" to pr.name)
        }
    }
    fun moveSubInVendor(vendorSubs: List<String>, id: String, delta: Int) {
        val i = vendorSubs.indexOf(id)
        if (i < 0 || i + delta !in vendorSubs.indices) return
        val other = vendorSubs[i + delta]
        val ready = subs.filter { sid -> if (sid == "claude") shown.isNotEmpty() else visibleProviders.any { it.id == sid && it.ready } }.toMutableList()
        val a = ready.indexOf(id)
        val b = ready.indexOf(other)
        if (a < 0 || b < 0) return
        ready[a] = other; ready[b] = id
        val order = ready + subs.filter { it !in ready }
        subs = order
        act { c -> c("/api/settings/personal", "POST", mapOf("fallback" to mapOf("order" to order))); null }
    }
    fun useForNew(agent: ProviderUsage, account: String, name: String) {
        act { c ->
            c("/api/providers/in-use", "POST", mapOf("agent" to agent.id, "account" to account))
            tr("New chats use {name}.", "name" to name)
        }
    }
    // Use first: the account (or a shared server's grant of it) goes first in its agent's order.
    fun useFirst(agent: ProviderUsage, first: String) {
        val order = ProviderMenu.useFirstOrder(agent, first, viewer.me)
        act { c -> c("/api/providers/${encPath(agent.id)}/account-order", "POST", mapOf("order" to order)); null }
    }
    // Add account: a new provider of the agent's kind (the server names it codex-N), then its sign-in.
    fun addAccount(agent: ProviderUsage) {
        val client = api ?: return
        scope.launch {
            runCatching { client.addProvider(agent.kind) }.onSuccess { st -> error = null; open = st.id to "signin" }.onFailure { error = it.message ?: tr("Failed.") }
            actions.loadUsage()
        }
    }
    fun vendorSubsOf(pr: ProviderUsage): List<String> {
        val vendorKey = SettingsRules.vendorOf(pr.kind)
        val ready = subs.filter { sid -> if (sid == "claude") shown.isNotEmpty() else visibleProviders.any { it.id == sid && it.ready } }
        return ready.filter { sid ->
            sid != "claude" && visibleProviders.firstOrNull { it.id == sid }?.let { SettingsRules.vendorOf(it.kind) == vendorKey } == true
        }
    }
    // Move up / Move down of an account row: it swaps places with its neighbour in its agent's order (web `movedOrder`).
    fun moveAccount(agent: ProviderUsage, id: String, delta: Int) {
        val before = agent.accountRows.map { it.id }
        val order = AccountMenu.moveInOrder(before, id, delta)
        if (order == before) return
        act { c -> c("/api/providers/${encPath(agent.id)}/account-order", "POST", mapOf("order" to order)); null }
    }
    /** A provider's menu, or one account row's of its [agent] at [pos] (no card of the agent: its items are there). */
    fun providerMenu(pr: ProviderUsage, agent: ProviderUsage? = null, pos: Int = 0): List<MenuEntry> {
        val vendorSubs = if (agent == null) vendorSubsOf(pr) else emptyList()
        val adds = actions.addAccount != null && api != null
        val list = when {
            agent != null -> ProviderMenu.accountItems(pr, pos, agent, viewer, adds, inUse = inUse.row(pr.id)) { id -> AccountMenu.nameOf(id, people) }
            else -> ProviderMenu.items(pr, vendorSubs, viewer, adds = adds, inUse = inUse.row(pr.id)) { id -> AccountMenu.nameOf(id, people) }
        }
        return list.mapNotNull { item ->
            when (item) {
                ProviderMenu.Item.Sharing -> MenuEntry(ProviderMenu.label(item)) { toggleForm(pr.id, "sharing") }
                is ProviderMenu.Item.MoveUp -> MenuEntry(ProviderMenu.label(item), enabled = !item.disabled) {
                    if (agent != null) moveAccount(agent, pr.id, -1) else moveSubInVendor(vendorSubs, pr.id, -1)
                }
                is ProviderMenu.Item.MoveDown -> MenuEntry(ProviderMenu.label(item), enabled = !item.disabled) {
                    if (agent != null) moveAccount(agent, pr.id, 1) else moveSubInVendor(vendorSubs, pr.id, 1)
                }
                is ProviderMenu.Item.Email -> MenuEntry(ProviderMenu.label(item)) {
                    if (item.editable) toggleForm(pr.id, "email")
                    else item.current?.let { clip.setText(AnnotatedString(it)); note = tr("Copied") }
                }
                is ProviderMenu.Item.PreferGrant -> MenuEntry(ProviderMenu.label(item)) {
                    if (agent != null) useFirst(agent, item.grantId)
                    else {
                        val order = ProviderMenu.preferOrder(pr, item.grantId, viewer.me)
                        act { c -> c("/api/providers/${encPath(pr.id)}/account-order", "POST", mapOf("order" to order)); null }
                    }
                }
                ProviderMenu.Item.UseFirst -> MenuEntry(ProviderMenu.label(item), pickAccount = true) {
                    if (inUse.known) useForNew(agent ?: pr, pr.id, pr.email?.takeIf { it.isNotEmpty() } ?: pr.name) else agent?.let { a -> useFirst(a, pr.id) }
                }
                ProviderMenu.Item.AddAccount -> MenuEntry(ProviderMenu.label(item)) { addAccount(agent ?: pr) }
                is ProviderMenu.Item.SignIn -> api?.let { MenuEntry(ProviderMenu.label(item)) { toggleForm(pr.id, "signin") } }
                // The agent's own settings: its form opens under its first account row.
                ProviderMenu.Item.Edit -> MenuEntry(ProviderMenu.label(item)) { toggleForm((agent ?: pr).id, "edit") }
                is ProviderMenu.Item.Key -> api?.let { MenuEntry(ProviderMenu.label(item)) { toggleForm(pr.id, "key") } }
                ProviderMenu.Item.Remove -> MenuEntry(ProviderMenu.label(item), danger = true) { confirmRemoveProvider = pr }
                ProviderMenu.Item.CheckAgain -> MenuEntry(ProviderMenu.label(item)) { act { c -> c("/api/providers/${encPath(pr.id)}/check", "POST", emptyMap()); null } }
                is ProviderMenu.Item.Cap -> MenuEntry(ProviderMenu.label(item)) { toggleForm(pr.id, "cap") }
            }
        }
    }
    // Edit is the agent's ([agent]'s id): under its card, or under its first account row ([pos] 0); the rest is the
    // account's own.
    @Composable
    fun providerForm(pr: ProviderUsage, agent: ProviderUsage? = null, pos: Int = 0) {
        val edited = agent ?: pr
        if (open == edited.id to "edit" && (agent == null || pos == 0)) {
            api?.let { client ->
                ProviderEditForm(
                    pr = edited,
                    catalog = catalogModels.filter { it.provider == edited.id },
                    modelsLoading = modelsLoading,
                    onCancel = { open = null },
                ) { body ->
                    open = null
                    scope.launch {
                        runCatching { client.updateProvider(edited.id, body) }.onSuccess { error = null }.onFailure { error = it.message ?: tr("Failed.") }
                        actions.loadUsage()
                    }
                }
            }
            return
        }
        when (open?.takeIf { it.first == pr.id }?.second) {
            // A Codex, Antigravity or plan account's usage cap, the same form as a Claude account's.
            "cap" -> CapForm(pr.cap, onCancel = { open = null }) { five, week ->
                open = null
                act { c ->
                    val r = c.send<CapReply>("/api/providers/${encPath(pr.id)}/cap", mapOf("fiveHour" to five, "sevenDay" to week))
                    AccountMenu.capSaved(pr.email?.takeIf { it.isNotEmpty() } ?: pr.name, r.cap)
                }
            }
            "sharing" -> {
                val grants = pr.accountGrants.orEmpty()
                grants.forEach { g ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (grants.size > 1) Text(AccountMenu.grantHead(g.email, g.source, g.owner, people), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
                        SharingEditor(
                            g.owner, g.sharedWith, people,
                            save = { ch -> call?.invoke("/api/providers/${encPath(pr.id)}/sharing", "POST", mapOf("accountId" to g.id) + ch.body()) },
                            onSaved = { actions.loadUsage() }, onError = { error = it }, onClose = { open = null },
                        )
                    }
                }
            }
            "email" -> ProviderEmailForm(pr.email.orEmpty(), onCancel = { open = null }) { mail ->
                open = null
                act { c -> c("/api/providers/${encPath(pr.id)}/email", "POST", mapOf("email" to mail)); null }
            }
            "key" -> api?.let { client ->
                ProviderKeyForm(pr.name, onCancel = { open = null }) { value ->
                    open = null
                    scope.launch {
                        runCatching { client.setProviderKey(pr.id, value) }.onSuccess { st ->
                            if (st.ready) { note = tr("{name}: key saved.", "name" to st.name); error = null } else error = "${st.name}: ${st.status}"
                        }.onFailure { error = it.message ?: tr("Failed.") }
                        actions.loadUsage()
                    }
                }
            }
            "signin" -> api?.let { client ->
                ProviderSignInBox(client, pr, onCancel = { open = null }) { updated ->
                    open = null; error = null
                    note = tr("{name} is ready.", "name" to updated.name)
                    actions.loadUsage()
                }
            }
        }
    }
    SettingsPage(tr(SettingsTree.section("accounts").key), onBack) { pad ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { if (!offline) actions.refreshUsage() }, modifier = Modifier.padding(pad).fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item { Box(Modifier.height(4.dp)) }
                // The spec's first block: Add provider (a Claude account or a provider's key), as the web's head.
                actions.addAccount?.let { a ->
                    item(key = "add") {
                        UsageCardBox(Modifier.clickable(onClick = a)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Filled.Add, null, tint = p.inkMuted, modifier = Modifier.padding(end = 10.dp))
                                Text(tr(SettingsTree.Accounts.ADD_PROVIDER), fontWeight = FontWeight.SemiBold, color = p.ink)
                            }
                        }
                    }
                }
                if (call != null) item(key = "top") { AiModelsTop(actions, accounts, providers, offline) }
                note?.let { n -> item(key = "note") { Text(n, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, modifier = Modifier.padding(horizontal = 4.dp)) } }
                error?.let { e -> item(key = "error") { Text(e, style = MaterialTheme.typography.bodySmall, color = p.danger, modifier = Modifier.padding(horizontal = 4.dp)) } }
                if (accounts.isEmpty() && providers.isEmpty() && !loaded) {
                    item { SkeletonRows(4, leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.VALUE) }
                } else {
                    if (sections.isEmpty()) item {
                        Text(tr(SettingsRules.NO_PROVIDER), color = p.inkFaint, modifier = Modifier.padding(top = 24.dp))
                    }
                    // Claude is a section like the others: shown only with accounts, in the same order (ready first, then by name).
                    sections.forEach { section ->
                        val shut = section.key in folded
                        // No add button here: the Claude heading has none either (each account's ⋯ menu adds one).
                        item(key = "s-" + section.key) {
                            FoldHeading(section.label, shut) { fold(section.key) }
                        }
                        if (!shut) when (section) {
                            is SettingsRules.UsageSection.Claude -> {
                                itemsIndexed(section.accounts, key = { _, it -> "a-" + AccountMenu.idOf(it) }) { pos, a ->
                                    val menu = if (offline) emptyList() else accountMenu(a, pos)
                                    AccountCard(a, onPick = menu.find { it.pickAccount }?.run, inUse = inUse.claude(a.active == true), menu = menu.takeIf { it.isNotEmpty() }?.let { m -> { CardMenu(m) } }, below = { accountForm(a) })
                                }
                                actions.switchAccount?.takeIf { section.accounts.size > 1 }?.let { a ->
                                    item(key = "switch") {
                                        UsageCardBox(Modifier.clickable(onClick = a)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Column(Modifier.weight(1f)) {
                                                    Text(tr("Switch account"), fontWeight = FontWeight.SemiBold, color = p.ink)
                                                    Text(tr("Put another account first for new chats; chats that wait on a usage limit go on with it"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                                                }
                                                Icon(androidx.compose.material.icons.Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint)
                                            }
                                        }
                                    }
                                }
                                item(key = "order-note") {
                                    Text(tr("Your chats use the first account in your order that has room. Pull down to check every account now."),
                                        style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(horizontal = 4.dp))
                                }
                            }
                            is SettingsRules.UsageSection.Vendor ->
                                section.vendor.providers.forEach { pr ->
                                    if (!pr.showsAccounts) item(key = "p-" + pr.id) {
                                        val menu = if (!offline && call != null) providerMenu(pr) else emptyList()
                                        ProviderCard(pr, onPick = menu.find { it.pickAccount }?.run, menu = menu.takeIf { it.isNotEmpty() }?.let { m -> { CardMenu(m) } }, below = { providerForm(pr) }, inUse = inUse.row(pr.id) == true)
                                    } else {
                                        // Codex, Antigravity: no card of the agent, one row per account in my order, drawn
                                        // like a Claude account's. A tap on one that is not in use makes it the one new tasks take.
                                        val old = SettingsRules.inUseId(pr)
                                        itemsIndexed(pr.accountRows, key = { _, a -> "pa-" + pr.id + "-" + a.id }) { pos, a ->
                                            val menu = if (!offline && call != null) providerMenu(a, agent = pr, pos = pos) else emptyList()
                                            val rowIn = inUse.row(a.id) ?: (a.id == old)
                                            val pick: (() -> Unit)? = when {
                                                offline || call == null -> null
                                                inUse.known -> menu.find { it.pickAccount }?.run
                                                else -> if (pos > 0) ({ useFirst(pr, a.id) }) else null
                                            }
                                            ProviderCard(a, menu = menu.takeIf { it.isNotEmpty() }?.let { m -> { CardMenu(m) } },
                                                account = AccountRow(ModelRows.logoKey(ModelRows.Provider(pr.id, pr.name, pr.kind, pr.ready, pr.agent)), rowIn, onPick = pick),
                                                below = { providerForm(a, agent = pr, pos = pos) })
                                        }
                                    }
                                }
                        }
                    }
                }
                // Advanced: Compact long chats at, the person's own setting for all their tasks.
                // A Developer detail, as on the web (`devOn &&` around Compact long chats at).
                if (actions.loadPersonal != null && actions.developer) {
                    item(key = "advanced") { SectionHeading(tr(SettingsTree.Accounts.ADVANCED)) }
                    item(key = "compact") { UsageCardBox { CompactRow(personal, offline) } }
                }
                item { Box(Modifier.height(16.dp)) }
            }
        }
    }
    confirmRemove?.let { a ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text(tr("Remove {name}?", "name" to a.title)) },
            confirmButton = { TextButton(onClick = { confirmRemove = null; remove(a) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { confirmRemove = null }) { Text(tr("Cancel")) } },
        )
    }
    confirmRemoveProvider?.let { pr ->
        AlertDialog(
            onDismissRequest = { confirmRemoveProvider = null },
            title = { Text(tr("Remove {name}?", "name" to pr.name)) },
            confirmButton = { TextButton(onClick = { confirmRemoveProvider = null; removeProvider(pr) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { confirmRemoveProvider = null }) { Text(tr("Cancel")) } },
        )
    }
}

@Composable
private fun ProviderEmailForm(initial: String, onCancel: () -> Unit, onSave: (String) -> Unit) {
    var email by remember(initial) { mutableStateOf(initial) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            email, { email = it }, Modifier.fillMaxWidth(), singleLine = true,
            label = { Text(tr("Account email")) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { onSave(email.trim()) }) { Text(tr("Save")) }
            OutlinedButton(onClick = onCancel) { Text(tr("Cancel")) }
        }
    }
}

@Composable
private fun ProviderKeyForm(name: String, onCancel: () -> Unit, onSave: (String) -> Unit) {
    var value by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value, { value = it }, Modifier.fillMaxWidth(), singleLine = true,
            label = { Text(tr("Your {name} key", "name" to name)) },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { onSave(value.trim()) }, enabled = value.isNotBlank()) { Text(tr("Save")) }
            OutlinedButton(onClick = onCancel) { Text(tr("Cancel")) }
        }
    }
}

@Composable
private fun ProviderEditForm(
    pr: ProviderUsage,
    catalog: List<dev.taskdesk.mobile.api.Model>,
    modelsLoading: Boolean,
    onCancel: () -> Unit,
    onSave: (Map<String, Any?>) -> Unit,
) {
    val p = LocalPalette.current
    var baseUrl by remember(pr.id) { mutableStateOf(pr.baseUrl.orEmpty()) }
    var key by remember(pr.id) { mutableStateOf(pr.key.orEmpty()) }
    var keyless by remember(pr.id) { mutableStateOf(pr.keyless == true) }
    var selectedModels by remember(pr.id) { mutableStateOf(pr.models) }
    var query by remember(pr.id) { mutableStateOf("") }
    val filtered = remember(catalog, selectedModels, query) { ProviderModels.filter(catalog, selectedModels, query) }
    val customId = remember(catalog, selectedModels, query) { ProviderModels.customCandidate(query, catalog, selectedModels) }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (pr.editableUrl == true) {
            OutlinedTextField(
                baseUrl, { baseUrl = it }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text(tr("Address")) },
                placeholder = { Text("https://…") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            )
        }
        if (pr.kind == "anthropic") {
            Row(Modifier.fillMaxWidth().clickable { keyless = !keyless }, verticalAlignment = Alignment.CenterVertically) {
                Checkbox(keyless, { keyless = it })
                Text(tr("No key (keyless server)"), color = p.ink, style = MaterialTheme.typography.bodyMedium)
            }
            if (!keyless) {
                OutlinedTextField(
                    key, { key = it.uppercase() }, Modifier.fillMaxWidth(), singleLine = true,
                    label = { Text(tr("Key name")) },
                    placeholder = { Text("MY_GATEWAY_KEY") }, // i18n-ignore: key placeholder
                )
            }
        }
        Text(tr("Models shown first in the model picker"), color = p.inkMuted, style = MaterialTheme.typography.labelMedium)

        if (selectedModels.isEmpty()) {
            Box(
                Modifier.fillMaxWidth()
                    .border(1.dp, p.line, RoundedCornerShape(8.dp))
                    .padding(10.dp),
            ) {
                Text(
                    tr("No pinned models yet. Pick models below to show them first."),
                    color = p.inkMuted,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        } else {
            Column(
                Modifier.fillMaxWidth()
                    .border(1.dp, p.line, RoundedCornerShape(8.dp)),
            ) {
                selectedModels.forEachIndexed { idx, modelId ->
                    val label = ProviderModels.label(modelId, catalog)
                    val showId = label != modelId
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            "${idx + 1}",
                            color = p.inkMuted,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.width(18.dp),
                        )
                        Column(Modifier.weight(1f)) {
                            Text(label, color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (showId) {
                                Text(modelId, color = p.inkMuted, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        IconButton(
                            onClick = { selectedModels = ProviderModels.move(selectedModels, idx, -1) },
                            enabled = idx > 0,
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(Icons.Filled.KeyboardArrowUp, tr("Move up"), tint = if (idx > 0) p.inkMuted else p.inkFaint, modifier = Modifier.size(18.dp))
                        }
                        IconButton(
                            onClick = { selectedModels = ProviderModels.move(selectedModels, idx, 1) },
                            enabled = idx < selectedModels.lastIndex,
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(Icons.Filled.KeyboardArrowDown, tr("Move down"), tint = if (idx < selectedModels.lastIndex) p.inkMuted else p.inkFaint, modifier = Modifier.size(18.dp))
                        }
                        IconButton(
                            onClick = { selectedModels = ProviderModels.toggle(selectedModels, modelId) },
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(Icons.Filled.Close, tr("Remove"), tint = p.inkMuted, modifier = Modifier.size(16.dp))
                        }
                    }
                    if (idx < selectedModels.lastIndex) HorizontalDivider(color = p.line)
                }
            }
        }

        SearchField(query, { query = it }, tr("Search models or type an ID"))
        val hitColor = searchHitColor()

        if (modelsLoading && catalog.isEmpty()) {
            Column(
                Modifier.fillMaxWidth()
                    .border(1.dp, p.line, RoundedCornerShape(8.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SkeletonRows(4)
            }
        } else {
            Column(
                Modifier.fillMaxWidth()
                    .heightIn(max = 200.dp)
                    .border(1.dp, p.line, RoundedCornerShape(8.dp))
                    .verticalScroll(rememberScrollState()),
            ) {
                filtered.forEach { opt ->
                    val showId = opt.label != opt.id
                    Row(
                        Modifier.fillMaxWidth()
                            .background(if (opt.selected) p.bubble else androidx.compose.ui.graphics.Color.Transparent)
                            .clickable { selectedModels = ProviderModels.toggle(selectedModels, opt.id) }
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) {
                            if (opt.selected) {
                                Icon(Icons.Filled.Check, null, tint = p.ink, modifier = Modifier.size(15.dp))
                            }
                        }
                        Column(Modifier.weight(1f)) {
                            Text(highlighted(opt.label, query, hitColor), color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (showId) {
                                Text(highlighted(opt.id, query, hitColor), color = p.inkMuted, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                if (customId != null) {
                    Row(
                        Modifier.fillMaxWidth()
                            .clickable {
                                selectedModels = ProviderModels.addCustom(selectedModels, customId)
                                query = ""
                            }
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(Icons.Filled.Add, null, tint = p.ink, modifier = Modifier.size(16.dp))
                        Text(tr("Add “{id}”", "id" to customId), color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (filtered.isEmpty() && customId == null) {
                    if (SearchMatch.terms(query).isEmpty()) {
                        Text(tr("Type a model ID above to add one."), color = p.inkMuted,
                            style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(10.dp))
                    } else SearchEmpty(query, tr("models"), { query = "" })
                }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { onSave(ProviderMenu.editBody(baseUrl, key, keyless, selectedModels, pr)) }) { Text(tr("Save")) }
            OutlinedButton(onClick = onCancel) { Text(tr("Cancel")) }
        }
    }
}

/** The answer of POST /api/accounts/<id>/cap and /api/providers/<id>/cap. */
@kotlinx.serialization.Serializable
private data class CapReply(val cap: AccountUsage.Cap? = null, val resumed: Int = 0)

private fun encPath(s: String): String = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")

/** One item of a card's ⋯ menu. */
private class MenuEntry(val label: String, val enabled: Boolean = true, val danger: Boolean = false, val pickAccount: Boolean = false, val run: () -> Unit)

/** A card's ⋯ menu (the web's RowMenu): its items in order, Remove in the danger colour. */
@Composable
private fun CardMenu(entries: List<MenuEntry>) {
    val p = LocalPalette.current
    var shown by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { shown = true }, Modifier.size(32.dp)) { Icon(Icons.Filled.MoreVert, tr("More"), tint = p.inkMuted) }
        DropdownMenu(shown, { shown = false }) {
            entries.forEach { e ->
                DropdownMenuItem(
                    text = { Text(e.label, color = if (e.danger) p.danger else if (e.enabled) p.ink else p.inkFaint) },
                    enabled = e.enabled,
                    onClick = { shown = false; e.run() },
                )
            }
        }
    }
}

/** A vendor's title on Settings › AI providers: a tap folds its section on this device (the web's `models-folded`). */
@Composable
private fun FoldHeading(title: String, shut: Boolean, onToggle: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(start = 4.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.weight(1f))
        Icon(
            if (shut) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown,
            if (shut) tr("Show") else tr("Fold"), tint = p.inkFaint, modifier = Modifier.size(18.dp),
        )
    }
}

/** The usage cap of an account, a Claude account's or an agent's (the web's CapForm): up to how much of each window its
 *  tasks use; then they go on with the next account. Empty: no cap. */
@Composable
private fun CapForm(cap: AccountUsage.Cap?, onCancel: () -> Unit, onSave: (Int?, Int?) -> Unit) {
    val p = LocalPalette.current
    var five by remember { mutableStateOf(cap?.fiveHour?.takeIf { it > 0 }?.toString() ?: "") }
    var week by remember { mutableStateOf(cap?.sevenDay?.takeIf { it > 0 }?.toString() ?: "") }
    val valid = AccountMenu.capValid(five) && AccountMenu.capValid(week)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(tr("Stop using this account at"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        listOf(Triple(five, { v: String -> five = v }, tr("% of 5 h")), Triple(week, { v: String -> week = v }, tr("% of the week"))).forEach { (value, set, label) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value, set, Modifier.width(84.dp), singleLine = true, isError = !AccountMenu.capValid(value),
                    placeholder = { Text("–") }, // i18n-ignore: an empty field
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                Text(label, color = p.ink, style = MaterialTheme.typography.bodyMedium)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            TextButton(onClick = onCancel) { Text(tr("Cancel")) }
            androidx.compose.material3.Button(onClick = { onSave(AccountMenu.capValue(five), AccountMenu.capValue(week)) }, enabled = valid) { Text(tr("Save")) }
        }
    }
}

/** Who owns an account and who may use it (the web's Team.tsx `Sharing`): the owner (the company or a person) and the
 *  people it is shared with. Instant: the chips change at once; a failure shows the error and reloads the real state. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SharingEditor(owner: String, sharedWith: List<String>, people: List<PersonRef>, save: suspend (AccountMenu.Change) -> Unit, onSaved: () -> Unit, onError: (String) -> Unit, onClose: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var s by remember(owner, sharedWith) { mutableStateOf(AccountMenu.Share(owner, sharedWith)) }
    var picking by remember { mutableStateOf(false) }
    fun change(c: AccountMenu.Change?) {
        c ?: return
        s = AccountMenu.apply(s, c)
        scope.launch {
            runCatching { save(c) }.onFailure { onError(it.message ?: tr("Failed.")) }
            onSaved()
        }
    }
    val name = { id: String -> AccountMenu.nameOf(id, people) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${tr("Sharing")} · ${AccountMenu.summary(s, people, name)}", color = p.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)) // i18n-ignore: a separator
            TextButton(onClick = onClose) { Text(tr("Done")) }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(tr("Owner"), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
            // One pick from a list that grows with the team: a dropdown, not a row of chips.
            Box {
                TextButton(onClick = { picking = true }) {
                    Text(name(s.owner))
                    Icon(Icons.Filled.KeyboardArrowDown, null, modifier = Modifier.size(18.dp))
                }
                DropdownMenu(picking, { picking = false }) {
                    (listOf("company") + people.map { it.id }).forEach { o ->
                        DropdownMenuItem(text = { Text(name(o), fontWeight = if (o == s.owner) FontWeight.SemiBold else null) }, onClick = { picking = false; change(AccountMenu.pickOwner(s, o)) })
                    }
                }
            }
        }
        Text(tr("Shared with"), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = s.everyone, onClick = { change(AccountMenu.everyoneChip(s)) }, label = { Text(tr("Everyone")) })
            if (s.owner != "company") FilterChip(selected = AccountMenu.none(s, people), onClick = { change(AccountMenu.privateChip(s, people)) }, label = { Text(tr("Private")) })
            AccountMenu.others(s, people).forEach { o ->
                FilterChip(selected = !s.everyone && o.id in s.sharedWith, onClick = { change(AccountMenu.toggle(s, o.id)) }, label = { Text(name(o.id)) })
            }
        }
    }
}

/** Settings › AI providers, the rest of the first block (the web's ModelsPage head): Preferred AI model, Automatic choice
 *  prefers (only with Automatic) and Priority of usage (with two or more ready). The same calls as the
 *  web: POST /api/use, and routeMode and fallback through /api/settings/personal; the state from /api/providers?fast=1. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AiModelsTop(actions: SettingsActions, accounts: List<AccountUsage>, providers: List<ProviderUsage>, offline: Boolean) {
    val p = LocalPalette.current
    val call = actions.call ?: return
    val scope = rememberCoroutineScope()
    val A = SettingsTree.Accounts
    var use by remember { mutableStateOf<Pair<String, String>?>(null) }
    var mode by remember { mutableStateOf("balanced") }
    var subs by remember { mutableStateOf<List<String>>(emptyList()) }
    var by by remember { mutableStateOf("order") }
    // Every provider's effective switch mode ("auto": Taskdesk moves a task there by itself, "ask": only after you approve it)
    // and the person's own saved ones (web/api.ts `Fallback.modes`).
    var switchModes by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var savedModes by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var models by remember { mutableStateOf<List<dev.taskdesk.mobile.api.Model>>(emptyList()) }
    var picking by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        runCatching { dev.taskdesk.mobile.api.json.parseToJsonElement(call("/api/providers?fast=1", "GET", null)).jsonObject }.onSuccess { o ->
            use = (o["use"] as? JsonObject)?.let { u -> (u["provider"]?.jsonPrimitive?.contentOrNull ?: "auto") to (u["model"]?.jsonPrimitive?.contentOrNull ?: "auto") } ?: ("auto" to "auto")
            o["routeMode"]?.jsonPrimitive?.contentOrNull?.let { mode = it }
            (o["subscriptions"] as? JsonArray)?.let { a -> subs = a.mapNotNull { it.jsonPrimitive.contentOrNull } }
            (o["fallback"] as? JsonObject)?.let { f ->
                f["by"]?.jsonPrimitive?.contentOrNull?.let { by = it }
                savedModes = (f["modes"] as? JsonObject)?.mapNotNull { (k, v) -> v.jsonPrimitive.contentOrNull?.let { k to it } }?.toMap() ?: emptyMap()
            }
            (o["switchModes"] as? JsonObject)?.let { m -> switchModes = m.mapNotNull { (k, v) -> v.jsonPrimitive.contentOrNull?.let { k to it } }.toMap() }
        }.onFailure { error = it.message }
    }
    LaunchedEffect(Unit) {
        load()
        actions.models?.let { m -> runCatching { m() }.onSuccess { models = it } }
    }
    fun save(block: suspend () -> Unit) = scope.launch {
        runCatching { block() }.onSuccess { error = null }.onFailure { error = it.message }
        load()
    }
    val auto = use?.let { it.first == "auto" || it.second == "auto" } ?: true
    val claudeReady = accounts.any { it.expired != true }
    val ready = subs.filter { id -> (id == "claude" && claudeReady) || providers.any { it.id == id && it.ready } }
    val nameOf = { id: String -> if (id == "claude") "Claude" else providers.firstOrNull { it.id == id }?.name ?: id } // i18n-ignore: a product name
    val pickable = models.filter { m -> m.provider == "claude" || providers.any { it.id == m.provider && it.ready } }
    val current = use?.takeIf { !auto }?.let { (pr, mo) -> pickable.firstOrNull { it.provider == pr && it.id == mo }?.label ?: mo }
    UsageCardBox {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Box {
                Row(Modifier.fillMaxWidth().clickable(enabled = !offline) { picking = true }, verticalAlignment = Alignment.CenterVertically) {
                    Text(tr(A.PREFERRED_MODEL), color = p.ink, modifier = Modifier.weight(1f))
                    Text(if (use == null) "…" else current ?: tr("Automatic"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted) // i18n-ignore: loading
                    Icon(androidx.compose.material.icons.Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.size(18.dp))
                }
                androidx.compose.material3.DropdownMenu(picking, { picking = false }) {
                    androidx.compose.material3.DropdownMenuItem(text = { Text(tr("Automatic"), fontWeight = if (auto) FontWeight.SemiBold else null) }, onClick = {
                        picking = false; use = "auto" to "auto"; save { call("/api/use", "POST", mapOf("provider" to "auto", "model" to "auto")) }
                    })
                    pickable.forEach { m ->
                        val on = !auto && use?.first == m.provider && use?.second == m.id
                        androidx.compose.material3.DropdownMenuItem(text = { Text("${nameOf(m.provider)} · ${m.label}", fontWeight = if (on) FontWeight.SemiBold else null) }, onClick = { // i18n-ignore: names
                            picking = false; use = m.provider to m.id; save { call("/api/use", "POST", mapOf("provider" to m.provider, "model" to m.id)) }
                        })
                    }
                }
            }
            Text(tr("The model new chats start on. Automatic picks one for each chat by how hard it looks. A model you pick in a chat wins there."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (auto) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(tr(A.AUTOMATIC_PREFERS), color = p.ink)
            val modes = listOf("economy" to "Economy", "balanced" to "Balanced", "quality" to "Quality") // i18n-ignore: translated below
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                modes.forEachIndexed { i, (id, label) ->
                    SegmentedButton(mode == id, { if (mode != id) {
                        val back = mode
                        mode = id
                        save {
                            actions.savePersonal?.invoke("routeMode", id)
                            // Undo in the toast, as the web's (ModelsPage.tsx); the Undo itself is not recorded.
                            dev.taskdesk.mobile.SettingsUndo.record(tr("Automatic: {mode}", "mode" to tr(label))) { actions.savePersonal?.invoke("routeMode", back); mode = back }
                        }
                    } }, SegmentedButtonDefaults.itemShape(i, modes.size), enabled = !offline) { Text(tr(label), maxLines = 1) }
                }
            }
            Text(tr("How often Automatic takes the strong model. Economy saves usage, Quality runs every chat on the strong model."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (ready.size > 1) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(tr(A.SUBSCRIPTION_ORDER), color = p.ink)
            val ways = listOf("order" to "Your order", "room" to "Most room left") // i18n-ignore: translated below
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                ways.forEachIndexed { i, (id, label) ->
                    SegmentedButton(by == id, { if (by != id) { by = id; save { actions.savePersonal?.invoke("fallback", mapOf("by" to id)) } } }, SegmentedButtonDefaults.itemShape(i, ways.size), enabled = !offline) { Text(tr(label), maxLines = 1) }
                }
            }
            ready.forEachIndexed { i, id ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${i + 1}. ${nameOf(id)}", color = p.ink, modifier = Modifier.weight(1f)) // i18n-ignore: a number and a name
                    run {
                        val ask = (switchModes[id] ?: "auto") == "ask"
                        TextButton(onClick = {
                            val next = if (ask) "auto" else "ask"
                            switchModes = switchModes + (id to next)
                            val saved = savedModes + (id to next)
                            savedModes = saved
                            save { actions.savePersonal?.invoke("fallback", mapOf("modes" to saved)) }
                        }, enabled = !offline) { Text(if (ask) tr("Ask first") else tr("Auto")) }
                        fun move(d: Int) {
                            val l = ready.toMutableList(); val j = i + d
                            if (j !in l.indices) return
                            l[i] = l[j].also { l[j] = l[i] }
                            val order = l + subs.filter { it !in l }
                            subs = order
                            save { actions.savePersonal?.invoke("fallback", mapOf("order" to order)) }
                        }
                        TextButton(onClick = { move(-1) }, enabled = !offline && i > 0) { Text(tr("Move up")) }
                        TextButton(onClick = { move(1) }, enabled = !offline && i < ready.size - 1) { Text(tr("Move down")) }
                    }
                }
            }
            Text(if (by == "room") tr("Subscriptions and API keys are equals. Automatic walks down this list, and when one runs out the next one that switches automatically takes over: the one with the most usage left (your order breaks ties). It stops at one that asks first; after you approve it, it goes on in this order.") else tr("Subscriptions and API keys are equals. Automatic walks down this list, and when one runs out the next one that switches automatically takes over. It stops at one that asks first; after you approve it, it goes on in this order. Subscriptions switch automatically by default, API keys ask first."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
    }
}

@Composable
private fun SectionHeading(title: String) {
    Text(title, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkMuted, modifier = Modifier.padding(start = 4.dp, top = 6.dp))
}

@Composable
private fun UsageCardBox(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(14.dp)).then(modifier).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) { content() }
}

@Composable
private fun Badge(text: String, bad: Boolean, strong: Boolean = false) {
    val p = LocalPalette.current
    Text(
        text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold,
        color = if (bad) p.danger else if (strong) p.onInk else p.inkMuted,
        modifier = Modifier.background(if (bad) p.danger.copy(alpha = 0.12f) else if (strong) p.ink else p.surfaceStrong, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

/**
 * One Claude account: state, problem, bars, the tasks running on it and when it was checked. `onUse`/`onRelogin`: the
 * account switch of a task's limit row puts its buttons here (none on the Usage page).
 */
@Composable
internal fun AccountCard(a: AccountUsage, onUse: (() -> Unit)? = null, onRelogin: (() -> Unit)? = null, menu: (@Composable () -> Unit)? = null, below: @Composable () -> Unit = {}, inUse: Boolean? = null, onPick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    val state = SettingsRules.rowState(a, inUse = inUse)
    UsageCardBox(onPick?.let { Modifier.clickable(onClick = it) } ?: Modifier) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ProviderLogo("claude", 16) // i18n-ignore: a logo key
                    Text(a.title, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                // The web's second line: email (when not the name), org, plan, claude.ai connectors, usage cap.
                AccountMenu.sub(a).takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
            }
            SettingsRules.rowBadge(state)?.let { b -> Badge(b.text, b.bad, strong = b.strong) }
            // In use but out of room right now: new tasks still start here and wait (web/inuse.ts).
            if (inUse == true && state != SettingsRules.RowState.InUse) { Spacer(Modifier.width(6.dp)); Badge(tr("In use"), bad = false, strong = true) }
            menu?.invoke()
        }
        SettingsRules.accountProblem(a)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (a.usage?.noFiveHour == true) {
                UsageBar(tr("Week"), a.usage.sevenDay?.pct, a.usage.sevenDay?.resetsAt)
                Text(tr("Claude reports no 5-hour limit"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            } else {
                UsageBar(tr("5 hours"), a.usage?.fiveHour?.pct, a.usage?.fiveHour?.resetsAt)
                UsageBar(tr("Week"), a.usage?.sevenDay?.pct, a.usage?.sevenDay?.resetsAt)
            }
        }
        AccountFooter(tasks = a.tasks?.size, usableAgain = state.usableAgain, checked = SettingsRules.checkedAgo(a.usage?.at ?: a.checkedAt))
        below()
    }
}

/** The footer line of every account row, a Claude account's and an agent's alike: the tasks running on it (null: not
 *  known for this kind), when it is usable again, and when it was checked (null: not known for this kind). */
@Composable
internal fun AccountFooter(tasks: Int?, usableAgain: Double?, checked: String?) {
    val p = LocalPalette.current
    if (tasks == null && usableAgain == null && checked == null) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            if (tasks != null) {
                if (tasks > 0) Dot(DotTone.ok, PartSize.sm, modifier = Modifier.padding(end = 6.dp))
                Text(SettingsRules.tasksRunning(tasks), style = MaterialTheme.typography.bodySmall, color = if (tasks > 0) p.inkMuted else p.inkFaint)
            }
            usableAgain?.let {
                if (tasks != null) Text(" · ", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) // i18n-ignore: a separator
                Text(tr("Usable again {when}", "when" to RemindTimes.text(it.toLong())), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
            }
        }
        checked?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
    }
}

/** One account row of an agent (Codex, Antigravity, an ACP agent on its plan), drawn like a Claude account: the agent's
 *  [logo], the same badges and footer, In use on the account new tasks take ([inUse]), [onPick] puts it first. */
internal data class AccountRow(val logo: String, val inUse: Boolean, val onPick: (() -> Unit)? = null)

@Composable
internal fun ProviderCard(
    pr: ProviderUsage,
    menu: (@Composable () -> Unit)? = null,
    /** An account row: titled by its email (else its name), its plan below, the agent's logo, In use. */
    account: AccountRow? = null,
    below: @Composable () -> Unit = {},
    /** A card without account rows (an API key, a local model) that new tasks take. */
    inUse: Boolean = false,
    onPick: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    val groups = if (pr.ready) SettingsRules.groups(pr) else emptyList()
    val limit = if (pr.ready) SettingsRules.limit(pr) else null
    val title = pr.email?.takeIf { account != null && it.isNotEmpty() } ?: pr.name.ifBlank { pr.id }
    UsageCardBox((account?.onPick ?: onPick)?.let { Modifier.clickable(onClick = it) } ?: Modifier) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                if (account != null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ProviderLogo(account.logo, 16)
                        Text(title, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    // Like a Claude account's second line: the plan and the usage cap.
                    ProviderMenu.accountSub(pr).takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                    if (!pr.ready && pr.status.isNotBlank()) Text(pr.status, style = MaterialTheme.typography.bodySmall, color = p.danger)
                } else {
                    Text(title, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (pr.status.isNotBlank()) Text(pr.status, style = MaterialTheme.typography.bodySmall, color = if (pr.ready) p.inkFaint else p.danger)
                }
            }
            if (account != null) {
                val b = SettingsRules.accountRowBadge(pr, account.inUse)
                Badge(b.text, b.bad, strong = b.strong)
                // In use but out of room right now: new tasks still start here and wait (web/inuse.ts).
                if (account.inUse && SettingsRules.rowState(pr, true) != SettingsRules.RowState.InUse) { Spacer(Modifier.width(6.dp)); Badge(tr("In use"), bad = false, strong = true) }
            } else if (pr.ready && limit == null && inUse) {
                Badge(tr("In use"), bad = false, strong = true)
            } else {
                Badge(if (!pr.ready) tr("Not ready") else if (limit != null) tr("Limited") else tr("Ready"), bad = !pr.ready || limit != null)
                if (inUse) { Spacer(Modifier.width(6.dp)); Badge(tr("In use"), bad = false, strong = true) }
            }
            menu?.invoke()
        }
        if (account == null) limit?.resetsAt?.let { Text(tr("Usable again {when}", "when" to RemindTimes.text(it.toLong())), style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
        if (groups.size == 1) groups[0].windows.forEach { w -> UsageBar(w.label, w.pct, w.resetsAt) }
        else groups.forEachIndexed { i, g ->
            if (i > 0) androidx.compose.material3.HorizontalDivider(color = p.line)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(g.name, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink, modifier = Modifier.weight(1f))
                if (g.limited) Badge(tr("Limited"), true)
            }
            if (g.limited) g.limitedUntil?.let { Text(tr("Usable again {when}", "when" to RemindTimes.text(it.toLong())), style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
            g.windows.forEach { w -> UsageBar(w.label, w.pct, w.resetsAt) }
        }
        // An account row: the same footer as a Claude account's (what it has: when it is usable again).
        if (account != null) AccountFooter(tasks = pr.runningTasks, usableAgain = SettingsRules.rowState(pr, account.inUse).usableAgain, checked = SettingsRules.checkedAgo(pr.checkedAt))
        below()
    }
}

@Composable
internal fun UsageBar(label: String, pct: Double?, resetsAt: Double?) {
    val p = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.weight(1f))
            if (pct != null) {
                resetsAt?.takeIf { it > System.currentTimeMillis() }?.let {
                    Text(tr("resets {when}", "when" to RemindTimes.text(it.toLong())), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(end = 8.dp))
                }
                Text("${Math.round(pct)}%", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = if (pct >= 90) p.danger else p.ink)
            } else Text(tr("not checked yet"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
        }
        Progress(pct, if ((pct ?: 0.0) >= 90) ProgressTone.bad else ProgressTone.neutral)
    }
}

/** Settings › Maintenance › Bug reports › Show all reported bugs (the iPhone's BugReportsList). */
@Composable
internal fun BugReportsListPage(reports: List<BugReportRow>, openTask: (String) -> Unit, onBack: () -> Unit) {
    SettingsPage(tr("Bug reports"), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            items(reports.sortedByDescending { it.at }, key = { "r-" + it.id }) { r ->
                ReportRow(r, r.githubTask?.takeIf { r.status == "github" }?.let { t -> { openTask(t) } })
            }
        }
    }
}

/** One sent report: its words (or the error), kind, when, and its state. */
@Composable
private fun ReportRow(r: BugReportRow, onOpen: (() -> Unit)?) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(r.text.ifBlank { r.summary.orEmpty() }.ifBlank { if (r.kind == "idea") tr("Idea") else tr("Bug") }, color = p.ink, maxLines = 2)
            Row {
                Text((if (r.kind == "idea") tr("Idea") else tr("Bug")) + " · " + RemindTimes.text(r.at.toLong()) + " · ", style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                Text(tr(BugReports.statusLabel(r.status)), style = MaterialTheme.typography.labelSmall,
                    color = if (r.status == "refused") p.danger else if (r.status == "sent" || r.status == "github") p.live else p.inkFaint)
            }
        }
        if (onOpen != null) Icon(androidx.compose.material.icons.Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint)
    }
    Divider()
}

/** Settings › App › Language: Store.setLanguage of this activity (the same Store MainActivity holds). */
private fun setLanguage(ctx: android.content.Context, code: String) {
    var c: android.content.Context? = ctx
    while (c is android.content.ContextWrapper) {
        if (c is androidx.activity.ComponentActivity) {
            androidx.lifecycle.ViewModelProvider(c)[dev.taskdesk.mobile.Store::class.java].setLanguage(ctx, code)
            return
        }
        c = c.baseContext
    }
    I18n.set(ctx, code)
}

