package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.secure.LoginsKey
import dev.taskdesk.mobile.secure.Signed
import dev.taskdesk.mobile.vault.Approve
import dev.taskdesk.mobile.vault.ComputerCheck
import dev.taskdesk.mobile.vault.LoginGrant
import dev.taskdesk.mobile.vault.LoginVaultInfo
import dev.taskdesk.mobile.vault.LoginsPage
import dev.taskdesk.mobile.vault.MacGrant
import dev.taskdesk.mobile.vault.MacPage
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.vault.OAuth
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.Pending
import dev.taskdesk.mobile.vault.SmsCode
import dev.taskdesk.mobile.vault.SmsConsent
import dev.taskdesk.mobile.vault.SmsRequest
import dev.taskdesk.mobile.vault.VaultAccount
import dev.taskdesk.mobile.vault.VaultCall
import dev.taskdesk.mobile.vault.VaultGrant
import dev.taskdesk.mobile.vault.VaultMac
import dev.taskdesk.mobile.vault.VaultModel
import dev.taskdesk.mobile.vault.VaultPage
import dev.taskdesk.mobile.vault.VaultProvider
import kotlinx.coroutines.delay
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private fun clock(ms: Double) = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(ms.toLong()))
private fun left(until: Double?, now: Long): String? {
    until ?: return null
    val s = ((until - now) / 1000).toLong().coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

@Composable
internal fun Head(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp))
}

@Composable
internal fun Foot(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
}

@Composable
internal fun Panel(content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
}

@Composable
internal fun NoteRow(n: Note?) {
    n ?: return
    val p = LocalPalette.current
    Text(n.text, color = if (n.ok) p.live else p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
}

@Composable
internal fun Ticker(): Long {
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    return now
}

@Composable
private fun ApproveRow(busy: Boolean, enabled: Boolean = true, label: String = tr("Approve"), onApprove: () -> Unit, onDeny: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Button(onClick = onApprove, enabled = enabled && !busy, modifier = Modifier.weight(1f)) {
            Text(label, modifier = Modifier.busy(busy))
        }
        OutlinedButton(onClick = onDeny, enabled = !busy) { Text(tr("Deny"), color = LocalPalette.current.danger) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Page(title: String, onBack: () -> Unit, state: LazyListState = rememberLazyListState(), onRefresh: (suspend () -> Unit)? = null, content: LazyListScope.() -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(title, fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        val list = @Composable { mod: Modifier -> LazyColumn(mod.fillMaxSize(), state = state, contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 32.dp), content = content) }
        // `onRefresh`: pull down to load the page again (the iPhone's .refreshable).
        if (onRefresh == null) list(Modifier.padding(pad))
        else androidx.compose.material3.pulltorefresh.PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; try { onRefresh() } finally { refreshing = false } } },
            modifier = Modifier.padding(pad).fillMaxSize(),
        ) { list(Modifier) }
    }
}

/**
 * Settings › Passwords and keys (ios VaultView): SMS codes, website logins and Taskdesk's own vaults. Every Approve asks
 * for the phone's fingerprint, face or screen lock first. Connectors that ask you are on Settings › Connectors
 * (asksYouSection below).
 */
@Composable
fun ProtectedScreen(vm: VaultModel, isServer: Boolean = false, offline: Boolean = false, onBack: () -> Unit) {
    val page by vm.page.collectAsState()
    val note by vm.note.collectAsState()
    val error by vm.error.collectAsState()
    val busy by vm.busy.collectAsState()
    val now = Ticker()
    var vault by remember { mutableStateOf<String?>(null) }
    val passwords by Passwords.list.collectAsState()
    val p = LocalPalette.current
    var web by remember { mutableStateOf<PwWeb?>(null) }
    var webRev by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) { vm.loadPasswords() }
    LaunchedEffect(webRev) { web = loadPwWeb(vm) }
    val reloadWeb = { webRev++; vm.loadPasswords() }
    vault?.let { s ->
        androidx.activity.compose.BackHandler { vault = null }
        PasswordVaultScreen(vm, s) { vault = null }
        return
    }
    // Keys is a page inside Passwords and keys on every app (web/settings.cases.json `parent`): its row is under the
    // switch, and Back from it comes back here.
    var keys by remember { mutableStateOf(false) }
    var keysNeed by remember { mutableStateOf(0) }
    LaunchedEffect(keys) {
        if (!keys) keysNeed = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(vm.raw("/api/secrets/needs")).jsonObject["secrets"]?.jsonPrimitive?.intOrNull }.getOrNull() ?: 0
    }
    if (keys) {
        androidx.activity.compose.BackHandler { keys = false }
        SecretsPage({ path, method, body -> vm.raw(path, method, body) }, offline) { keys = false }
        return
    }
    Page(tr(dev.taskdesk.mobile.SettingsTree.section("passwords").key), onBack) {
        item { NoteRow(note) }
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        val pg = page
        // The spec's blocks (web/settings.cases.json "passwords"): the Passwords module's switch (a server's) and the row
        // to Keys (before the rest has loaded), Your vaults
        // (New vault, Import), Your devices (with Website logins on your computer), Copy a connected vault in, Connected
        // password managers, Connect a password manager; then the phone's own: website login and SMS code requests, Fill in other apps.
        if (isServer && pg != null) {
            item { Spacer8() }
            item { FeatureSwitch({ path, method, body -> vm.raw(path, method, body) }, "passwords", offline) { reloadWeb() } }
        }
        item {
            SettingsRow(
                tr(dev.taskdesk.mobile.SettingsTree.rowKey(dev.taskdesk.mobile.SettingsTree.Passwords.KEYS)),
                value = if (keysNeed > 0) tr("{n} need you", "n" to keysNeed) else tr("Keys for programs and connectors"),
            ) { keys = true }
        }
        if (pg == null) { if (error == null) item { SkeletonRows(4, leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.CHEVRON) }; return@Page }
        passwordsSection(passwords) { vault = it }
        val w = web?.takeIf { it.available }
        if (w != null) item { VaultActions(vm, w) { reloadWeb() } }
        devicesBlock(w, vm, { reloadWeb() }, website = pg.mac?.let { { WebsiteLoginsRow(vm) } })
        if (w != null) copyBlock(vm, w) { reloadWeb() }
        pg.logins?.let { l -> managersSection(vm, l, busy) }
        pg.logins?.let { l -> loginRequestsSection(vm, l, busy, now) }
        smsSection(vm, pg.sms, busy)
        if (passwords?.available == true) {
            item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.FILL_OTHER_APPS)) }
            item { FillServiceRow() }
        }
    }
}

/**
 * Connectors at the level "Asks you" (Settings › Connectors, docs: connectors-asks-you): their open requests,
 * the accesses running now, the connectors themselves and the earlier accesses. `onRemove`: a phone-held account
 * (until 2027-06-30) is removed after AsksYouRemoveDialog.
 */
