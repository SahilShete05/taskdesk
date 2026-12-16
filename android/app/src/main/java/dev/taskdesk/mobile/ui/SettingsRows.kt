package dev.taskdesk.mobile.ui

import android.Manifest
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.ui.text.style.TextOverflow
import dev.taskdesk.mobile.FolderSearch
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.Lang
import dev.taskdesk.mobile.Recorder
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.api.Folder
import dev.taskdesk.mobile.api.ProfilePicture
import dev.taskdesk.mobile.api.SpeechPrefs
import dev.taskdesk.mobile.api.SpeechSnippet
import dev.taskdesk.mobile.api.SpeechState
import dev.taskdesk.mobile.api.SpeechStatus
import dev.taskdesk.mobile.api.SpeechTestResult
import dev.taskdesk.mobile.LanguageAdd
import dev.taskdesk.mobile.SpeechRules
import dev.taskdesk.mobile.api.SpeechWord
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.io.ByteArrayOutputStream

// The rows of Settings › Profile, Sessions, Voice and AI providers that read and write the person's own server settings
// (the web's, on every device): GET/POST /api/settings/personal, /api/profile-picture, /api/speech/prefs.

/** The person's own switches of Settings › Sessions (and AI providers' Compact long chats at): loaded when the page opens, saved one key at a time. */
internal class PersonalSettings(
    private val load: (suspend () -> JsonObject)?,
    private val save: (suspend (String, Any?) -> JsonObject)?,
) {
    var values by mutableStateOf<JsonObject?>(null)
    var note by mutableStateOf<Note?>(null)
    val ready: Boolean get() = values != null && save != null

    fun bool(key: String, default: Boolean): Boolean = (values?.get(key) as? JsonPrimitive)?.booleanOrNull ?: default
    fun text(key: String): String? = (values?.get(key) as? JsonPrimitive)?.contentOrNull

    suspend fun read() { values = runCatching { load?.invoke() }.getOrNull() }

    /** At once on screen, then on the server; back as it was (with the server's words) when it did not work. */
    /** `undo`: the switch's name when the toast offers Undo (as the web's, App.tsx `record`), null for none. */
    suspend fun put(key: String, value: Any?, undo: String? = null) {
        val was = values ?: return
        val shown = when (value) { is Boolean -> JsonPrimitive(value); is String -> JsonPrimitive(value); else -> JsonPrimitive(null as String?) }
        values = JsonObject(was + (key to shown))
        runCatching { save?.invoke(key, value) }
            .onSuccess {
                values = it ?: values; note = null
                if (undo != null && value is Boolean) dev.taskdesk.mobile.SettingsUndo.record(tr(if (value) "{name} on" else "{name} off", "name" to tr(undo))) { put(key, !value) }
            }
            .onFailure { values = was; note = Note(false, it.message ?: tr("Did not work")) }
    }
}

@Composable
internal fun rememberPersonalSettings(actions: SettingsActions): PersonalSettings {
    val s = remember { PersonalSettings(actions.loadPersonal, actions.savePersonal) }
    LaunchedEffect(Unit) { s.read() }
    return s
}

/** A switch of the person's own settings; off until they are loaded. */
@Composable
internal fun PersonalSwitch(s: PersonalSettings, key: String, default: Boolean, title: String, sub: String?, offline: Boolean, undo: String? = null) {
    val scope = rememberCoroutineScope()
    SwitchRow(title, sub, s.bool(key, default), s.ready && !offline) { on -> scope.launch { s.put(key, on, undo) } }
}

/**
 * Default folder: the folder a new task with the Automatic folder starts in when the message names no project. The
 * dialog searches the folders or takes a typed path, like the web's FolderPicker (FolderSearch).
 */
