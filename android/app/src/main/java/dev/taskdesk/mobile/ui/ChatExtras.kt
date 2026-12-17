package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Bots
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.VoiceOutbox
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.api.TaskItem
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

/** Which of the chat menu's entries a task gets (the iPhone's TaskDetailView rules). Pure, tested. */
object ChatMenu {
    /** "Stop": while a turn runs, and while the server says working without one (a voice message being transcribed,
     *  busy=false; #1357). The iPhone's `t.busy || t.status == "working"`. */
    fun stops(t: TaskItem): Boolean = t.busy || t.status == "working"

    /** "Compact chat": every engine can (server/engines.ts), not incognito, while the agent is idle. */
    fun compacts(t: TaskItem): Boolean =
        t.incognito != true && !t.busy && t.status != "working" && t.status != "archived"

    /** "Runs on": the places but Auto, when there is a choice, never for an incognito task. */
    fun placesFor(t: TaskItem, places: List<Place>): List<Place> {
        if (t.incognito == true || t.status == "archived") return emptyList()
        val real = places.filterNot { it.isAuto }
        return if (real.size > 1) real else emptyList()
    }

    /** The place a task runs on now ("mac" = this machine, as on the server). */
    fun current(t: TaskItem): String = t.place ?: "mac"

    /** A Bot's four tiles (the iPhone's BotTiles): label and value; `warn` when the budget runs out. */
    data class Tile(val label: String, val value: String, val warn: Boolean = false)

    fun tiles(b: BotStats, now: Long = System.currentTimeMillis()): List<Tile> {
        if (b.channel == "inbox") {
            val ib = b.ib
            val state = when {
                ib?.on == false -> "Off"
                b.working -> "Working now"
                else -> "On"
            }
            return listOf(
                Tile("Inbox manager", state, warn = b.stuck != null), // i18n-ignore
                Tile("Looked at", "${ib?.looked ?: 0}"), // i18n-ignore
                Tile("Drafts ready", "${ib?.drafts ?: 0}"), // i18n-ignore
                Tile("AI use", money(b.aiCost ?: 0.0)), // i18n-ignore
            )
        }
        val outcome = b.bot.metric?.text?.takeIf { it.isNotBlank() } ?: Bots.state(b)
        val shipped = if (b.shipped == 1) "1 PR" else "${b.shipped} PRs"
        val budget = if (b.budget > 0) b.budget else b.bot.budget
        val spend = if (budget > 0) "${money(b.spent)} / ${money(budget)}" else money(b.spent)
        val next = when {
            b.working -> "now"
            b.nextWake != null && b.nextWake > 0 -> RemindTimes.text(b.nextWake.toLong(), now)
            else -> "none"
        }
        return listOf(
            Tile("Outcome", outcome), // i18n-ignore
            Tile("Shipped", shipped), // i18n-ignore
            Tile("Spend", spend, warn = b.budgetState != "ok" && budget > 0), // i18n-ignore
            Tile("Next", next), // i18n-ignore
        )
    }

    private fun money(v: Double): String = if (v == Math.floor(v)) "$" + v.toLong() else "$" + String.format(java.util.Locale.ENGLISH, "%.2f", v)
}

/** A tile's value in the app's language (ChatMenu.tiles stays English: its tests run on it). */
private fun shownTile(t: ChatMenu.Tile, b: BotStats): String = when (t.label) {
    "Inbox manager" -> when { // i18n-ignore
        b.ib?.on == false -> tr("Off")
        b.working -> tr("Working now")
        else -> tr("On")
    }
    "Outcome" -> b.bot.metric?.text?.takeIf { it.isNotBlank() } ?: botState(b) // i18n-ignore
    "Shipped" -> if (b.shipped == 1) tr("{n} PR", "n" to 1) else tr("{n} PRs", "n" to b.shipped) // i18n-ignore
    "Next" -> when { // i18n-ignore
        b.working -> tr("now")
        b.nextWake != null && b.nextWake > 0 -> shownWhen(b.nextWake.toLong())
        else -> tr("none")
    }
    else -> t.value
}

/** Bots.state in the app's language. */
private fun botState(b: BotStats, now: Double = System.currentTimeMillis().toDouble()): String = when {
    b.needsYou -> tr("Needs you")
    b.stuck != null -> tr("Stuck: {why}", "why" to b.stuck.why)
    b.working -> tr("Working")
    b.nextWake != null && b.nextWake > now -> tr("Next wake {when}", "when" to shownWhen(b.nextWake.toLong()))
    else -> tr("Idle")
}

