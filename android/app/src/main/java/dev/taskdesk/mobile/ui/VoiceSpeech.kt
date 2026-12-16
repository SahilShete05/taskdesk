package dev.taskdesk.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.LanguageAdd
import dev.taskdesk.mobile.Lang
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.SpeechRules
import dev.taskdesk.mobile.api.SpeechCleanup
import dev.taskdesk.mobile.api.SpeechModelRef
import dev.taskdesk.mobile.api.SpeechStatus
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import kotlinx.coroutines.launch

// Settings › Voice as the web shows it (web/VoiceSettings.tsx, server/routes/speech.ts): the speech service of the server or
// computer (Automatic, Off, its local models with their download, the cloud services and the person's key for one), the
// "Use Gemini" recommendation, the Advanced switches with the clean-up model, and the language search. The phone only shows
// and asks: downloads run on the server, and a key typed here goes straight into its call (never kept, shown or logged).

/** The Speech service row: opens [SpeechServicePage]; a server before it shows only where speech becomes text. */
@Composable
internal fun SpeechServiceRow(s: SpeechSettings, isServer: Boolean, offline: Boolean, open: () -> Unit, useGemini: () -> Unit) {
    val st = s.status
    if (st == null) {
        // Android has one engine: Taskdesk makes the final text (on the server or your computer).
        InfoRow(tr(SettingsTree.Voice.TRANSCRIBE_WITH), if (isServer) tr("Taskdesk (server)") else tr("Taskdesk (your computer)"))
        return
    }
    SettingsRow(tr(SettingsTree.Voice.TRANSCRIBE_WITH), value = SpeechRules.summary(st, s.prefs), enabled = !offline, onClick = open)
    SpeechRules.alert(st, s.prefs, isServer)?.let { SetFoot(it) }
    if (SpeechRules.recommend(st)) GeminiRecommend(!offline && s.ready, useGemini)
}

/** The recommendation while no cloud service transcribes: the cloud is more accurate, and Gemini is free to start. */
@Composable
internal fun GeminiRecommend(enabled: Boolean, use: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp)) {
        HelpText(tr("For the best transcripts, use a paid cloud service. Recommended: Gemini, free to start without a card."))
        TextButton(onClick = use, enabled = enabled, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) { Text(tr("Use Gemini"), fontWeight = FontWeight.SemiBold) }
    }
}

/** Picks a cloud service the web's way: one without a key asks for the key first (switching only once it works); a custom
 *  address may need none. `askKey`: opens the key dialog for picking. */
internal suspend fun pickSpeech(s: SpeechSettings, v: String, askKey: (SpeechStatus.Cloud) -> Unit) {
    val st = s.status ?: return
    if (v == SpeechRules.value(s.prefs)) return
    if (v.startsWith("cloud:")) {
        val provider = v.removePrefix("cloud:")
        val c = st.cloud.firstOrNull { it.id == provider }
        if (c != null && !c.hasKey && st.keysHere && provider != "custom") return askKey(c)
        val cur = s.prefs.cloud?.takeIf { it.provider == provider }
        val cloud = buildMap<String, Any?> { put("provider", provider); cur?.model?.let { put("model", it) }; cur?.url?.let { put("url", it) } }
        s.put(mapOf("engine" to "cloud", "cloud" to cloud), s.prefs.copy(engine = "cloud", cloud = dev.taskdesk.mobile.api.SpeechCloudPref(provider, cur?.model, cur?.url)))
        return
    }
    if (v.startsWith("local:")) return s.useModel(v.removePrefix("local:"))
    s.put(mapOf("engine" to v), s.prefs.copy(engine = v))
}

/** Settings › Voice › Speech service: the server's (or computer's) choice, as on the web: Automatic, Off, its local
 *  models and the cloud services, with the cloud service's address and key below. */
