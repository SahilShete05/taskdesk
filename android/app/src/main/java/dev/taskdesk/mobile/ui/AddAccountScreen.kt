package dev.taskdesk.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.AccountMenu
import dev.taskdesk.mobile.ProviderWizard
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.AddAccountFlow
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.CatalogEntry
import dev.taskdesk.mobile.api.ProviderCatalog
import dev.taskdesk.mobile.api.ProviderSignInState
import dev.taskdesk.mobile.api.ProviderStub
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val EMAIL = Regex("""^[^\s@]+@[^\s@]+\.[^\s@]{2,}$""")

/**
 * Settings › AI providers › Add: the add-provider wizard (web/ProviderWizard.tsx) for Claude, Codex, Antigravity,
 * OpenRouter, Ollama, LM Studio, Anthropic-compatible endpoints, and ACP agents.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddAccountScreen(api: Api, shared: Boolean, adds: Boolean = shared, onChanged: () -> Unit, onBack: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    var catalog by remember { mutableStateOf<ProviderCatalog?>(null) }
    var existing by remember { mutableStateOf<List<ProviderStub>>(emptyList()) }
    fun finish(message: String) {
        android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_SHORT).show()
        onChanged()
        onBack()
    }
    var step by remember { mutableStateOf(ProviderWizard.Step.PROVIDER) }
    var entry by remember { mutableStateOf<CatalogEntry?>(null) }
    var query by remember { mutableStateOf("") }
    var more by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var values by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var created by remember { mutableStateOf<ProviderUsage?>(null) }
    var prov by remember { mutableStateOf<ProviderUsage?>(null) }
    var busy by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var keyInput by remember { mutableStateOf("") }
    var copiedInstall by remember { mutableStateOf(false) }

    LaunchedEffect(adds) {
        if (!adds) return@LaunchedEffect
        runCatching { api.providerCatalog() }.onSuccess {
            catalog = it
            existing = it.existing
        }.onFailure {
            error = it.message
            catalog = ProviderCatalog(shared = shared)
        }
    }

    fun choose(e: CatalogEntry) {
        entry = e
        error = null
        note = null
        values = ProviderWizard.initialValues(e.kind)
        email = ""
        created = null
        prov = null
        keyInput = ""
        copiedInstall = false
        if (ProviderWizard.reuses(e, existing)) {
            val have = ProviderWizard.existingOf(e, existing).firstOrNull()
            step = ProviderWizard.Step.SIGNIN
            if (have != null) {
                scope.launch {
                    runCatching { api.providerStatus(have.id) }.onSuccess { prov = it }.onFailure { error = it.message }
                }
            }
        } else {
            step = ProviderWizard.nextStep(e, ProviderWizard.Step.PROVIDER) ?: ProviderWizard.Step.SIGNIN
        }
    }

    fun goForward() {
        val e = entry ?: return
        if (busy) return
        if (step == ProviderWizard.Step.IDENTITY && e.kind in listOf("antigravity", "codex") && email.isBlank()) { error = tr("Fill this in."); return }
        if (step == ProviderWizard.Step.CONFIG) {
            val problems = ProviderWizard.configProblems(e.kind, values)
            if (problems.isNotEmpty()) { error = problems.first(); return }
        }
        val next = ProviderWizard.nextStep(e, step) ?: return
        if (next != ProviderWizard.Step.SIGNIN) {
            error = null
            step = next
            return
        }
        if (e.kind == "claude") {
            step = ProviderWizard.Step.SIGNIN
            return
        }
        busy = true
        error = null
        val body = ProviderWizard.addBody(e, email, values)
        scope.launch {
            runCatching { api.addProvider(body) }.onSuccess { added ->
                created = added
                prov = added
                if (existing.none { it.id == added.id }) existing = existing + ProviderStub(added.id, added.kind, added.name, added.agent)
                onChanged()
                step = ProviderWizard.Step.SIGNIN
            }.onFailure { error = it.message }
            busy = false
        }
    }

    fun goBack() {
        if (busy) return
        val e = entry
        if (step == ProviderWizard.Step.PROVIDER || e == null) { onBack(); return }
        error = null
        val c = created
        if (step == ProviderWizard.Step.SIGNIN && c != null && prov?.ready != true && catalog?.canEdit == true) {
            busy = true
            scope.launch {
                runCatching { api.removeProvider(c.id) }
                existing = existing.filter { it.id != c.id }
                created = null
                prov = null
                onChanged()
                busy = false
                step = ProviderWizard.prevStep(e, ProviderWizard.Step.SIGNIN) ?: ProviderWizard.Step.PROVIDER
            }
            return
        }
        if (step == ProviderWizard.Step.SIGNIN && ProviderWizard.reuses(e, existing)) {
            step = ProviderWizard.Step.PROVIDER
            return
        }
        step = ProviderWizard.prevStep(e, step) ?: ProviderWizard.Step.PROVIDER
    }

    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr("Add provider"), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = { goBack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
            error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
            if (!adds) {
                Text(
                    tr("Here accounts and keys are added on the computer (⇧A in the desktop app). Update Taskdesk there to add them from the phone too."),
                    style = MaterialTheme.typography.bodyMedium, color = p.inkMuted,
                )
                return@Column
            }
            val cat = catalog
            if (cat == null) {
                SkeletonRows(3)
                return@Column
            }
            when (step) {
                ProviderWizard.Step.PROVIDER -> {
                    SearchField(query, { query = it }, tr("Search providers and agents"))
                    val shown = ProviderWizard.visibleEntries(cat.entries, more, query)
                    shown.forEachIndexed { i, e ->
                        if (i > 0) HorizontalDivider(color = p.line)
                        Column(Modifier.fillMaxWidth().clickable { choose(e) }.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(highlighted(tr(e.label), query, searchHitColor()), color = p.ink, fontWeight = FontWeight.SemiBold)
                                if (ProviderWizard.reuses(e, existing)) Text(tr("Added"), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
                                if (e.installed == false) Text(tr("Not installed"), style = MaterialTheme.typography.labelSmall, color = p.danger)
                            }
                            if (e.hint.isNotBlank()) Text(e.hint, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        }
                    }
                    if (shown.isEmpty() && query.isNotBlank()) SearchEmpty(query, tr("providers or agents"), { query = "" })
                    val moreN = ProviderWizard.moreCount(cat.entries)
                    if (query.isBlank() && moreN > 0) {
                        OutlinedButton(onClick = { more = !more }) {
                            Text(if (more) tr("Show fewer") else tr("Show more ({n})", "n" to moreN.toString()))
                        }
                    }
                }
                ProviderWizard.Step.IDENTITY -> {
                    val e = entry ?: return@Column
                    Text(tr(e.label), style = MaterialTheme.typography.titleMedium, color = p.ink, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(email, { email = it }, Modifier.fillMaxWidth(), singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), label = { Text(tr("Account email")) })
                    val count = ProviderWizard.existingOf(e, existing).size
                    Text(
                        if (e.multi && count > 0) {
                            if (e.account == true) tr("You have {n} of these already; this one is another account. Sign in with a different login next: when one account hits its limit, chats go on with the other.", "n" to count.toString())
                            else tr("You have {n} of these already; this one is added next to it.", "n" to count.toString())
                        } else "",
                        style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
                    )
                    Button(onClick = { goForward() }, enabled = !busy) { Text(if (busy) tr("Adding…") else tr("Next##step")) }
                }
                ProviderWizard.Step.CONFIG -> {
                    val e = entry ?: return@Column
                    Text(tr(e.label), style = MaterialTheme.typography.titleMedium, color = p.ink, fontWeight = FontWeight.SemiBold)
                    for (f in ProviderWizard.fieldsOf(e.kind)) {
                        if (!ProviderWizard.fieldShown(f, values)) continue
                        if (f.type == ProviderWizard.FieldType.SELECT) {
                            Text(f.label, style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                for (opt in f.options) {
                                    val on = (values[f.id] ?: f.initial ?: "") == opt.value
                                    if (on) Button(onClick = { values = values + (f.id to opt.value) }) { Text(opt.label) }
                                    else OutlinedButton(onClick = { values = values + (f.id to opt.value) }) { Text(opt.label) }
                                }
                            }
                        } else {
                            val cur = values[f.id] ?: ""
                            OutlinedTextField(
                                value = cur,
                                onValueChange = { v -> values = values + (f.id to if (f.type == ProviderWizard.FieldType.KEY_NAME) v.uppercase() else v) },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                label = { Text(f.label) },
                                placeholder = if (f.placeholder.isNotEmpty()) ({ Text(f.placeholder) }) else null,
                                keyboardOptions = KeyboardOptions(keyboardType = if (f.type == ProviderWizard.FieldType.URL) KeyboardType.Uri else KeyboardType.Text),
                            )
                        }
                        f.hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                    }
                    Button(onClick = { goForward() }, enabled = !busy) { Text(if (busy) tr("Adding…") else tr("Next##step")) }
                }
                ProviderWizard.Step.SIGNIN -> {
                    val e = entry ?: return@Column
                    val pr = prov
                    when {
                        e.kind == "claude" -> AddClaude(api, shared = shared) { email, full ->
                            note = if (full) tr("{email} added. Your chats now get your claude.ai connectors.", "email" to email)
                                else if (shared) tr("{email} added. Everyone's chats can use it.", "email" to email) else tr("{email} added. New chats use it now.", "email" to email)
                            error = null; finish(note.orEmpty())
                        }
                        pr == null -> Busy(tr("Checking…"))
                        ProviderWizard.followsSignIn(pr.kind) && pr.signIn != null -> ProviderSignInBox(api, pr) { updated ->
                            prov = updated
                            finish(tr("{name} connected.", "name" to (updated.email ?: updated.name)))
                        }
                        pr.key != null && pr.keyless != true -> {
                            Text(pr.name, color = p.ink, fontWeight = FontWeight.SemiBold)
                            if (pr.status.isNotBlank()) Text(pr.status, style = MaterialTheme.typography.bodySmall, color = if (pr.ready) p.inkMuted else p.danger)
                            OutlinedTextField(
                                keyInput, { keyInput = it }, Modifier.fillMaxWidth(), singleLine = true,
                                label = { Text(tr("Your {name} key", "name" to pr.name)) },
                                visualTransformation = PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                            )
                            Button(onClick = {
                                busy = true; error = null
                                scope.launch {
                                    runCatching { api.setProviderKey(pr.id, keyInput.trim()) }.onSuccess { st ->
                                        prov = st; keyInput = ""
                                        if (st.ready) finish(tr("{name}: key saved.", "name" to st.name)) else error = "${st.name}: ${st.status}"
                                    }.onFailure { error = it.message }
                                    busy = false
                                }
                            }, enabled = !busy && keyInput.isNotBlank()) { Text(if (busy) tr("Saving…") else tr("Save key")) }
                        }
                        else -> {
                            Text(pr.name, color = p.ink, fontWeight = FontWeight.SemiBold)
                            if (pr.status.isNotBlank()) Text(pr.status, style = MaterialTheme.typography.bodySmall, color = if (pr.ready) p.inkMuted else p.danger)
                            val cmd = e.install
                            if (e.installed == false && !cmd.isNullOrBlank()) {
                                Text(tr("Run this command on the server to install it:"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                                Text(cmd, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = p.ink)
                                OutlinedButton(onClick = { clip.setText(AnnotatedString(cmd)); copiedInstall = true }) {
                                    Text(if (copiedInstall) tr("Copied") else tr("Copy command"))
                                }
                            }
                            Button(onClick = { onChanged(); onBack() }) { Text(tr("Done")) }
                        }
                    }
                }
            }
        }
    }
}

/** Terminal-less sign-in for Codex (one-time code) and Antigravity (Google page + pasted code). */
@Composable
internal fun ProviderSignInBox(api: Api, provider: ProviderUsage, onCancel: (() -> Unit)? = null, onDone: (ProviderUsage) -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val uri = LocalUriHandler.current
    val clip = LocalClipboardManager.current
    var terminalId by remember(provider.id) { mutableStateOf<String?>(null) }
    var state by remember(provider.id) { mutableStateOf<ProviderSignInState?>(null) }
    var codeInput by remember(provider.id) { mutableStateOf("") }
    var busy by remember(provider.id) { mutableStateOf(false) }
    var sendingCode by remember(provider.id) { mutableStateOf(false) }
    var copiedCode by remember(provider.id) { mutableStateOf(false) }
    var error by remember(provider.id) { mutableStateOf<String?>(null) }

    fun start() {
        if (busy) return
        busy = true; error = null; state = null; copiedCode = false
        scope.launch {
            runCatching { api.providerLogin(provider.id) }.onSuccess { terminalId = it }.onFailure { error = it.message }
            busy = false
        }
    }

    LaunchedEffect(provider.id) { start() }
    LaunchedEffect(terminalId) {
        val tid = terminalId ?: return@LaunchedEffect
        while (true) {
            delay(1000)
            val s = try {
                api.providerLoginStatus(provider.id, tid)
            } catch (e: Exception) {
                error = e.message
                break
            }
            state = s
            if (s.done) {
                if (s.ok) {
                    val updated = try { api.providerStatus(provider.id) } catch (e: Exception) { error = e.message; state = null; terminalId = null; break }
                    if (!updated.ready || updated.sharedFrom != null) {
                        error = if (updated.sharedFrom == null) updated.status else tr("The sign-in did not finish.")
                        state = null
                        terminalId = null
                        break
                    }
                    onDone(updated)
                }
                break
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            provider.signIn?.let { tr("{name}: sign in with {with}", "name" to provider.name, "with" to it) } ?: tr("{name}: sign in", "name" to provider.name),
            color = p.ink, fontWeight = FontWeight.SemiBold,
        )
        val s = state
        when {
            busy || (terminalId != null && (s == null || (s.url == null && !s.done))) -> Busy(tr("Getting the sign-in link…"))
            s != null && s.done && s.ok -> Busy(tr("Checking…"))
            s != null && s.verify -> {
                s.url?.let { u -> Button(onClick = { runCatching { uri.openUri(u) } }) { Text(tr("Open sign-in page")) } }
                Text(tr("Verify your Google account in your browser (Google may ask you to scan a QR code with your phone), then check again."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { start() }) { Text(tr("Check again")) }
                    onCancel?.let { OutlinedButton(onClick = it) { Text(tr("Cancel")) } }
                }
            }
            s != null && s.done -> {
                Text(s.error?.takeIf { it.isNotBlank() } ?: tr("The sign-in did not finish."), style = MaterialTheme.typography.bodySmall, color = p.danger)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { start() }) { Text(tr("Try again")) }
                    onCancel?.let { OutlinedButton(onClick = it) { Text(tr("Cancel")) } }
                }
            }
            s != null -> {
                s.url?.let { u -> Button(onClick = { runCatching { uri.openUri(u) } }) { Text(tr("Open sign-in page")) } }
                if (!s.code.isNullOrEmpty()) {
                    Text(tr("Enter this one-time code on the page:"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(s.code, style = MaterialTheme.typography.titleMedium, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = p.ink)
                        OutlinedButton(onClick = { clip.setText(AnnotatedString(s.code)); copiedCode = true }) {
                            Text(if (copiedCode) tr("Copied") else tr("Copy"))
                        }
                    }
                }
                if (s.pasteCode) {
                    Text(tr("Paste the code from the sign-in page:"), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    OutlinedTextField(codeInput, { codeInput = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("Code from the sign-in page")) })
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(onClick = {
                            val tid = terminalId ?: return@Button
                            sendingCode = true; error = null
                            scope.launch {
                                runCatching { api.providerLoginCode(provider.id, tid, codeInput.trim()) }.onSuccess { codeInput = "" }.onFailure { error = it.message }
                                sendingCode = false
                            }
                        }, enabled = !sendingCode && codeInput.isNotBlank()) { Text(if (sendingCode) tr("Checking…") else tr("Finish")) }
                        onCancel?.let { OutlinedButton(onClick = it) { Text(tr("Cancel")) } }
                    }
                } else {
                    Busy(tr("Waiting for sign-in to finish…"))
                    onCancel?.let { OutlinedButton(onClick = it) { Text(tr("Cancel")) } }
                }
            }
            else -> {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { start() }) { Text(tr("Start sign-in")) }
                    onCancel?.let { OutlinedButton(onClick = it) { Text(tr("Cancel")) } }
                }
            }
        }
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
    }
}

