package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Bots
import dev.taskdesk.mobile.ViewRule
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.TaskItem

/**
 * The Bots tab (the desktop sidebar's Bots): the active Bots (GET /api/bots) as a folder tree, one folder per project
 * (`bot.company`), its teams (`bot.unit`) as subfolders, "No project" last (Bots.tree). A tap on a folder folds it
 * (kept on this device); a tap on a Bot opens its chat. At the bottom "Ended Bots": the archived Bots, which the task
 * list always carries, on a page of their own. The phone app has no Hire a Bot or All Bots page yet, so the top bar
 * has no actions.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BotsScreen(
    bots: List<BotStats>,
    /** The archived Bots' tasks (Ended Bots), newest first. */
    ended: List<TaskItem>,
    loaded: Boolean,
    offline: Boolean,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
) {
    val p = LocalPalette.current
    var showEnded by rememberSaveable { mutableStateOf(false) }
    if (showEnded) BackHandler { showEnded = false }
    val folds = rememberBotFolds("tree")
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(if (showEnded) tr("Ended Bots") else tr("Bots"), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { if (showEnded) IconButton(onClick = { showEnded = false }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
                if (showEnded) LazyColumn(Modifier.fillMaxSize()) {
                    items(ended, key = { "ended-" + it.id }) { t ->
                        TaskRow(t, ViewRule.viewOf(t), onClick = { onOpen(t.id) })
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                    }
                    if (ended.isEmpty()) item(key = "ended-empty") { Empty(tr("Nothing archived.")) }
                } else {
                    val rows = Bots.rows(Bots.tree(bots), folds.folded)
                    LazyColumn(Modifier.fillMaxSize()) {
                        items(rows, key = { r -> when (r) { is Bots.Row.Head -> "f-" + r.folder.key; is Bots.Row.Bot -> "b-" + r.bot.id } }) { r ->
                            when (r) {
                                is Bots.Row.Head -> FolderRow(r.folder, r.folded) { folds.toggle(r.folder.key) }
                                is Bots.Row.Bot -> {
                                    BotRow(r.bot, Modifier.padding(start = (r.depth * 16).dp)) { onOpen(r.bot.id) }
                                    HorizontalDivider(color = p.line, modifier = Modifier.padding(start = (64 + r.depth * 16).dp))
                                }
                            }
                        }
                        if (!loaded && bots.isEmpty()) items(4, key = { "bot-skel-$it" }) { i ->
                            BotRowSkeleton(i)
                            HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 64.dp))
                        }
                        if (loaded && bots.isEmpty()) item(key = "empty") { Empty(tr("No Bots yet.")) }
                        if (ended.isNotEmpty()) item(key = "ended") {
                            Spacer(Modifier.size(8.dp))
                            HorizontalDivider(color = p.line)
                            Row(
                                Modifier.fillMaxWidth().clickable { showEnded = true }.padding(horizontal = 16.dp, vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(Glyphs.Archive, null, tint = p.inkMuted, modifier = Modifier.size(IconSize.row))
                                Spacer(Modifier.width(12.dp))
                                Text(tr("Ended Bots"), color = p.ink, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                Count(ended.size)
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.padding(start = 4.dp).size(IconSize.row))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** A project's or team's folder: chevron, folder icon, name and how many Bots it holds; a tap folds it. */
@Composable
private fun FolderRow(f: Bots.Folder, folded: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    val name = if (f.key == Bots.NO_PROJECT_KEY) tr("No project") else f.name
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = if (folded) tr("Unfold") else tr("Fold"), onClick = onClick).semantics { heading() }
            .padding(start = (12 + f.depth * 16).dp, top = if (f.depth == 0) 14.dp else 8.dp, bottom = 6.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (folded) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, null, tint = p.inkMuted, modifier = Modifier.size(IconSize.row))
        Icon(Glyphs.Folder, null, tint = p.inkMuted, modifier = Modifier.padding(start = 4.dp).size(IconSize.row))
        Text(
            name, style = if (f.depth == 0) MaterialTheme.typography.titleSmall else MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false).padding(start = 8.dp),
        )
        Count(f.count, modifier = Modifier.padding(start = 6.dp))
    }
}

/** Loading row matching `BotRow` (36dp face avatar, name + status line, right spend). */
@Composable
private fun BotRowSkeleton(index: Int) {
    val names = listOf(0.54f, 0.68f, 0.46f, 0.60f)
    val states = listOf(0.72f, 0.56f, 0.64f, 0.48f)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Skeleton(width = 36.dp, height = 36.dp, radius = 18.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Skeleton(Modifier.fillMaxWidth(names[index % names.size]), height = 14.dp)
            Skeleton(Modifier.fillMaxWidth(states[index % states.size]), height = 11.dp)
        }
        Spacer(Modifier.width(12.dp))
        Skeleton(width = 44.dp, height = 12.dp)
    }
}

@Composable
private fun Empty(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 64.dp), contentAlignment = Alignment.Center) {
        Text(text, color = LocalPalette.current.inkFaint)
    }
}
