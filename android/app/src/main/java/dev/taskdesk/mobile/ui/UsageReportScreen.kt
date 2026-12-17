package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.UsageRules
import dev.taskdesk.mobile.api.UsageSummary
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Settings › AI cost of the web (web/Usage.tsx) on the phone: what you pay (plans + pay per use), by provider, per day
 *  (stacked by provider), per person (admins on a shared server: who worked when, tokens per day) and per task, from GET /api/usage (read only; the split
 *  comes from the server's `costSplit`). By provider has the web's Pick plan for a Claude account whose plan Anthropic
 *  does not say (POST /api/usage/plan; admins, or the single person outside a shared server). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UsageReportScreen(
    /** days 7 or 30, or a month `YYYY-MM` (then days is 0). */
    load: suspend (days: Int, month: String?, waitPlans: Boolean) -> UsageSummary,
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    /** Pick plan: sets a Claude account's plan (null: unknown again); null hides it (the demo). */
    setPlan: (suspend (account: String, plan: String?) -> Unit)? = null,
    /** "Limits are on AI providers ›": Settings › AI providers. */
    onLimits: (() -> Unit)? = null,
    /** The people of the server (their colour and picture in Per person). */
    people: Map<String, dev.taskdesk.mobile.api.PersonItem> = emptyMap(),
) {
    val p = LocalPalette.current
    var days by rememberSaveable { mutableIntStateOf(30) }
    var month by rememberSaveable { mutableStateOf(UsageRules.monthOf()) }
    var actual by rememberSaveable { mutableStateOf(true) }
    var retry by remember { mutableIntStateOf(0) }
    // A changed period must never show the previous period's prices, even for the first frame.
    var s by remember(days, month, retry) { mutableStateOf<UsageSummary?>(null) }
    var error by remember(days, month, retry) { mutableStateOf<String?>(null) }
    var allTasks by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(days, month, retry) {
        val selectedDays = days
        val selectedMonth = month.takeIf { selectedDays == 0 }
        try {
            val first = load(selectedDays, selectedMonth, false)
            s = first
            if (first.plansPending) {
                val complete = load(selectedDays, selectedMonth, true)
                s = complete
                if (complete.plansPending) error = tr("Subscription costs are still unavailable.")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            error = if (s == null) tr("Could not load the usage.") else tr("Subscription costs are still unavailable.")
        }
    }
    val U = dev.taskdesk.mobile.SettingsTree.Usage
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr(dev.taskdesk.mobile.SettingsTree.section("usage").key), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        val view = s
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item {
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = days == 7, onClick = { days = 7 }, label = { Text(tr("{n} days", "n" to 7)) })
                    FilterChip(selected = days == 30, onClick = { days = 30 }, label = { Text(tr("{n} days", "n" to 30)) })
                    FilterChip(selected = days == 0, onClick = { days = 0 }, label = { Text(tr("Month")) })
                }
            }
            if (days == 0) item { MonthStepper(month) { month = it } }
            if (view?.actual != null) item {
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = actual, onClick = { actual = true }, label = { Text(tr("Actual cost")) })
                    FilterChip(selected = !actual, onClick = { actual = false }, label = { Text(tr("List price")) })
                }
            }
            error?.let { e -> item {
                Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(e, color = p.danger, modifier = Modifier.weight(1f))
                    TextButton(onClick = { retry++ }) { Text(tr("Retry")) }
                }
            } }
            if (error == null && view == null) item { UsageReportSkeleton(actual) }
            val sum = view?.showing(actual) ?: return@LazyColumn
            // The vendors whose plans are still being read: in Actual cost their subscriptions are missing, so their rows,
            // the totals and everything split by what was paid show as loading until they are in.
            val waiting = UsageRules.waiting(sum, actual)
            val provisional = waiting.isNotEmpty()
            // Could not be read in time (the error line says so, with Retry): unknown, no longer loading.
            val stalled = provisional && error != null
            item {
                val notes = if (actual) UsageRules.planNotes(sum) else emptyList()
                Section(if (actual) tr(U.WHAT_YOU_PAY) else tr("Value at API prices"), note = notes.takeIf { it.isNotEmpty() }?.joinToString(" "), warn = true) {
                    when {
                        stalled -> Text("–", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold, color = p.inkMuted)
                        provisional -> Skeleton(width = 140.dp, height = 34.dp, radius = 8.dp)
                        else -> Text(UsageRules.money(if (actual) sum.total.paid else sum.total.cost), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold, color = p.ink)
                    }
                    if (provisional) {
                        if (!stalled) ShimmerText(tr("Reading the subscription plans…"))
                        Text(tr("Pay per use {perUse}", "perUse" to UsageRules.money(sum.total.perUse)), color = p.ink)
                    } else if (actual) {
                        Text(tr("Plans {plans} + pay per use {perUse}", "plans" to UsageRules.money(sum.total.subscriptions), "perUse" to UsageRules.money(sum.total.perUse)), color = p.ink)
                        if (sum.actual == null) Text(tr("At pay-per-token API prices this work would cost {cost}.", "cost" to UsageRules.money(sum.total.cost)), color = p.inkMuted)
                    }
                }
            }
            val loadingRows = UsageRules.loadingRows(sum, waiting)
            if (sum.providers.isNotEmpty() || loadingRows.isNotEmpty()) item {
                Section(tr(U.BY_PROVIDER)) {
                    sum.providers.forEach { pv ->
                        val rowLoading = UsageRules.loading(pv, waiting)
                        ProviderLine(pv, actual && !rowLoading && UsageRules.planUnknown(sum, pv.kind), loading = rowLoading, barLoading = provisional, stalled = stalled)
                        if (pv.kind == "claude" && !rowLoading && setPlan != null) UsageRules.editable(sum).forEach { f ->
                            PlanPick(f, sum.plans["claude"]?.list.orEmpty(), setPlan) { retry++ }
                        }
                    }
                    loadingRows.forEach { (kind, label) -> LoadingProviderLine(kind, label, stalled) }
                }
            }
            if (provisional) {
                if (!stalled) {
                    item { Section(tr(U.PER_DAY)) { SkeletonBarChart(height = 120.dp) } }
                    if (UsageRules.people(sum).isNotEmpty()) item {
                        Section(tr(U.PER_PERSON)) { SkeletonRows(count = minOf(UsageRules.people(sum).size, 4), label = tr("Reading the subscription plans…"), meta = false, leading = SkeletonLeading.CIRCLE, trailing = SkeletonTrailing.VALUE, divided = false) }
                    }
                    if (UsageRules.tasks(sum, false).isNotEmpty()) item {
                        Section(tr(U.PER_TASK)) { SkeletonRows(count = UsageRules.tasks(sum, false).size, label = tr("Reading the subscription plans…"), meta = false, trailing = SkeletonTrailing.VALUE, divided = false) }
                    }
                }
            } else {
            if (sum.perDay.any { it.cost > 0 }) item {
                val note = if (actual && sum.actual != null) {
                    tr("Subscription fees are allocated by recorded usage. Fees without matching usage appear as unassigned.")
                } else tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")
                Section(tr(U.PER_DAY), note = note) { DayChart(sum) }
            }
            val perPerson = UsageRules.people(sum)
            // The strip's costs follow Actual cost / List price (a server without `actual` sends list prices only).
            val listPrice = !(actual && sum.actual != null)
            if (perPerson.isNotEmpty()) item {
                if (UsageRules.whoWhen(sum)) Section(tr(U.PER_PERSON), note = if (listPrice) tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their work at API prices.") else tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their cost.")) { PeopleDays(sum, perPerson, people, listPrice) }
                else Section(tr(U.PER_PERSON)) { perPerson.forEach { ShareLine(it) } }
            }
            val tasks = UsageRules.tasks(sum, allTasks)
            if (tasks.isNotEmpty()) item {
                Section(tr(U.PER_TASK)) {
                    tasks.forEach { t -> ShareLine(t, if (t.id.contains(":")) null else ({ onOpenTask(t.id) })) }
                    if (UsageRules.tasks(sum, true).size > UsageRules.TASKS_FIRST) TextButton(onClick = { allTasks = !allTasks }) {
                        Text(if (allTasks) tr("Show less") else tr("Show more"), color = p.inkMuted)
                    }
                }
            }
            }
            item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (onLimits != null) Text(tr("Limits are on AI providers ›"), color = p.inkMuted, modifier = Modifier.clickable(onClick = onLimits).padding(vertical = 6.dp))
                    if (sum.otherAgents.isNotEmpty()) Text(tr("Not counted: {agents}. They report no usage.", "agents" to sum.otherAgents.joinToString(", ")), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        }
    }
}