@Composable
internal fun DefaultFolderRow(s: PersonalSettings, folders: (suspend () -> List<Folder>)?, offline: Boolean) {
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var list by remember { mutableStateOf<List<Folder>>(emptyList()) }
    var q by remember { mutableStateOf("") }
    val current = s.text("defaultFolder")?.takeIf { it.isNotBlank() }
    SettingsRow(
        tr(SettingsTree.Behavior.DEFAULT_FOLDER), value = current?.trimEnd('/')?.substringAfterLast('/') ?: tr("No default folder"),
        enabled = s.ready && !offline, chevron = false,
    ) {
        open = true
        q = ""
        scope.launch { list = runCatching { folders?.invoke() }.getOrNull().orEmpty() }
    }
    if (open) {
        fun pick(path: String?) { open = false; scope.launch { s.put("defaultFolder", path) } }
        val rows = FolderSearch.rows(list, q)
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(tr(SettingsTree.Behavior.DEFAULT_FOLDER)) },
            text = {
                Column {
                    OutlinedTextField(q, { q = it }, singleLine = true, placeholder = { Text(tr("Search folders, or type a path")) }, modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done))
                    LazyColumn(Modifier.heightIn(max = 360.dp).padding(top = 8.dp)) {
                        if (q.isBlank()) item { FolderPick(tr("No default folder"), null, current == null) { pick(null) } }
                        items(rows, key = { (if (it.typed) "t:" else "f:") + it.path }) { r ->
                            if (r.typed) FolderPick(tr("Use {path}", "path" to r.path), null, false) { pick(r.path) }
                            else FolderPick(r.path.trimEnd('/').substringAfterLast('/'), r.path + if (r.recent) " · " + tr("Recent") else "", r.path == current) { pick(r.path) }
                        }
                        if (rows.isEmpty() && q.isNotBlank()) item { Text(tr("No folder matches."), color = LocalPalette.current.inkFaint, modifier = Modifier.padding(8.dp)) }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { open = false }) { Text(tr("Cancel")) } },
        )
    }
}

@Composable
private fun FolderPick(title: String, sub: String?, on: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, color = p.ink, fontWeight = if (on) FontWeight.SemiBold else null, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (on) Icon(Icons.Filled.Check, null, tint = p.ink, modifier = Modifier.size(IconSize.row))
    }
}

/** Compact long chats at: when a task's conversation gets compacted, 400k or 1M, for all the person's tasks. */
@Composable
internal fun CompactRow(s: PersonalSettings, offline: Boolean) {
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    val full = s.bool("fullContext", false)
    Box {
        SettingsRow(tr(SettingsTree.Accounts.COMPACT), value = if (full) "1M" else "400k", enabled = s.ready && !offline, chevron = false) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            listOf("400k" to false, "1M" to true).forEach { (label, on) ->
                DropdownMenuItem(text = { Text(label, fontWeight = if (on == full) FontWeight.SemiBold else null) }, onClick = { open = false; scope.launch { s.put("fullContext", on) } })
            }
        }
    }
    SetFoot(tr("400k is cheaper and faster per request, 1M keeps more context and uses more of the limits. For all your chats."))
}

/** Settings › Profile › Profile picture (a shared server only): upload one from this phone, or take the sign-in account's.
 *  The row's value says where the picture comes from ("From GitHub"), like the web's `pictureSource` and the iPhone. */
@Composable
internal fun ProfilePictureRow(load: (suspend () -> ProfilePicture)?, save: (suspend (Map<String, Any?>) -> ProfilePicture)?, offline: Boolean, onNote: (Note) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var pic by remember { mutableStateOf<ProfilePicture?>(null) }
    var open by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { pic = runCatching { load?.invoke() }.getOrNull() }
    fun send(body: Map<String, Any?>, done: String) {
        busy = true
        scope.launch {
            runCatching { save?.invoke(body) }
                .onSuccess { pic = it ?: pic; onNote(Note(true, done)) }
                .onFailure { onNote(Note(false, it.message ?: tr("Did not work"))) }
            busy = false
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val data = withContext(Dispatchers.IO) { squarePicture(ctx, uri) }
            if (data == null) onNote(Note(false, tr("Not a picture"))) else send(mapOf("data" to data), tr("Profile picture saved"))
        }
    }
    Box {
        SettingsRow(
            tr(SettingsTree.Profile.PICTURE),
            value = when (pic?.mode) {
                "upload" -> tr("Your own picture")
                "sso" -> pic?.from?.let { tr("From {provider}", "provider" to it) } ?: tr("From your sign-in account")
                else -> tr("Your initial")
            },
            enabled = pic != null && save != null && !busy && !offline, chevron = false,
        ) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            DropdownMenuItem(text = { Text(tr("Choose a picture…")) }, onClick = { open = false; pick.launch("image/*") })
            if (pic?.sso == true && pic?.mode != "sso") {
                val from = pic?.from
                val use = from?.let { tr("Use your {provider} picture", "provider" to it) } ?: tr("Use sign-in picture")
                val done = from?.let { tr("Using your {provider} picture", "provider" to it) } ?: tr("Using the picture of your sign-in account")
                DropdownMenuItem(text = { Text(use) }, onClick = { open = false; send(mapOf("mode" to "sso"), done) })
            }
        }
    }
}