@Composable
internal fun SpeechServicePage(s: SpeechSettings, isServer: Boolean, offline: Boolean, onBack: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var askKey by remember { mutableStateOf<SpeechStatus.Cloud?>(null) }
    var changeKey by remember { mutableStateOf(false) }
    val st = s.status
    val prefs = s.prefs
    var url by remember { mutableStateOf(prefs.cloud?.url.orEmpty()) }
    fun pick(v: String) { scope.launch { pickSpeech(s, v) { askKey = it } } }
    SettingsPage(tr(SettingsTree.Voice.TRANSCRIBE_WITH), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            if (st == null) return@LazyColumn
            val value = SpeechRules.value(prefs)
            item { Head(if (isServer) tr("Taskdesk (server)") else tr("Taskdesk (your computer)")) }
            if ((prefs.engine ?: "auto") == "auto") item { OptionRow(tr("Automatic"), SpeechRules.autoName(st), value == "auto", !offline) { pick("auto") } }
            item { OptionRow(tr("Off"), null, value == "off", !offline) { pick("off") } }
            if (st.apple?.available == true) item { OptionRow(SpeechRules.APPLE, tr("On this Mac"), value == "apple", !offline) { pick("apple") } }
            items(SpeechRules.localModels(st), key = { it.id }) { m ->
                OptionRow(m.name, SpeechRules.modelLine(m, st.apple?.available == true), value == "local:" + m.id, !offline && (m.state == "installed" || st.canDownload)) { pick("local:" + m.id) }
            }
            item { SetFoot(SpeechRules.sub(st, prefs, isServer)) }

            item { Head(tr("Cloud · most accurate")) }
            items(st.cloud, key = { "cloud:" + it.id }) { c ->
                OptionRow(SpeechRules.cloudName(c), if (c.id == SpeechRules.RECOMMENDED_CLOUD) tr("Recommended · free to start") else null, value == "cloud:" + c.id, !offline) { pick("cloud:" + c.id) }
            }
            if (SpeechRules.recommend(st)) item { GeminiRecommend(!offline) { pick("cloud:" + SpeechRules.RECOMMENDED_CLOUD) } }

            SpeechRules.cloudInUse(st, prefs)?.let { c ->
                item { Head(SpeechRules.cloudName(c)) }
                if (c.id == "custom") item {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        OutlinedTextField(
                            value = url, onValueChange = { url = it }, singleLine = true, label = { Text(tr("Address")) },
                            placeholder = { Text("http://localhost:8000/v1") }, // i18n-ignore: an example address
                            enabled = !offline, modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                            keyboardActions = KeyboardActions(onDone = {
                                if (url != prefs.cloud?.url.orEmpty()) scope.launch { s.put(mapOf("cloud" to mapOf("provider" to c.id, "url" to url)), prefs.copy(cloud = dev.taskdesk.mobile.api.SpeechCloudPref(c.id, prefs.cloud?.model, url))) }
                            }),
                        )
                        HelpText(tr("An OpenAI-compatible speech-to-text server, e.g. http://localhost:8000/v1"))
                    }
                }
                if (c.id == "gemini") item {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(tr("Free tier"), color = p.ink)
                        HelpText(tr("A key from Google AI Studio (aistudio.google.com) of a personal Google account transcribes free, without a card (work accounts often need billing). Google may use free-tier audio to improve its products; with billing it does not."))
                    }
                }
                val label = tr("{name} key", "name" to c.label)
                if (st.keysHere) {
                    item { SettingsRow(label, value = if (c.hasKey) tr("Saved") else tr("Not set"), enabled = !offline && s.setKey != null, chevron = false) { changeKey = true } }
                    item { TextButtonRow(if (c.hasKey) tr("Change key…") else tr("Add key…"), !offline && s.setKey != null) { changeKey = true } }
                    item { SetFoot(if (c.hasKey) tr("Saved and checked.") else if (c.id == "custom") tr("Only if your server needs one.") else tr("Needed to transcribe with {name}.", "name" to c.label)) }
                } else {
                    item { InfoRow(label, if (c.hasKey) tr("Saved") else tr("Not set")) }
                    if (!c.hasKey) item { SetFoot(tr("On this server the key goes into /etc/taskdesk/env as TASKDESK_SECRET_{name}", "name" to c.key)) }
                }
            }
            item { NoteRow(s.note) }
            item { Spacer8() }
        }
    }
    askKey?.let { c ->
        SpeechKeyDialog(s, c, url, picking = true, onClose = { askKey = null }) {
            scope.launch { s.put(mapOf("engine" to "cloud", "cloud" to mapOf("provider" to c.id)), s.prefs.copy(engine = "cloud", cloud = dev.taskdesk.mobile.api.SpeechCloudPref(c.id))) }
        }
    }
    if (changeKey) st?.let { SpeechRules.cloudInUse(it, prefs) }?.let { c ->
        SpeechKeyDialog(s, c, url, picking = false, onClose = { changeKey = false }) { scope.launch { s.refresh() } }
    }
}

