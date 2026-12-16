package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.ModelOptions
import dev.taskdesk.mobile.ModelRows
import kotlinx.serialization.json.JsonPrimitive
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.tr

/**
 * Which model the task runs on, built like the web's picker (web/ModelPicker.tsx) for a phone: a search over every
 * model, a row of tabs under it (♥ Favorites, then one logo per provider), and the rows of the tab. ♥ shows Automatic,
 * the favourites (the same list on every device), then each ready provider's last used model (kept on this phone) and
 * its recommended one. The rules are ModelRows (the web's, tested with the same cases); the iPhone's ModelPicker is
 * the same picker. A pick posts the task action `model`; the model's options (Reasoning, Speed, Ultracode) sit as
 * chips under the list (ModelOptions; the task action `traits`). New task uses it too, with its own pick.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelSheet(
    /** The model in use: a task's (`currentOf`), or New task's pick; provider "" = none picked yet. */
    current: ModelRows.Pick,
    models: List<Model>,
    providers: List<ProviderUsage>,
    favorites: List<ModelRows.Pick>,
    onToggleFavorite: (ModelRows.Pick) -> Unit,
    onDismiss: () -> Unit,
    /** The picks of the model's options; with `onTraits` the sheet shows them as chips under the list. */
    traits: Map<String, JsonPrimitive>? = null,
    onTraits: ((Map<String, JsonPrimitive>) -> Unit)? = null,
    /** Automatic's mode for this task (`economy`, `balanced`, `quality`), when routing is on. */
    autoMode: String? = null,
    /** The person's default Automatic mode (Settings › AI providers › Automatic choice prefers). */
    personMode: String = "balanced",
    /** Automatic's mode changed for this task (the `route-mode` task action). */
    onAutoMode: ((String) -> Unit)? = null,
    /** False until the model list answered: loading rows until then (an empty list after it is "No models found"). */
    loaded: Boolean = true,
    onPick: (provider: String, model: String?) -> Unit,
) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    // A task on one of an agent's accounts (`codex-3`) shows on its agent (OpenAI Codex; one provider per agent).
    val here = agentPick(current, providers)
    val withModels = models.map { it.provider }.toSet()
    val shown = providers.filter { it.ready || it.id == here.provider || it.id in withModels }
        .map { ModelRows.Provider(it.id, it.name.ifBlank { it.id }, it.kind, it.ready, it.agent) }
    val recents = remember { ModelRows.recents(ctx) }
    var q by rememberSaveable { mutableStateOf("") }
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf(setOf<String>()) }
    val tab = chosen ?: ModelRows.initialTab(shown, favorites, recents, here, auto = true)
    val searching = q.isNotBlank()
    val list = models.map { ModelRows.Model(it.provider, it.id, it.label, it.isDefault) }
    val rows = ModelRows.rows(list, shown, favorites, recents, tab, q, open, true, here)
    val tags = ModelRows.kindTags(shown)
    val nameOf = { id: String -> shown.firstOrNull { it.id == id }?.name ?: id }
    val logoOf = { id: String -> shown.firstOrNull { it.id == id }?.let(ModelRows::logoKey) ?: "anthropic" }
    fun pick(r: ModelRows.Row) {
        if (!r.isModel) return
        if (r.provider == "auto") { onPick("auto", null); return }
        ModelRows.saveRecent(ctx, ModelRows.Pick(r.provider, r.id))
        onPick(r.provider, r.id)
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Text(tr("Model"), style = MaterialTheme.typography.titleMedium, color = p.ink, modifier = Modifier.padding(start = 20.dp, bottom = 8.dp))
        TextField(
            value = q,
            onValueChange = { q = it },
            placeholder = { Text(tr("Search models")) },
            leadingIcon = { Icon(Icons.Filled.Search, null, tint = p.inkFaint) },
            trailingIcon = { if (q.isNotEmpty()) IconButton(onClick = { q = "" }) { Icon(Icons.Filled.Close, tr("Clear"), tint = p.inkFaint) } },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { rows.firstOrNull { it.isModel }?.let(::pick) }),
            shape = RoundedCornerShape(12.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = p.surfaceStrong.copy(alpha = 0.5f), unfocusedContainerColor = p.surfaceStrong.copy(alpha = 0.5f),
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        )
        // ♥ first, then one logo per provider (a number on a logo two providers share), scrolling sideways.
        if (shown.isNotEmpty()) Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RailButton(on = tab == ModelRows.FAV && !searching, label = tr("Favorites"), dim = false, onClick = { q = ""; chosen = ModelRows.FAV }) { on ->
                Icon(Icons.Filled.Favorite, null, tint = if (on) p.onInk else p.ink, modifier = Modifier.size(20.dp))
            }
            Box(Modifier.width(1.dp).height(28.dp).background(p.line))
            for (pr in shown) {
                val label = if (pr.ready == false) tr("{name}: Not ready", "name" to pr.name) else pr.name
                RailButton(on = tab == pr.id && !searching, label = label, dim = pr.ready == false, onClick = { q = ""; chosen = pr.id }) { on ->
                    Box {
                        ProviderLogo(ModelRows.logoKey(pr), 22, if (on) p.onInk else null)
                        tags[pr.id]?.let { t ->
                            Text(t, fontSize = 9.sp, fontWeight = FontWeight.Bold, color = if (on) p.ink else p.onInk, // i18n-ignore: a number
                                modifier = Modifier.align(Alignment.BottomEnd).offset(6.dp, 5.dp).background(if (on) p.onInk else p.ink, RoundedCornerShape(50)).padding(horizontal = 3.dp))
                        }
                    }
                }
            }
        }
        HorizontalDivider(color = p.line)
        val autoCol = here.provider == "auto" && onAutoMode != null
        val options = if (autoCol) listOf(routeModeDescriptor(personMode)) else optionsOf(models, here)
        var picks by remember(here) { mutableStateOf(traits) }
        var pickedAuto by remember(here, autoMode) { mutableStateOf(autoMode) }
        val showBar = options.isNotEmpty() && (autoCol || onTraits != null)
        val inFav = tab == ModelRows.FAV && !searching
        LazyColumn(Modifier.heightIn(min = 200.dp, max = 520.dp).padding(bottom = if (showBar) 0.dp else 16.dp)) {
            if (models.isEmpty() && !loaded) item { SkeletonRows(4, leading = SkeletonLeading.CIRCLE, trailing = SkeletonTrailing.BADGE) }
            else if (rows.isEmpty()) item { Text(if (inFav) tr("No favorites yet") else tr("No models found"), color = p.inkFaint, modifier = Modifier.padding(20.dp)) }
            else if (inFav) {
                // Automatic and the favourites, then each provider's last used and recommended model.
                val isFav = { r: ModelRows.Row -> r.provider == "auto" || ModelRows.Pick(r.provider, r.id) in favorites }
                items(rows.filter(isFav), key = { it.key }) { r -> ModelLine(r, here, favorites, inFav = true, searching = false, nameOf, logoOf, onToggleFavorite, ::pick) }
                val rest = rows.filterNot(isFav)
                if (rest.isNotEmpty()) item { SectionHead(tr("Last used & recommended")) }
                items(rest, key = { it.key }) { r -> ModelLine(r, here, favorites, inFav = true, searching = false, nameOf, logoOf, onToggleFavorite, ::pick) }
            } else {
                val pr = shown.firstOrNull { it.id == tab }
                if (!searching && pr != null) item {
                    Row(Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        ProviderLogo(ModelRows.logoKey(pr), 14)
                        Text(pr.name.uppercase(), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                    }
                }
                items(rows, key = { it.key }) { r ->
                    if (r.isModel) ModelLine(r, here, favorites, inFav = false, searching = searching, nameOf, logoOf, onToggleFavorite, ::pick)
                    else Text(if (r.open == true) tr("Show less") else tr("Show more"), color = p.info,
                        modifier = Modifier.fillMaxWidth().clickable { open = if (r.provider in open) open - r.provider else open + r.provider }.padding(horizontal = 20.dp, vertical = 14.dp))
                }
                if (!searching && pr?.ready == false) {
                    val status = providers.firstOrNull { it.id == pr.id }?.status.orEmpty()
                    item { Text(status.ifBlank { tr("Not ready") }, color = p.inkFaint, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(20.dp)) }
                }
            }
        }
        if (showBar) {
            HorizontalDivider(color = p.line)
            val shownPicks = if (autoCol) mapOf(ROUTE_MODE_ID to JsonPrimitive(pickedAuto ?: autoMode ?: personMode)) else picks
            OptionsBar(options, shownPicks) { id, v ->
                if (autoCol && id == ROUTE_MODE_ID) {
                    pickedAuto = v.content
                    onAutoMode?.invoke(v.content)
                } else {
                    val next = ModelOptions.next(options, picks, id, v)
                    picks = next
                    onTraits?.invoke(next)
                }
            }
        }
    }
}

