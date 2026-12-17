package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.AccountRules
import dev.taskdesk.mobile.ModelRows
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.SettingsRules
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.reloginAccount
import dev.taskdesk.mobile.api.switchAccount
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch

/**
 * The account switcher (the iPhone's AccountSwitchView): the Claude accounts this person may use, to put one first
 * ("Use this account": the tasks that wait on a limit go on), and for a login Claude rejected "Sign in again"
 * (Taskdesk's automatic re-login, relogin.ts). Opened from a task's limit row (`login`: the task waits for an expired
 * login, else for a usage limit) or from Settings (`login` null).
 */
@Composable
fun AccountSwitchScreen(api: Api, login: Boolean?, offline: Boolean, onSwitched: () -> Unit, onBack: () -> Unit, taskId: String? = null, taskProvider: String? = null) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var accounts by remember { mutableStateOf<List<AccountUsage>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var checking by remember { mutableStateOf(false) }
    // A task's limit row: the other agents' accounts (Codex, Antigravity, …) it can move to.
    var options by remember { mutableStateOf<List<SettingsRules.SwitchOption>>(emptyList()) }

    suspend fun load(refresh: Boolean) {
        runCatching { api.accounts(refresh) }.onSuccess { accounts = it; error = null }.onFailure { error = it.message }
        if (taskId != null) runCatching { api.providers() }.onSuccess { options = SettingsRules.switchOptions(it, taskProvider) }
    }

    /** Moves the task to another agent's account (the task `model` action with the account's id); a task that waits on
     *  its limit goes on at once. */
    fun useProvider(a: ProviderUsage) {
        val t = taskId ?: return
        if (busy != null) return
        busy = a.id
        scope.launch {
            runCatching { api.action(t, "model", mapOf("provider" to a.id)) }
                .onSuccess { busy = null; onSwitched(); onBack() }
                .onFailure { busy = null; error = it.message }
        }
    }
    LaunchedEffect(Unit) { load(false) }

    fun use(a: AccountUsage) {
        if (busy != null) return
        busy = a.id ?: a.email
        scope.launch {
            runCatching { api.switchAccount(a) }
                .onSuccess { busy = null; onSwitched(); onBack() }
                .onFailure { busy = null; error = it.message }
        }
    }

    fun relogin(a: AccountUsage) {
        val id = a.id ?: return
        if (busy != null) return
        busy = id
        scope.launch {
            runCatching { api.reloginAccount(id) }
                .onSuccess { note = Note(true, tr("Taskdesk signs {name} in again by itself; its own chat shows how it goes.", "name" to a.title)); error = null }
                .onFailure { error = it.message }
            busy = null
        }
    }

    val shown = AccountRules.shown(accounts.orEmpty())
    Page(if (login == true) tr("Sign in again") else tr("Switch account"), onBack) {
        item {
            Text(
                if (login != null) AccountRules.lede(login) else tr("Put an account first for new chats. Chats that wait on a usage limit go on with it."),
                style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp).widthIn(max = 640.dp),
            )
        }
        note?.let { n -> item { NoteRow(n) } }
        error?.let { e -> item { Text(e, color = p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) } }
        when {
            accounts == null && error == null -> items(2, key = { "acct-skel-$it" }) { i ->
                Panel {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Skeleton(width = 20.dp, height = 20.dp, radius = 10.dp)
                            Skeleton(width = if (i == 0) 136.dp else 112.dp, height = 14.dp)
                            Spacer(Modifier.weight(1f))
                            Skeleton(width = 64.dp, height = 18.dp, radius = 9.dp)
                        }
                        Skeleton(width = if (i == 0) 156.dp else 124.dp, height = 11.dp)
                        Skeleton(height = 6.dp, radius = 3.dp)
                    }
                }
            }
            accounts != null && shown.isEmpty() -> item { Foot(tr("No Claude account yet.")) }
        }
        shown.forEach { a ->
            item(key = a.id ?: a.email) {
                val key = a.id ?: a.email
                Panel {
                    AccountCard(
                        a,
                        onUse = if (AccountRules.canUse(a)) ({ use(a) }) else null,
                        onRelogin = if (AccountRules.canRelogin(a)) ({ relogin(a) }) else null,
                        busy = busy == key, enabled = busy == null && !offline,
                    )
                }
            }
        }
        options.forEach { o ->
            item(key = "pa-" + o.account.id) {
                Box(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                    ProviderCard(
                        o.account,
                        account = AccountRow(ModelRows.logoKey(ModelRows.Provider(o.agent.id, o.agent.name, o.agent.kind, o.agent.ready, o.agent.agent)), inUse = false),
                        below = {
                            Button(onClick = { useProvider(o.account) }, enabled = busy == null && !offline) {
                                Text(if (busy == o.account.id) tr("Switching…") else tr("Use this account"))
                            }
                        },
                    )
                }
            }
        }
        if (accounts != null) item {
            OutlinedButton(
                onClick = { checking = true; scope.launch { load(true); checking = false } },
                enabled = !checking && !offline, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            ) { Text(if (checking) tr("Checking…") else tr("Check the accounts now")) }
        }
    }
}

