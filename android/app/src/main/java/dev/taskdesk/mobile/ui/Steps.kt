package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.PlanRules

private const val OPEN_KEY = "stepsOpen"

/**
 * The agent's step list above the reply box, like the web's (web/Steps.tsx) and the iPhone's (Steps.swift): one line
 * "Step 2 of 4 · Writing the README · 1 done" while a step is open; a tap shows every step (kept on this device).
 */
@Composable
fun StepStrip(plan: List<PlanRules.Item>, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val prefs = LocalContext.current.getSharedPreferences("behavior", 0)
    var open by remember { mutableStateOf(prefs.getBoolean(OPEN_KEY, false)) }
    val h = PlanRules.head(plan)
    if (h.index < 0) return
    val current = plan[h.index]
    val shape = RoundedCornerShape(12.dp)
    Column(modifier.fillMaxWidth().background(p.surface, shape).border(1.dp, p.line, shape)) {
        Row(
            Modifier.fillMaxWidth()
                .clickable(onClickLabel = if (open) tr("Hide the steps") else tr("Show all steps")) {
                    open = !open
                    prefs.edit().putBoolean(OPEN_KEY, open).apply()
                }
                .heightIn(min = 40.dp).padding(horizontal = 12.dp)
                .semantics { contentDescription = tr("Step {n} of {total}: {step}. {done} done", "n" to h.index + 1, "total" to h.of, "step" to current.text, "done" to h.done) },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            StepMark(current.status)
            Text(tr("Step {n} of {total}", "n" to h.index + 1, "total" to h.of), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.inkMuted)
            Text(current.text, style = MaterialTheme.typography.bodySmall, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(tr("{n} done", "n" to h.done), style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
            Icon(if (open) Icons.Filled.KeyboardArrowDown else Icons.Filled.KeyboardArrowUp, null, tint = p.inkFaint, modifier = Modifier.size(IconSize.row))
        }
        AnimatedVisibility(open) {
            Column {
                HorizontalDivider(color = p.line, thickness = 0.5.dp)
                StepRows(plan, Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
            }
        }
    }
}

/** Every step with its mark: done (tick), in progress (wave), open (dashed ring). A long list scrolls. */
@Composable
fun StepRows(plan: List<PlanRules.Item>, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Column(modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        plan.forEach { s ->
            Row(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) {
                    stateDescription = when (s.status) { PlanRules.Status.COMPLETED -> tr("Done"); PlanRules.Status.IN_PROGRESS -> tr("In progress"); else -> tr("Open##state") }
                },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                StepMark(s.status)
                val done = s.status == PlanRules.Status.COMPLETED
                Text(
                    s.text, style = MaterialTheme.typography.bodySmall, color = if (done) p.inkFaint else p.ink,
                    textDecoration = if (done) TextDecoration.LineThrough else null,
                )
            }
        }
    }
}

@Composable
private fun StepMark(status: PlanRules.Status) {
    val p = LocalPalette.current
    when (status) {
        PlanRules.Status.COMPLETED -> Icon(Icons.Filled.CheckCircle, null, tint = p.inkMuted, modifier = Modifier.size(IconSize.row))
        PlanRules.Status.IN_PROGRESS -> StatusMark(StatusKind.WORKING)
        PlanRules.Status.PENDING -> StatusMark(StatusKind.BACKLOG)
    }
}