/** [pick] with its provider as its agent (ProviderUsage.agentId): `codex-3` → `codex`; Automatic and none as they are. */
fun agentPick(pick: ModelRows.Pick, providers: List<ProviderUsage>): ModelRows.Pick =
    if (pick.provider == "auto" || pick.provider.isEmpty()) pick else pick.copy(provider = ProviderUsage.agentId(pick.provider, providers))

/** A task's model as the sheet's `current`: Automatic while routing is on, else its provider (Claude when none) and model. */
fun currentOf(task: TaskItem) = if (task.route != null) ModelRows.Pick("auto", "auto") else ModelRows.Pick(task.provider ?: "claude", task.model ?: "")

/** The options of a model (from its row of `GET /api/models`); none for Automatic or no pick. */
fun optionsOf(models: List<Model>, current: ModelRows.Pick): List<ModelOptions.Descriptor> {
    if (current.provider == "auto" || current.provider.isEmpty()) return emptyList()
    val mine = models.filter { it.provider == current.provider }
    val m = mine.firstOrNull { it.id == current.model } ?: if (current.model.isEmpty()) mine.firstOrNull { it.isDefault == true } else null
    return m?.options.orEmpty()
}

private const val ROUTE_MODE_ID = "routeMode"

private fun routeModeDescriptor(personMode: String): ModelOptions.Descriptor = ModelOptions.Descriptor(
    id = ROUTE_MODE_ID,
    label = "Mode", // i18n-ignore: translated where shown
    type = "select",
    role = "reasoning",
    options = listOf(
        ModelOptions.Choice("economy", "Economy", "More chats on the fast model, Low or Medium effort (never High)", isDefault = if (personMode == "economy") true else null), // i18n-ignore: translated where shown
        ModelOptions.Choice("balanced", "Balanced", "The fast model only when sure; Low, Medium (preferred for standard tasks) or High effort", isDefault = if (personMode == "balanced") true else null), // i18n-ignore: translated where shown
        ModelOptions.Choice("quality", "Quality", "Every chat on the strong model, Medium or High effort (never Low)", isDefault = if (personMode == "quality") true else null), // i18n-ignore: translated where shown
    ),
)

