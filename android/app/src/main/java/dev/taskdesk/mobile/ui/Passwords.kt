package dev.taskdesk.mobile.ui

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.provider.Settings
import android.view.autofill.AutofillManager
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.Lifecycle
import dev.taskdesk.mobile.autofill.TaskdeskCredentials
import dev.taskdesk.mobile.SearchMatch
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwEdit
import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwLevel
import dev.taskdesk.mobile.vault.PwList
import dev.taskdesk.mobile.vault.PwSecrets
import dev.taskdesk.mobile.vault.PwVault
import dev.taskdesk.mobile.vault.Totp
import dev.taskdesk.mobile.vault.VaultModel
import kotlinx.coroutines.delay

/** What a vault holds, in one line. */
internal fun counts(v: PwVault): String = listOfNotNull(
    if (v.logins == 1) tr("1 login") else tr("{n} logins", "n" to v.logins),
    v.cards.takeIf { it > 0 }?.let { if (it == 1) tr("1 card") else tr("{n} cards", "n" to it) },
    v.notes.takeIf { it > 0 }?.let { if (it == 1) tr("1 note") else tr("{n} notes", "n" to it) },
).joinToString(" · ")

/**
 * Settings › Passwords and keys: the person's Taskdesk vaults (docs/passwords.md). A tap opens one (its own page),
 * and the last row turns Taskdesk on as this phone's password service for other apps and browsers.
 */
internal fun LazyListScope.passwordsSection(list: PwList?, onOpen: (String) -> Unit) {
    if (list == null || !list.available) return
    item { Head(tr(dev.taskdesk.mobile.SettingsTree.Passwords.VAULTS)) }
    if (list.vaults.isEmpty()) item { Foot(tr("No Taskdesk vaults yet. Make one in Settings › Passwords and keys.")) }
    list.vaults.forEach { v ->
        item(key = "pw-" + v.slug) {
            val p = LocalPalette.current
            Row(Modifier.fillMaxWidth().clickable { onOpen(v.slug) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(v.name)
                    Text("${PwLevel.label(v.level)} · ${counts(v)}" + (if (v.keep == null) " · " + tr("not on this phone") else ""), style = MaterialTheme.typography.bodySmall, color = if (v.keep == null) p.danger else p.inkFaint)
                }
                Text("›", color = p.inkFaint)
            }
        }
    }
    // Secrets (docs/secrets.md): keys for programs live on the web page; their approvals come here.
    item { Foot(tr("Keys and tokens for agents, connectors and models are on Settings › Passwords and keys › Keys in Taskdesk on your computer or the web. Keys that ask you are approved here.")) }
}

private fun autofillOn(ctx: Context): Boolean = runCatching { ctx.getSystemService(AutofillManager::class.java)?.hasEnabledAutofillServices() == true }.getOrDefault(false)
private fun credentialsOn(ctx: Context): Boolean = Build.VERSION.SDK_INT >= 34 && runCatching {
    ctx.getSystemService(android.credentials.CredentialManager::class.java)?.isEnabledCredentialProviderService(ComponentName(ctx, TaskdeskCredentials::class.java)) == true
}.getOrDefault(false)

/** Where the person turns Taskdesk on as the phone's password service (autofill; Android 14+: passwords and passkeys). */
private fun openFillSettings(ctx: Context, credentials: Boolean) {
    val i = if (credentials && Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_CREDENTIAL_PROVIDER).setData(Uri.parse("package:" + ctx.packageName))
    else Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).setData(Uri.parse("package:" + ctx.packageName))
    runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        .recoverCatching { ctx.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

@Composable
internal fun FillServiceRow() {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    var auto by remember { mutableStateOf(autofillOn(ctx)) }
    var cred by remember { mutableStateOf(credentialsOn(ctx)) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { auto = autofillOn(ctx); cred = credentialsOn(ctx) }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            when {
                !Passwords.usable() -> tr("Set up website logins above first: the vaults open with this phone's own key.")
                auto || cred -> if (cred && !auto) tr("On (passwords and passkeys). Apps and browsers suggest your Taskdesk logins; each fill asks for your fingerprint or face.") else tr("On. Apps and browsers suggest your Taskdesk logins; each fill asks for your fingerprint or face.")
                else -> tr("Apps and browsers can fill from your Taskdesk vaults. Each fill asks for your fingerprint or face.")
            },
            style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
        )
        if (Passwords.usable()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (Build.VERSION.SDK_INT >= 34) OutlinedButton(onClick = { openFillSettings(ctx, true) }) { Text(if (cred) tr("Passwords and passkeys") else tr("Use for passwords")) }
            if (!auto) OutlinedButton(onClick = { openFillSettings(ctx, false) }) { Text(tr("Use for autofill")) }
        }
    }
}