internal fun LazyListScope.asksYouSection(vm: VaultModel, pg: VaultPage, busy: String?, now: Long, onEarlier: () -> Unit, onRemove: (VaultAccount) -> Unit) {
    val open = pg.grants.filter { it.state == "pending" }
    if (open.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Connectors.ASKS_ACCESS)) }
        open.forEach { g -> item(key = "cg-" + g.id) { ConnectorRequest(vm, g, pg.name(g.account), busy) } }
    }
    val active = pg.grants.filter { it.state == "active" }
    if (active.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Connectors.ACCESS_NOW)) }
        active.forEach { g ->
            item(key = "ca-" + g.id) {
                val p = LocalPalette.current
                Panel {
                    Row { Text(pg.name(g.account), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); if (g.mode == "write") Text(tr("WRITE"), color = p.danger, style = MaterialTheme.typography.labelSmall); Spacer(Modifier.size(8.dp)); left(g.until, now)?.let { Text(it, color = p.inkFaint) } }
                    Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    Calls(g.calls)
                    OutlinedButton(onClick = { vm.end("/api/vault/grants/${g.id}") }) { Text(tr("End now"), color = p.danger) }
                }
            }
        }
    }
    item { Head(tr(dev.taskdesk.mobile.SettingsTree.Connectors.ASK_CONNECTORS)) }
    if (pg.accounts.isEmpty()) item { Text(tr("None yet"), color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 16.dp)) }
    pg.accounts.forEach { a ->
        item(key = "acc-" + a.id) {
            val p = LocalPalette.current
            val has = a.isServerConnector || (vm.hasSignIn(a) && a.connector != null)
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(a.connector ?: a.email, color = if (has) p.ink else p.danger)
                    Text(when {
                        a.isServerConnector -> tr("Key or sign-in on the server · asks you here")
                        // Its sign-in on this phone works until 2027-06-30 (server/vault.ts PHONE_ACCOUNTS_UNTIL).
                        // One without a connector (from before connector names) has no row in Connectors to move it from.
                        a.connector == null -> a.email
                        else -> tr("{email} · sign in again on the server: Settings › Connectors", "email" to a.email)
                    }, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                if (!a.isServerConnector) TextButton(onClick = { onRemove(a) }) { Text(tr("Remove"), color = p.danger) }
            }
        }
    }
    item { Foot(tr("Every chat needs your approval here first (fingerprint or face). Set a connector to “Asks you” in Taskdesk on your computer; its sign-in stays on the server.")) }
    // Earlier accesses on a page of their own (EarlierAccessScreen; iPhone: VaultView's row): the list grew long here.
    val past = pastGrants(pg)
    if (past.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Connectors.EARLIER)) }
        item(key = "earlier") {
            val p = LocalPalette.current
            Row(Modifier.fillMaxWidth().clickable(onClick = onEarlier).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(tr(dev.taskdesk.mobile.SettingsTree.Connectors.EARLIER_ACCESSES), color = p.ink, modifier = Modifier.weight(1f))
                Count(past.size, modifier = Modifier.padding(end = 4.dp))
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint)
            }
        }
    }
}

/** Accesses that ended, were denied or not answered, newest first (the server's order). */
internal fun pastGrants(pg: VaultPage) = pg.grants.filter { it.state != "pending" && it.state != "active" }

/** Settings › Connectors › Earlier accesses: each one with its state; a tap shows its calls. */
@Composable
internal fun EarlierAccessScreen(pg: VaultPage, onBack: () -> Unit) {
    val open = remember { mutableStateMapOf<String, Boolean>() }
    Page(tr("Earlier accesses"), onBack) {
        pastGrants(pg).forEach { g ->
            item(key = "cp-" + g.id) {
                val p = LocalPalette.current
                val shown = open[g.id] == true
                Column(Modifier.fillMaxWidth().clickable { open[g.id] = !shown }.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("${pg.name(g.account)} · ${when (g.state) { "denied" -> tr("denied"); "expired" -> tr("not answered"); else -> if (g.calls.isEmpty()) tr("ended, nothing used") else tr("ended · {n} calls", "n" to g.calls.size) }}") // i18n-ignore: its parts go through tr()
                            Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = if (shown) Int.MAX_VALUE else 2)
                        }
                        Icon(if (shown) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight, if (shown) tr("Fold") else tr("Unfold"), tint = p.inkFaint)
                    }
                    if (shown) Column(Modifier.padding(top = 6.dp)) { Calls(g.calls) }
                }
            }
        }
    }
}

/** Asks before a phone-held account is removed (asksYouSection's Remove). */
@Composable
internal fun AsksYouRemoveDialog(vm: VaultModel, a: VaultAccount, onDone: () -> Unit) {
    val p = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text(tr("Remove {name}?", "name" to a.email)) },
        text = { Text(tr("The sign-in is deleted from this phone and agents can no longer ask for it. To revoke it at the provider too, remove Taskdesk in the account's app permissions.")) },
        confirmButton = { TextButton(onClick = { onDone(); vm.removeAccount(a) }) { Text(tr("Remove"), color = p.danger) } },
        dismissButton = { TextButton(onClick = onDone) { Text(tr("Cancel")) } },
    )
}


@Composable
private fun ConnectorRequest(vm: VaultModel, g: VaultGrant, name: String, busy: String?) {
    val p = LocalPalette.current
    Panel {
        Row { Text(name, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); Text(if (g.mode == "write") tr("READ AND WRITE") else tr("read only"), color = if (g.mode == "write") p.danger else p.inkFaint, style = MaterialTheme.typography.labelSmall) }
        Text(g.reason)
        Text(tr("{task} · {n} min", "task" to g.taskTitle, "n" to g.minutes), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        val item = vm.pending().firstOrNull { it.id == "c:" + g.id }
        ApproveRow(busy == "c:" + g.id, onApprove = { item?.let(vm::approve) }, onDeny = { item?.let(vm::deny) })
    }
}

@Composable
private fun Calls(calls: List<VaultCall>) {
    val p = LocalPalette.current
    if (calls.isEmpty()) { Text(tr("No calls yet"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint); return }
    calls.takeLast(30).reversed().forEach { c ->
        Row {
            Text(clock(c.at), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(end = 8.dp))
            Text(c.name, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, modifier = Modifier.weight(1f), maxLines = 2)
            Text(when (c.state) { "ok" -> tr("ok"); "error" -> tr("error"); else -> c.state }, style = MaterialTheme.typography.labelSmall, color = if (c.state == "ok") p.inkFaint else p.danger)
        }
    }
}


private fun LazyListScope.smsSection(vm: VaultModel, requests: List<SmsRequest>, busy: String?) {
    val open = requests.filter { it.state == "pending" }
    if (open.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.ASKS_SMS)) }
        open.forEach { r -> item(key = "sms-" + r.id) { SmsRow(vm, r, busy) } }
        item { Foot(tr("The code goes to Taskdesk only for this request, once, and is typed into the agent's tab; the agent never sees it.")) }
    }
    val past = requests.filter { it.state != "pending" }.take(5)
    if (past.isNotEmpty() || open.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.SMS_CODES)) }
        past.forEach { r ->
            item(key = "smsp-" + r.id) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                    Text("${r.site}: ${when (r.state) { "approved" -> r.sender?.let { tr("sent (SMS from {sender}), waits to be typed", "sender" to it) } ?: tr("sent, waits to be typed"); "used" -> tr("sent and typed"); "denied" -> tr("denied"); else -> tr("ran out") }}") // i18n-ignore: its parts go through tr()
                    Text("${r.taskTitle} · ${clock(r.createdAt)}", style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint)
                }
            }
        }
        item { Foot(tr("Agents can ask for a code that comes by SMS (smsTAN, bank TAN, sign-in code). While a request is open here, Android asks you once whether Taskdesk may read the next SMS; then the code is filled in for you. You can always type it.")) }
    }
}

