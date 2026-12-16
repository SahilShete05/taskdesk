package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.FolderRules
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.FolderConnectors
import dev.taskdesk.mobile.api.FolderRule
import dev.taskdesk.mobile.api.FolderServer
import dev.taskdesk.mobile.api.folderConnectors
import dev.taskdesk.mobile.api.saveFolderConnectors
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import kotlinx.coroutines.launch

/**
 * Connectors › Per folder (web/Connectors.tsx): which connectors the sessions in a folder get (GET/POST /api/connectors).
 * A folder covers every folder in it and the longest matching folder wins; Every other folder gets the rest (All: every
 * connector). Each session starts its own copy of a local connector, so a folder with only what it needs saves memory.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FolderConnectorsPage(api: Api, offline: Boolean, onBack: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<FolderConnectors?>(null) }
    var rules by remember { mutableStateOf<List<FolderRule>>(emptyList()) }
    var def by remember { mutableStateOf<List<String>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var saving by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        runCatching { api.folderConnectors() }
            .onSuccess { data = it; rules = it.rules; def = it.default }
            .onFailure { error = it.message }
    }
    val servers = data?.servers.orEmpty()
    val changed = data != null && (FolderRules.cleaned(rules) != data?.rules || def != data?.default)
    fun save() = scope.launch {
        saving = true
        runCatching { api.saveFolderConnectors(FolderRules.cleaned(rules), def) }
            .onSuccess { data = it; rules = it.rules; def = it.default; note = Note(true, tr("Connectors saved. Chats use them from their next turn.")) }
            .onFailure { note = Note(false, tr("Could not save the connectors: {error}", "error" to (it.message ?: ""))) }
        saving = false
    }
    fun setRule(i: Int, r: FolderRule) { rules = rules.mapIndexed { j, x -> if (j == i) r else x } }

    Page(tr("Per folder"), onBack) {
        note?.let { n -> item { NoteRow(n) } }
        error?.let { e -> item { Text(e, color = p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp)) } }
        if (data == null) {
            if (error == null) item { SkeletonRows(3, leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.CHEVRON) }
            return@Page
        }
        rules.forEachIndexed { i, r ->
            item {
                Panel {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            r.folder, { setRule(i, r.copy(folder = it)) }, Modifier.weight(1f),
                            placeholder = { Text(tr("~/Code/project (and every folder in it)")) }, singleLine = true,
                        )
                        IconButton(onClick = { rules = rules.filterIndexed { j, _ -> j != i } }) { Icon(Icons.Filled.Close, tr("Remove this folder"), tint = p.inkMuted) }
                    }
                    Text(FolderRules.summary(r.servers, servers), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    Chips(servers, r.servers) { n -> setRule(i, r.copy(servers = FolderRules.toggle(r.servers, n))) }
                }
            }
        }
        item {
            TextButton(onClick = { rules = rules + FolderRule() }, enabled = !offline, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text(tr("Add folder"), fontWeight = FontWeight.SemiBold)
            }
        }
        item {
            Panel {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(tr("Every other folder"), color = p.ink, fontWeight = FontWeight.SemiBold)
                        Text(FolderRules.summary(def, servers), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    }
                    Text(tr("All"), color = p.inkMuted, modifier = Modifier.padding(end = 8.dp))
                    Switch(checked = def == null, onCheckedChange = { all -> def = if (all) null else servers.map { it.name } })
                }
                def?.let { d -> Chips(servers, d) { n -> def = FolderRules.toggle(d, n) } }
            }
        }
        item { Foot(tr("Give a folder only the connectors it needs; the longest matching folder wins")) }
        item {
            Button(onClick = { save() }, enabled = changed && !saving && !offline, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth()) {
                Text(tr("Save"), Modifier.busy(saving))
            }
        }
    }
}

/** A connector per chip, ticked when on; "local" ones run a process per session; one turned on that is gone shows too. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Chips(servers: List<FolderServer>, on: List<String>, onToggle: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        servers.forEach { s ->
            val sel = s.name in on
            Chip(
                on = sel, onClick = { onToggle(s.name) },
                label = if (s.local) s.name + " · " + tr("local") else s.name,
            )
        }
        FolderRules.gone(on, servers).forEach { n ->
            Chip(on = true, onClick = { onToggle(n) }, label = n + " · " + tr("gone"))
        }
    }
}