/** One choice of the Speech service page: its name, a second line, and a tick when it is in use. */
@Composable
private fun OptionRow(title: String, sub: String?, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, color = if (enabled) p.ink else p.inkFaint, fontWeight = if (selected) FontWeight.SemiBold else null)
            if (!sub.isNullOrEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (selected) Icon(Icons.Filled.Check, null, tint = p.live, modifier = Modifier.size(IconSize.row))
    }
}

@Composable
private fun TextButtonRow(label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) { TextButton(onClick = onClick, enabled = enabled) { Text(label) } }
}

/** Add, change or remove a cloud speech key. The server tries a new key with one second of quiet audio and keeps it only
 *  when the service takes it (a 422 says why). The key lives only in this dialog's field and the one request: it is never
 *  kept on the phone, shown again or logged. `done`: after a key that works (picking: then switch to the service). */
@Composable
internal fun SpeechKeyDialog(s: SpeechSettings, cloud: SpeechStatus.Cloud, url: String, picking: Boolean, onClose: () -> Unit, done: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    DisposableEffect(Unit) { onDispose { key = "" } }
    fun run(value: String) {
        val set = s.setKey ?: return
        busy = if (value.isEmpty()) "remove" else "check"
        error = null
        scope.launch {
            runCatching { set(cloud.id, value, if (cloud.id == "custom") url else null) }
                .onSuccess {
                    key = ""
                    busy = ""
                    s.note = Note(true, if (value.isEmpty()) tr("{name} key removed.", "name" to cloud.label) else if (picking) tr("{name} key works. Speech is now transcribed with {name}.", "name" to cloud.label) else tr("{name} key works and is saved.", "name" to cloud.label))
                    onClose()
                    if (value.isEmpty()) s.refresh() else done()
                }
                .onFailure { busy = ""; error = it.message ?: tr("Did not work") }
        }
    }
    AlertDialog(
        onDismissRequest = { if (busy.isEmpty()) { key = ""; onClose() } },
        title = { Text(if (cloud.hasKey) tr("Change {name} key", "name" to cloud.label) else tr("Add {name} key", "name" to cloud.label)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (picking) tr("{name} needs your API key. Taskdesk tries it with one second of quiet audio and switches to {name} only when {name} takes it.", "name" to cloud.label)
                    else tr("Taskdesk tries the key with one second of quiet audio and saves it only when {name} takes it.", "name" to cloud.label),
                    style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
                )
                SpeechRules.KEY_PAGES[cloud.id]?.let { page ->
                    val ctx = androidx.compose.ui.platform.LocalContext.current
                    Text(
                        tr("{name} API keys", "name" to cloud.label) + " · " + (android.net.Uri.parse(page).host ?: page),
                        color = p.live, style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.clickable { dev.taskdesk.mobile.LinkOpening.open(ctx, page) },
                    )
                }
                OutlinedTextField(
                    value = key, onValueChange = { key = it; error = null }, singleLine = true, enabled = busy.isEmpty(),
                    placeholder = { Text(if (cloud.hasKey) tr("New key") else tr("Paste your {name} key", "name" to cloud.label)) },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onDone = { if (key.isNotBlank() && busy.isEmpty()) run(key.trim()) }),
                    modifier = Modifier.fillMaxWidth(),
                )
                error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
                if (cloud.hasKey) TextButton(onClick = { run("") }, enabled = busy.isEmpty(), contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                    Text(if (busy == "remove") tr("Removing…") else tr("Remove key"), color = p.danger)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { run(key.trim()) }, enabled = key.isNotBlank() && busy.isEmpty()) {
                Text(if (busy == "check") tr("Checking…") else if (picking) tr("Check and use") else tr("Check and save"))
            }
        },
        dismissButton = { TextButton(onClick = { key = ""; onClose() }, enabled = busy.isEmpty()) { Text(tr("Cancel")) } },
    )
}