@Composable
private fun SmsRow(vm: VaultModel, r: SmsRequest, busy: String?) {
    val kept by SmsConsent.kept.collectAsState()
    var code by remember(r.id) { mutableStateOf("") }
    var auto by remember(r.id) { mutableStateOf(false) }
    LaunchedEffect(kept) {
        if (code.isEmpty()) SmsConsent.newest(SmsConsent.seen(r.id))?.let { code = it.code; auto = true }
    }
    val p = LocalPalette.current
    remember(r.id) { SmsConsent.seen(r.id) }
    Panel {
        Text(tr("Code for {site}", "site" to r.site), fontWeight = FontWeight.SemiBold)
        Text(r.reason)
        Text("${r.taskTitle}${r.from?.let { " · " + tr("SMS from {sender}", "sender" to it) } ?: ""}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) // i18n-ignore: its parts go through tr()
        OutlinedTextField(code, { code = it; auto = false }, singleLine = true, label = { Text(tr("Code from the SMS")) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
        if (auto) SmsConsent.newest(SmsConsent.seen(r.id))?.snippet?.let { Text(tr("From the SMS: “{text}”", "text" to it), style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
        val item = Pending.Sms(r)
        ApproveRow(busy == item.id, enabled = SmsCode.clean(code).length >= 3, label = tr("Send"), onApprove = { vm.approve(item, code, typed = !auto) }, onDeny = { vm.deny(item) })
    }
}

/** Connected password managers (the vaults from 1Password, Bitwarden or KeePassXC) and Connect a password manager. */
private fun LazyListScope.managersSection(vm: VaultModel, page: LoginsPage, busy: String?) {
    item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.CONNECTED_MANAGERS)) }
    item { ConnectedManagers(vm, page, busy) }
    item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.CONNECT_MANAGER)) }
    item { LoginsSetup(vm, page, busy) }
}

/** The phone's own: website logins that ask for this phone's approval, and the ones running now. */
private fun LazyListScope.loginRequestsSection(vm: VaultModel, page: LoginsPage, busy: String?, now: Long) {
    val open = page.grants.filter { it.state == "pending" }
    if (open.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.ASKS_LOGIN)) }
        open.forEach { g -> item(key = "lg-" + g.id) { LoginRequest(vm, g, page, busy) } }
    }
    val active = page.grants.filter { it.state == "active" }
    if (active.isNotEmpty()) {
        item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.LOGINS_NOW)) }
        active.forEach { g ->
            item(key = "la-" + g.id) {
                val p = LocalPalette.current
                Panel {
                    Row { Text(g.sites.joinToString(", "), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); left(g.until, now)?.let { Text(it, color = p.inkFaint) } }
                    Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    if (g.fills.isEmpty()) Text(tr("Not filled yet"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    g.fills.takeLast(20).reversed().forEach { f -> Text("${clock(f.at)}  ${if (f.kind == "otp") tr("Code") else tr("Login")} ${f.item} · ${f.site} · ${f.status}", style = MaterialTheme.typography.labelSmall, color = if (f.status == "ok") p.inkFaint else p.danger) } // i18n-ignore: its parts go through tr()
                    OutlinedButton(onClick = { vm.end("/api/vault/logins/${g.id}") }) { Text(tr("End now"), color = p.danger) }
                }
            }
        }
    }
}