/** A Taskdesk vault on the phone: open it (the approval), its items, and its level. Closes again when the page goes. */
@Composable
fun PasswordVaultScreen(vm: VaultModel, slug: String, onBack: () -> Unit) {
    val list by Passwords.list.collectAsState()
    val all by Passwords.items.collectAsState()
    val open by Passwords.open.collectAsState()
    val busy by vm.busy.collectAsState()
    val note by vm.note.collectAsState()
    var query by remember { mutableStateOf("") }
    var shown by remember { mutableStateOf<PwItem?>(null) }
    var level by remember { mutableStateOf<String?>(null) }
    // The editor: an item to change, or NEW for a new login.
    var editing by remember { mutableStateOf<PwItem?>(null) }
    var deleting by remember { mutableStateOf<PwItem?>(null) }
    // The vault's archive instead of its items (the web's "Archive (n)" / "Back to the items").
    val archives by Passwords.archive.collectAsState()
    var archive by remember { mutableStateOf(false) }
    var archived by remember { mutableStateOf<PwItem?>(null) }
    var forGood by remember { mutableStateOf<PwItem?>(null) }
    var renaming by remember { mutableStateOf<String?>(null) }
    var dropVault by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf<PwItem?>(null) }
    // Move to a protected vault… (a free vault's banking, shopping and card items, the web's guided split).
    var suggestions by remember(slug) { mutableStateOf<List<dev.taskdesk.mobile.vault.PwSplit>>(emptyList()) }
    var splitting by remember { mutableStateOf(false) }
    val level0 = list?.vaults?.firstOrNull { it.slug == slug }?.level
    val count0 = all[slug]?.items?.size
    LaunchedEffect(slug, level0, count0) { suggestions = if (level0 == "free") vm.splitSuggestions(slug) else emptyList() }
    val p = LocalPalette.current
    DisposableEffect(slug) { onDispose { Passwords.lock() } }
    // Leaving the app closes the vault too.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { Passwords.lock(); shown = null; editing = null }
    val v = list?.vaults?.firstOrNull { it.slug == slug }
    if (v == null) { Page(tr("Passwords"), onBack) { item { Foot(tr("This vault is gone.")) } }; return }
    val unlocked = slug in open && Passwords.key(slug) != null
    val inArchive = archives[slug].orEmpty()
    val items = if (archive) inArchive else all[slug]?.items.orEmpty()
    val hits = SearchMatch.filter(items, query) { i -> listOf(i.title, i.user, i.folder) + i.hosts }
    Page(v.name, onBack) {
        item { NoteRow(note) }
        item {
            Panel {
                Text(PwLevel.label(v.level), fontWeight = FontWeight.SemiBold)
                Text(PwLevel.about(v.level), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Text(counts(v) + (v.from?.let { f -> " · " + (if (f.sync) tr("copied from a connected vault, kept in sync") else tr("copied from a connected vault")) } ?: ""), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (v.keep == null) Text(Passwords.notHere(v.name), color = p.danger, style = MaterialTheme.typography.bodySmall)
                    else if (!unlocked) Button(onClick = { vm.openPasswords(v) }, enabled = busy == null) {
                        Text(tr("Open"), modifier = Modifier.busy(busy == "pw:" + slug))
                    } else {
                        Button(onClick = { editing = NEW }, enabled = busy == null) { Text(tr("Add item")) }
                        OutlinedButton(onClick = { Passwords.lock() }) { Text(tr("Close")) }
                    }
                    OutlinedButton(onClick = { level = v.level }, enabled = busy == null) {
                        Text(tr("Level"), modifier = Modifier.busy(busy == "pwlevel:" + slug))
                    }
                }
                // The vault itself, as on the web's vault page: Rename and Delete vault.
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = { renaming = v.name }, enabled = busy == null) {
                        Text(tr("Rename"), modifier = Modifier.busy(busy == "pwrename:" + slug))
                    }
                    OutlinedButton(onClick = { dropVault = true }, enabled = busy == null) {
                        Text(tr("Delete vault"), color = p.danger, modifier = Modifier.busy(busy == "pwdropvault:" + slug))
                    }
                }
                if (v.level == "free" && suggestions.isNotEmpty()) {
                    Text(tr("{n} items look like banking, shopping or cards.", "n" to suggestions.size), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    OutlinedButton(onClick = { splitting = true }, enabled = busy == null) { Text(tr("Move to a protected vault…")) }
                }
                if (inArchive.isNotEmpty() || archive) TextButton(onClick = { archive = !archive; query = "" }) {
                    Text(if (archive) tr("Back to the items") else tr("Archive ({n})", "n" to inArchive.size))
                }
            }
        }
        item {
            SearchField(query, { query = it }, tr("Search passwords"), Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
        }
        if (hits.isEmpty()) item {
            if (query.isNotBlank()) SearchEmpty(query, tr("passwords"), { query = "" })
            else Foot(if (archive) tr("The archive is empty.") else tr("Nothing in this vault yet."))
        }
        hits.forEach { i ->
            item(key = "pwi-" + i.id) {
                Row(Modifier.fillMaxWidth().clickable { if (archive) archived = i else shown = i }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(highlighted(i.title, query, searchHitColor()), maxLines = 1)
                        i.user?.takeIf { it.isNotEmpty() && i.kind == "login" }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 1) }
                        Text(subtitle(i), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1)
                    }
                    if ("otp" in i.has && !archive) RowCode(v.slug, i, unlocked)
                }
            }
        }
        item { Foot(tr("Open shows the logins on this phone after your fingerprint or face; the vault closes when you leave this page or after 5 minutes. While it is open you can add, change and delete logins here; every change is sealed on this phone, and Taskdesk keeps earlier versions.")) }
    }
    shown?.let { i ->
        ItemDialog(
            vm, v, i, unlocked,
            // Shut, the editor changes the title and the folder only (and a passkey never more than its title, notes, folder).
            onEdit = { shown = null; editing = i },
            onDelete = { shown = null; deleting = i },
            onMove = if (unlocked && (list?.vaults?.size ?: 0) > 1) ({ shown = null; moving = i }) else null,
        ) { shown = null }
    }
    editing?.let { i -> ItemEditor(vm, v, i.takeIf { it !== NEW }, busy != null) { editing = null } }
    deleting?.let { i ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text(tr("Delete {name}?", "name" to i.title.ifEmpty { tr("this item") })) },
            text = { Text(tr("It goes to the vault's archive; you can bring it back in Settings › Passwords and keys.")) },
            confirmButton = { TextButton(onClick = { deleting = null; vm.deletePassword(v, i) }) { Text(tr("Delete"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text(tr("Cancel")) } },
        )
    }
    moving?.let { i -> MoveDialog(v, i, onDismiss = { moving = null }) { to -> moving = null; vm.movePassword(v, i, to) } }
    if (splitting) SplitDialog(vm, v.slug, v.name, suggestions) { moved -> splitting = false; if (moved) suggestions = emptyList() }
    // An archived item: Restore, or Delete for good (asked again, then the fingerprint, face or screen lock).
    archived?.let { i ->
        AlertDialog(
            onDismissRequest = { archived = null },
            title = { Text(i.title.ifEmpty { tr("this item") }) },
            text = { Text(subtitle(i)) },
            confirmButton = { TextButton(onClick = { archived = null; vm.restorePassword(v, i) }) { Text(tr("Restore")) } },
            dismissButton = { TextButton(onClick = { archived = null; forGood = i }) { Text(tr("Delete for good"), color = p.danger) } },
        )
    }
    forGood?.let { i ->
        AlertDialog(
            onDismissRequest = { forGood = null },
            title = { Text(tr("Delete {name} for good? This cannot be undone.", "name" to i.title.ifEmpty { tr("this item") })) },
            confirmButton = { TextButton(onClick = { forGood = null; vm.deletePasswordForGood(v, i) }) { Text(tr("Delete for good"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { forGood = null }) { Text(tr("Cancel")) } },
        )
    }
    renaming?.let { name ->
        AlertDialog(
            onDismissRequest = { renaming = null },
            title = { Text(tr("Rename")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(name, { renaming = it }, singleLine = true, label = { Text(tr("New vault name")) }, modifier = Modifier.fillMaxWidth())
                    Text(tr("Agents and your phone keep using it under its id {id}.", "id" to v.slug), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            },
            confirmButton = { TextButton(onClick = { renaming = null; vm.renamePasswordVault(v, name) }, enabled = name.isNotBlank() && name.trim() != v.name) { Text(tr("Rename")) } },
            dismissButton = { TextButton(onClick = { renaming = null }) { Text(tr("Cancel")) } },
        )
    }
    if (dropVault) {
        AlertDialog(
            onDismissRequest = { dropVault = false },
            title = { Text(tr("Delete {name} and every item in it? This cannot be undone.", "name" to v.name)) },
            confirmButton = { TextButton(onClick = { dropVault = false; vm.deletePasswordVault(v) { onBack() } }) { Text(tr("Delete vault"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { dropVault = false }) { Text(tr("Cancel")) } },
        )
    }
    level?.let { cur -> LevelDialog(v, cur, onDismiss = { level = null }) { to -> level = null; if (to != v.level) vm.setPasswordLevel(v, to) } }
}

private fun subtitle(i: PwItem): String = when (i.kind) {
    "card" -> listOfNotNull(i.last4?.let { "•••• $it" }, i.exp, i.folder).joinToString(" · ").ifEmpty { tr("Card") }
    "note" -> tr("Note") + (i.folder?.let { " · $it" } ?: "")
    "passkey" -> listOfNotNull("Passkey", i.user?.takeIf { it.isNotEmpty() }, i.hosts.firstOrNull(), i.folder).joinToString(" · ")
    else -> listOfNotNull(i.hosts.firstOrNull(), i.folder).joinToString(" · ").ifEmpty { tr("Login") }
}

/** Copies a secret: marked sensitive (Android 13+ hides it in the clipboard preview), cleared after a minute. Also
 *  Settings › Passwords and keys › Keys' Copy (SettingsSections.kt). */
internal fun copySecret(ctx: Context, label: String, value: String) {
    val cm = ctx.getSystemService(ClipboardManager::class.java) ?: return
    val clip = ClipData.newPlainText(label, value)
    clip.description.extras = PersistableBundle().apply { putBoolean(if (Build.VERSION.SDK_INT >= 33) ClipDescription.EXTRA_IS_SENSITIVE else "android.content.extra.IS_SENSITIVE", true) }
    cm.setPrimaryClip(clip)
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
        runCatching { if (cm.primaryClip?.getItemAt(0)?.text?.toString() == value) cm.clearPrimaryClip() }
    }, 60_000)
}

/** Marks "a new login" for the editor. */
private val NEW = PwItem(id = "")

/**
 * Add item and Edit (the web's item form, the iPhone's PwItemEditor): a new item is a Login, a Card or a Note. A login
 * has its website, username, password ("Generate a strong password"), one-time code secret; a card its number, name,
 * expiry, security code and billing ZIP; every kind its notes and folder. A passkey changes only its title, notes and
 * folder, never its key or site. Only what changed goes to the server, each secret sealed on this phone.
 */
@Composable
private fun ItemEditor(vm: VaultModel, v: PwVault, item: PwItem?, busy: Boolean, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    val open = Passwords.key(v.slug) != null
    val old = remember(item?.id, open) { item?.takeIf { open }?.let { runCatching { Passwords.secrets(v.slug, it) }.getOrNull() } }
    val start = old?.let { PwEdit.values(it) } ?: emptyMap()
    var kind by remember { mutableStateOf(item?.kind ?: "login") }
    var title by remember { mutableStateOf(item?.title.orEmpty()) }
    var url by remember { mutableStateOf(item?.urls?.firstOrNull().orEmpty()) }
    var folder by remember { mutableStateOf(item?.folder.orEmpty()) }
    var username by remember { mutableStateOf(start["username"].orEmpty()) }
    var password by remember { mutableStateOf(start["password"].orEmpty()) }
    var otp by remember { mutableStateOf(start["otp"].orEmpty()) }
    var notes by remember { mutableStateOf(start["notes"].orEmpty()) }
    var number by remember { mutableStateOf(old?.card?.number.orEmpty()) }
    var cardName by remember { mutableStateOf(old?.card?.name.orEmpty()) }
    var exp by remember { mutableStateOf(PwEdit.expText(old?.card)) }
    var cvc by remember { mutableStateOf(old?.card?.cvc.orEmpty()) }
    var zip by remember { mutableStateOf(old?.card?.zip.orEmpty()) }
    var show by remember { mutableStateOf(false) }
    // Secrets are typed and changed only with the vault open; shut, an item keeps them and only its title and folder change.
    val secrets = open || item == null
    val canSave = !busy && when (kind) {
        "card" -> title.isNotBlank() || number.isNotBlank()
        "note" -> title.isNotBlank() || notes.isNotBlank()
        "passkey" -> true
        else -> title.isNotBlank() || url.isNotBlank() || username.isNotBlank()
    }
    val hidden = if (show) VisualTransformation.None else PasswordVisualTransformation()
    AlertDialog(
        onDismissRequest = onDone,
        modifier = Modifier.widthIn(max = 560.dp),
        title = { Text(if (item == null) tr("Add item") else item.title.ifEmpty { tr("Login") }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (item == null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    listOf("login" to tr("Login"), "card" to tr("Card"), "note" to tr("Note")).forEach { (k, label) ->
                        Row(Modifier.clickable { kind = k }, verticalAlignment = Alignment.CenterVertically) { RadioButton(kind == k, { kind = k }); Text(label) }
                    }
                }
                OutlinedTextField(title, { title = it }, label = { Text(tr("Title")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (kind == "passkey") Text(tr("A passkey for {site}. It was made on your phone and signs in there: the phone app is your phone's passkey provider. Agents never use it.", "site" to (item?.hosts?.firstOrNull() ?: tr("a site"))), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                if (kind == "login") {
                    OutlinedTextField(url, { url = it }, label = { Text(tr("Website")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                    if (secrets) {
                        OutlinedTextField(username, { username = it }, label = { Text(tr("Username")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(
                            password, { password = it }, label = { Text(tr("Password")) }, singleLine = true,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = if (show) FontFamily.Monospace else null),
                            visualTransformation = hidden, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth(),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            TextButton(onClick = { show = !show }) { Text(if (show) tr("Hide") else tr("Show")) }
                            TextButton(onClick = { copySecret(ctx, tr("Password"), password) }, enabled = password.isNotEmpty()) { Text(tr("Copy")) }
                        }
                        TextButton(onClick = { password = PwEdit.generate(); show = true }) { Text(tr("Generate a strong password")) }
                        OutlinedTextField(otp, { otp = it }, label = { Text(tr("One-time code secret")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                }
                if (kind == "card" && secrets) {
                    OutlinedTextField(number, { number = it }, label = { Text(tr("Card number")) }, singleLine = true, visualTransformation = hidden, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(cardName, { cardName = it }, label = { Text(tr("Name on card")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(exp, { exp = it }, label = { Text(tr("Expiry MM/YY")) }, singleLine = true, modifier = Modifier.weight(1f))
                        OutlinedTextField(cvc, { cvc = it }, label = { Text(tr("Security code")) }, singleLine = true, visualTransformation = hidden, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), modifier = Modifier.weight(1f))
                    }
                    OutlinedTextField(zip, { zip = it }, label = { Text(tr("Billing ZIP")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    TextButton(onClick = { show = !show }) { Text(if (show) tr("Hide") else tr("Show")) }
                }
                if (secrets) OutlinedTextField(notes, { notes = it }, label = { Text(tr("Notes")) }, minLines = 3, modifier = Modifier.fillMaxWidth())
                else Text(tr("Saved and sealed. Open the vault to see them."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                OutlinedTextField(folder, { folder = it }, label = { Text(tr("Folder (optional)")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                item?.versions?.takeIf { it > 0 }?.let { n -> Text(if (n == 1) tr("1 earlier version kept in Taskdesk.") else tr("{n} earlier versions kept in Taskdesk.", "n" to n), style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
            }
        },
        confirmButton = {
            TextButton(enabled = canSave, onClick = {
                val values = when {
                    !secrets -> emptyMap()
                    kind == "login" -> mapOf("username" to username, "password" to password, "otp" to otp.trim(), "notes" to notes)
                    else -> mapOf("notes" to notes)
                }
                val card = if (kind == "card" && secrets) listOf(number, cardName, exp, cvc, zip) else null
                vm.savePassword(v, item, kind, title, if (kind == "login") url else item?.urls?.firstOrNull().orEmpty(), folder, values, card) { ok -> if (ok) onDone() }
            }) { Text(tr("Save"), modifier = Modifier.busy(busy)) }
        },
        dismissButton = { TextButton(onClick = onDone) { Text(tr("Cancel")) } },
    )
}

/** Move to…: the person's other vaults; moving needs this vault open (the phone seals the item again for the target). */
@Composable
private fun MoveDialog(v: PwVault, i: PwItem, onDismiss: () -> Unit, onPick: (PwVault) -> Unit) {
    val list by Passwords.list.collectAsState()
    val p = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Move {name} to", "name" to i.title.ifEmpty { tr("this item") })) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                list?.vaults.orEmpty().filter { it.slug != v.slug }.forEach { t ->
                    Column(Modifier.fillMaxWidth().clickable { onPick(t) }.padding(vertical = 8.dp)) {
                        Text(t.name)
                        Text(PwLevel.label(t.level), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}

/**
 * Move to a protected vault… (the web's GuidedSplit): a free vault's items that look like banking, shopping or cards,
 * all picked at first; into one of the protected vaults or a new one (POST /api/passwords/move-many). Also right after
 * an import into a free vault.
 */
@Composable
internal fun SplitDialog(vm: VaultModel, from: String, fromName: String, suggestions: List<dev.taskdesk.mobile.vault.PwSplit>, onDone: (Boolean) -> Unit) {
    val list by Passwords.list.collectAsState()
    val busy by vm.busy.collectAsState()
    val p = LocalPalette.current
    val targets = list?.vaults.orEmpty().filter { it.level != "free" && it.slug != from }
    var picked by remember { mutableStateOf(suggestions.map { it.id }.toSet()) }
    var dest by remember { mutableStateOf(targets.firstOrNull()?.slug) }
    val protectedWord = tr("Protected")
    var newName by remember { mutableStateOf(protectedWord) }
    var newLevel by remember { mutableStateOf("approval") }
    AlertDialog(
        onDismissRequest = { onDone(false) },
        modifier = Modifier.widthIn(max = 560.dp),
        title = { Text(tr("Protect banking, shopping and cards?")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(tr("These {n} items are in {vault} (agents fill without asking). Uncheck any you want to keep there, then move the rest in one step.", "n" to suggestions.size, "vault" to fromName), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(onClick = { picked = suggestions.map { it.id }.toSet() }) { Text(tr("Select all")) }
                    TextButton(onClick = { picked = emptySet() }) { Text(tr("Select none")) }
                }
                suggestions.forEach { sg ->
                    Row(Modifier.fillMaxWidth().clickable { picked = if (sg.id in picked) picked - sg.id else picked + sg.id }, verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.Checkbox(sg.id in picked, { on -> picked = if (on) picked + sg.id else picked - sg.id })
                        Column(Modifier.weight(1f)) {
                            Text(sg.title, maxLines = 1)
                            Text(listOfNotNull(sg.host, splitCategory(sg.category)).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1)
                        }
                    }
                }
                Text(tr("Move into"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
                targets.forEach { t ->
                    Row(Modifier.fillMaxWidth().clickable { dest = t.slug }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(dest == t.slug, { dest = t.slug }); Text("${t.name} (${PwLevel.label(t.level)})")
                    }
                }
                Row(Modifier.fillMaxWidth().clickable { dest = null }, verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(dest == null, { dest = null }); Text(tr("New protected vault…"))
                }
                if (dest == null) {
                    OutlinedTextField(newName, { newName = it }, singleLine = true, label = { Text(tr("Vault name")) }, modifier = Modifier.fillMaxWidth())
                    listOf("approval", "never").forEach { l ->
                        Row(Modifier.fillMaxWidth().clickable { newLevel = l }, verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(newLevel == l, { newLevel = l }); Text(PwLevel.label(l))
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = busy == null && picked.isNotEmpty() && (dest != null || newName.isNotBlank()), onClick = {
                vm.moveMany(from, suggestions.map { it.id }.filter { it in picked }, dest, newName, newLevel) { ok -> if (ok) onDone(true) }
            }) { Text(tr("Move {n} items", "n" to picked.size), modifier = Modifier.busy(busy == "pwmovemany:" + from)) }
        },
        dismissButton = { TextButton(onClick = { onDone(false) }) { Text(tr("Not now")) } },
    )
}

private fun splitCategory(c: String): String? = when (c) { "card" -> tr("Card"); "banking" -> tr("Banking"); "shopping" -> tr("Shopping"); else -> null }

@Composable
private fun ItemDialog(vm: VaultModel, v: PwVault, i: PwItem, unlocked: Boolean, onEdit: (() -> Unit)?, onDelete: () -> Unit, onMove: (() -> Unit)?, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    val secrets: PwSecrets? = remember(i.id, unlocked) { if (unlocked) runCatching { Passwords.secrets(v.slug, i) }.getOrNull() else null }
    var reveal by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text(i.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (i.hosts.isNotEmpty()) Text(i.hosts.joinToString(", "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                i.folder?.let { Text(tr("Folder: {name}", "name" to it), style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                if (secrets == null) {
                    // Shut: what is saved shows as dots, so nothing looks empty.
                    i.user?.takeIf { it.isNotEmpty() }?.let { Saved(tr("Username"), it) } ?: run { if ("username" in i.has) Saved(tr("Username"), "••••••••") }
                    if ("password" in i.has) Saved(tr("Password"), "••••••••••")
                    if ("otp" in i.has) Saved(tr("One-time code"), "••• •••", mono = true)
                    if ("card" in i.has) Saved(tr("Card number"), "•••• ${i.last4.orEmpty()}", mono = true)
                    if ("notes" in i.has) Saved(tr("Notes"), "••••••")
                    Text(if (v.keep == null) Passwords.notHere(v.name) else tr("Saved and sealed. Open the vault to see them."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    if (v.keep != null) Button(onClick = { vm.openPasswords(v) }) { Text(tr("Open")) }
                } else {
                    secrets.username?.let { Field(tr("Username"), it, ctx) }
                    secrets.password?.let { pw -> Field(tr("Password"), if (reveal) pw else "•".repeat(pw.length.coerceIn(8, 16)), ctx, copyValue = pw, mono = reveal, extra = { TextButton(onClick = { reveal = !reveal }) { Text(if (reveal) tr("Hide") else tr("Show")) } }) }
                    secrets.otp?.let { OtpField(it, ctx) }
                    secrets.card?.let { c ->
                        Field(tr("Card number"), if (reveal) c.number.chunked(4).joinToString(" ") else "•••• ${c.number.takeLast(4)}", ctx, copyValue = c.number, mono = true, extra = { TextButton(onClick = { reveal = !reveal }) { Text(if (reveal) tr("Hide") else tr("Show")) } })
                        c.name?.let { Field(tr("Name on card"), it, ctx) }
                        if (c.expMonth != null && c.expYear != null) Field(tr("Expires"), "${c.expMonth}/${c.expYear}", ctx)
                        c.cvc?.let { Field(tr("Security code"), if (reveal) it else "•••", ctx, copyValue = it, mono = true) }
                        c.zip?.let { Field(tr("ZIP"), it, ctx) }
                    }
                    secrets.notes?.let { Field(tr("Notes"), it, ctx) }
                    if (secrets == PwSecrets()) Text(tr("This item has no secret fields."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        },
        confirmButton = { TextButton(onClick = onDone) { Text(tr("Done")) } },
        dismissButton = {
            Row {
                TextButton(onClick = onDelete) { Text(tr("Delete"), color = p.danger) }
                if (onMove != null) TextButton(onClick = onMove) { Text(tr("Move to…")) }
                if (onEdit != null) TextButton(onClick = onEdit) { Text(tr("Edit")) }
            }
        },
    )
}

@Composable
private fun Field(label: String, value: String, ctx: Context, copyValue: String = value, mono: Boolean = false, extra: (@Composable () -> Unit)? = null) {
    val p = LocalPalette.current
    Column {
        Text(label, style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(value, fontFamily = if (mono) FontFamily.Monospace else null, modifier = Modifier.weight(1f))
            extra?.invoke()
            TextButton(onClick = { copySecret(ctx, label, copyValue) }) { Text(tr("Copy")) }
        }
    }
}

/** A saved field while the vault is shut: its label and dots. */
@Composable
private fun Saved(label: String, value: String, mono: Boolean = false) {
    val p = LocalPalette.current
    Column {
        Text(label, style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
        Text(value, fontFamily = if (mono) FontFamily.Monospace else null)
    }
}

/** A list row's code: dots while the vault is shut, the live code once open (a tap on the row shows and copies it). */
@Composable
private fun RowCode(slug: String, i: PwItem, unlocked: Boolean) {
    val p = LocalPalette.current
    val secret = remember(i.id, unlocked) { if (unlocked) runCatching { Passwords.secrets(slug, i).otp }.getOrNull() else null }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    if (secret != null) LaunchedEffect(secret) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val code = secret?.let { runCatching { Totp.code(it, now) }.getOrNull() }
    Text(code?.chunked(3)?.joinToString(" ") ?: "••• •••", fontFamily = FontFamily.Monospace, color = if (code != null) p.ink else p.inkFaint)
}

@Composable
private fun OtpField(secret: String, ctx: Context) {
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(secret) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val code = runCatching { Totp.code(secret, now) }.getOrNull()
    if (code == null) Field(tr("One-time code"), tr("Not a valid secret"), ctx, copyValue = secret)
    else Field(tr("One-time code · {n} s", "n" to Totp.secondsLeft(secret, now)), code.chunked(3).joinToString(" "), ctx, copyValue = code, mono = true)
}

@Composable
private fun LevelDialog(v: PwVault, current: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    var pick by remember { mutableStateOf(current) }
    val p = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Level of {name}", "name" to v.name)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                PwLevel.all.forEach { l ->
                    Row(Modifier.fillMaxWidth().clickable { pick = l }.padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                        RadioButton(pick == l, { pick = l })
                        Column(Modifier.padding(top = 10.dp)) {
                            Text(PwLevel.label(l), fontWeight = FontWeight.SemiBold)
                            Text(PwLevel.about(l), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                        }
                    }
                }
                Spacer(Modifier.size(4.dp))
                if (PwLevel.rank(pick) < PwLevel.rank(current)) Text(tr("Less protection: this phone opens the vault's key with your fingerprint or face and hands it to your Taskdesk for this change."), style = MaterialTheme.typography.bodySmall, color = p.danger)
            }
        },
        confirmButton = { TextButton(onClick = { onPick(pick) }, enabled = pick != current) { Text(tr("Change")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}