/** The model's options as chips under the list: a select opens a menu of its choices (the default marked Recommended),
 *  a switch turns on and off (the iPhone's ModelPicker `optionsBar`). */
@Composable
private fun OptionsBar(options: List<ModelOptions.Descriptor>, picks: Map<String, JsonPrimitive>?, onSet: (String, JsonPrimitive) -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp).padding(bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (d in options) {
            if (d.isSelect) {
                val v = ModelOptions.current(d, picks).content
                val label = tr(d.options.firstOrNull { it.id == v }?.label ?: v)
                var open by remember { mutableStateOf(false) }
                Box {
                    OptionChip(on = false, desc = "${tr(d.label)}: $label", onClick = { open = true }) {
                        Text(tr(d.label), color = p.inkFaint, style = MaterialTheme.typography.labelLarge)
                        Text(label, color = p.ink, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                        Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkFaint, modifier = Modifier.size(18.dp))
                    }
                    DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = p.surface) {
                        for (o in d.options.filter { it.id !in d.promptInjectedValues.orEmpty() }) DropdownMenuItem(
                            text = {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(tr(o.label), color = p.ink)
                                    if (o.isDefault == true) Text(if (d.id == ROUTE_MODE_ID) tr("Default") else tr("Recommended"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                                }
                            },
                            trailingIcon = { if (o.id == v) Icon(Icons.Filled.Check, null, tint = p.info, modifier = Modifier.size(18.dp)) },
                            onClick = { open = false; onSet(d.id, JsonPrimitive(o.id)) },
                        )
                    }
                }
            } else {
                val on = ModelOptions.current(d, picks).content == "true"
                val name = if (d.id == "fastMode") tr("Fast") else tr(d.label)
                OptionChip(on = on, desc = d.description?.let { "$name, ${tr(it)}" } ?: name, onClick = { onSet(d.id, JsonPrimitive(!on)) }) {
                    Text(name, color = if (on) p.onInk else p.ink, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
private fun OptionChip(on: Boolean, desc: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.height(36.dp).background(if (on) p.ink else p.surfaceStrong.copy(alpha = 0.5f), RoundedCornerShape(50)).clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = desc; selected = on }.padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) { content() }
}

@Composable
private fun SectionHead(text: String) {
    Text(text.uppercase(), style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(start = 20.dp, top = 16.dp, bottom = 4.dp))
}

@Composable
private fun RailButton(on: Boolean, label: String, dim: Boolean, onClick: () -> Unit, content: @Composable (Boolean) -> Unit) {
    val p = LocalPalette.current
    Box(
        Modifier.size(44.dp)
            .background(if (on) p.ink else p.surfaceStrong.copy(alpha = 0.5f), RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .alpha(if (dim && !on) 0.5f else 1f)
            .semantics { contentDescription = label; selected = on },
        contentAlignment = Alignment.Center,
    ) { content(on) }
}

@Composable
private fun ModelLine(
    r: ModelRows.Row,
    current: ModelRows.Pick,
    favorites: List<ModelRows.Pick>,
    inFav: Boolean,
    searching: Boolean,
    nameOf: (String) -> String,
    logoOf: (String) -> String,
    onToggleFavorite: (ModelRows.Pick) -> Unit,
    onPick: (ModelRows.Row) -> Unit,
) {
    val p = LocalPalette.current
    val isAuto = r.provider == "auto"
    val sel = r.provider == current.provider && (r.id == current.model || (current.model.isEmpty() && r.isDefault == true))
    val fav = ModelRows.Pick(r.provider, r.id) in favorites
    // On ♥ and in a search the provider's name says where a model is from; on ♥ also why it shows.
    val why = if (r.recent == true) tr("Last used") else if (r.isDefault == true) tr("Recommended") else null
    val sub = when {
        isAuto -> tr("Taskdesk picks per turn")
        r.typed == true -> null
        inFav -> listOfNotNull(nameOf(r.provider), why).joinToString(" · ")
        searching -> nameOf(r.provider)
        else -> null
    }
    Row(
        Modifier.fillMaxWidth().clickable { onPick(r) }.semantics { selected = sel }.padding(start = 20.dp, end = 8.dp, top = 6.dp, bottom = 6.dp).heightIn(min = 40.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (isAuto) Icon(Icons.Filled.Refresh, null, tint = p.ink, modifier = Modifier.size(20.dp))
        else ProviderLogo(logoOf(r.provider), 20)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(if (isAuto) tr("Automatic") else r.label, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (!inFav && !searching && why != null) Text(why, style = MaterialTheme.typography.labelSmall, color = p.inkFaint,
                    modifier = Modifier.background(p.surfaceStrong.copy(alpha = 0.6f), RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 1.dp))
            }
            if (sub != null) Text(sub, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (sel) Icon(Icons.Filled.Check, null, tint = p.info, modifier = Modifier.size(20.dp))
        if (!isAuto && r.typed != true) IconButton(onClick = { onToggleFavorite(ModelRows.Pick(r.provider, r.id)) }) {
            Icon(if (fav) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder, if (fav) tr("Remove from favorites") else tr("Add to favorites"),
                tint = if (fav) p.danger else p.inkFaint, modifier = Modifier.size(20.dp))
        } else Spacer(Modifier.width(8.dp))
    }
}

/** A provider's logo (Logos: the web's, as vector drawables), in its brand tint or the ink colour. */
@Composable
fun ProviderLogo(key: String, size: Int, tint: Color? = null) {
    val p = LocalPalette.current
    val name = if (key in Logos.drawables) key else "anthropic"
    Icon(painterResource(Logos.drawables.getValue(name)), null, tint = tint ?: Logos.tints[name]?.let { Color(it) } ?: p.ink, modifier = Modifier.size(size.dp))
}
