package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.FolderRefs
import dev.taskdesk.mobile.ModelOptions
import dev.taskdesk.mobile.ModelRows
import dev.taskdesk.mobile.RepeatSchedule
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.tr

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RepeatPickerSheet(
    initial: RepeatSchedule,
    edit: Boolean = false,
    onSave: (RepeatSchedule) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    val kinds = if (edit) RepeatSchedule.Kind.entries.filter { it != RepeatSchedule.Kind.OFF } else RepeatSchedule.Kind.entries
    var value by remember { mutableStateOf(if (edit && initial.kind == RepeatSchedule.Kind.OFF) RepeatSchedule.WEEKDAY_DEFAULT else initial) }
    val problem = if (value.kind == RepeatSchedule.Kind.CRON) RepeatSchedule.cronProblem(value.cron) { k, v -> tr(k, *v) } else null
    val summary = value.words { k, v -> tr(k, *v) }
    var timeDialog by remember { mutableStateOf(false) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (edit) tr("Edit schedule") else tr("Repeat"), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                TextButton(onClick = onDismiss) { Text(tr("Cancel")) }
                TextButton(enabled = problem == null, onClick = { onSave(value); onDismiss() }) { Text(tr("Done")) }
            }
            kinds.forEach { k ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(role = Role.RadioButton) { value = value.copy(kind = k) }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        when (k) {
                            RepeatSchedule.Kind.OFF -> tr("Off")
                            RepeatSchedule.Kind.DAY -> tr("Every day")
                            RepeatSchedule.Kind.WEEKDAY -> tr("Every weekday")
                            RepeatSchedule.Kind.WEEK -> tr("Every week")
                            RepeatSchedule.Kind.MONTH -> tr("Every month")
                            RepeatSchedule.Kind.CRON -> tr("Custom (cron)")
                        },
                        Modifier.weight(1f), color = p.ink,
                    )
                    if (value.kind == k) Icon(Icons.Filled.Check, null, tint = p.ink, modifier = Modifier.size(18.dp))
                }
            }
            if (value.kind != RepeatSchedule.Kind.OFF) {
                HorizontalDivider(color = p.line)
                if (value.kind == RepeatSchedule.Kind.CRON) {
                    OutlinedTextField(
                        value = value.cron,
                        onValueChange = { value = value.copy(cron = it) },
                        singleLine = true,
                        label = { Text(tr("Cron, local time")) },
                        placeholder = { Text("0 9 * * 1-5") },
                        textStyle = LocalTextStyle.current.copy(fontFamily = FontFamily.Monospace),
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    if (value.kind == RepeatSchedule.Kind.WEEK) {
                        var open by remember { mutableStateOf(false) }
                        ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
                            OutlinedTextField(
                                value = tr(RepeatSchedule.WEEKDAYS.getOrElse(value.weekday) { "Monday" }),
                                onValueChange = {},
                                readOnly = true,
                                label = { Text(tr("Day")) },
                                trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
                                modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable),
                            )
                            ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                                RepeatSchedule.WEEKDAY_ORDER.forEach { d ->
                                    DropdownMenuItem(text = { Text(tr(RepeatSchedule.WEEKDAYS[d])) }, onClick = { value = value.copy(weekday = d); open = false })
                                }
                            }
                        }
                    }
                    if (value.kind == RepeatSchedule.Kind.MONTH) {
                        var open by remember { mutableStateOf(false) }
                        ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
                            OutlinedTextField(
                                value = value.dayOfMonth.toString(),
                                onValueChange = {},
                                readOnly = true,
                                label = { Text(tr("Day of the month")) },
                                trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
                                modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable),
                            )
                            ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                                (1..28).forEach { d ->
                                    DropdownMenuItem(text = { Text(d.toString()) }, onClick = { value = value.copy(dayOfMonth = d); open = false })
                                }
                            }
                        }
                    }
                    OutlinedButton(onClick = { timeDialog = true }, modifier = Modifier.fillMaxWidth()) {
                        Text(tr("Time") + ": " + value.timeText)
                    }
                }
                Text(
                    text = problem ?: if (edit) summary else "$summary · ${tr("first run now")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (problem != null) p.danger else p.inkMuted,
                )
            }
            Spacer(Modifier.height(12.dp))
        }
    }
    if (timeDialog) {
        val state = rememberTimePickerState(initialHour = value.hour, initialMinute = value.minute, is24Hour = true)
        AlertDialog(
            onDismissRequest = { timeDialog = false },
            title = { Text(tr("Time")) },
            text = { TimePicker(state = state) },
            dismissButton = { TextButton(onClick = { timeDialog = false }) { Text(tr("Cancel")) } },
            confirmButton = {
                TextButton(onClick = {
                    value = value.copy(hour = state.hour, minute = state.minute)
                    timeDialog = false
                }) { Text(tr("Done")) }
            },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FolderRefPicker(
    api: Api,
    base: String,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    var query by remember { mutableStateOf("") }
    var subs by remember(base) { mutableStateOf<List<String>?>(null) }
    var others by remember(base) { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(base) {
        subs = if (base.isNotBlank() && base != "auto") runCatching { api.subfolders(base) }.getOrDefault(emptyList()) else emptyList()
        others = runCatching { api.folders().map { it.path }.filter { it != base } }.getOrDefault(emptyList())
    }
    val baseName = base.trimEnd('/').substringAfterLast('/').ifEmpty { base }
    val inside = remember(subs, query) { FolderRefs.matchFolders(subs.orEmpty(), query) }
    val out = remember(others, query) { FolderRefs.matchFolders(others.map(FolderRefs::homePath), query, 20) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding().padding(horizontal = 18.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(tr("Reference a folder"), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                TextButton(onClick = onDismiss) { Text(tr("Cancel")) }
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                placeholder = { Text(tr("Reference a folder: type to search")) },
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            )
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp), contentPadding = PaddingValues(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (subs == null) {
                    item { SkeletonRows(4) }
                } else if (inside.isEmpty() && out.isEmpty()) {
                    item { Text(if (query.isBlank()) tr("No folders here.") else tr("No folder matches."), color = p.inkFaint, modifier = Modifier.padding(vertical = 12.dp)) }
                } else {
                    if (inside.isNotEmpty()) {
                        item { Text(tr("In {folder}", "folder" to baseName), style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.padding(top = 6.dp, bottom = 2.dp)) }
                        items(inside) { path -> FolderPickRow(path) { onPick(FolderRefs.folderLabel(path)); onDismiss() } }
                    }
                    if (out.isNotEmpty()) {
                        item { Text(tr("Other folders"), style = MaterialTheme.typography.labelMedium, color = p.inkMuted, modifier = Modifier.padding(top = 10.dp, bottom = 2.dp)) }
                        items(out) { path -> FolderPickRow(path) { onPick(FolderRefs.folderLabel(path)); onDismiss() } }
                    }
                }
            }
        }
    }
}

@Composable
private fun FolderPickRow(path: String, onClick: () -> Unit) {
    val p = LocalPalette.current
    val name = path.substringAfterLast('/')
    val where = path.substringBeforeLast('/', "")
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(name, color = p.ink, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (where.isNotEmpty()) Text(where, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Compact model pill inside the chat reply box (web/ModelPicker.tsx `ModelTrigger`). */
@Composable
internal fun ModelTrigger(
    task: TaskItem,
    models: List<Model>,
    providers: List<ProviderUsage>,
    onClick: () -> Unit,
) {
    val p = LocalPalette.current
    val pick = currentOf(task)
    val isAuto = task.route != null
    val realProvider = ProviderUsage.agentOf(task.provider ?: "claude", providers)
    val m = models.firstOrNull { it.provider == (realProvider?.id ?: pick.provider) && it.id == task.model }
    val detail = ModelOptions.detail(optionsOf(models, pick), task.traits).split(" · ").filter { it.isNotEmpty() }.joinToString(" · ") { tr(it) }
    val shortName = when {
        isAuto -> task.model?.takeIf { it.isNotBlank() }?.let { "$it · ${tr("Auto")}" } ?: tr("Automatic")
        else -> m?.label?.takeIf { it.isNotBlank() } ?: task.model?.takeIf { it.isNotBlank() } ?: task.provider?.takeIf { it.isNotBlank() } ?: tr("Model")
    }
    val label = if (detail.isEmpty()) shortName else "$shortName · $detail"
    val logoKey = realProvider?.let { ModelRows.logoKey(ModelRows.Provider(it.id, it.name, it.kind, it.ready, it.agent)) }
        ?: when {
            (task.provider ?: "").lowercase().startsWith("codex") || (task.provider ?: "").lowercase().startsWith("openai") -> "openai"
            (task.provider ?: "").lowercase().startsWith("gemini") || (task.provider ?: "").lowercase().startsWith("google") -> "google"
            (task.provider ?: "").lowercase().startsWith("xai") -> "xai"
            (task.provider ?: "").lowercase().startsWith("openrouter") -> "openrouter"
            else -> "anthropic"
        }
    Row(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(p.surface)
            .border(1.dp, p.line, RoundedCornerShape(50))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (isAuto) Icon(Icons.Filled.Refresh, null, tint = p.inkMuted, modifier = Modifier.size(13.dp))
        else ProviderLogo(logoKey, 13)
        Text(label, style = MaterialTheme.typography.labelSmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkFaint, modifier = Modifier.size(14.dp))
    }
}
