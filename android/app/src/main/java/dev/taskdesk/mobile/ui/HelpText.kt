package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties

/** Help under a setting (docs/ui.md rule 3, like HelpText in ios/Taskdesk/Theme.swift): a short text shows whole; a
 *  long one shows its first sentence and an ⓘ that opens the rest in a small card. */
@Composable
fun HelpText(text: String, modifier: Modifier = Modifier, color: Color = LocalPalette.current.inkFaint, style: TextStyle = MaterialTheme.typography.bodySmall) {
    val lead = HelpRules.lead(text)
    if (text.length <= HelpRules.SHORT || lead == text) {
        Text(text, modifier = modifier, style = style, color = color)
        return
    }
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(lead, Modifier.weight(1f, fill = false), style = style, color = color)
        Box {
            IconButton(onClick = { open = true }) {
                Icon(Icons.Outlined.Info, contentDescription = tr("More info"), tint = p.inkMuted, modifier = Modifier.size(IconSize.inline))
            }
            if (open) {
                Popup(alignment = Alignment.TopEnd, onDismissRequest = { open = false }, properties = PopupProperties(focusable = true)) {
                    Surface(
                        shape = RoundedCornerShape(10.dp), color = p.surface, border = BorderStroke(1.dp, p.line), shadowElevation = 8.dp,
                        modifier = Modifier.widthIn(max = 300.dp).padding(top = 32.dp),
                    ) {
                        Text(text, Modifier.padding(14.dp), style = MaterialTheme.typography.bodySmall, color = p.ink)
                    }
                }
            }
        }
    }
}

object HelpRules {
    /** One line on a phone: about 90 characters. */
    const val SHORT = 90

    /** The first sentence (up to ". "), or the whole text when it has only one. */
    fun lead(text: String): String {
        val i = text.indexOf(". ")
        return if (i < 0) text else text.substring(0, i + 1)
    }
}

/** Switch colors of the web (docs/ui.md): on = ink, off = a filled grey track with a white thumb, no outline. */
@Composable
fun tdSwitchColors(): androidx.compose.material3.SwitchColors {
    val p = LocalPalette.current
    return androidx.compose.material3.SwitchDefaults.colors(
        checkedTrackColor = p.ink, checkedThumbColor = p.onInk, checkedBorderColor = Color.Transparent,
        uncheckedTrackColor = p.surfaceStrong, uncheckedThumbColor = p.surface, uncheckedBorderColor = Color.Transparent,
    )
}
