package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BotBoard
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.tr

internal data class BoardEdit(val kind: String, val path: String = "", val bot: BotStats? = null)

@Composable
internal fun BotFolderMenu(path: String, enabled: Boolean, edit: (BoardEdit) -> Unit) {
    BotActions(enabled) { close ->
        if (path.split(BotBoard.sep).size < 4)
            DropdownMenuItem(text = { Text(tr("New subfolder")) }, onClick = { close(); edit(BoardEdit("add", path)) })
        DropdownMenuItem(text = { Text(tr("Rename folder")) }, onClick = { close(); edit(BoardEdit("rename", path)) })
        DropdownMenuItem(text = { Text(tr("Delete folder")) }, onClick = { close(); edit(BoardEdit("delete", path)) })
    }
}

@Composable
internal fun BotRowMenu(b: BotStats, ordered: List<BotStats>, enabled: Boolean, edit: (BoardEdit) -> Unit, reorder: (String) -> Unit) {
    val peers = ordered.filter { it.channel == null && BotBoard.path(it).equals(BotBoard.path(b), true) }
    val i = peers.indexOfFirst { it.id == b.id }
    BotActions(enabled) { close ->
        DropdownMenuItem(text = { Text(tr("Change face")) }, onClick = { close(); edit(BoardEdit("face", bot = b)) })
        DropdownMenuItem(text = { Text(tr("Move to folder")) }, onClick = { close(); edit(BoardEdit("move", BotBoard.path(b), b)) })
        peers.getOrNull(i - 1)?.let { prev -> DropdownMenuItem(text = { Text(tr("Move up")) }, onClick = { close(); reorder(prev.id) }) }
        peers.getOrNull(i + 1)?.let { next -> DropdownMenuItem(text = { Text(tr("Move down")) }, onClick = { close(); reorder(next.id) }) }
    }
}

/** Empty folders and the order live on this device. A populated folder edit moves
 * every Bot below the folder, even when a search has hidden one of the rows. */
@Composable
internal fun BotBoardDialog(
    edit: BoardEdit, bots: List<BotStats>, empty: List<String>, busy: Boolean, error: String?, cancel: () -> Unit,
    save: (Map<String, Map<String, String>>, List<String>) -> Unit,
) {
    val path = edit.path
    var value by rememberSaveable { mutableStateOf(when (edit.kind) {
        "rename" -> path.substringAfterLast(BotBoard.sep)
        "face" -> edit.bot!!.bot.face
        "move" -> path
        else -> ""
    }) }
    val paths = BotBoard.paths(bots, empty)
    val title = when (edit.kind) {
        "rename" -> tr("Rename folder")
        "delete" -> tr("Delete folder")
        "face" -> tr("Change face")
        "move" -> tr("Move to folder")
        else -> if (path.isEmpty()) tr("New folder") else tr("New subfolder")
    }
    val name = value.replace('/', ' ').trim()
    AlertDialog(
        onDismissRequest = { if (!busy) cancel() }, title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (path.isNotEmpty()) Text(path.removePrefix(BotBoard.sep))
                when (edit.kind) {
                    "delete" -> Text(tr("Bots will move to the parent folder."))
                    "face" -> Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        BotFace(face = value.ifBlank { dev.taskdesk.mobile.BotRules.DEFAULT_FACE }, size = 48.dp)
                        BotColorPicker(face = value.ifBlank { dev.taskdesk.mobile.BotRules.DEFAULT_FACE }, onPick = { value = it })
                    }
                    "move" -> (listOf("") + paths).forEach { to ->
                        TextButton(onClick = { value = to }) { Text((if (to == value) "✓ " else "") + to.removePrefix(BotBoard.sep).ifEmpty { tr("No project") }) }
                    }
                    else -> OutlinedTextField(value, { value = it }, singleLine = true,
                        label = { Text(tr("Name")) })
                }
                if (error != null) Text(error, color = LocalPalette.current.danger)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && (edit.kind in listOf("delete", "move") || name.isNotEmpty()), onClick = {
                when (edit.kind) {
                    "face" -> save(mapOf(edit.bot!!.id to mapOf("face" to value.trim())), empty)
                    "move" -> save(mapOf(edit.bot!!.id to BotBoard.fields(value)), empty)
                    "add" -> save(emptyMap(), (empty + if (path.isEmpty()) name else path + BotBoard.sep + name).distinct())
                    else -> {
                        val to = if (edit.kind == "delete") null else path.substringBeforeLast(BotBoard.sep, "").let {
                            if (path.contains(BotBoard.sep)) it + BotBoard.sep + name else name
                        }
                        val moves = bots.filter { it.channel == null && BotBoard.contains(path, BotBoard.path(it)) }
                            .associate { it.id to BotBoard.fields(BotBoard.change(BotBoard.path(it), path, to)) }
                        save(moves, empty.filterNot { to == null && BotBoard.contains(path, it) }.map { BotBoard.change(it, path, to) }.distinct())
                    }
                }
            }) { Text(if (edit.kind == "delete") tr("Delete") else tr("Save")) }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = cancel) { Text(tr("Cancel")) } },
    )
}
