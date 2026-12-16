package dev.taskdesk.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.LoadHistory
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

private val LOAD_DAYS = listOf(1, 7, 30)
private val MEMORY_LINE = Color(0xFF8E6BD8) // design-lint: allow chart memory series color (no purple token in Palette)

/**
 * Settings › Environments › Load, as the web's Settings › Load (web/Load.tsx; the iPhone's LoadView): is this server (or
 * computer) big enough? The service keeps one sample a minute for 35 days (server/loadhistory.ts, GET
 * /api/system/history); this page shows the last 1, 7 or 30 days: the verdict (big enough, watch it, or upgrade, with a
 * size that covers the busy hours), the numbers behind it and a chart of CPU and memory. On a server with a paired
 * computer, a switch shows that computer's history too. Read only; it loads again every minute while it is open.
 */
@Composable
fun LoadScreen(api: Api, server: Boolean, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val p = LocalPalette.current
    var days by remember { mutableStateOf(7) }
    var onComputer by remember { mutableStateOf(false) }
    var h by remember { mutableStateOf<LoadHistory?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(days, onComputer) {
        h = null
        while (true) {
            runCatching { api.loadHistory(days, onComputer) }
                .onSuccess { r -> h = r; error = null; if (r.computer == null && onComputer) onComputer = false }
                // The computer was unpaired meanwhile: back to the server.
                .onFailure { e -> if (onComputer) onComputer = false else error = e.message }
            delay(60_000)
        }
    }
    Page(tr("Load"), onBack) {
        item {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                LOAD_DAYS.forEachIndexed { i, d ->
                    SegmentedButton(selected = days == d, onClick = { days = d }, shape = SegmentedButtonDefaults.itemShape(i, LOAD_DAYS.size), icon = {}) {
                        Text(if (d == 1) tr("1 day") else tr("{n} days", "n" to d))
                    }
                }
            }
        }
        h?.computer?.name?.let { name ->
            item {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    SegmentedButton(selected = !onComputer, onClick = { onComputer = false }, shape = SegmentedButtonDefaults.itemShape(0, 2), icon = {}) { Text(tr("This server")) }
                    SegmentedButton(selected = onComputer, onClick = { onComputer = true }, shape = SegmentedButtonDefaults.itemShape(1, 2), icon = {}) { Text(name, maxLines = 1) }
                }
            }
        }
        item { SetFoot(if (onComputer) tr("Is your computer big enough for the chats that move there?") else if (server) tr("Is this server big enough for its agents?") else tr("Is this computer big enough for its agents?")) }
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        val r = h
        if (r == null) {
            if (error == null) {
                item {
                    Panel {
                        Skeleton(width = 124.dp, height = 14.dp)
                        Skeleton(height = 12.dp)
                        Skeleton(width = 210.dp, height = 12.dp)
                    }
                }
                item { Spacer8() }
                item { SkeletonRows(5, meta = false, trailing = SkeletonTrailing.VALUE, divided = true) }
                item { Head(tr("CPU and memory")) }
                item {
                    Panel {
                        Skeleton(height = 132.dp, radius = 8.dp)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Skeleton(width = 36.dp, height = 10.dp)
                            Skeleton(width = 36.dp, height = 10.dp)
                            Skeleton(width = 36.dp, height = 10.dp)
                        }
                    }
                }
            }
            return@Page
        }
        val machine = if (onComputer) tr("your computer") else if (server) tr("this server") else tr("this computer")
        item { Panel { Verdict(r, machine) } }
        val s = r.stats
        item { Spacer8() }
        item { InfoRow(tr("CPU at its limit · {n} cores", "n" to s.cores.roundToInt()), pct(s.cpuBusyShare)) }
        item { InfoRow(tr("memory nearly full · {n} GB", "n" to num(s.memGb)), pct(s.memTightShare)) }
        if (onComputer) item { InfoRow(tr("CPU at busy times"), "${s.cpuP95.roundToInt()} %") } // i18n-ignore: a number
        else item { InfoRow(tr("load at busy times"), num(s.loadP95)) }
        item { InfoRow(if (onComputer) tr("chats working there at once (most)") else tr("chats working at once (most)"), "${s.tasksMax.roundToInt()}") } // i18n-ignore: a number
        item { InfoRow(tr("disk used"), "${s.disk.roundToInt()} %") } // i18n-ignore: a number
        item { Head(tr("CPU and memory")) }
        item { Panel { LoadChart(r) } }
    }
}

private fun pct(x: Double) = "${(x * 100).roundToInt()} %"
private fun num(x: Double): String = if (x == Math.floor(x)) x.toLong().toString() else "%.1f".format(x)