/** Layout-coupled loading skeleton for UsageReportScreen: What you pay total + By provider rows + Per day chart. */
@Composable
private fun UsageReportSkeleton(actual: Boolean) {
    val U = dev.taskdesk.mobile.SettingsTree.Usage
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Section(if (actual) tr(U.WHAT_YOU_PAY) else tr("Value at API prices")) {
            Skeleton(width = 140.dp, height = 34.dp, radius = 8.dp)
            Spacer(Modifier.height(4.dp))
            Skeleton(width = 210.dp, height = 13.dp, radius = 4.dp)
        }
        Section(tr(U.BY_PROVIDER)) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                repeat(3) { i ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Skeleton(width = 28.dp, height = 28.dp, radius = 8.dp)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Skeleton(width = if (i == 1) 86.dp else 112.dp, height = 13.dp)
                                Spacer(Modifier.weight(1f))
                                Skeleton(width = 52.dp, height = 13.dp)
                            }
                            Skeleton(height = 6.dp, radius = 3.dp)
                        }
                    }
                }
            }
        }
        Section(tr(U.PER_DAY)) {
            SkeletonBarChart(height = 120.dp)
        }
    }
}

@Composable
private fun MonthStepper(month: String, set: (String) -> Unit) {
    val p = LocalPalette.current
    val now = UsageRules.monthOf()
    Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { set(UsageRules.shiftMonth(month, -1)) }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, tr("Previous month")) }
        Text(UsageRules.monthName(month), color = p.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(150.dp))
        IconButton(onClick = { set(UsageRules.shiftMonth(month, 1)) }, enabled = month < now) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, tr("Next month")) }
        Spacer(Modifier.weight(1f))
        if (month != now) TextButton(onClick = { set(now) }) { Text(tr("This month"), color = p.inkMuted) }
    }
}

