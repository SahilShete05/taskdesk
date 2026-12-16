package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.BotTemplate
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch
import java.util.UUID

/** Both entry points start a new chat with the same setup prompt and templates as the web. */
@Composable
internal fun HireBot(api: Api, bots: List<BotStats>, initial: String, close: () -> Unit, open: (String) -> Unit) {
    var templates by remember { mutableStateOf(emptyList<BotTemplate>()) }
    var selected by rememberSaveable { mutableStateOf("") }
    var want by rememberSaveable { mutableStateOf(initial) }
    var company by rememberSaveable { mutableStateOf("") }
    var unit by rememberSaveable { mutableStateOf("") }
    var expanded by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val id = rememberSaveable(want, company, unit, selected) { UUID.randomUUID().toString().take(8) }
    LaunchedEffect(Unit) { runCatching { api.botTemplates() }.onSuccess { templates = it }.onFailure { error = it.message } }
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { Text(tr("Hire a Bot")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Box {
                    OutlinedButton(enabled = !busy, onClick = { expanded = true }) {
                        Text(templates.firstOrNull { it.id == selected }?.let { tr(it.name) } ?: tr("Choose a template"))
                    }
                    DropdownMenu(expanded, { expanded = false }) {
                        DropdownMenuItem(text = { Text(tr("Start from scratch")) }, onClick = { selected = ""; want = initial; expanded = false })
                        templates.forEach { t ->
                            DropdownMenuItem(text = { Column { Text(tr(t.name)); Text(tr(t.tagline), style = MaterialTheme.typography.bodySmall) } },
                                onClick = { selected = t.id; want = tr(t.job); expanded = false })
                        }
                    }
                }
                OutlinedTextField(want, { want = it }, enabled = !busy, label = { Text(tr("Job")) }, maxLines = 6)
                OutlinedTextField(company, { company = it }, enabled = !busy, singleLine = true, label = { Text(tr("Company")) })
                OutlinedTextField(unit, { unit = it }, enabled = !busy, singleLine = true, label = { Text(tr("Team")) })
                error?.let { Text(it, color = LocalPalette.current.danger) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && want.isNotBlank(), onClick = {
                busy = true
                scope.launch {
                    try { open(api.hireBot(id, want, selected, bots, company, unit).id) }
                    catch (e: Exception) { error = e.message }
                    finally { busy = false }
                }
            }) { Text(tr("Hire a Bot")) }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = close) { Text(tr("Cancel")) } },
    )
}
