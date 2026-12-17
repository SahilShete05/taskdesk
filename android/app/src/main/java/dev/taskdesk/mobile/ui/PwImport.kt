package dev.taskdesk.mobile.ui

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.SearchMatch
import dev.taskdesk.mobile.tr

/** "Other (CSV)" has no logo of its own: a file. */
private const val FILE_GLYPH = "M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"

/** The app's logo on its colour, as a small rounded tile (the web's PwAppLogo). */
@Composable
internal fun PwAppLogo(app: PwApp, size: Dp = 28.dp) {
    Box(Modifier.size(size).background(Color(app.bg), RoundedCornerShape(size * 0.25f)), contentAlignment = Alignment.Center) {
        if (app.mono != null && app.glyph == null) {
            Text(app.mono, color = Color(app.fg), fontSize = (size.value * 0.5f).sp, fontWeight = FontWeight.SemiBold)
        } else {
            val v = remember(app.id) {
                ImageVector.Builder(app.id, 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(app.glyph ?: FILE_GLYPH), fill = SolidColor(Color(app.fg))).build()
            }
            Image(v, contentDescription = null, modifier = Modifier.size(size * 0.6f))
        }
    }
}

private const val LAST_APP = "pwImportApp"

/** The password manager used for the last import (comes first next time, as on the web). */
internal fun lastPwApp(ctx: Context): String = ctx.getSharedPreferences("taskdesk", Context.MODE_PRIVATE).getString(LAST_APP, "") ?: ""

/** Import step 1, the web's "Which password manager do you use?": every app with its logo, a search (the keyboard's
 *  Go picks the first), the one used last time first. */
@Composable
internal fun PwAppChooser(onPick: (PwApp) -> Unit, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    val last = remember { lastPwApp(ctx) }
    var q by remember { mutableStateOf("") }
    val apps = PW_APPS.sortedBy { if (it.id == last) 0 else 1 }
    val searching = SearchMatch.terms(q).isNotEmpty()
    val shown = SearchMatch.rank(apps, q) { listOf(tr(it.name), it.name, it.id) }
    val pick = { a: PwApp ->
        ctx.getSharedPreferences("taskdesk", Context.MODE_PRIVATE).edit().putString(LAST_APP, a.id).apply()
        onPick(a)
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Which password manager do you use?")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(q, { q = it }, tr("Search password managers"),
                    onSearch = { shown.firstOrNull()?.let(pick) })
                if (shown.isEmpty()) {
                    SearchEmpty(q, tr("password managers"), { q = "" })
                    Text(tr("Pick Other (CSV) when your app exports a CSV file."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(shown, key = { it.id }) { a ->
                        Row(Modifier.fillMaxWidth().clickable { pick(a) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            PwAppLogo(a)
                            Text(highlighted(tr(a.name), q, searchHitColor()), color = p.ink, modifier = Modifier.weight(1f))
                            if (a.id == last && !searching) Text(tr("last time"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}

/** Import step 2: the app's export steps, then the file from the phone's files (`onPickFile`). */
@Composable
internal fun PwAppSteps(app: PwApp, busy: Boolean, onPickFile: () -> Unit, onChange: () -> Unit, onDismiss: () -> Unit) {
    val p = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PwAppLogo(app, 32.dp)
                Text(tr("Import from {name}", "name" to tr(app.name)), modifier = Modifier.weight(1f))
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                app.steps.forEachIndexed { i, step ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("${i + 1}.", color = p.inkFaint) // i18n-ignore: a number
                        Text(tr(step), color = p.ink)
                    }
                }
                HelpText(tr("Export your passwords from the other app as a file, then pick it here. It goes to your server only and is deleted after the import."))
            }
        },
        confirmButton = { TextButton(onClick = onPickFile, enabled = !busy) { Text(if (busy) tr("Reading…") else tr("Pick the export file")) } },
        dismissButton = { TextButton(onClick = onChange) { Text(tr("Change")) } },
    )
}