@Composable
private fun Section(title: String, note: String? = null, warn: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Text(title, style = MaterialTheme.typography.labelLarge, color = p.inkFaint, modifier = Modifier.padding(start = 16.dp, top = 20.dp, bottom = 6.dp))
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        content()
        note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (warn) p.warn else p.inkFaint) }
    }
}

/** A thin share bar in a colour. */
@Composable
private fun ShareBar(share: Double, color: Color, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Box(modifier.height(4.dp).background(p.surfaceStrong, RoundedCornerShape(2.dp))) {
        Box(Modifier.fillMaxWidth(share.toFloat().coerceIn(0f, 1f)).height(4.dp).background(color, RoundedCornerShape(2.dp)))
    }
}

/** One provider: its logo, name, how it is paid and its cost; a thin bar of its share under them. No second line of text. */
@Composable
private fun ProviderLine(
    pv: UsageSummary.Provider,
    unknown: Boolean,
    /** its plans are still being read: its cost isn't known yet */
    loading: Boolean = false,
    /** another provider's cost isn't known yet, so no share is */
    barLoading: Boolean = false,
    /** the plans could not be read: unknown, no shimmer */
    stalled: Boolean = false,
) {
    val p = LocalPalette.current
    val label = if (stalled) tr("Subscription costs are still unavailable.") else if (loading || barLoading) tr("Reading the subscription plans…") else tr("{share} of the total", "share" to UsageRules.pct(pv.share))
    val cost = if (loading) "–" else UsageRules.cost(pv)
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "${pv.label}, ${UsageRules.paidAs(pv)}, $cost, $label" }, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(28.dp).background(p.surfaceStrong, RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) { ProviderLogo(pv.kind, 16) }
        Column(Modifier.padding(start = 10.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(pv.label, color = p.ink, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Text(UsageRules.paidAs(pv), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = p.inkMuted, maxLines = 1,
                    modifier = Modifier.padding(start = 6.dp).background(p.surfaceStrong, RoundedCornerShape(50)).padding(horizontal = 7.dp, vertical = 2.dp))
                Spacer(Modifier.weight(1f))
                if (unknown) Text(tr("Plan unknown"), style = MaterialTheme.typography.labelSmall, color = p.warn, modifier = Modifier.padding(end = 8.dp))
                when {
                    loading && stalled -> Text("–", color = p.inkMuted, fontWeight = FontWeight.SemiBold)
                    loading -> Skeleton(width = 52.dp, height = 13.dp)
                    else -> Text(UsageRules.cost(pv), color = p.ink, fontWeight = FontWeight.SemiBold)
                }
            }
            if (pv.paidAs != "local") {
                if ((loading || barLoading) && !stalled) Skeleton(height = 6.dp, radius = 3.dp)
                else if (!loading && !barLoading) ShareBar(pv.share, providerColor(pv.kind), Modifier.fillMaxWidth())
            }
        }
    }
}

