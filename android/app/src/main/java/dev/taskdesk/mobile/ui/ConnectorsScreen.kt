package dev.taskdesk.mobile.ui

import androidx.compose.material.icons.filled.Check
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.ConnectorRules
import dev.taskdesk.mobile.ConnectorRules.Action
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.LoginCatalogItem
import dev.taskdesk.mobile.api.LoginConnector
import dev.taskdesk.mobile.api.LoginSecret
import dev.taskdesk.mobile.api.LoginsPage
import dev.taskdesk.mobile.api.connectPrompt
import dev.taskdesk.mobile.api.loginAgain
import dev.taskdesk.mobile.api.KitSearchHit
import dev.taskdesk.mobile.api.checkLogin
import dev.taskdesk.mobile.api.githubLogin
import dev.taskdesk.mobile.api.githubLoginState
import dev.taskdesk.mobile.api.githubSignedIn
import dev.taskdesk.mobile.api.kitAdd
import dev.taskdesk.mobile.api.kitConnectors
import dev.taskdesk.mobile.api.kitRemove
import dev.taskdesk.mobile.api.kitSearch
import dev.taskdesk.mobile.api.loginDevice
import dev.taskdesk.mobile.api.setConnectorLevel
import dev.taskdesk.mobile.api.loginDeviceState
import dev.taskdesk.mobile.api.logins
import dev.taskdesk.mobile.api.replaceSecret
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Settings › Connectors (server/logins.ts, the iPhone's LoginsView.swift): everything your agents
 * use on the server, grouped by how it signs in, so whatever broke can be fixed from the phone. "Sign in again" opens
 * the provider's page in an in-app browser tab (a Custom Tab); the server finishes the sign-in and sends the browser to
 * taskdesk://logins, which brings the app back (MainActivity, `Store.loginReturn`). "Replace key" sends a new value
 * straight into the key store on the server. Values never show here. Below: the connectors that ask you (every task
 * needs the person's approval on the phone), also on a single computer where the rest is not per person.
 */
@Composable
fun ConnectorsScreen(
    api: Api,
    loginReturn: Store.LoginReturn?,
    offline: Boolean,
    onBroken: (Int) -> Unit,
    onOpenTask: (String) -> Unit = {},
    /** Connectors that ask you (asksYouSection in Protected.kt); null: the demo. */
    vault: dev.taskdesk.mobile.vault.VaultModel? = null,
    /** The GitHub row's detail: Settings › GitHub (the GitHub App and the repositories); null: not offered. */
    onGithub: (() -> Unit)? = null,
    onBack: () -> Unit,
) {
    val p = LocalPalette.current
    val vaultPage = vault?.page?.collectAsState()?.value
    val vaultBusy = vault?.busy?.collectAsState()?.value
    val now = Ticker()
    var removingAccount by remember { mutableStateOf<dev.taskdesk.mobile.vault.VaultAccount?>(null) }
    var earlier by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var page by remember { mutableStateOf<LoginsPage?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var replacing by remember { mutableStateOf<Pair<LoginSecret, Boolean>?>(null) }
    var keysOpen by remember { mutableStateOf(false) }
    // Connectors › Per folder (GET/POST /api/connectors).
    var foldersOpen by remember { mutableStateOf(false) }
    // GitHub's own sign-in (git, gh and the github connector): signed in on the server (null: not known yet), and a
    // sign-in with a code while it runs (its id, then the code and GitHub's page).
    var github by remember { mutableStateOf<Boolean?>(null) }
    var githubCode by remember { mutableStateOf<Pair<String, dev.taskdesk.mobile.api.GithubDevice?>?>(null) }
    // A Microsoft account's sign-in with a code (POST /api/logins/device): whose, its id, and the code once it is there.
    // The connector whose Remove waits for its confirmation.
    var removing by remember { mutableStateOf<String?>(null) }
    // Search all connectors: the text and its results (null: none shown).
    var query by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<KitSearchHit>?>(null) }
    // The connector whose level choice is open.
    var leveling by remember { mutableStateOf<LoginConnector?>(null) }
    var codeSignIn by remember { mutableStateOf<Triple<String, String, dev.taskdesk.mobile.api.CodeSignIn?>?>(null) }
    val ago = { iso: String -> runCatching { ago(java.time.Instant.parse(iso).toEpochMilli()) }.getOrDefault("").replaceFirstChar { it.lowercase() } }

    suspend fun load() {
        runCatching { api.logins() }
            .onSuccess { page = it; error = null; onBroken(it.broken.size) }
            .onFailure { error = it.message }
    }
    LaunchedEffect(Unit) { load() }
    LaunchedEffect(Unit) { github = runCatching { api.githubSignedIn() }.getOrNull() }
    // Back from a sign-in page: how it went, and the new state.
    LaunchedEffect(loginReturn) {
        val r = loginReturn ?: return@LaunchedEffect
        note = Note(r.ok, ConnectorRules.returnNote(r.name, r.ok, r.error))
        load()
    }

    fun signIn(name: String) = scope.launch {
        busy = name
        runCatching { api.loginAgain(name) }
            .onSuccess { start -> if (start.url.isBlank()) note = Note(false, tr("{name}: no sign-in address", "name" to name)) else openInAppTab(ctx, start.url) }
            .onFailure { note = Note(false, "$name: ${it.message}") }
        busy = null
    }

    // A Microsoft account: the server gets a code; it shows on top until the sign-in ends (every 2 s), then the list again.
    fun codeLogin(name: String) = scope.launch {
        if (codeSignIn != null) return@launch
        busy = name
        runCatching { api.loginDevice(name) }
            .onSuccess { codeSignIn = Triple(name, it, null) }
            .onFailure { note = Note(false, "$name: ${it.message}") }
        busy = null
    }
    LaunchedEffect(codeSignIn?.second) {
        val (name, id) = codeSignIn ?: return@LaunchedEffect
        // A failed read is tried again (a moment offline); five in a row (the sign-in is gone) end it.
        var misses = 0
        while (true) {
            val s = runCatching { api.loginDeviceState(id) }.getOrNull()
            misses = if (s == null) misses + 1 else 0
            if (s != null && !s.done) codeSignIn = Triple(name, id, s)
            else if (s != null || misses >= 5) {
                // The list first: clearing the sign-in ends this effect (its key changes).
                note = Note(s?.ok == true, ConnectorRules.returnNote(name, s?.ok == true, s?.error))
                load()
                codeSignIn = null
                return@LaunchedEffect
            }
            delay(2_000)
        }
    }

    // A task that connects the service (a key, an own OAuth app, an account, or a Connect that failed here); it opens at once.
    suspend fun connectByTask(e: LoginCatalogItem) {
        runCatching { api.newTask(api.connectPrompt(e.id), "~", null) }
            .onSuccess { onOpenTask(it.id) }
            .onFailure { note = Note(false, "${e.title}: ${it.message}") }
    }

    // GitHub by device code (the web's Sign in to GitHub, the phones' first start): the code shows on top until it ends.
    fun githubSignIn() = scope.launch {
        if (githubCode != null) return@launch
        busy = "github"
        runCatching { api.githubLogin() }
            .onSuccess { githubCode = it to null }
            .onFailure { note = Note(false, "GitHub: ${it.message}") } // i18n-ignore: a name
        busy = null
    }
    LaunchedEffect(githubCode?.first) {
        val id = githubCode?.first ?: return@LaunchedEffect
        var misses = 0
        while (true) {
            val s = runCatching { api.githubLoginState(id) }.getOrNull()
            misses = if (s == null) misses + 1 else 0
            if (s != null && !s.done) githubCode = id to s
            else if (s != null || misses >= 5) {
                note = if (s?.ok == true) Note(true, tr("GitHub is connected")) else Note(false, tr("The sign-in did not finish. Try again."))
                github = runCatching { api.githubSignedIn() }.getOrNull() ?: github
                load()
                githubCode = null
                return@LaunchedEffect
            }
            delay(2_000)
        }
    }

    // Connect a service, as the web's: a browser login or a service without sign-in is added at once, then what it
    // still needs follows (the key field, or the sign-in); the rest a Taskdesk task does with you.
    fun connect(e: LoginCatalogItem) = scope.launch {
        // GitHub is one sign-in for git, gh and its connector (kit/lib/github.mjs): never a key; the sign-in adds the row.
        if (e.id == "github") { githubSignIn(); return@launch }
        busy = "connect:" + e.id
        if (!ConnectorRules.connectsAtOnce(e)) {
            connectByTask(e)
            busy = null
            return@launch
        }
        runCatching {
            val before = page?.connectors?.map { it.name }.orEmpty()
            val after = api.kitAdd(e.add, e.id)
            load()
            val name = ConnectorRules.addedName(e.id, before, after.map { it.name })
                ?: page?.catalog?.firstOrNull { it.id == e.id }?.connected
                ?: error(tr("{name} was added, but its name is not clear; it shows in the list below.", "name" to e.title))
            name to api.kitConnectors().firstOrNull { it.name == name }
        }
            .onSuccess { (name, kc) ->
                when (val next = ConnectorRules.afterAdd(kc)) {
                    is ConnectorRules.Next.Key -> replacing = ConnectorRules.missingSecret("taskdesk/" + next.name) to true
                    is ConnectorRules.Next.Waits -> note = Note(false, tr("{name} waits for: {what}.", "name" to e.title, "what" to next.what.joinToString(", ")))
                    ConnectorRules.Next.SignIn -> { busy = null; signIn(name) }
                    ConnectorRules.Next.Connected -> note = Note(true, tr("{name} is connected. Your chats get it from their next turn.", "name" to e.title))
                }
            }
            .onFailure { note = Note(false, "${e.title}: ${it.message ?: tr("It did not connect.")}") }
        if (busy == "connect:" + e.id) busy = null
    }

    // Search all connectors (every catalog), or add a pasted connector URL at once.
    fun add(input: String) = scope.launch {
        busy = "add:$input"
        runCatching { api.kitAdd(input) }
            .onSuccess { hits = null; query = ""; load(); note = Note(true, tr("Added. Your chats get it from their next turn; a key or sign-in it needs shows in its row.")) }
            .onFailure { note = Note(false, "$input: ${it.message}") }
        busy = null
    }
    fun searchAll() {
        val text = query.trim()
        if (text.isEmpty()) return
        if (ConnectorRules.isUrl(text)) { add(text); return }
        scope.launch {
            busy = "search"
            runCatching { api.kitSearch(text) }
                .onSuccess { if (query.trim() == text) hits = it }
                .onFailure { note = Note(false, it.message ?: "") }
            busy = null
        }
    }

    // Remove a connector from the server (after the confirmation).
    fun remove(name: String) = scope.launch {
        busy = name
        runCatching { api.kitRemove(name) }
            .onSuccess { load(); note = Note(true, tr("{name} removed.", "name" to name)) }
            .onFailure { note = Note(false, "$name: ${it.message}") }
        busy = null
    }

    // Check (the web's): the connector, then each key it uses where a check is known; the result as a note.
    fun check(name: String) = scope.launch {
        val c = page?.connectors?.firstOrNull { it.name == name } ?: return@launch
        busy = name
        runCatching {
            val (r, pg) = api.checkLogin(mapOf("connector" to name))
            page = pg
            if (r?.ok == false) return@runCatching Note(false, "$name: ${r.error ?: tr("the check failed")}")
            val results = mutableListOf<String>()
            var ok = true
            for (k in ConnectorRules.keysOf(c)) {
                val s = page?.secrets?.firstOrNull { it.id == k } ?: continue
                if (s.checkable == false) continue
                val (kr, kp) = api.checkLogin(mapOf("service" to s.service, "name" to s.name))
                page = kp
                if (kr?.ok == false) ok = false
                results += kr?.detail ?: if (kr?.ok == true) tr("{name} works", "name" to s.name) else tr("{name} not checked", "name" to s.name)
            }
            Note(ok, ConnectorRules.checkNote(c, results))
        }
            .onSuccess { note = it; page?.let { p -> onBroken(p.broken.size) } }
            .onFailure { note = Note(false, "$name: ${it.message}") }
        busy = null
    }

    // A connector's level. Loosening it (toward "Fills at once") asks for fingerprint or face first.
    fun setLevel(c: LoginConnector, level: String) = scope.launch {
        if (level == c.levelNow) return@launch
        if (ConnectorRules.loosens(c.levelNow, level)) {
            val confirmed = runCatching {
                dev.taskdesk.mobile.secure.Auth.confirm(tr("Change the level"), tr("Let agents use {name} with less asking: {level}", "name" to c.name, "level" to tr(ConnectorRules.levelText(level))))
            }
            confirmed.exceptionOrNull()?.let { if (it !is dev.taskdesk.mobile.secure.Cancelled) note = Note(false, it.message ?: "") }
            if (confirmed.getOrNull() != true) return@launch
        }
        busy = c.name
        runCatching { api.setConnectorLevel(c.name, level) }
            .onSuccess { (pending, pg) -> page = pg; onBroken(pg.broken.size); note = Note(true, ConnectorRules.levelNote(c.name, level, pending)) }
            .onFailure { note = Note(false, "${c.name}: ${it.message}") }
        busy = null
    }

    fun run(a: Action) = when (a) {
        is Action.SignIn -> { signIn(a.name); Unit }
        is Action.CodeSignIn -> { codeLogin(a.name); Unit }
        is Action.Check -> { check(a.name); Unit }
        is Action.Level -> leveling = page?.connectors?.firstOrNull { it.name == a.name }
        is Action.Key -> replacing = a.secret to a.add
        is Action.Remove -> removing = a.name
        Action.GithubSignIn -> { githubSignIn(); Unit }
    }

    if (earlier && vaultPage != null) {
        androidx.activity.compose.BackHandler { earlier = false }
        EarlierAccessScreen(vaultPage) { earlier = false }
        return
    }
    if (foldersOpen) {
        androidx.activity.compose.BackHandler { foldersOpen = false }
        FolderConnectorsPage(api, offline) { foldersOpen = false }
        return
    }
    // Connectors › Keys and tokens: every key with its state, Replace key on each (the web's row opens Settings › Passwords and keys › Keys).
    if (keysOpen) {
        androidx.activity.compose.BackHandler { keysOpen = false }
        Page(tr(SettingsTree.Connectors.KEYS), { keysOpen = false }) {
            note?.let { n -> item { NoteRow(n) } }
            val pg = page
            if (pg == null || pg.secrets.isEmpty()) item { Foot(tr("No keys yet.")) }
            else {
                item {
                    Panel {
                        pg.secrets.sortedBy { it.label.lowercase() }.forEachIndexed { i, s ->
                            if (i > 0) HorizontalDivider(color = p.line)
                            SecretRow(s, pg, busy == s.id, offline, ago) { replacing = s to false }
                        }
                    }
                }
                item { Foot(tr("Keys your agents, connectors and models use. Only names show; a new value goes straight into your key store on the server.")) }
            }
        }
    } else Page(tr(SettingsTree.section("connectors").key), onBack, onRefresh = {
        // Pull down: the list and GitHub's sign-in again, as the iPhone's .refreshable and the web's refresh.
        load()
        github = runCatching { api.githubSignedIn() }.getOrNull() ?: github
    }) {
        note?.let { n -> item { NoteRow(n) } }
        error?.let { e -> item { Text(e, color = p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp)) } }
        codeSignIn?.let { (name, _, s) -> item { CodeSignInPanel(name, s) } }
        githubCode?.let { (_, s) -> item { GithubCodePanel(s) } }
        val pg = page
        when {
            pg == null -> if (error == null) item { SkeletonRows(4, leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.CHEVRON) }
            !pg.available -> item { Foot(tr("Connectors are per person on a shared server. This Taskdesk uses the computer's own sign-ins.")) }
            else -> {
                // Needs you (the spec's blocks: Needs you, Connected, Connect a service): what does not work now, each with
                // the one button that fixes it. Shown only while something needs you, as on the web.
                if (pg.broken.isNotEmpty()) {
                    item { Head(tr(SettingsTree.Connectors.NEEDS_YOU)) }
                    item {
                        Panel {
                            pg.broken.forEachIndexed { i, b ->
                                if (i > 0) HorizontalDivider(color = p.line)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(b.name, color = p.ink, fontWeight = FontWeight.SemiBold)
                                        Text(b.reason, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                                    }
                                    val fix = ConnectorRules.fix(b, pg)
                                    if (busy == b.name || busy == b.id) BusyMark()
                                    else if (fix != null) TextButton(onClick = { run(fix) }, enabled = !offline) { Text(fix.label, fontWeight = FontWeight.SemiBold) }
                                }
                            }
                        }
                    }
                }
                // Connected: every connector that works now, by name; each row says how it gets in.
                item { Head(tr(SettingsTree.Connectors.CONNECTED)) }
                item {
                    Panel {
                        val ok = pg.connectors.filter { !ConnectorRules.isBad(it, pg) }.sortedBy { it.name.lowercase() }
                        if (ok.isEmpty()) Text(tr("None yet"), color = p.inkFaint)
                        ok.forEachIndexed { i, c ->
                            if (i > 0) HorizontalDivider(color = p.line)
                            ConnectorRow(c, pg, busy == c.name, offline, ago, ::run)
                        }
                        if (ok.isNotEmpty()) HorizontalDivider(color = p.line)
                        Row(Modifier.fillMaxWidth().clickable { keysOpen = true }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(tr(SettingsTree.Connectors.KEYS), color = p.ink, fontWeight = FontWeight.Medium)
                                Text(tr("Every key, with its level and what uses it"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                            }
                            Text("›", color = p.inkFaint) // i18n-ignore: a chevron
                        }
                        HorizontalDivider(color = p.line)
                        Row(Modifier.fillMaxWidth().clickable { foldersOpen = true }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(tr("Per folder"), color = p.ink, fontWeight = FontWeight.Medium)
                                Text(tr("Which connectors the chats in a folder get"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                            }
                            Text("›", color = p.inkFaint) // i18n-ignore: a chevron
                        }
                    }
                }
                // Sign-ins: GitHub's own (git, gh and the github connector), as on the web's Connectors page.
                item { Head(tr("Sign-ins")) }
                item {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("GitHub", color = p.ink, fontWeight = FontWeight.SemiBold) // i18n-ignore: a name
                                Text(when (github) { true -> tr("Signed in"); false -> tr("Not signed in"); null -> "" }, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                            }
                            when {
                                busy == "github" -> BusyMark()
                                github == false -> TextButton(onClick = { githubSignIn() }, enabled = !offline && busy == null && githubCode == null) { Text(tr("Sign in to GitHub"), fontWeight = FontWeight.SemiBold) }
                            }
                        }
                        // The GitHub row's detail (the web's "GitHub App and repositories"): Settings › GitHub.
                        if (onGithub != null) TextButton(onClick = onGithub) { Text(tr("GitHub App and repositories"), fontWeight = FontWeight.SemiBold) }
                    }
                }
                item { Foot(tr("Every connector that works now, by name; each row says how it gets in")) }
                if (pg.catalog.isNotEmpty()) {
                    item { Head(tr(SettingsTree.Connectors.CONNECT_SERVICE)) }
                    item {
                        Panel {
                            pg.catalog.forEachIndexed { i, e ->
                                if (i > 0) HorizontalDivider(color = p.line)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(e.title, color = p.ink, fontWeight = FontWeight.SemiBold)
                                        Text(tr(e.about), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                                    }
                                    when {
                                        e.connected != null -> Badge(tr("Connected"), BadgeTone.ok)
                                        busy == "connect:" + e.id -> BusyMark()
                                        else -> TextButton(onClick = { connect(e) }, enabled = !offline && busy == null) { Text(tr("Connect"), fontWeight = FontWeight.SemiBold) }
                                    }
                                }
                            }
                        }
                    }
                    item { Foot(tr("A browser login or a service without sign-in is added at once; one with a key or an account a Taskdesk chat connects with you.")) }
                }
                // Search all connectors (GET /api/connectors/search: every catalog), or paste a connector's URL.
                item { Head(tr("Search all connectors")) }
                item {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(
                                query, { query = it; if (it.isBlank()) hits = null },
                                Modifier.weight(1f),
                                placeholder = { Text(tr("A service, or a connector URL")) },
                                singleLine = true,
                                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
                                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { searchAll() }),
                            )
                            if (busy == "search" || busy?.startsWith("add:http") == true) BusyMark()
                            else TextButton(onClick = { searchAll() }, enabled = !offline && busy == null && query.isNotBlank()) {
                                Text(if (ConnectorRules.isUrl(query)) tr("Add this URL") else tr("Search"), fontWeight = FontWeight.SemiBold)
                            }
                        }
                        hits?.let { list ->
                            if (list.isEmpty()) Text(tr("Nothing found. A connector's URL works too."), color = p.inkFaint, modifier = Modifier.padding(vertical = 8.dp))
                            list.take(8).forEach { h ->
                                HorizontalDivider(color = p.line)
                                val have = pg.connectors.any { it.name == h.id }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(h.title.ifBlank { h.id }, color = p.ink, fontWeight = FontWeight.SemiBold)
                                        Text(listOf(h.trust, h.description).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 2)
                                    }
                                    when {
                                        have -> Text(tr("Added"), color = p.live, style = MaterialTheme.typography.bodySmall)
                                        busy == "add:" + h.id -> BusyMark()
                                        else -> TextButton(onClick = { add(h.id) }, enabled = !offline && busy == null) { Text(tr("Add"), fontWeight = FontWeight.SemiBold) }
                                    }
                                }
                            }
                        }
                    }
                }
                item { Foot(tr("Every connector in Taskdesk's list, Anthropic's directory and the MCP Registry.")) }
            }
        }
        // The phone's own blocks at the page's end (the spec: approvals happen on the phone).
        if (vault != null && vaultPage != null) asksYouSection(vault, vaultPage, vaultBusy, now, onEarlier = { earlier = true }) { removingAccount = it }
    }
    removingAccount?.let { a -> if (vault != null) AsksYouRemoveDialog(vault, a) { removingAccount = null } }

    // Remove: confirmed first (it ends the connector for every task).
    removing?.let { name ->
        val close = { removing = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(tr("Remove {name}?", "name" to name)) },
            text = { Text(tr("Your chats lose it from their next turn. Its level goes with it.")) },
            confirmButton = { TextButton(onClick = { close(); remove(name) }) { Text(tr("Remove"), color = p.danger, fontWeight = FontWeight.SemiBold) } },
            dismissButton = { TextButton(onClick = close) { Text(tr("Cancel")) } },
        )
    }

    // Level: the levels it can have, the current one ticked (the web's level form).
    leveling?.let { c ->
        val close = { leveling = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(tr("Level")) },
            text = {
                Column {
                    Text(c.name, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    ConnectorRules.LEVELS.filter { it in c.levelChoices }.forEach { l ->
                        Row(Modifier.fillMaxWidth().clickable { close(); setLevel(c, l) }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(tr(ConnectorRules.levelText(l)), Modifier.weight(1f), color = p.ink, fontWeight = if (l == c.levelNow) FontWeight.SemiBold else FontWeight.Normal)
                            if (l == c.levelNow) Icon(Icons.Filled.Check, tr("Current"), Modifier.size(IconSize.inline), tint = p.ink)
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = close) { Text(tr("Cancel")) } },
        )
    }

    replacing?.let { (s, add) ->
        var value by remember(s.id) { mutableStateOf("") }
        val close = { replacing = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(if (add) tr("Add key") else tr("Replace key")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(s.label, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    OutlinedTextField(
                        value, { value = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("New value")) },
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                    )
                    Text(tr("Paste the new key from the service. It is stored on the server and checked; it never shows again. Agents use it from their next step."),
                        style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            },
            confirmButton = {
                TextButton(enabled = value.isNotEmpty(), onClick = {
                    val v = value
                    close()
                    busy = s.id
                    scope.launch {
                        runCatching { api.replaceSecret(s.service, s.name, v) }
                            .onSuccess { (r, pg) -> page = pg; onBroken(pg.broken.size); note = Note(r?.ok != false, ConnectorRules.replacedNote(s, r?.ok, r?.detail)) }
                            .onFailure { note = Note(false, "${s.label}: ${it.message}") }
                        busy = null
                    }
                }) { Text(tr("Save")) }
            },
            dismissButton = { TextButton(onClick = close) { Text(tr("Cancel")) } },
        )
    }
}

@Composable
private fun ConnectorRow(c: LoginConnector, page: LoginsPage, busy: Boolean, offline: Boolean, ago: (String) -> String, run: (Action) -> Unit) {
    val p = LocalPalette.current
    val bad = ConnectorRules.isBad(c, page)
    val base = ConnectorRules.rowActions(c, page)
    val actions = base.copy(menu = base.menu + ConnectorRules.moreActions(c))
    Row(verticalAlignment = Alignment.CenterVertically) {
        StatusDot(if (bad) DotTone.bad else DotTone.ok)
        Column(Modifier.weight(1f)) {
            Text(c.name, color = p.ink, fontWeight = FontWeight.Medium)
            Text(ConnectorRules.sub(c, page, ago), style = MaterialTheme.typography.bodySmall, color = if (bad) p.danger else p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (busy) BusyMark()
        else {
            actions.primary?.let { a ->
                TextButton(onClick = { run(a) }, enabled = !offline) { Text(a.label, fontWeight = FontWeight.SemiBold, color = if (bad) p.ink else p.inkMuted) }
            }
            if (actions.menu.isNotEmpty()) {
                var open by remember { mutableStateOf(false) }
                Box {
                    IconButton(onClick = { open = true }, enabled = !offline) { Icon(Icons.Filled.MoreVert, tr("More for {name}", "name" to c.name), tint = p.inkMuted) }
                    DropdownMenu(open, { open = false }) {
                        actions.menu.forEach { a -> DropdownMenuItem(text = { Text(a.label) }, onClick = { open = false; run(a) }) }
                    }
                }
            }
        }
    }
}

/** A Microsoft account's sign-in: the code from the server (a copy line) and Microsoft's page, until it ends. */
@Composable
private fun CodeSignInPanel(name: String, s: dev.taskdesk.mobile.api.CodeSignIn?) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var copied by remember(s?.code) { mutableStateOf(false) }
    val url = s?.url.orEmpty()
    Column {
        Head(name)
        Panel {
            val code = s?.code
            if (code == null) ShimmerText(tr("Getting a code from Microsoft…"))
            else Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(tr("Enter this code at Microsoft:"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(code, Modifier.weight(1f), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = p.ink)
                    TextButton(onClick = { clip.setText(AnnotatedString(code)); copied = true }) { Text(if (copied) tr("Copied") else tr("Copy")) }
                }
                TextButton(onClick = { dev.taskdesk.mobile.setup.openUrl(ctx, url) }) { Text(tr("Open Microsoft"), fontWeight = FontWeight.SemiBold) }
                ShimmerText(tr("Waiting for Microsoft…"), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

/** GitHub's sign-in: the one-time code (copy) and GitHub's device page, until it ends (the phones' first start too). */
@Composable
internal fun GithubCodePanel(s: dev.taskdesk.mobile.api.GithubDevice?) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var copied by remember(s?.code) { mutableStateOf(false) }
    Column {
        Head("GitHub") // i18n-ignore: a name
        Panel {
            val code = s?.code
            if (code == null) ShimmerText(tr("Starting…"))
            else Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(tr("Type this code on GitHub:"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(code, Modifier.weight(1f), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = p.ink)
                    TextButton(onClick = { clip.setText(AnnotatedString(code)); copied = true }) { Text(if (copied) tr("Copied") else tr("Copy")) }
                }
                TextButton(onClick = { dev.taskdesk.mobile.setup.openUrl(ctx, s.url.ifEmpty { "https://github.com/login/device" }) }) { Text(tr("Open github.com/login/device"), fontWeight = FontWeight.SemiBold) }
                ShimmerText(tr("Waiting for GitHub…"), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
private fun SecretRow(s: LoginSecret, page: LoginsPage, busy: Boolean, offline: Boolean, ago: (String) -> String, onReplace: () -> Unit) {
    val p = LocalPalette.current
    val bad = page.broken.any { it.id == "secret:${s.id}" }
    val gateway = ConnectorRules.isGateway(s)
    Row(verticalAlignment = Alignment.CenterVertically) {
        StatusDot(if (bad) DotTone.bad else if (s.check?.ok == true) DotTone.ok else DotTone.muted)
        Column(Modifier.weight(1f)) {
            Text(s.label, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.ink)
            Text(if (gateway) tr("Taskdesk's own key to your connectors") else ConnectorRules.sub(s, ago),
                style = MaterialTheme.typography.bodySmall, color = if (bad) p.danger else p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (busy) BusyMark()
        else if (!gateway) TextButton(onClick = onReplace, enabled = !offline) { Text(tr("Replace key"), fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
    }
}

@Composable
private fun StatusDot(tone: DotTone) {
    Dot(tone)
    Spacer(Modifier.width(DOT_GAP))
}

@Composable
private fun BusyMark() = ShimmerMark(Modifier.padding(horizontal = 12.dp), size = 18.dp)

/**
 * A page in an in-app browser tab (a Custom Tab, through the browser's own protocol, no extra library): the sign-in
 * keeps the browser's cookies and passkeys, and its end (taskdesk://logins) brings the app back, which closes the tab.
 * A browser without Custom Tabs opens it as a normal page.
 */
internal fun openInAppTab(ctx: Context, url: String) {
    val i = Intent(Intent.ACTION_VIEW, Uri.parse(url))
    i.putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
    runCatching { ctx.startActivity(i) }
}
