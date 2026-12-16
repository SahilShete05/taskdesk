package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Bots
import dev.taskdesk.mobile.api.BotStats

/** The folded groups of the Bots section (the iPhone's `botFoldedGroups`), or with `key` "tree" the folded folders
 *  of the Bots screen; kept on this device. */
class BotFolds(private val prefs: android.content.SharedPreferences, private val key: String = "folded") {
    var folded by mutableStateOf(prefs.getStringSet(key, emptySet()).orEmpty().toSet())
        private set
    fun toggle(name: String) {
        folded = if (name in folded) folded - name else folded + name
        prefs.edit().putStringSet(key, folded).apply()
    }
}

@Composable
fun rememberBotFolds(key: String = "folded"): BotFolds {
    val ctx = LocalContext.current
    return remember(key) { BotFolds(ctx.getSharedPreferences("bots", android.content.Context.MODE_PRIVATE), key) }
}

/** The Bots section of "Share to…" (read only, GET /api/bots); a tap picks the Bot's chat. A tap on a company's head
 *  (or on "Bots" while there are no companies) folds that group. */
fun LazyListScope.botsSection(bots: List<BotStats>, folds: BotFolds, onOpen: (String) -> Unit) {
    if (bots.isEmpty()) return
    val groups = Bots.groups(bots)
    val named = groups.size > 1
    val shutAll = !named && "Bots" in folds.folded
    item(key = "bots-h") {
        if (named) SectionHead("Bots") else FoldHead("Bots", bots.size, shutAll, big = true) { folds.toggle("Bots") }
    }
    groups.forEach { (name, list) ->
        val shut = if (named) name in folds.folded else shutAll
        if (name.isNotEmpty() && named) item(key = "bots-g-$name") { FoldHead(if (name == "Personal" || name == "Other") tr(name) else name, list.size, shut, big = false) { folds.toggle(name) } }
        if (!shut) items(list, key = { "bot-" + it.id }) { b ->
            BotRow(b) { onOpen(b.id) }
            HorizontalDivider(color = LocalPalette.current.line, modifier = Modifier.padding(start = 64.dp))
        }
    }
}

@Composable
private fun SectionHead(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 4.dp))
}

/** A group's head with a chevron; folded, it shows how many Bots it holds. */
@Composable
private fun FoldHead(text: String, n: Int, shut: Boolean, big: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    val tint = if (big) p.ink else p.inkFaint
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 12.dp, top = if (big) 24.dp else 8.dp, bottom = if (big) 4.dp else 2.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (shut) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, if (shut) tr("Unfold") else tr("Fold"), tint = tint, modifier = Modifier.size(IconSize.row))
        Text(text, style = if (big) MaterialTheme.typography.titleSmall else MaterialTheme.typography.labelMedium, fontWeight = if (big) FontWeight.SemiBold else null, color = tint, modifier = Modifier.padding(start = 4.dp))
        if (shut) Count(n, modifier = Modifier.padding(start = 6.dp))
    }
}

@Composable
internal fun BotRow(b: BotStats, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().background(if (LocalOpenTask.current == b.id) p.bubble else androidx.compose.ui.graphics.Color.Transparent)
            .clickable(onClick = onClick).then(modifier).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A drawn glyph face (the web's BotFace.tsx) shows as the name's initial in its color, without a tile.
        val text = dev.taskdesk.mobile.BotRules.faceText(b.bot.face)
        val tint = dev.taskdesk.mobile.BotRules.glyphColor(b.bot.face)
        Box(Modifier.size(36.dp).then(if (text.isEmpty() && b.bot.face.isNotBlank()) Modifier else Modifier.background(p.surfaceStrong, CircleShape)), contentAlignment = Alignment.Center) {
            Text(text.ifBlank { b.bot.name.take(1).uppercase() }, style = MaterialTheme.typography.titleMedium, fontWeight = if (text.isEmpty()) FontWeight.Bold else null, color = tint?.let { androidx.compose.ui.graphics.Color(it) } ?: androidx.compose.ui.graphics.Color.Unspecified)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(b.bot.name.ifBlank { b.title }, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val state = Bots.state(b)
            Text(
                state,
                style = MaterialTheme.typography.labelSmall,
                color = when { b.needsYou -> p.ink; b.stuck != null -> p.danger; b.working -> p.live; else -> p.inkFaint },
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (b.channel == null && b.budget > 0) {
            Text(
                "$" + "%.0f".format(b.spent) + " / $" + "%.0f".format(b.budget),
                style = MaterialTheme.typography.labelSmall,
                color = if (b.budgetState == "ok") p.inkFaint else p.danger,
            )
        }
    }
}