/** The verdict with its reasons and the next size, in the web's words (Load.tsx `Verdict`). */
@Composable
private fun Verdict(h: LoadHistory, machine: String) {
    val p = LocalPalette.current
    val a = h.advice
    val s = h.stats
    if (a.verdict == "collecting") {
        Text(tr("Collecting"), fontWeight = FontWeight.SemiBold, color = p.ink)
        Text(tr("Taskdesk needs 6 hours of samples before it judges {machine} ({n} min so far).", "machine" to machine, "n" to s.minutes.roundToInt()), color = p.ink)
        return
    }
    val head = when (a.verdict) { "upgrade" -> tr("Upgrade recommended"); "watch" -> tr("Watch it"); else -> tr("Big enough") }
    val tone = when (a.verdict) { "upgrade" -> p.danger; "watch" -> p.warn; else -> p.live }
    Text(head, fontWeight = FontWeight.SemiBold, color = tone)
    val lines = a.reasons.map { r ->
        when (r.kind) {
            "cpu" -> tr("The CPU was at its limit {share} of the time: agents wait for each other and get slow.", "share" to pct(r.share ?: 0.0))
            "memory" -> tr("Memory was nearly full {share} of the time: agents and builds can fail.", "share" to pct(r.share ?: 0.0))
            else -> tr("The disk is {n} % full.", "n" to (r.pct ?: 0.0).roundToInt())
        }
    }
    if (lines.isEmpty()) Text(tr("In the last {n} days {machine} kept up: CPU and memory were rarely at their limit.", "n" to h.days, "machine" to machine), color = p.ink)
    else lines.forEach { Text(it, color = p.ink) }
    val sizes = listOfNotNull(
        a.suggest.cores?.let { tr("about {n} cores (now {now})", "n" to it.roundToInt(), "now" to s.cores.roundToInt()) },
        a.suggest.memGb?.let { tr("about {n} GB of memory (now {now} GB)", "n" to num(it), "now" to num(s.memGb)) },
        if (a.suggest.disk == true) tr("a bigger disk") else null,
    )
    if (sizes.isNotEmpty()) Text(tr("Next step for {machine}: {sizes}. Measure again after the upgrade.", "machine" to machine, "sizes" to sizes.joinToString(", ")), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
}

/** CPU busy (average) and memory used (peak) per bucket, the minutes at the CPU's limit shaded behind them. */
@Composable
private fun LoadChart(h: LoadHistory) {
    val p = LocalPalette.current
    val b = h.buckets
    if (b.size < 2) {
        Text(tr("Not enough samples yet: one comes every minute."), color = p.inkFaint)
        return
    }
    val label = tr("CPU and memory over time")
    Canvas(Modifier.fillMaxWidth().height(160.dp).semantics { contentDescription = label }) {
        val w = size.width
        val ht = size.height
        val from = b.first().at
        val span = maxOf(1.0, b.last().at - from)
        fun x(at: Double) = ((at - from) / span * w).toFloat()
        fun y(v: Double) = (ht - v.coerceIn(0.0, 100.0) / 100.0 * ht).toFloat()
        val slot = w / b.size
        b.forEach { k -> if (k.busy > 0) drawRect(p.danger.copy(alpha = (0.15 * minOf(1.0, k.busy)).toFloat()), Offset(x(k.at) - slot / 2, 0f), Size(slot, ht)) }
        listOf(25.0, 50.0, 75.0).forEach { v -> drawLine(p.line, Offset(0f, y(v)), Offset(w, y(v)), 1f) }
        drawLine(p.danger.copy(alpha = 0.5f), Offset(0f, y(90.0)), Offset(w, y(90.0)), 2f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f)))
        fun line(pick: (LoadHistory.Bucket) -> Double) = Path().apply { b.forEachIndexed { i, k -> if (i == 0) moveTo(x(k.at), y(pick(k))) else lineTo(x(k.at), y(pick(k))) } }
        val cpu = line { it.cpu }
        drawPath(Path().apply { addPath(cpu); lineTo(w, ht); lineTo(0f, ht); close() }, p.live.copy(alpha = 0.15f))
        drawPath(cpu, p.live, style = Stroke(width = 3f))
        drawPath(line { it.mem }, MEMORY_LINE, style = Stroke(width = 3f))
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Legend(p.live, tr("CPU busy (average)"))
        Legend(MEMORY_LINE, tr("Memory used (peak)"))
        Legend(p.danger.copy(alpha = 0.4f), tr("CPU at its limit"))
    }
}

@Composable
private fun Legend(color: Color, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Dot(color)
        Text(text, style = MaterialTheme.typography.labelSmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(start = 4.dp))
    }
}