/** Settings › Voice › Advanced: what happens to a transcript after the speech became text (the web's Advanced). */
@Composable
internal fun VoiceAdvancedBlock(s: SpeechSettings, offline: Boolean) {
    val scope = rememberCoroutineScope()
    val v = SettingsTree.Voice
    val prefs = s.prefs
    val on = s.ready && !offline
    Head(tr(v.ADVANCED))
    SwitchRow(tr(v.SKIP_SILENCE), null, prefs.filterSilence ?: true, on) { x -> scope.launch { s.put(mapOf("filterSilence" to x), s.prefs.copy(filterSilence = x)) } }
    SwitchRow(tr(v.REMOVE_FILLERS), null, prefs.removeFillers ?: true, on) { x -> scope.launch { s.put(mapOf("removeFillers" to x), s.prefs.copy(removeFillers = x)) } }
    val cleanup = prefs.cleanup ?: SpeechCleanup()
    SwitchRow(tr(v.CLEANUP), tr("Fixes punctuation and spoken corrections with a fast model. Only text, never audio."), cleanup.on, on) { x ->
        scope.launch { s.put(mapOf("cleanup" to mapOf("on" to x)), s.prefs.copy(cleanup = cleanup.copy(on = x))) }
    }
    val st = s.status
    if (cleanup.on && st != null && st.cleanupChoices.isNotEmpty()) CleanupModelRow(s, st, cleanup, on)
}

/** The clean-up's model: Automatic (null: a cheap model of the main provider, then the next subscription when that one is
 *  out; the server's `autoCleanupModels`) or one fixed model of the person's providers, as on the web. */
@Composable
private fun CleanupModelRow(s: SpeechSettings, st: SpeechStatus, cleanup: SpeechCleanup, enabled: Boolean) {
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    val rec = st.cleanupDefault
    val current = cleanup.model
    val nameOf = { r: SpeechModelRef -> SpeechRules.modelName(r.model, st.cleanupChoices.firstOrNull { it.provider == r.provider }?.labels.orEmpty()) }
    val autoLabel = rec?.let { tr("Automatic · {model}", "model" to nameOf(it)) } ?: tr("Automatic")
    fun pick(ref: SpeechModelRef?) {
        open = false
        scope.launch {
            s.put(
                mapOf("cleanup" to mapOf("model" to ref?.let { mapOf("provider" to it.provider, "model" to it.model) })),
                s.prefs.copy(cleanup = cleanup.copy(model = ref)),
            )
        }
    }
    Box {
        SettingsRow(tr(SettingsTree.Voice.CLEANUP_MODEL), value = current?.let(nameOf) ?: autoLabel, enabled = enabled, chevron = false) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            DropdownMenuItem(text = { Text(autoLabel, fontWeight = if (current == null) FontWeight.SemiBold else null) }, onClick = { pick(null) })
            st.cleanupChoices.forEach { c ->
                DropdownMenuItem(text = { Text(c.name, style = MaterialTheme.typography.labelMedium, color = LocalPalette.current.inkFaint) }, onClick = {}, enabled = false)
                c.models.forEach { m ->
                    val ref = SpeechModelRef(c.provider, m)
                    DropdownMenuItem(
                        text = { Text(SpeechRules.modelName(m, c.labels), fontWeight = if (ref == current) FontWeight.SemiBold else null) },
                        onClick = { pick(ref) },
                    )
                }
            }
        }
    }
    SetFoot(tr("Automatic: a cheap, fast model of your main AI provider, and the next of your subscriptions when it runs out."))
}