/** The picked image cropped to a square of 256 px as a data URL (what the web sends: WebP, else PNG); null when it is no image. */
private fun squarePicture(ctx: Context, uri: Uri): String? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 256) sample *= 2
    val src = ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return null
    val side = minOf(src.width, src.height)
    val square = Bitmap.createBitmap(src, (src.width - side) / 2, (src.height - side) / 2, side, side)
    val out = Bitmap.createScaledBitmap(square, 256, 256, true)
    val bytes = ByteArrayOutputStream()
    @Suppress("DEPRECATION")
    val webp = if (android.os.Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
    out.compress(webp, 85, bytes)
    return "data:image/webp;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
}

/** Settings › Voice's state: the person's choices (languages, dictionary, snippets, engine, Advanced) and, from a server
 *  that has it, the whole speech service as the web shows it (GET /api/speech; /api/speech/prefs on an older one). */
internal class SpeechSettings(
    private val load: (suspend () -> SpeechState)?,
    private val save: (suspend (Map<String, Any?>) -> SpeechPrefs)?,
    private val loadStatus: (suspend () -> SpeechStatus)? = null,
    private val use: (suspend (String) -> Unit)? = null,
    val setKey: (suspend (String, String, String?) -> Boolean)? = null,
) {
    var state by mutableStateOf<SpeechState?>(null)
    /** null: an older server or the demo (only the choices). */
    var status by mutableStateOf<SpeechStatus?>(null)
    var note by mutableStateOf<Note?>(null)
    val ready: Boolean get() = state != null && save != null
    val prefs: SpeechPrefs get() = state?.prefs ?: SpeechPrefs()
    /** A model downloads or is checked on the server: the page looks again every second. */
    val busy: Boolean get() = status?.models?.any { it.state == "downloading" || it.state == "verifying" } == true

    suspend fun read() {
        val s = loadStatus?.let { f -> runCatching { f() }.getOrNull() }
        if (s != null) {
            status = s
            state = SpeechState(s.prefs, s.appLanguage)
        } else state = runCatching { load?.invoke() }.getOrNull()
    }

    /** The status again (a download's progress, a new key), keeping what is on screen when it fails. */
    suspend fun refresh() {
        val s = loadStatus?.let { f -> runCatching { f() }.getOrNull() } ?: return
        status = s
        state = SpeechState(s.prefs, s.appLanguage ?: state?.appLanguage)
    }

    /** `record`: offer Undo in the toast, as the web's voice settings (VoiceSettings.tsx): the same keys back to what
     *  they were. Not for the Undo itself. */
    suspend fun put(patch: Map<String, Any?>, shown: SpeechPrefs, record: Boolean = true) {
        val was = state ?: return
        state = was.copy(prefs = shown)
        runCatching { save?.invoke(patch) }
            .onSuccess { p ->
                if (p != null) state = was.copy(prefs = p); note = null
                if (status != null) refresh()
                if (record) {
                    val back = buildMap<String, Any?> {
                        if ("languages" in patch) put("languages", was.prefs.languages)
                        if ("language" in patch) put("language", "auto")
                        if ("words" in patch) put("words", was.prefs.words.map(::wordBody))
                        if ("snippets" in patch) put("snippets", was.prefs.snippets.map(::snippetBody))
                    }
                    dev.taskdesk.mobile.SettingsUndo.record(tr("Changed the voice settings")) { put(back, was.prefs, record = false) }
                }
            }
            .onFailure { state = was; note = Note(false, it.message ?: tr("Did not work")) }
    }

    /** Speech goes to this local model (the server downloads it when it is not there yet). */
    suspend fun useModel(id: String) {
        runCatching { use?.invoke(id) }
            .onSuccess { note = null; refresh() }
            .onFailure { note = Note(false, it.message ?: tr("Did not work")) }
    }
}