/** The three steps of the web's AddAccount: email, Claude's sign-in page, the code. `again`: signs that account in again
 *  (starts at once); `upgrade`: a full sign-in that brings my claude.ai connectors to it (AccountMenu.upgradeBody).
 *  `shared`: a shared server, where the email form has "Bring my claude.ai connectors". `onDone` gets the email and
 *  whether it brought the connectors. */
@Composable
internal fun AddClaude(
    api: Api,
    shared: Boolean = false,
    again: AccountUsage? = null,
    upgrade: AccountUsage? = null,
    me: String? = null,
    onCancel: (() -> Unit)? = null,
    onDone: (String, Boolean) -> Unit,
) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val uri = LocalUriHandler.current
    var email by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var connectors by remember { mutableStateOf(upgrade != null) }
    var flow by remember { mutableStateOf<AddAccountFlow?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // Signing an account here in again or bringing the connectors to it: no email to type, the body says which one.
    val fixed: Map<String, Any?>? = again?.let { mapOf("account" to AccountMenu.idOf(it)) } ?: upgrade?.let { AccountMenu.upgradeBody(it, me) }
    fun start(body: Map<String, Any?>) {
        busy = true; error = null
        scope.launch {
            runCatching { api.addAccount(body) }.onSuccess { flow = it }.onFailure { error = it.message }
            busy = false
        }
    }
    LaunchedEffect(again?.id, upgrade?.id) { fixed?.let { start(it) } }
    // The flow runs on the server: ask for its state until it has the link, then until the code went through.
    val f = flow
    LaunchedEffect(f) {
        if (f == null) return@LaunchedEffect
        if (f.state == "done") {
            val added = (upgrade?.email ?: again?.email ?: email).trim().lowercase()
            val full = connectors
            flow = null; email = ""; code = ""; connectors = false
            onDone(added, full)
            return@LaunchedEffect
        }
        if (f.state == "starting" || f.state == "code-sent" || (f.state == "url" && f.url == null)) {
            delay(800)
            runCatching { api.addAccountStatus(f.id) }.onSuccess { flow = it }.onFailure { error = it.message }
        }
    }
    // Leaving halfway ends the server's sign-in too (as the web's Cancel).
    DisposableEffect(Unit) { onDispose { flow?.takeIf { it.running }?.let { r -> scope.launch { runCatching { api.addAccountCancel(r.id) } } } } }
    fun cancel() {
        flow?.takeIf { it.running }?.let { r -> scope.launch { runCatching { api.addAccountCancel(r.id) } } }
        flow = null; code = ""
        onCancel?.invoke()
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val head = when {
            again != null -> tr("Sign {name} in again", "name" to again.title)
            upgrade != null -> tr("Bring claude.ai connectors to {name}", "name" to upgrade.title)
            else -> tr("Add a Claude account")
        }
        Text(head, color = p.ink, fontWeight = FontWeight.SemiBold)
        when {
            fixed != null && (f == null || f.state == "cancelled") -> if (busy) Busy(tr("Getting the sign-in link from Claude…")) else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (error != null) OutlinedButton(onClick = { start(fixed) }) { Text(tr("Try again")) }
                OutlinedButton(onClick = { cancel() }) { Text(tr("Cancel")) }
            }
            f == null || f.state == "cancelled" -> {
                OutlinedTextField(email, { email = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("Email of the Claude account")) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                // A full login of the person's own account: their tasks then get their claude.ai connectors (a shared server).
                if (shared) Row(Modifier.fillMaxWidth().clickable { connectors = !connectors }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(connectors, { connectors = it })
                    Text(tr("Bring my claude.ai connectors"), color = p.ink, style = MaterialTheme.typography.bodyMedium)
                }
                Button(onClick = {
                    val value = email.trim()
                    start(if (connectors) mapOf("email" to value, "connectors" to true) else mapOf("email" to value))
                }, enabled = !busy && EMAIL.matches(email.trim())) { Text(if (busy) tr("Starting…") else tr("Next##step")) }
                onCancel?.let { OutlinedButton(onClick = { cancel() }) { Text(tr("Cancel")) } }
            }
            f.state == "starting" || (f.state == "url" && f.url == null) -> Busy(tr("Getting the sign-in link from Claude…"))
            f.state == "url" -> {
                NumberedStep(1, tr("Open Claude's sign-in page and allow access with the account you want to add."), style = MaterialTheme.typography.bodyMedium)
                Button(onClick = { f.url?.let { runCatching { uri.openUri(it) } } }) { Text(tr("Open sign-in page")) }
                NumberedStep(2, tr("Paste the code it shows:"), style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(code, { code = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("Code from the sign-in page")) })
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = {
                        busy = true; error = null
                        scope.launch {
                            runCatching { api.addAccountCode(f.id, code.trim()) }.onSuccess { flow = it; code = "" }.onFailure { error = it.message }
                            busy = false
                        }
                    }, enabled = !busy && code.isNotBlank()) { Text(if (busy) tr("Checking…") else tr("Finish")) }
                    OutlinedButton(onClick = { cancel() }) { Text(tr("Cancel")) }
                }
            }
            f.state == "code-sent" -> Busy(tr("Checking the code…"))
            f.state == "failed" -> {
                Text(f.message?.takeIf { it.isNotBlank() } ?: tr("The sign-in did not finish."), color = p.danger, style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { flow = null; code = ""; fixed?.let { start(it) } }) { Text(tr("Try again")) }
                    onCancel?.let { OutlinedButton(onClick = { cancel() }) { Text(tr("Cancel")) } }
                }
            }
        }
        error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable
private fun Busy(text: String) {
    ShimmerText(text, style = MaterialTheme.typography.bodySmall)
}

/** A provider that takes a key: its state and a field for the person's own key. */
@Composable
private fun KeyRow(api: Api, pr: ProviderUsage, shared: Boolean, onSaved: (ProviderUsage) -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var value by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(pr.name.ifBlank { pr.id }, color = p.ink, fontWeight = FontWeight.SemiBold)
                Text(if (pr.ready) tr("Key set") else pr.status.ifBlank { tr("No key yet") }, style = MaterialTheme.typography.labelSmall, color = if (pr.ready) p.inkFaint else p.danger)
            }
            if (!open) OutlinedButton(onClick = { open = true }) { Text(if (pr.ready) tr("Replace key") else tr("Add key")) }
        }
        if (open) {
            OutlinedTextField(value, { value = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("Paste the {name} key", "name" to pr.name)) },
                visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(onClick = {
                    busy = true; error = null
                    scope.launch {
                        runCatching { api.setProviderKey(pr.id, value.trim()) }.onSuccess { value = ""; open = false; onSaved(it) }.onFailure { error = it.message }
                        busy = false
                    }
                }, enabled = !busy && value.isNotBlank()) { Text(if (busy) tr("Checking…") else tr("Save")) }
                OutlinedButton(onClick = { open = false; value = "" }) { Text(tr("Cancel")) }
            }
            Text(if (shared) tr("Your own key, kept on the server for your chats only and never shown again.") else tr("Kept on the computer for your chats and never shown again."), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
        }
        error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
    }
}