/** Settings › Voice › Languages: the languages you speak (remove one), and "Add a language", which searches every language
 *  the speech engines know (LanguageAdd, the web's search): suggestions first, then all A–Z. */
@Composable
internal fun LanguagesPage(s: SpeechSettings, offline: Boolean, onBack: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    val app = s.state?.appLanguage ?: if (I18n.lang == Lang.DE) "de" else "en"
    val mine = s.prefs.languages.ifEmpty { listOf(app) }
    val offered = SpeechRules.offered(s.status, mine)
    val rows = (offered + mine.filter { it !in offered }).map { LanguageAdd.Row(it, LanguageAdd.nameOf(it), LanguageAdd.native(it)) }
    val searching = query.isNotBlank()
    val device = android.os.LocaleList.getDefault().let { l -> (0 until l.size()).map { l.get(it).toLanguageTag() } }
    val (suggested, rest) = LanguageAdd.list(if (searching) rows else rows.filter { it.code !in mine }, query, LanguageAdd.suggest(offered, device))
    fun set(next: List<String>) {
        val stored = if (next.size == 1 && next[0] == app) emptyList() else next
        scope.launch { s.put(mapOf("languages" to stored, "language" to "auto"), s.prefs.copy(languages = stored)) }
    }
    SettingsPage(tr(SettingsTree.Voice.LANGUAGES), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item {
                OutlinedTextField(
                    value = query, onValueChange = { query = it }, singleLine = true, placeholder = { Text(tr("Search languages")) },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
                )
            }
            if (!searching) {
                items(mine, key = { "mine:$it" }) { code ->
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(LanguageAdd.nameOf(code), color = p.ink, modifier = Modifier.weight(1f))
                        // The last language stays: dictation needs one.
                        if (mine.size > 1) IconButton(onClick = { set(mine - code) }, enabled = s.ready && !offline) {
                            Icon(Icons.Filled.Close, tr("Remove {name}", "name" to LanguageAdd.nameOf(code)), tint = p.inkFaint, modifier = Modifier.size(IconSize.row))
                        }
                    }
                }
                item {
                    SetFoot(
                        if (mine.size == 1) tr("Always transcribed as {lang}. Add a language if you also speak another one.", "lang" to LanguageAdd.nameOf(mine[0]))
                        else tr("Taskdesk detects which of these languages you speak."),
                    )
                }
            }
            if (suggested.isNotEmpty()) {
                item { Head(tr("Suggested")) }
                items(suggested, key = { "s:" + it.code }) { r -> LanguageRow(r, r.code in mine, s.ready && !offline) { query = ""; set(mine + r.code) } }
            }
            item { Head(if (searching) tr("Add a language") else tr("All languages")) }
            items(rest, key = { "a:" + it.code }) { r -> LanguageRow(r, r.code in mine, s.ready && !offline) { query = ""; set(mine + r.code) } }
            if (rest.isEmpty() && suggested.isEmpty()) item { SetFoot(tr("No language matches “{q}”.", "q" to query.trim())) }
            item { NoteRow(s.note) }
            item { Spacer8() }
        }
    }
}

/** A language to add, or one that is already yours (found by the search too, shown as Added). */
@Composable
private fun LanguageRow(r: LanguageAdd.Row, added: Boolean, enabled: Boolean, add: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled && !added, onClick = add).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(r.name, color = p.ink, modifier = Modifier.weight(1f))
        if (added) {
            Icon(Icons.Filled.Check, null, tint = p.inkFaint, modifier = Modifier.size(IconSize.inline))
            Text(tr("Added"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 4.dp))
        } else if (r.native.isNotEmpty() && !r.native.equals(r.name, ignoreCase = true)) {
            Text(r.native, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
    }
}