@Composable
internal fun rememberSpeechSettings(actions: SettingsActions): SpeechSettings {
    val s = remember { SpeechSettings(actions.loadSpeech, actions.saveSpeech, actions.loadSpeechStatus, actions.useSpeechModel, actions.setSpeechKey) }
    LaunchedEffect(Unit) { s.read() }
    // While a model downloads on the server, look every second (as the web does).
    LaunchedEffect(s.busy) { while (s.busy) { kotlinx.coroutines.delay(1000); s.refresh() } }
    return s
}

/** Test dictation: record a few words and see the text Taskdesk makes of them, the same path as the mic in the reply box,
 *  with the details the web shows: the text before the clean-up, the engine, the language and how long each part took. */
@Composable
internal fun TestDictationRow(test: (suspend (ByteArray) -> SpeechTestResult)?, offline: Boolean, cleanup: Boolean = true) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var recorder by remember { mutableStateOf<Recorder?>(null) }
    var working by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<SpeechTestResult?>(null) }
    var error by remember { mutableStateOf<Note?>(null) }
    fun start() { val r = Recorder(); if (r.start()) { recorder = r; result = null; error = null } else error = Note(false, tr("The microphone is not available.")) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) start() }
    fun stop() {
        val wav = recorder?.stop()
        recorder = null
        if (wav == null) { error = Note(false, tr("Nothing heard. Speak a little louder or check the microphone.")); return }
        working = true
        scope.launch {
            runCatching { test?.invoke(wav) }
                .onSuccess { result = it; error = null }
                .onFailure { error = Note(false, it.message ?: tr("Did not work")) }
            working = false
        }
    }
    val recording = recorder != null
    SettingsRow(
        tr(SettingsTree.Voice.TEST),
        value = if (recording) tr("Stop") else if (working) tr("Transcribing…") else tr("Record"),
        enabled = test != null && !offline && !working, chevron = false,
    ) {
        if (recording) stop()
        else if (ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) start()
        else ask.launch(Manifest.permission.RECORD_AUDIO)
    }
    if (recording) SetFoot(tr("Speak now, then press Stop."))
    NoteRow(error)
    result?.let { r ->
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Text(r.text.ifBlank { r.raw.ifBlank { tr("(no text)") } }, color = p.ink)
            if (cleanup && r.raw.isNotBlank() && r.text.trim() != r.raw.trim()) {
                Text(tr("Before the clean-up:") + " " + r.raw, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(top = 4.dp))
            }
            Text(SpeechRules.testMeta(r, cleanup), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

/** Languages: the ones you speak. None picked: only the app's language; several: Taskdesk detects which one you speak.
 *  The row opens [LanguagesPage], which searches every language the speech engines know. */
@Composable
internal fun LanguagesRow(s: SpeechSettings, offline: Boolean, open: () -> Unit) {
    val app = s.state?.appLanguage ?: if (I18n.lang == Lang.DE) "de" else "en"
    val mine = s.prefs.languages.ifEmpty { listOf(app) }
    SettingsRow(tr(SettingsTree.Voice.LANGUAGES), value = mine.joinToString(", ") { LanguageAdd.nameOf(it) }, enabled = s.ready && !offline, chevron = true, onClick = open)
    SetFoot(
        if (mine.size == 1) tr("Always transcribed as {lang}. Add a language if you also speak another one.", "lang" to LanguageAdd.nameOf(mine[0]))
        else tr("Taskdesk detects which of these languages you speak."),
    )
}

/** Your dictionary: names and terms to spell your way; words corrected after dictating are added by Taskdesk itself. */
@Composable
internal fun DictionaryBlock(s: SpeechSettings, offline: Boolean) {
    val scope = rememberCoroutineScope()
    var term by remember { mutableStateOf("") }
    val words = s.prefs.words
    Head(tr(SettingsTree.Voice.DICTIONARY))
    words.forEach { w ->
        RemovableRow(w.term, if (w.learned == true) tr("Learned from a correction") else null, !offline && s.ready) {
            val next = words.filter { it.term != w.term }
            scope.launch { s.put(mapOf("words" to next.map(::wordBody)), s.prefs.copy(words = next)) }
        }
    }
    fun add() {
        val t = term.trim()
        term = ""
        if (t.isEmpty()) return
        val existing = words.firstOrNull { it.term.equals(t, ignoreCase = true) }
        val next = words.filter { !it.term.equals(t, ignoreCase = true) } + SpeechWord(t, existing?.aliases.orEmpty())
        scope.launch { s.put(mapOf("words" to next.map(::wordBody)), s.prefs.copy(words = next)) }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = term, onValueChange = { term = it }, singleLine = true, placeholder = { Text(tr("Add a word or name")) },
            enabled = s.ready && !offline, modifier = Modifier.weight(1f),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { add() }),
        )
        Button(onClick = { add() }, enabled = term.isNotBlank() && s.ready && !offline, modifier = Modifier.padding(start = 8.dp)) { Text(tr("Add")) }
    }
    SetFoot(tr("Names and terms to spell your way; words you correct after dictating are added automatically."))
}