@Composable
private fun LoginRequest(vm: VaultModel, g: LoginGrant, page: LoginsPage, busy: String?) {
    val p = LocalPalette.current
    val s = g.shown
    val lines = s?.let { if (it.kind == "logins-change") Approve.changeLines(it) else null }
    val cannot = Approve.loginCannotShow(g)
    Panel {
        if (s != null) {
            // Everything from the signed text: what the approval signs is what this shows.
            val sites = s.sites.orEmpty().joinToString(", ")
            Text(if (s.kind == "logins-change") tr("Change in 1Password") else s.card?.let { tr("Pay on {sites}", "sites" to sites) + (if (it.amount.isEmpty()) "" else " · ${it.amount}") } ?: sites, fontWeight = FontWeight.SemiBold)
            if (s.kind == "logins-change") lines.orEmpty().forEachIndexed { n, l -> Text(l, style = if (n == 0) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodySmall, color = if (n == 0) p.ink else p.inkMuted) }
            else s.items.orEmpty().forEach { i -> Text("${i.label} · ${i.itemHost ?: i.host} · ${s.vaultName(i.vault)}", style = MaterialTheme.typography.bodySmall) }
            Text(s.reason)
            Text(when {
                s.kind == "logins-change" -> tr("{task} · your computer makes this change", "task" to s.task)
                s.card != null -> if (s.card.submit) tr("{task} · one payment, Taskdesk presses pay", "task" to s.task) else tr("{task} · one payment", "task" to s.task)
                else -> tr("{task} · {n} h · only these logins", "task" to s.task, "n" to (s.minutes ?: 120) / 60)
            }, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        } else if (cannot) {
            Text(tr("Change in 1Password"), fontWeight = FontWeight.SemiBold)
            Text(tr("This change cannot be shown as it would be signed. Update Taskdesk on the server, then look again."), color = p.danger, style = MaterialTheme.typography.bodySmall)
        } else {
            Text(if (g.kind == "card") tr("Pay on {sites}", "sites" to g.sites.joinToString(", ")) + (g.amount?.let { " · $it" } ?: "") else g.sites.joinToString(", "), fontWeight = FontWeight.SemiBold)
            g.items.forEach { i -> Text("${if (i.id == null) tr("Any login for {host}", "host" to i.host) else i.title} · ${g.vaultNames?.get(i.vault) ?: i.vault}", style = MaterialTheme.typography.bodySmall) } // i18n-ignore: its parts go through tr()
            Text(g.reason)
            Text(if (g.kind == "card") (if (g.submit == true) tr("{task} · one payment, Taskdesk presses pay", "task" to g.taskTitle) else tr("{task} · one payment", "task" to g.taskTitle)) else tr("{task} · {n} h", "task" to g.taskTitle, "n" to g.minutes / 60), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (g.opens.isNotEmpty()) Text(tr("Opens the vault token of {vaults} for this fetch", "vaults" to g.opens.joinToString(", ")), style = MaterialTheme.typography.bodySmall, color = p.info)
        val item = Pending.Login(g, page)
        ApproveRow(busy == item.id, enabled = !cannot, onApprove = { vm.approve(item) }, onDeny = { vm.deny(item) })
    }
}

/** The connected vaults: each with how it fills and its logins, Remove (also while a computer is paired, as on the web), and reading the lists again. */
@Composable
private fun ConnectedManagers(vm: VaultModel, page: LoginsPage, busy: String?) {
    val p = LocalPalette.current
    var removing by remember { mutableStateOf<LoginVaultInfo?>(null) }
    val connected = page.vaults.filter { it.manager != "taskdesk" }
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (connected.isEmpty()) Text(tr("None connected"), color = p.inkFaint)
        connected.forEach { v ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                    Text(v.name)
                    Text((if (v.tier == "free") tr("Fills at once") else tr("Needs your approval here")) + (v.items?.let { " · " + tr("{n} logins", "n" to it) } ?: if (page.listTokens?.get(v.slug) != null) " · " + tr("list not read yet") else ""), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                TextButton(onClick = { removing = v }) { Text(tr("Remove"), color = p.danger) }
            }
        }
        if (!page.listTokens.isNullOrEmpty()) TextButton(onClick = vm::syncLists, enabled = busy == null) { Text(tr("Read the lists from 1Password"), modifier = Modifier.busy(busy == "lists")) }
    }
    removing?.let { v ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove {name}?", "name" to v.name)) },
            text = { Text(tr("Agents can no longer use its logins. The vault and its entries stay in your password manager.")) },
            confirmButton = { TextButton(onClick = { removing = null; vm.removeVault(v) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel")) } },
        )
    }
}

/** Connect a password manager: this phone's key for on-request vaults, and a vault added here without a computer. */
@Composable
private fun LoginsSetup(vm: VaultModel, page: LoginsPage, busy: String?) {
    val p = LocalPalette.current
    var adding by remember { mutableStateOf(false) }
    var other by remember { mutableStateOf<String?>(null) }
    val mine = LoginsKey.existing()
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!LoginsKey.supported) Text(tr("Website logins on request need Android 12 or newer on this phone. Free vaults fill without it."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        else if (page.key != null) {
            if (mine != page.key.publicKey) {
                Text(tr("The server's key is not this phone's. On-request vaults only open on the phone that made the key."), color = p.danger, style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { vm.setUpLogins(replace = true) }, enabled = busy == null) { Text(tr("Use this phone (setup again on the computer)")) }
            } else Text(tr("This phone's key: {code}", "code" to Crypto.keyCode(mine)), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        } else {
            Button(onClick = { vm.setUpLogins(replace = false) }, enabled = busy == null) { Text(tr("Set up"), modifier = Modifier.busy(busy == "key")) }
        }
        if (page.key != null && page.mac == null && page.macToAdd != null) Text(tr("Open Settings › Your computer to let your computer approve too."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        // Connect, as on the web: 1Password here without a paired computer (with one, the computer connects it), and
        // Bitwarden or KeePassXC: a vault that fills at once, its credential checked and kept on the server.
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (page.paired != true && page.key != null && mine == page.key.publicKey) TextButton(onClick = { adding = true }, enabled = busy == null) { Text("1Password") } // i18n-ignore: a name
            TextButton(onClick = { other = "bitwarden" }, enabled = busy == null) { Text("Bitwarden") } // i18n-ignore: a name
            TextButton(onClick = { other = "keepassxc" }, enabled = busy == null) { Text("KeePassXC") } // i18n-ignore: a name
        }
        if (page.paired == true) Text(tr("Your computer connects 1Password vaults (its Settings › Passwords and keys). Bitwarden and KeePassXC connect here too: a vault that fills at once."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        HelpText(if (page.paired == true) tr("Agents in the server browser get logins from your password manager (1Password, Bitwarden or KeePassXC) without seeing them. Protected vaults open only with your approval: here with your fingerprint or face, or on your computer; one approval covers that chat and site for {n} hours. Your computer sets the vaults up and gives this phone its own access to them, so it works on its own while the computer is offline.", "n" to page.minutes / 60)
            else tr("Agents in the server browser get logins from your password manager (1Password, Bitwarden or KeePassXC) without seeing them. Protected vaults open only with your approval: here with your fingerprint or face; one approval covers that chat and site for {n} hours. Without a computer, add the vaults here with a 1Password service-account token.", "n" to page.minutes / 60))
    }
    if (adding) AddVaultDialog(vm, onDone = { adding = false })
    other?.let { m -> OtherManagerDialog(vm, m, onDone = { other = null }) }
}

/** Connect a Bitwarden (or self-hosted Vaultwarden) or KeePassXC vault that fills at once, with the web's fields and words
 *  (web/Passwords.tsx FIELDS, howOf): POST /api/site-logins/vault (VaultModel.siteLoginsAddFreeOther). The credential goes
 *  straight to the server, which checks and keeps it; the secrets leave the dialog after every try. */
@Composable
private fun OtherManagerDialog(vm: VaultModel, manager: String, onDone: () -> Unit) {
    val p = LocalPalette.current
    // key, label, secret, optional; "name" is the vault (its scope).
    data class Field(val key: String, val label: String, val secret: Boolean, val optional: Boolean = false)
    val fields = if (manager == "bitwarden") listOf(
        Field("name", "Folder, collection or organization", false), // i18n-ignore: translated where shown
        Field("server", "Server, e.g. https://vault.bitwarden.eu", false, true), // i18n-ignore: translated where shown
        Field("clientId", "API key client_id (user.…)", false), // i18n-ignore: translated where shown
        Field("clientSecret", "API key client_secret", true), // i18n-ignore: translated where shown
        Field("password", "Master password", true), // i18n-ignore: translated where shown
    ) else listOf(
        Field("name", "Group (e.g. Agents)", false), // i18n-ignore: translated where shown
        Field("file", "Path of the .kdbx on this server", false), // i18n-ignore: translated where shown
        Field("password", "Database password", true, true), // i18n-ignore: translated where shown
        Field("keyFile", "Key file path on this server", false, true), // i18n-ignore: translated where shown
    )
    val vals = remember { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val v = { k: String -> vals[k].orEmpty().trim() }
    val clearSecrets = { fields.filter { it.secret }.forEach { vals.remove(it.key) } }
    val uri = LocalUriHandler.current
    AlertDialog(
        onDismissRequest = { clearSecrets(); onDone() },
        title = { Text(tr(dev.taskdesk.mobile.SettingsTree.Passwords.CONNECT_MANAGER) + " · " + (if (manager == "bitwarden") "Bitwarden" else "KeePassXC")) }, // i18n-ignore: names
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                fields.forEach { f ->
                    val label = if (f.optional) tr("{field} (optional)", "field" to tr(f.label)) else tr(f.label)
                    OutlinedTextField(vals[f.key].orEmpty(), { vals[f.key] = it; error = null }, singleLine = true, label = { Text(label) },
                        visualTransformation = if (f.secret) PasswordVisualTransformation() else VisualTransformation.None,
                        keyboardOptions = KeyboardOptions(keyboardType = if (f.secret) KeyboardType.Password else KeyboardType.Uri, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                }
                if (manager == "bitwarden") {
                    HelpText(tr("Bitwarden or a self-hosted Vaultwarden: Account settings › Security › Keys › View API key ({how}). Best a separate account for agents, with only the folder or collection they may use. Only items in the folder, collection or organization you name are ever read.", "how" to tr("how")), color = p.ink)
                    TextButton(onClick = { uri.openUri("https://bitwarden.com/help/personal-api-key/") }) { Text(tr("how")) }
                } else HelpText(tr("A KeePass database (.kdbx) on this server, e.g. one you keep in sync with KeePassXC. Only entries in the group you name are ever read; the recycle bin and old versions never."), color = p.ink)
                HelpText(tr("Put only logins there that agents may use without asking you. Passwords and keys are checked, kept on this server only, and never shown or sent back."), color = p.ink)
                error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            if (busy) TextButton(onClick = {}, enabled = false) { Text(tr("Add"), modifier = Modifier.busy(true)) }
            else TextButton(onClick = {
                val missing = fields.firstOrNull { !it.optional && v(it.key).isEmpty() }
                if (missing != null) { error = tr("{field} is missing.", "field" to tr(missing.label)); return@TextButton }
                if (manager == "keepassxc" && v("password").isEmpty() && v("keyFile").isEmpty()) { error = tr("A password or a key file is needed."); return@TextButton }
                val sent = fields.filter { it.key != "name" && v(it.key).isNotEmpty() }.associate { it.key to v(it.key) }
                val account = if (manager == "bitwarden") v("server").ifEmpty { "https://vault.bitwarden.com" } else v("file") // i18n-ignore: an address
                busy = true
                scope.launch {
                    try { vm.note.value = vm.siteLoginsAddFreeOther(manager, v("name"), account, sent); vals.clear(); onDone() }
                    catch (e: Exception) { error = e.message }
                    finally { clearSecrets(); busy = false }
                }
            }) { Text(tr("Add")) }
        },
        dismissButton = { TextButton(onClick = { clearSecrets(); onDone() }) { Text(tr("Cancel")) } },
    )
}

/** Adds a vault on this phone (no computer paired): a 1Password service-account token, checked here with the SDK. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddVaultDialog(vm: VaultModel, onDone: () -> Unit) {
    var token by remember { mutableStateOf("") }
    var readOnly by remember { mutableStateOf("") }
    var free by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text(tr(dev.taskdesk.mobile.SettingsTree.Passwords.CONNECT_MANAGER)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(token, { token = it; found = null; error = null }, singleLine = true, label = { Text(tr("Service-account token")) }, placeholder = { Text("ops_…") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false)) // i18n-ignore: token prefix
                HelpText(tr("Make one in 1Password (Developer › Service accounts) with access to the vault. It stays sealed to this phone's key; only this phone opens it."), color = LocalPalette.current.ink)
                found?.let { name ->
                    Text(tr("Vault: {name}", "name" to name), fontWeight = FontWeight.SemiBold)
                    SingleChoiceSegmentedButtonRow {
                        SegmentedButton(!free, { free = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text(tr("Needs approval")) }
                        SegmentedButton(free, { free = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text(tr("Fills at once")) }
                    }
                    Text(if (free) tr("Agents get these logins without asking.") else tr("Each login needs your approval here. The server never sees the token."), style = MaterialTheme.typography.bodySmall)
                    if (free) {
                        OutlinedTextField(readOnly, { readOnly = it }, singleLine = true, label = { Text(tr("Read-only token for the server")) }, placeholder = { Text("ops_…") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false)) // i18n-ignore: token prefix
                        HelpText(tr("A second service account for this vault that can only read: the server keeps it to fill without asking. The token above stays on this phone for changes."), color = LocalPalette.current.ink)
                    }
                }
                error?.let { Text(it, color = LocalPalette.current.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            if (busy) TextButton(onClick = {}, enabled = false) { Text(if (found == null) tr("Check") else tr("Add"), modifier = Modifier.busy(true)) }
            else if (found == null) TextButton(onClick = {
                busy = true
                scope.launch { try { found = vm.checkToken(token) } catch (e: Exception) { error = e.message } finally { busy = false } }
            }, enabled = token.trim().startsWith("ops_")) { Text(tr("Check")) }
            else TextButton(onClick = {
                busy = true
                scope.launch {
                    try { vm.note.value = vm.addVault(found!!, token, free, readOnly); token = ""; readOnly = ""; onDone() } catch (e: Exception) { error = e.message } finally { busy = false }
                }
            }, enabled = !free || readOnly.trim().startsWith("ops_")) { Text(tr("Add")) }
        },
        dismissButton = { TextButton(onClick = onDone) { Text(tr("Cancel")) } },
    )
}

/**
 * Settings › Your computer (ios MacView): the channel to the person's computer, "Run on my computer without asking",
 * linking this phone with it, and on a Mac the Computer guard: how long one approval lasts, the requests and the access
 * now. A Windows or Linux computer has no guard; its check is named per platform ([ComputerCheck]).
 */
@Composable
fun ComputerScreen(vm: VaultModel, offline: Boolean = false, onBack: () -> Unit) {
    val page by vm.page.collectAsState()
    val mac by vm.mac.collectAsState()
    val note by vm.note.collectAsState()
    val error by vm.error.collectAsState()
    val busy by vm.busy.collectAsState()
    val code by vm.pairCode.collectAsState()
    val window by vm.window.collectAsState()
    val myKey by vm.myGuardKey.collectAsState()
    val now = Ticker()
    val p = LocalPalette.current
    var pickWindow by remember { mutableStateOf(false) }
    var allLog by remember { mutableStateOf(false) }
    var importing by remember { mutableStateOf(false) }
    /** The computer whose Forget waits for the confirmation (then this phone's own approval). */
    var forgetting by remember { mutableStateOf<MacPage.Paired?>(null) }
    val M = dev.taskdesk.mobile.SettingsTree.Mac
    if (importing) {
        androidx.activity.compose.BackHandler { importing = false }
        ImportComputerPage(vm) { importing = false }
        return
    }
    // The spec's blocks (web/settings.cases.json "mac"): the computer (Computer use, Import, closing), Security, then the
    // phone's own requests and accesses, and Command history. Your Chrome is on Agent browser, Website logins on Passwords
    // and keys › Your devices.
    Page(tr(dev.taskdesk.mobile.SettingsTree.section("mac").key), onBack) {
        item { NoteRow(note) }
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        // The security switch's last step (web/BindSwitch.tsx): the computer made a new, safer key and waits for this
        // phone. One block on top with one button; the code to compare and the confirmation follow right here.
        val relink = page?.logins?.relink
        val rg = page?.mac
        if (relink != null && rg != null) item(key = "relink") {
            val confirm by vm.confirmLogins.collectAsState()
            val name = dev.taskdesk.mobile.ComputerName.label(relink.label, relink.host)
            Panel {
                Text(tr("Link {host} again", "host" to name), fontWeight = FontWeight.SemiBold)
                HelpText(tr("{host} has a new, safer key for your passwords. Link this phone once more so both open the same vaults.", "host" to name))
                val c = confirm
                val shown = code
                if (c != null) {
                    Text(tr("Did your computer show exactly {code}, and did you click Trust there?", "code" to c.second))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { vm.confirmPairing(true) }, modifier = Modifier.weight(1f)) { Text(tr("Yes, the same code")) }
                        OutlinedButton(onClick = { vm.confirmPairing(false) }) { Text(tr("No"), color = p.danger) }
                    }
                } else if (shown != null) {
                    Text(tr("Your computer shows a code now:"))
                    Text(shown, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                    HelpText(tr("Click Trust on your computer if it shows exactly this code."))
                } else {
                    Button(onClick = vm::pair, enabled = busy == null && rg.connected, modifier = Modifier.fillMaxWidth()) {
                        Text(tr("Link again"), modifier = Modifier.busy(busy == "pair"))
                    }
                    if (!rg.connected) Text(tr("Your computer must be online for this."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        }
        mac?.pendingList?.takeIf { it.isNotEmpty() }?.let { asking ->
            asking.forEach { c ->
                item(key = "mp-" + c.id) {
                    Panel {
                        Text(tr("{name} waits for your OK to run your chats. Allow it if it is yours.", "name" to c.label))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { vm.pairing(c.id, true) }, modifier = Modifier.weight(1f)) { Text(tr("Allow")) }
                            OutlinedButton(onClick = { vm.pairing(c.id, false) }) { Text(tr("Refuse"), color = p.danger) }
                        }
                    }
                }
            }
        }
        mac?.refused?.takeIf { it.isNotEmpty() }?.let { refused ->
            refused.forEach { c ->
                item(key = "mx-" + c.id) {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Column(Modifier.weight(1f)) {
                                Text(c.label)
                                Text(tr("Refused"), style = MaterialTheme.typography.bodySmall, color = p.danger)
                            }
                            TextButton(onClick = { vm.pairing(c.id, true) }) { Text(tr("Allow")) }
                            TextButton(onClick = { vm.forgetRefused(c.id) }) { Text(tr("Forget")) }
                        }
                    }
                }
            }
            item { Foot(tr("A refused computer cannot ask again. Forget lets it ask again.")) }
        }
        // One row per paired computer (web/Mac.tsx); an older server sends only `paired` (one line).
        val computers = mac?.macs.orEmpty()
        if (computers.isEmpty()) item {
            Panel {
                val m = mac
                Text(tr("Computer"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
                if (m == null) Skeleton(width = 160.dp, height = 14.dp)
                else Text(if (m.paired == null) tr("Not set up") else "${m.shownName} · ${if (m.online == true) tr("Connected") else tr("Offline")}")
                if (m != null && m.paired == null) Text(tr("Connect your computer in Taskdesk on the computer first (⇧D on the web)."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
        } else {
            computers.forEach { c -> item(key = "mc-" + c.id) { ComputerRow(vm, c, several = computers.size > 1, busy = busy) { forgetting = c } } }
        }
        val paired = mac?.takeIf { it.paired != null }
        // The first block: the Computer use module's switch, Import from your computer, then "I'm closing my computer"
        // (server/closing.ts), the latter only while the computer is connected. Where new tasks run is on Environments.
        if (paired != null) item { FeatureSwitch({ path, method, body -> vm.raw(path, method, body) }, "computerUse", offline) }
        if (paired != null) item { SettingsRow(tr(M.IMPORT), onClick = { importing = true }) }
        if (paired?.online == true) {
            item {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(tr(M.CLOSING))
                    OutlinedButton(onClick = vm::closing, enabled = busy != "closing") { Text(if (busy == "closing") tr("Moving chats…") else tr("I'm closing my computer")) }
                    Text(tr("Every chat on your computer finishes its current step, pushes its work to its branch and goes on on the server. No new chats go there until it connects again."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        }
        val g = page?.mac
        if (paired != null || g != null) item { Head(tr(M.SECURITY)) }
        paired?.let { m ->
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(end = 12.dp)) {
                        Text(tr(M.RUN_WITHOUT_ASKING))
                        HelpText(tr("On: your agents' commands and moving a chat to your computer run at once, without a card. While the computer is offline they wait and run when it is back."))
                    }
                    Switch(m.auto?.on == true, vm::setMacAuto, colors = tdSwitchColors())
                }
            }
        }
        if (g != null) {
            val here = g.paired && g.phone != null && g.phone == myKey
            // Approve commands first (the Computer guard) is a Mac's alone (its signed Touch ID helper); a Windows or
            // Linux computer only links with this phone for website logins.
            val hasGuard = ComputerCheck.hasGuard(vm.computerPlatform)
            val on = hasGuard && (g.on ?: g.paired)
            val pairButton: @Composable () -> Unit = {
                Button(onClick = vm::pair, enabled = busy == null && g.connected, modifier = Modifier.fillMaxWidth()) {
                    Text(if (g.paired) tr("Approve on this phone instead") else if (on) tr("Approve on this phone too") else tr("Link with your computer"), modifier = Modifier.busy(busy == "pair"))
                }
                if (!g.connected) Text(tr("Your computer must be online for this."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
            if (hasGuard) item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(tr(M.APPROVE_FIRST), modifier = Modifier.weight(1f))
                        Text(if (g.id == null) tr("Computer offline") else if (g.connected) (if (on) tr("On") else tr("Off")) else "${if (on) tr("On") else tr("Off")} · ${tr("computer offline")}", color = if (on) p.live else p.inkMuted, style = MaterialTheme.typography.bodySmall) // i18n-ignore: its parts go through tr()
                    }
                    // The phone app is paired with Taskdesk already; this line only says which phone approves the guard's requests.
                    if (g.paired || g.unpairQueued == true) Text(tr("Approvals: {where}", "where" to if (here) tr("On this phone") else if (g.unpairQueued == true) tr("Ending (the computer hears it when back)") else tr("On another phone")), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    // Turn on / Turn off / Forget the phone as on the web: these only ask the computer, which decides with
                    // its own Touch ID. The phone that approves turns the guard off with its signed message (below).
                    if (g.connected && g.setOnMac == true) {
                        if (!on) Button(onClick = { vm.switchGuard(true) }, enabled = busy == null) { Text(if (busy == "guard-on") tr("Confirm on your computer (fingerprint, face or password)…") else tr("Turn on")) }
                        else if (!here) OutlinedButton(onClick = { vm.switchGuard(false) }, enabled = busy == null) { Text(if (busy == "guard-off") tr("Confirm on your computer (fingerprint, face or password)…") else tr("Turn off"), color = p.danger) }
                        if (g.paired && !here) TextButton(onClick = vm::forgetPhone, enabled = busy == null) { Text(if (busy == "guard-forget") tr("Confirm on your computer (fingerprint, face or password)…") else tr("Forget the phone"), color = p.danger) }
                    } else if (g.connected) Text(tr("Update Taskdesk on your computer to switch the guard there."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    if (!here) pairButton()
                    if (here && on) OutlinedButton(onClick = { vm.unpair(g, keep = false) }, enabled = busy == null && g.connected) { Text(tr("Turn Computer guard off"), color = p.danger) }
                    if (here && g.unpairQueued != true) TextButton(onClick = { vm.unpair(g, keep = true) }, enabled = busy == null) { Text(tr("Stop approvals on this phone"), color = p.danger) }
                }
            }
            if (hasGuard && here && on) item {
                SettingsRow(tr(M.APPROVAL_LASTS), value = Signed.windows.firstOrNull { it.first == window }?.second ?: tr("2 hours"), onClick = { pickWindow = true })
            }
            // The pairing code while this phone links with the computer (the guard's Approve on this phone).
            if (hasGuard) code?.let {
                item {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(it, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                        Text(tr("Your computer shows a dialog now. Click Trust there only if it shows exactly this code."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
            }
            if (hasGuard) item { Foot(guardFooter(g, here, on, window)) }
            // The phone's own: the computer's requests waiting for this phone, and the accesses open now.
            val open = if (vm.pairedHere(g)) g.grants.filter { it.state == "pending" } else emptyList()
            if (open.isNotEmpty()) {
                item { Head(tr(M.ASKS)) }
                open.forEach { r ->
                    item(key = "mr-" + r.id) {
                        Panel {
                            Row { Text(tr("Your computer"), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); Text(r.scopeText, color = p.danger, style = MaterialTheme.typography.labelSmall) }
                            Text(r.reason, fontFamily = FontFamily.Monospace)
                            if (window > 0) Text(tr("Opens every kind of access (commands, chats, tools) for all chats, not only this one."), color = p.danger, style = MaterialTheme.typography.bodySmall)
                            Text("${r.taskTitle} · ${if (window == 0) tr("this step only") else tr("all chats for {time}", "time" to Signed.windowText(window))}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) // i18n-ignore: its parts go through tr()
                            val item = Pending.Mac(r)
                            ApproveRow(busy == item.id, onApprove = { vm.approve(item) }, onDeny = { vm.deny(item) })
                        }
                    }
                }
            }
            val active = g.grants.filter { it.state == "active" }
            if (active.isNotEmpty()) {
                item { Head(tr(M.ACCESS_NOW)) }
                active.forEach { r -> item(key = "ma-" + r.id) { MacActive(vm, r, now) } }
            }
        }
        // Command history: what ran on the computer (GET /api/mac's log, newest first), 15 at first as on the web.
        if (paired != null) {
            val log = paired.log
            item { Head(tr(M.HISTORY) + if (log.isNotEmpty()) " (${log.size})" else "") }
            if (log.isEmpty()) item { Foot(tr("Nothing yet.")) }
            (if (allLog) log else log.take(15)).forEachIndexed { i, e ->
                item(key = "log-$i-" + e.at) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Dot(if (e.exitCode == 0) DotTone.ok else DotTone.bad)
                        Column(Modifier.weight(1f).padding(start = 10.dp)) {
                            Text(e.command, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.ink, maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            val parts = listOfNotNull(
                                e.taskTitle,
                                if (e.exitCode == null) e.error ?: tr("did not run") else tr("exit {code}", "code" to e.exitCode),
                                ago(e.at.toLong()),
                            )
                            Text(parts.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            if (!allLog && log.size > 15) item { TextButton(onClick = { allLog = true }, modifier = Modifier.padding(horizontal = 8.dp)) { Text(tr("Show all {n}", "n" to log.size)) } }
        }
    }
    forgetting?.let { c ->
        AlertDialog(
            onDismissRequest = { forgetting = null },
            title = { Text(tr("Forget {name}?", "name" to c.label)) },
            text = { Text(tr("Agents can no longer run anything on it. It asks again the next time it connects.")) },
            confirmButton = { TextButton(onClick = { forgetting = null; vm.forgetComputer(c) }) { Text(tr("Forget this computer"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { forgetting = null }) { Text(tr("Cancel")) } },
        )
    }
    if (pickWindow) AlertDialog(
        onDismissRequest = { pickWindow = false },
        title = { Text(tr("One approval lasts")) },
        text = {
            Column {
                Signed.windows.forEach { (m, label) ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        RadioButton(window == m, { vm.setWindow(m); pickWindow = false })
                        Text(label)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { pickWindow = false }) { Text(tr("Done")) } },
    )
}

/** A paired computer: its name, platform word, state and Default; its menu has Make default and Forget this computer. */
@Composable
private fun ComputerRow(vm: VaultModel, c: MacPage.Paired, several: Boolean, busy: String?, onForget: () -> Unit) {
    val p = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Dot(if (c.online == true) DotTone.ok else DotTone.wait)
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Text(c.label)
            val parts = listOfNotNull(ComputerCheck.word(c.platform ?: "mac"), if (c.online == true) tr("Connected") else tr("Offline"), if (several && c.primary == true) tr("Default") else null)
            Text(parts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Box {
            IconButton(onClick = { menu = true }, enabled = busy == null) { Icon(Icons.Filled.MoreVert, tr("Computer")) }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                if (several && c.primary != true) DropdownMenuItem(text = { Text(tr("Make default")) }, onClick = { menu = false; vm.makeDefault(c) })
                DropdownMenuItem(text = { Text(tr("Forget this computer"), color = p.danger) }, onClick = { menu = false; onForget() })
            }
        }
    }
}

/**
 * Settings › Passwords and keys › Your devices › Website logins: whether your computer approves website logins too, and
 * linking this phone with it for them (a Windows or Linux computer has no Computer guard and links only for this; a
 * Mac links through the guard on Your computer, then confirms its code here).
 */
@Composable
internal fun WebsiteLoginsRow(vm: VaultModel) {
    val page by vm.page.collectAsState()
    val busy by vm.busy.collectAsState()
    val code by vm.pairCode.collectAsState()
    val confirm by vm.confirmLogins.collectAsState()
    val myKey by vm.myGuardKey.collectAsState()
    val p = LocalPalette.current
    val g = page?.mac ?: return
    val here = g.paired && g.phone != null && g.phone == myKey
    val hasGuard = ComputerCheck.hasGuard(vm.computerPlatform)
    val check = vm.computerCheck
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(tr(dev.taskdesk.mobile.SettingsTree.Passwords.WEBSITE_LOGINS), modifier = Modifier.weight(1f))
            Text(if (g.loginsMac != null) tr("On") else tr("Off"), color = if (g.loginsMac != null) p.live else p.inkMuted, style = MaterialTheme.typography.bodySmall)
        }
        if (!hasGuard && !here) {
            Button(onClick = vm::pair, enabled = busy == null && g.connected, modifier = Modifier.fillMaxWidth()) {
                Text(tr("Link with your computer"), modifier = Modifier.busy(busy == "pair"))
            }
            if (!g.connected) Text(tr("Your computer must be online for this."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (here) {
            val c = confirm
            val toAdd = vm.loginsKeyToAdd
            if (c != null) {
                Panel {
                    Text(tr("Did your computer show exactly {code}, and did you click Trust there?", "code" to c.second))
                    HelpText(tr("Then your computer can approve website logins too, with {check}: one approval here seals your on-request vaults to the computer's key.", "check" to check))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { vm.confirmPairing(true) }, modifier = Modifier.weight(1f)) { Text(tr("Yes, the same code")) }
                        OutlinedButton(onClick = { vm.confirmPairing(false) }) { Text(tr("No"), color = p.danger) }
                    }
                }
            } else if (toAdd != null && g.loginsMac != toAdd && page?.logins?.macToAdd != null) {
                Button(onClick = { vm.addMacLoginsLater(toAdd) }, enabled = busy == null) { Text(tr("Approve website logins on the computer too")) }
            } else if (g.loginsMac == null && g.pair2 == true && page?.logins != null) {
                Button(onClick = vm::pair, enabled = busy == null && g.connected) { Text(tr("Confirm again for website logins on the computer")) }
            }
        }
        code?.let {
            Text(it, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
            Text(tr("Your computer shows a dialog now. Click Trust there only if it shows exactly this code."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (!hasGuard) HelpText(linkFooter(g, here, check))
    }
}

/** A Windows or Linux computer: no guard there, only the linking (its commands ask in the desktop app itself). */
private fun linkFooter(g: VaultMac, here: Boolean, check: String): String {
    if (!g.connected && g.id != null && here) return tr("Your computer is offline right now; this is what it said last.")
    if (here) return tr("Linked: your vaults are on this phone and on your computer, and either one approves website logins (on the computer with {check}). Commands there ask you in the desktop app once per chat.", "check" to check)
    return if (g.connected) tr("Link this phone to share your vaults with your computer; then it approves website logins too, with {check}. Commands there ask you in the desktop app once per chat.", "check" to check) else tr("Your computer is not connected to Taskdesk right now.")
}

private fun guardFooter(g: VaultMac, here: Boolean, on: Boolean, window: Int): String {
    val set = tr("You can also turn the guard on or off on your computer (⇧D or ⌘K in Taskdesk there), each time with its fingerprint or password.")
    if (!g.connected && g.id != null && here) return tr("Your computer is offline right now; this is what it said last. This phone approves its requests again as soon as it is back.") + " " + set
    if (on && here) return if (window == 0) tr("Your computer runs nothing for the server (commands, chats, Cua) without your approval: on the computer, or here with your fingerprint or face, one for every step. The computer checks it itself, so a hacked server cannot get past it.") + " " + set
    else tr("Your computer runs nothing for the server (commands, chats, Cua) without your approval: on the computer, or here with your fingerprint or face. One approval opens it for all chats for {time}; then it asks again. The computer checks the signature and the time itself.", "time" to Signed.windowText(window)) + " " + set
    if (on) return tr("On: your computer runs nothing for the server without your approval there. With “Approve on this phone too” you approve here as well, and website logins on request on the computer.") + " " + set
    if (here) return tr("Off: the server may use your computer without asking. Linked: you share your vaults, and once the guard is on this phone approves the computer's requests too.") + " " + set
    return (if (g.connected) tr("Off: the server may use your computer without asking. The guard is a switch on your computer. Link this phone to share your vaults with the computer and, with the guard on, to approve its requests here.") else tr("Your computer is not connected to Taskdesk right now.")) + " " + set
}

@Composable
private fun MacActive(vm: VaultModel, r: MacGrant, now: Long) {
    val p = LocalPalette.current
    Panel {
        Row { Text(if (r.allTasks == true) tr("Your computer: open for all chats") else tr("Your computer: {scope}", "scope" to r.scopeText), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); left(r.until, now)?.let { Text(it, color = p.inkFaint) } }
        Text(if (r.allTasks == true) tr("Approved for {task}: {reason}", "task" to r.taskTitle, "reason" to r.reason) else "${r.taskTitle}: ${r.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        OutlinedButton(onClick = { vm.endMac(r) }) { Text(tr("End now"), color = p.danger) }
    }
}

/**
 * The approval popup (ios ApprovalPrompt): every request that waits for the person pops up over whatever is on screen,
 * one at a time, with what it is, who asks and why: Approve (fingerprint, face or screen lock) and Deny. Later hides it
 * here; it stays on Settings › Connectors, Passwords or Your computer until it is decided or runs out.
 */
@Composable
fun ApprovalPopup(vm: VaultModel) {
    val page by vm.page.collectAsState()
    val later by vm.later.collectAsState()
    val front by vm.front.collectAsState()
    val busy by vm.busy.collectAsState()
    val result by vm.result.collectAsState()
    val window by vm.window.collectAsState()
    val all = vm.pending(page)
    val shown = all.filter { it.id !in later }.let { l -> front?.let { f -> l.sortedBy { if (it.id == f || it.id.substringAfter(':') == f) 0 else 1 } } ?: l }
    val r = result
    if (r != null && (vm.canRetry(r.first) || shown.none { it.id == r.first })) {
        val retry = vm.canRetry(r.first)
        val close = {
            if (busy == null) {
                if (retry) vm.putOff(r.first)
                vm.dismissResult()
            }
        }
        AlertDialog(onDismissRequest = close, title = { Text(if (r.second.ok) tr("Done") else tr("Not done")) }, text = { Text(r.second.text) },
            dismissButton = { if (retry) TextButton(onClick = close, enabled = busy == null) { Text(tr("Later")) } },
            confirmButton = {
                if (retry) TextButton(onClick = vm::retryApproval, enabled = busy == null) { Text(tr("Try again"), modifier = Modifier.busy(busy == r.first)) }
                else TextButton(onClick = close) { Text("OK") }
            })
        return
    }
    // The request on screen stays exactly as first shown until it is decided or gone: a refresh never swaps it (or its
    // text) under the person's finger, and the buttons wait a moment after a new one appears.
    var held by remember { mutableStateOf<Pending?>(null) }
    val f = front
    held = when {
        f != null && held?.id != f -> shown.firstOrNull { it.id == f || it.id.substringAfter(':') == f } ?: held?.takeIf { h -> shown.any { it.id == h.id } } ?: shown.firstOrNull()
        held != null && shown.any { it.id == held!!.id } -> held
        else -> shown.firstOrNull()
    }
    val item = held ?: return
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(item.id) { armed = false; delay(900); armed = true }
    val p = LocalPalette.current
    var code by remember(item.id) { mutableStateOf("") }
    var auto by remember(item.id) { mutableStateOf(false) }
    if (item is Pending.Sms) {
        val kept by SmsConsent.kept.collectAsState()
        LaunchedEffect(kept) { if (code.isEmpty()) SmsConsent.newest(SmsConsent.seen(item.r.id))?.let { code = it.code; auto = true } }
    }
    AlertDialog(
        onDismissRequest = {},
        title = { Text(item.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                when (item) {
                    is Pending.Mac -> {
                        Text(item.g.scopeText, color = p.danger, style = MaterialTheme.typography.labelMedium)
                        Text(item.g.reason, fontFamily = FontFamily.Monospace)
                        if (window > 0) Text(tr("Opens every kind of access (commands, chats, tools) for all chats, not only this one."), color = p.danger, style = MaterialTheme.typography.bodySmall)
                        Text("${item.g.taskTitle} · ${if (window == 0) tr("this step only") else tr("all chats for {time}", "time" to Signed.windowText(window))}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) // i18n-ignore: its parts go through tr()
                    }
                    is Pending.Login -> {
                        val s = item.g.shown
                        val m = item.g.mint
                        if (m != null && m.reveal == true) {
                            Text(tr("Hand {name} back to the server?", "name" to m.name), style = MaterialTheme.typography.titleSmall)
                            Text(tr("Its sign-in goes back to the server, readable by it."), color = p.danger)
                            Text(tr("Every chat can then use it without asking."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        } else {
                            if (s != null && s.kind == "logins-change") Approve.changeLines(s).orEmpty().forEach { Text(it, style = MaterialTheme.typography.bodySmall) }
                            else if (s != null) s.items.orEmpty().forEach { i ->
                                val manager = item.page.vaults.firstOrNull { it.slug == i.vault }?.manager
                                val title = if (Approve.repeatsSite(i.title, s.sites.orEmpty() + i.host)) null else i.label
                                Text(listOfNotNull(title, s.vaultName(i.vault), Approve.managerName(manager)).joinToString(" · "), style = MaterialTheme.typography.bodySmall) // i18n-ignore: names joined
                            }
                            Text(s?.reason ?: item.g.reason)
                            val task = s?.task ?: item.g.taskTitle
                            val submit = if (s != null) s.card?.submit else if (item.g.kind == "card") item.g.submit == true else null
                            val detail = when (submit) {
                                true -> tr("{task} · one payment, Taskdesk presses pay", "task" to task)
                                false -> tr("{task} · one payment, the agent presses pay", "task" to task)
                                null -> task
                            }
                            Text(detail, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                            if (m != null) Text(tr("This phone refreshes the sign-in itself; the server gets only an access token that ends within an hour."), style = MaterialTheme.typography.bodySmall, color = p.info)
                        }
                        if (Approve.loginCannotShow(item.g)) Text(tr("This change cannot be shown as it would be signed. Update Taskdesk on the server."), color = p.danger, style = MaterialTheme.typography.bodySmall)
                    }
                    is Pending.Connector -> {
                        Text("${item.page.name(item.g.account)} · ${if (item.g.mode == "write") tr("READ AND WRITE") else tr("read only")}", color = if (item.g.mode == "write") p.danger else p.inkMuted, style = MaterialTheme.typography.labelMedium) // i18n-ignore: its parts go through tr()
                        Text(item.g.reason)
                        Text(tr("{task} · {n} min", "task" to item.g.taskTitle, "n" to item.g.minutes), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    is Pending.Sms -> {
                        Text(item.r.reason)
                        Text(item.r.taskTitle, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        OutlinedTextField(code, { code = it; auto = false }, singleLine = true, label = { Text(tr("Code from the SMS")) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                        if (auto) SmsConsent.newest(SmsConsent.seen(item.r.id))?.snippet?.let { Text(tr("From the SMS: “{text}”", "text" to it), style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                    }
                }
                r?.takeIf { it.first == item.id && !it.second.ok }?.let { Text(it.second.text, color = p.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { vm.putOff(item.id) }) { Text(tr("Later")) }
                TextButton(onClick = { vm.deny(item) }, enabled = busy == null) { Text(tr("Deny"), color = p.danger) }
                Button(
                    onClick = { vm.approve(item, code, typed = !auto) },
                    enabled = armed && busy == null && !(item is Pending.Login && Approve.loginCannotShow(item.g)) && !(item is Pending.Sms && SmsCode.clean(code).length < 3),
                ) { Text(if (item is Pending.Sms) tr("Send") else tr("Approve"), modifier = Modifier.busy(busy == item.id)) }
            }
        },
    )
}

/** A task's open approvals as a card in its chat (ios ApprovalsCard): its button brings the request to the popup. */
@Composable
fun ApprovalsCard(items: List<Pending>, onShow: (String) -> Unit, denyFromCard: (Pending) -> Unit, busy: String?) {
    if (items.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { i ->
            RaisedCard(i.title, strong = true, trailing = {
                IconButton(onClick = { denyFromCard(i) }, enabled = busy == null) {
                    Icon(Icons.Filled.Close, tr("Deny"), modifier = Modifier.busy(busy == i.id))
                }
            }) {
                Text(when (i) {
                    is Pending.Login -> listOfNotNull(if (i.g.kind == "change") i.g.lines?.firstOrNull() else null, i.g.reason).joinToString(" · ")
                    is Pending.Connector -> i.g.reason
                    is Pending.Sms -> i.r.reason
                    is Pending.Mac -> i.g.reason
                }, style = MaterialTheme.typography.bodySmall, maxLines = 3)
                Button(onClick = { onShow(i.id) }, enabled = busy == null, modifier = Modifier.fillMaxWidth()) { Text(if (i is Pending.Sms) tr("Enter the SMS code") else tr("Approve")) }
            }
        }
    }
}