/** A provider whose plans are still being read and that has no row yet: its mark and name, the cost loading. */
@Composable
private fun LoadingProviderLine(kind: String, label: String, stalled: Boolean) {
    val p = LocalPalette.current
    val desc = if (stalled) tr("Subscription costs are still unavailable.") else tr("Reading the subscription plans…")
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "$label, $desc" }, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(28.dp).background(p.surfaceStrong, RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) { ProviderLogo(kind, 16) }
        Column(Modifier.padding(start = 10.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, color = p.ink, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Spacer(Modifier.weight(1f))
                if (stalled) Text("–", color = p.inkMuted, fontWeight = FontWeight.SemiBold) else Skeleton(width = 52.dp, height = 13.dp)
            }
            if (!stalled) Skeleton(height = 6.dp, radius = 3.dp)
        }
    }
}

/** By provider › Pick plan: a Claude account's plan, picked by hand where Anthropic does not say it (web `PlanPick`). */
@Composable
private fun PlanPick(f: UsageSummary.Fee, plans: List<UsageSummary.Plan>, setPlan: suspend (String, String?) -> Unit, saved: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun pick(plan: String?) {
        open = false
        scope.launch { runCatching { setPlan(f.id, plan) }.onSuccess { error = null; saved() }.onFailure { error = it.message ?: tr("Did not work") } }
    }
    Column(Modifier.padding(start = 38.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(f.label, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Box {
                TextButton(onClick = { open = true }, enabled = plans.isNotEmpty()) { Text(f.planName ?: f.plan ?: tr("Pick plan")) }
                DropdownMenu(open, onDismissRequest = { open = false }) {
                    if (f.plan != null) DropdownMenuItem(text = { Text(tr("Unknown")) }, onClick = { pick(null) })
                    plans.forEach { pl ->
                        DropdownMenuItem(text = { Text(tr("{name} · {cost} a month", "name" to pl.name, "cost" to UsageRules.money(pl.monthly)), fontWeight = if (pl.id == f.plan) FontWeight.SemiBold else null) }, onClick = { pick(pl.id) })
                    }
                }
            }
        }
        error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
            ?: f.setAt?.takeIf { f.plan != null }?.let { at ->
                Text(tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", "date" to UsageRules.dateText(at)),
                    color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            }
    }
}

@Composable
private fun ShareLine(r: UsageSummary.Share, onClick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Column {
        Row(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(if (r.id == "k:unassigned-plan") tr("Unassigned subscriptions") else r.label, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            ShareBar(r.share, p.inkMuted, Modifier.padding(horizontal = 10.dp).width(64.dp))
            Text(UsageRules.money(r.cost), color = p.ink, fontWeight = FontWeight.SemiBold)
        }
        HorizontalDivider(color = p.line)
    }
}

/** One bar per day, stacked by provider (biggest at the bottom); no axis, a few day numbers under it. */
@Composable
private fun DayChart(s: UsageSummary) {
    val p = LocalPalette.current
    // 10 % headroom: the tallest day never touches the top.
    val max = (s.perDay.maxOfOrNull { it.cost }?.takeIf { it > 0 } ?: 1.0) * 1.1
    val order = s.providers.map { it.kind }
    val dense = s.perDay.size > 14
    Row(Modifier.fillMaxWidth().height(120.dp), horizontalArrangement = Arrangement.spacedBy(if (dense) 2.dp else 5.dp), verticalAlignment = Alignment.Bottom) {
        s.perDay.forEachIndexed { i, d ->
            Column(Modifier.weight(1f).fillMaxHeight().clearAndSetSemantics { contentDescription = UsageRules.dayText(d, s) }, horizontalAlignment = Alignment.CenterHorizontally) {
                Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.Bottom) {
                    val f = (d.cost / max).toFloat().coerceIn(0f, 1f)
                    if (f > 0f) Column(Modifier.fillMaxWidth().fillMaxHeight(f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        // Top to bottom: the smallest provider first, so the biggest sits on the baseline.
                        order.reversed().forEach { k ->
                            val v = d.byProvider[k] ?: 0.0
                            if (v > 0) Box(Modifier.fillMaxWidth().weight(v.toFloat()).background(providerColor(k)))
                        }
                    }
                }
                val n = d.day.takeLast(2).toIntOrNull() ?: 0
                // Two digits are wider than a dense bar: drawn past it, never cut to one.
                Text(if (!dense || n == 1 || n % 7 == 1 || i == s.perDay.size - 1) "$n" else " ", fontSize = 9.sp, color = p.inkFaint, maxLines = 1, softWrap = false,
                    modifier = Modifier.wrapContentWidth(Alignment.CenterHorizontally, unbounded = true))
            }
        }
    }
}

/** Who worked when (web `PeopleDays`): per person a line with their picture, name, tokens and work, and under it a cell
 *  per day of the period in the person's colour, the stronger the more tokens that day (one scale for everyone, so rows
 *  compare by eye; today outlined); the day numbers at the bottom. The phone is too narrow for the web's name column
 *  beside 30 cells, so the cells get the full width. Each cell reads out its day for TalkBack. */
@Composable
private fun PeopleDays(s: UsageSummary, rows: List<UsageSummary.Share>, people: Map<String, dev.taskdesk.mobile.api.PersonItem>, listPrice: Boolean = true) {
    val p = LocalPalette.current
    val max = UsageRules.tokenMax(s)
    val gap = if (s.perDay.size > 14) 2.dp else 3.dp
    val today = UsageRules.today()
    Column(Modifier.fillMaxWidth().semantics { contentDescription = tr("Tokens per person and day") }, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach { r ->
            val own = people[r.id]
            val hex = if (r.id == "unknown") null else UsageRules.personHex(r.id, own?.color)
            val color = hex?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() } ?: p.inkMuted
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "${r.label}, ${UsageRules.personText(s, r, listPrice)}" }, verticalAlignment = Alignment.CenterVertically) {
                    OwnerBadge(dev.taskdesk.mobile.api.PersonItem(r.id, r.label, hex, own?.avatar), showName = false)
                    Text(r.label, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp).weight(1f))
                    Text(UsageRules.tokens(r.tokens), color = p.ink, fontWeight = FontWeight.SemiBold)
                    Text(UsageRules.money(r.cost), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 6.dp))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    s.perDay.forEach { d ->
                        val n = d.tokensByPerson?.get(r.id) ?: 0.0
                        val shape = RoundedCornerShape(3.dp)
                        Box(
                            Modifier.weight(1f).height(16.dp)
                                .background(if (n > 0) color.copy(alpha = UsageRules.level(n, max).toFloat()) else p.surfaceStrong, shape)
                                .then(if (d.day == today) Modifier.border(1.dp, p.inkFaint, shape) else Modifier)
                                .clearAndSetSemantics { contentDescription = UsageRules.cellText(d, r, listPrice) },
                        )
                    }
                }
            }
        }
        // The day numbers, as under Per day (a few when the month is dense).
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(gap)) {
            s.perDay.forEachIndexed { i, d ->
                val n = d.day.takeLast(2).toIntOrNull() ?: 0
                Text(if (s.perDay.size <= 14 || n == 1 || n % 7 == 1 || i == s.perDay.size - 1) "$n" else " ", fontSize = 9.sp, color = p.inkFaint, maxLines = 1, softWrap = false,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.weight(1f).wrapContentWidth(Alignment.CenterHorizontally, unbounded = true))
            }
        }
    }
}