private fun wordBody(w: SpeechWord): Map<String, Any?> = buildMap { put("term", w.term); put("aliases", w.aliases); if (w.learned == true) put("learned", true) }

/** Your snippets: say the cue while dictating and its text goes in instead. */
@Composable
internal fun SnippetsBlock(s: SpeechSettings, offline: Boolean) {
    val scope = rememberCoroutineScope()
    var cue by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    val snippets = s.prefs.snippets
    Head(tr(SettingsTree.Voice.SNIPPETS))
    snippets.forEach { sn ->
        RemovableRow(sn.cue, if (sn.text.length > 80) sn.text.take(80) + "…" else sn.text, !offline && s.ready) {
            val next = snippets.filter { it.cue != sn.cue }
            scope.launch { s.put(mapOf("snippets" to next.map(::snippetBody)), s.prefs.copy(snippets = next)) }
        }
    }
    val c = cue.replace(Regex("\\s+"), " ").trim()
    val canAdd = c.length >= 2 && text.isNotBlank() && s.ready && !offline
    fun add() {
        if (!canAdd) return
        val next = (snippets.filter { !it.cue.equals(c, ignoreCase = true) } + SpeechSnippet(c, text.trim())).sortedBy { it.cue.lowercase() }
        cue = ""; text = ""
        scope.launch { s.put(mapOf("snippets" to next.map(::snippetBody)), s.prefs.copy(snippets = next)) }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
        OutlinedTextField(value = cue, onValueChange = { cue = it }, singleLine = true, label = { Text(tr("Cue")) }, placeholder = { Text(tr("Cue, e.g. my calendar link")) }, enabled = s.ready && !offline, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = text, onValueChange = { text = it }, label = { Text(tr("Text")) }, enabled = s.ready && !offline, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
        Button(onClick = { add() }, enabled = canAdd, modifier = Modifier.padding(top = 8.dp)) { Text(tr("Add")) }
    }
    SetFoot(tr("Say the cue while dictating and its text goes in instead; a dictation of only the cue becomes the whole text."))
    NoteRow(s.note)
}

private fun snippetBody(s: SpeechSnippet): Map<String, Any?> = mapOf("cue" to s.cue, "text" to s.text)

/** One entry of a list with its remove button. */
@Composable
private fun RemovableRow(title: String, sub: String?, enabled: Boolean, onRemove: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, color = p.ink)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        IconButton(onClick = onRemove, enabled = enabled) { Icon(Icons.Filled.Close, tr("Remove {name}", "name" to title), tint = p.inkFaint, modifier = Modifier.size(IconSize.row)) }
    }
}