/** RemindTimes.text in the app's language: the same English, else "morgen 9:00", "Mo. 9:00", "12. Dez. 9:00". */
private fun shownWhen(at: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    if (dev.taskdesk.mobile.I18n.lang == dev.taskdesk.mobile.Lang.EN) return RemindTimes.text(at, now, zone)
    val loc = dev.taskdesk.mobile.I18n.locale
    val t = ZonedDateTime.ofInstant(Instant.ofEpochMilli(at), zone)
    val n = ZonedDateTime.ofInstant(Instant.ofEpochMilli(now), zone)
    val days = java.time.temporal.ChronoUnit.DAYS.between(n.toLocalDate(), t.toLocalDate())
    val time = t.format(java.time.format.DateTimeFormatter.ofPattern("H:mm", loc))
    return when {
        days == 0L -> time
        days == 1L -> tr("tomorrow {time}", "time" to time)
        days in 2..6 -> t.format(java.time.format.DateTimeFormatter.ofPattern("EEE", loc)) + " $time"
        else -> t.format(java.time.format.DateTimeFormatter.ofPattern("d. MMM", loc)) + " $time"
    }
}

/** A Bot's tiles at the top of its chat; a tap opens its work list. */
@Composable
fun BotTiles(b: BotStats, onOpen: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min).clickable(onClick = onOpen), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ChatMenu.tiles(b).forEach { t ->
            Column(
                Modifier.weight(1f).fillMaxHeight().background(p.surface, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(tr(t.label), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1)
                Text(
                    shownTile(t, b), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                    color = if (t.warn) p.danger else p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Under a queued message (the agent has not read it yet): Send now (stop the turn and send it), Edit (back into the
 *  reply box), and Cancel. Only shows a status line when the chat is idle or the engine cannot read mid-turn. */
@Composable
fun QueuedBar(
    sendingNow: Boolean,
    liveQueue: Boolean = true,
    busy: Boolean = true,
    enabled: Boolean,
    onSendNow: () -> Unit,
    onCancel: () -> Unit,
    editing: Boolean = false,
    onEdit: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    AnimatedVisibility(
        visible = !sendingNow,
        exit = fadeOut(tween(180)) + shrinkVertically(tween(180)),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!busy || !liveQueue) {
                Text(
                    tr(if (!busy) "Waiting for the next turn." else "Starts when this turn ends."),
                    style = MaterialTheme.typography.labelSmall,
                    color = p.inkMuted,
                )
            }
            TextButton(onClick = onSendNow, enabled = enabled) { Text(tr("Send now"), style = MaterialTheme.typography.labelMedium) }
            if (onEdit != null) {
                TextButton(
                    onClick = onEdit,
                    enabled = enabled && !editing,
                    modifier = Modifier.semantics { contentDescription = tr("Edit: back into the reply box, out of the queue") },
                ) { Text(tr("Edit"), style = MaterialTheme.typography.labelMedium) }
            }
            TextButton(onClick = onCancel, enabled = enabled) { Text(tr("Cancel"), style = MaterialTheme.typography.labelMedium) }
        }
    }
}

/** Under a voice bubble on the service: Cancel while it transcribes (the engine stops, the agent gets the audio and the
 *  task goes on), else Transcribe again (the saved recording once more; the agent gets the text). */
@Composable
fun VoiceActionBar(cancel: Boolean, busy: Boolean, enabled: Boolean, onClick: () -> Unit) {
    // Off while the call runs, so a second tap does not send it twice.
    TextButton(onClick = onClick, enabled = enabled && !busy) { Text(if (cancel) tr("Cancel") else tr("Transcribe again"), style = MaterialTheme.typography.labelMedium) }
}

/** A voice message this phone has not handed over yet: sending, or not sent with Retry and Delete. */
@Composable
fun OutboxBubble(item: VoiceOutbox.Item, onRetry: () -> Unit, onDelete: () -> Unit) {
    val p = LocalPalette.current
    val secs = item.seconds.toInt()
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Column(Modifier.widthIn(max = 320.dp).background(p.bubble, RoundedCornerShape(16.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
            Text(tr("Voice message · {time}", "time" to "${secs / 60}:${"%02d".format(secs % 60)}"), color = p.ink)
            if (item.typed.isNotBlank()) Text(item.typed, color = p.ink, maxLines = 4, overflow = TextOverflow.Ellipsis)
            if (item.failed == null) ShimmerText(tr("Sending…"), style = MaterialTheme.typography.labelSmall)
            else Text(tr("Not sent: {error}", "error" to item.failed), style = MaterialTheme.typography.labelSmall, color = p.danger)
        }
        if (item.failed != null) Row {
            TextButton(onClick = onRetry) { Text(tr("Retry")) }
            TextButton(onClick = onDelete) { Text(tr("Delete")) }
        }
    }
}

/** Later › At…: a day, then a time; `onPick` gets the moment (ms). Days before today cannot be picked. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RemindAtDialog(onPick: (Long) -> Unit, onDismiss: () -> Unit) {
    val zone = ZoneId.systemDefault()
    val now = ZonedDateTime.now(zone)
    val todayUtc = now.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val dates = rememberDatePickerState(
        initialSelectedDateMillis = todayUtc,
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis >= todayUtc
        },
    )
    val later = now.plusHours(1)
    val time = rememberTimePickerState(initialHour = later.hour, initialMinute = 0, is24Hour = true)
    var day by remember { mutableStateOf<Long?>(null) }
    val p = LocalPalette.current
    if (day == null) DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = { day = dates.selectedDateMillis ?: todayUtc }) { Text(tr("Next##step")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    ) { DatePicker(dates, showModeToggle = false) }
    else {
        val at = RemindTimes.at(day!!, time.hour, time.minute, zone)
        val past = at <= Instant.now().toEpochMilli()
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text(tr("Back at")) },
            text = {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    TimePicker(time)
                    Text(
                        if (past) tr("That time has passed.") else tr("Back {when}", "when" to shownWhen(at)),
                        style = MaterialTheme.typography.bodySmall, color = if (past) p.danger else p.inkMuted,
                        modifier = Modifier.padding(top = 4.dp).height(20.dp),
                    )
                }
            },
            confirmButton = { TextButton(onClick = { onPick(at) }, enabled = !past) { Text(tr("Set reminder")) } },
            dismissButton = { TextButton(onClick = { day = null }) { Text(tr("Back")) } },
        )
    }
}

/** Formats a turn's elapsed time (e.g. "12s", "1m 4s", "1h 2m"). */
fun formatTurnElapsed(ms: Long): String {
    val s = (ms / 1000L).coerceAtLeast(0L)
    if (s < 60L) return "${s}s"
    val m = s / 60L
    val r = s % 60L
    if (m < 60L) return if (r > 0L) "${m}m ${r}s" else "${m}m"
    val h = m / 60L
    val rm = m % 60L
    return if (rm > 0L) "${h}h ${rm}m" else "${h}h"
}

/** The Working line at the end of the chat (web/Chat.tsx `.working`, iPhone `workingLine`): three live dots, what the
 *  agent does right now (Task.now), elapsed turn time, and Stop. */
@Composable
fun WorkingLine(
    task: dev.taskdesk.mobile.api.TaskItem,
    enabled: Boolean,
    onStop: () -> Unit,
    onStartNow: () -> Unit,
    thinking: Boolean = false,
) {
    val p = LocalPalette.current
    val wait = task.placeWait?.takeIf { !task.busy }
    val now = task.now?.takeIf { task.busy && it.text.isNotBlank() }
    val startedAt = task.turnStartedAt
    var tickMs by remember(startedAt, task.busy) { mutableStateOf(System.currentTimeMillis()) }
    if (task.busy && startedAt != null) {
        LaunchedEffect(startedAt, task.busy) {
            while (true) {
                kotlinx.coroutines.delay(1000)
                tickMs = System.currentTimeMillis()
            }
        }
    }
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        WorkWave(Modifier.height(16.dp))
        val step = now?.step
        val of = now?.of
        if (task.busy && thinking) {
            ShimmerText(tr("Thinking"), modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        } else {
            Text(
                when {
                    wait != null -> if (wait.reason.isBlank()) tr("Waiting for room") else tr("Waiting for room: {reason}", "reason" to wait.reason)
                    now != null && step != null && of != null && of > 0 -> now.shown() + " · " + tr("step {step} of {of}", "step" to step, "of" to of)
                    now != null -> now.shown()
                    else -> tr("Working…")
                },
                style = MaterialTheme.typography.bodySmall,
                color = p.inkMuted,
                maxLines = if (wait != null) 2 else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
        if (task.busy && startedAt != null) {
            Text(
                formatTurnElapsed((tickMs - startedAt.toLong()).coerceAtLeast(0L)),
                style = MaterialTheme.typography.labelSmall,
                color = p.inkFaint,
                maxLines = 1,
            )
        }
        if (wait != null) TextButton(onClick = onStartNow, enabled = enabled) { Text(tr("Start now"), style = MaterialTheme.typography.labelMedium) }
        else if (task.busy) TextButton(onClick = onStop, enabled = enabled) { Text(tr("Stop"), style = MaterialTheme.typography.labelMedium) }
    }
}