@Composable
private fun AccountCard(a: AccountUsage, onUse: (() -> Unit)?, onRelogin: (() -> Unit)?, busy: Boolean, enabled: Boolean) {
    val p = LocalPalette.current
    val state = a.effectiveState()
    val row = SettingsRules.rowState(a)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ProviderLogo("claude", 16) // i18n-ignore: a logo key
                    Text(a.title, color = p.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                a.plan?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
            }
            // The one badge set of every account row (SettingsRules.rowState).
            SettingsRules.rowBadge(row)?.let { b ->
                Text(
                    b.text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold,
                    color = if (b.bad) p.danger else if (b.strong) p.onInk else p.inkMuted,
                    modifier = Modifier.background(if (b.bad) p.danger.copy(alpha = 0.12f) else if (b.strong) p.ink else p.surfaceStrong, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
        val problem = a.problem
        if (problem != null && (state == "problem" || state == "rejected")) Text(problem, style = MaterialTheme.typography.bodySmall, color = p.danger)
        else if (state == "rejected") Text(tr("Claude rejected its token. Sign it in again on the computer."), style = MaterialTheme.typography.bodySmall, color = p.danger)
        val u = a.usage
        if (u?.noFiveHour == true) {
            Bar(tr("Week"), u.sevenDay)
            Text(tr("Claude reports no 5-hour limit"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
        } else {
            Bar(tr("5 hours"), u?.fiveHour)
            Bar(tr("Week"), u?.sevenDay)
        }
        AccountFooter(tasks = a.tasks?.size, usableAgain = row.usableAgain, checked = SettingsRules.checkedAgo(a.usage?.at ?: a.checkedAt))
        if (onUse != null || onRelogin != null) Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 4.dp)) {
            onRelogin?.let { r ->
                if (onUse == null) Button(onClick = r, enabled = enabled) { Text(tr("Sign in again")) }
                else OutlinedButton(onClick = r, enabled = enabled) { Text(tr("Sign in again")) }
            }
            onUse?.let { u2 -> Button(onClick = u2, enabled = enabled) { Text(if (busy) tr("Switching…") else tr("Use this account")) } }
        }
    }
}

@Composable
private fun Bar(label: String, w: AccountUsage.Win?) {
    val p = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = p.inkMuted, modifier = Modifier.weight(1f))
            if (w == null) Text(tr("not checked yet"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
            else {
                w.resetsAt?.takeIf { it > System.currentTimeMillis() }?.let {
                    Text(tr("resets {when}", "when" to RemindTimes.text(it.toLong())), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                    Box(Modifier.width(8.dp))
                }
                Text("${w.pct.toInt()}%", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = if (w.pct >= 90) p.danger else p.ink)
            }
        }
        Progress(w?.pct, if ((w?.pct ?: 0.0) >= 90) ProgressTone.bad else ProgressTone.neutral)
    }
}
