package dev.taskdesk.mobile.ui

import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.Icons
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.isSpecified

// The small shared parts of the phone (docs/ui.md, "The set"): StatusMark, the to-do tick, Dot, Badge, Count, Chip,
// the icon sizes and the row that centres an icon on the first line of its text. The web's are in web/ui/parts.tsx,
// the iPhone's in ios/Taskdesk. Draw a status, a dot, a badge, a count or a chip only with these.

/** The three icon sizes: 16 inside small text, chips and badges; 20 in rows and buttons; 24 in the app bar and the
 *  bottom bar (Material's default). Bigger only for an empty state's picture. */
object IconSize {
    val inline = 16.dp
    val row = 20.dp
    val bar = 24.dp
}

/** Icon buttons keep Material's default (48 dp to touch). Only a dense toolbar (the server browser's bar) uses 40. */
val DenseIconButton = 40.dp

// ---- StatusMark ----

/** The state of a chat, issue, step or work item at the start of its row. One outline set, one size per context;
 *  colour only where it means something: asks you (info), failed (danger), approve (ink), working (live, the wave). */
enum class StatusKind(val token: String) {
    /** Asks you: a question in a circle. */
    ASKS("info"),
    /** Failed: an exclamation in a circle. */
    FAILED("danger"),
    /** Needs an approval: a key. */
    APPROVE("ink"),
    /** At work: the waving dots. */
    WORKING("live"),
    /** Later or scheduled: a clock. */
    LATER("ink-muted"),
    /** Done: a check in a circle. */
    DONE("ink-faint"),
    /** Waits on a usage limit: a gauge. */
    LIMIT("ink-muted"),
    /** A workflow between its runs: two arrows. */
    WORKFLOW("ink-muted"),
    ARCHIVED("ink-muted"),
    /** Offered to me (a handover): an arrow in a circle. */
    HANDOVER("info"),
    /** Not planned yet: a dashed circle. */
    BACKLOG("ink-faint"),
    /** Open: an empty circle. */
    TODO("ink-muted"),
    IDLE("ink-faint"),
    /** In progress: a half-filled circle. */
    PROGRESS("ink-muted"),
    /** In review: an eye in a circle. */
    REVIEW("info"),
    CANCELED("ink-faint"),
}

private fun StatusKind.icon(): ImageVector = when (this) {
    StatusKind.ASKS -> Glyphs.Help
    StatusKind.FAILED -> Glyphs.ErrorCircle
    StatusKind.APPROVE -> Glyphs.Key
    StatusKind.LATER -> Glyphs.Schedule
    StatusKind.DONE, StatusKind.WORKING -> Glyphs.CheckCircle
    StatusKind.LIMIT -> Glyphs.Speed
    StatusKind.WORKFLOW -> Glyphs.Repeat
    StatusKind.ARCHIVED -> Glyphs.Archive
    StatusKind.HANDOVER -> Glyphs.Handover
    StatusKind.BACKLOG -> Glyphs.CircleDashed
    StatusKind.IDLE, StatusKind.TODO -> Glyphs.Circle
    StatusKind.PROGRESS -> Glyphs.CircleHalf
    StatusKind.REVIEW -> Glyphs.Review
    StatusKind.CANCELED -> Glyphs.CancelCircle
}

/** A status mark: [size] 20 in rows (the default), 16 next to small text. [label] names it for TalkBack; leave it
 *  null when the row says the state already. */
@Composable
fun StatusMark(kind: StatusKind, modifier: Modifier = Modifier, size: Dp = IconSize.row, label: String? = null) {
    val p = LocalPalette.current
    val m = modifier.size(size).let { if (label != null) it.semantics { contentDescription = label } else it }
    if (kind == StatusKind.WORKING) {
        Box(m, contentAlignment = Alignment.Center) { WorkWave(Modifier.wrapContentSize(unbounded = true)) }
        return
    }
    Icon(kind.icon(), null, tint = p.part(kind.token) ?: p.inkMuted, modifier = m)
}

/** 0..1 for dot [dot] at wall-clock [ms]: a smooth up and down every 1.6 s, a dot every 0.2 s later. */
internal fun rowWave(ms: Long, dot: Int): Float {
    val period = 1600.0
    var p = ((ms - dot * 200L) % 1600L) / period
    if (p < 0) p += 1.0
    val tri = if (p < 0.5) p * 2 else (1 - p) * 2
    return (tri * tri * (3 - 2 * tri)).toFloat()
}

/** Three waving dots (5 dp, the one other dot size): the app's one sign that an agent works (StatusMark WORKING, the
 * chat's Working line). The wave runs on the wall clock, not on each view's own start, so every working sign waves in
 * step (web `RowMark`: 1.6 s, a dot every 0.2 s), and around its centre line, so it stays centred on its text. */
@Composable
fun WorkWave(modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { withFrameNanos { now = System.currentTimeMillis() } } }
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
        for (i in 0..2) {
            val w = rowWave(now, i)
            Box(Modifier.offset(y = (1.5f - 3f * w).dp).size(5.dp).background(p.live.copy(alpha = 0.3f + 0.7f * w), CircleShape))
        }
    }
}

// ---- Tick (the to-do checkbox) ----

/** The tick of a to-do or checklist item, the one mark that fills: an empty ring, then a filled check. It only draws;
 *  the row or box around it takes the tap and says what a tap does. */
@Composable
fun TickMark(checked: Boolean, modifier: Modifier = Modifier, size: Dp = IconSize.row) {
    val p = LocalPalette.current
    Canvas(modifier.size(size)) {
        val r = this.size.minDimension / 2
        val c = Offset(r, r)
        if (!checked) {
            val w = 1.5.dp.toPx()
            drawCircle(p.inkFaint, r - w / 2, c, style = Stroke(w))
        } else {
            drawCircle(p.inkMuted, r, c)
            val w = r * 0.2f
            val s = Stroke(w, cap = StrokeCap.Round)
            drawLine(p.surface, Offset(r * 0.55f, r * 1.02f), Offset(r * 0.88f, r * 1.35f), s.width, cap = StrokeCap.Round)
            drawLine(p.surface, Offset(r * 0.88f, r * 1.35f), Offset(r * 1.45f, r * 0.7f), s.width, cap = StrokeCap.Round)
        }
    }
}

// ---- Dot ----

enum class PartSize(val dot: Int, val chip: Int, val phoneChip: Int) {
    /** 6: inside chips and small text. `chip` is the web's height (parts.cases.json), `phoneChip` the phones' (docs/ui.md). */
    sm(6, 22, 28),
    /** 8: the default, in lists. */
    md(8, 26, 32),
}

/** The gap between a dot (or a small icon) and its text. */
val DOT_GAP = 6.dp

/** Dot: a status dot. `ok` live or done, `wait` an empty ring (not yet), `bad`, `info`, `warn`, `prio`, `muted`, `accent`. */
enum class DotTone(val token: String, val ring: Boolean = false) {
    ok("live"), wait("ink-faint", ring = true), bad("danger"), info("info"), warn("warn"), prio("prio"), muted("ink-faint"), accent("action")
}

@Composable
fun Dot(tone: DotTone = DotTone.muted, size: PartSize = PartSize.md, label: String? = null, modifier: Modifier = Modifier) {
    val c = LocalPalette.current.part(tone.token) ?: LocalPalette.current.inkFaint
    val m = modifier.size(size.dot.dp).let { if (label != null) it.semantics { contentDescription = label } else it }
    if (tone.ring) Box(m.border(1.5.dp, c, CircleShape)) else Box(m.background(c, CircleShape))
}

/** A dot in a colour the person picked (a group's or a tag's). */
@Composable
fun Dot(color: Color, size: PartSize = PartSize.md, modifier: Modifier = Modifier) {
    Box(modifier.size(size.dot.dp).background(color, CircleShape))
}

/** A dot and its text, [DOT_GAP] apart and centred on each other: a group or a tag in a row's meta line. */
@Composable
fun DotLabel(text: String, color: Color, textColor: Color, modifier: Modifier = Modifier, size: PartSize = PartSize.sm, style: TextStyle = MaterialTheme.typography.labelSmall) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(DOT_GAP)) {
        Dot(color, size)
        Text(text, style = style, color = textColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// ---- Badge ----

/** Badge tones (web/css/badge.css): neutral (the default), outline, ok, bad, warn, now (ink fill). */
enum class BadgeTone { neutral, outline, ok, bad, warn, now }

/** md 22 high (12 sp text), sm 18 (11 sp). */
enum class BadgeSize(val height: Int, val padding: Int) { sm(18, 6), md(22, 8) }

/** Badge: a short state word in a row (Connected, Limited, Queued, Paused …), never bare coloured text. */
@Composable
fun Badge(text: String, tone: BadgeTone = BadgeTone.neutral, modifier: Modifier = Modifier, size: BadgeSize = BadgeSize.md) {
    val p = LocalPalette.current
    val (fill, ink) = when (tone) {
        BadgeTone.neutral -> p.surfaceStrong to p.inkMuted
        BadgeTone.outline -> Color.Transparent to p.inkMuted
        BadgeTone.ok -> p.live.copy(alpha = 0.08f) to p.live
        BadgeTone.bad -> p.dangerSoft to p.danger
        BadgeTone.warn -> p.warn.copy(alpha = 0.14f) to p.warn
        BadgeTone.now -> p.ink to p.onInk
    }
    val shape = RoundedCornerShape(RADIUS_XS)
    Box(
        modifier.heightIn(min = size.height.dp).clip(shape).background(fill, shape)
            .let { if (tone == BadgeTone.outline) it.border(1.dp, p.line, shape) else it }
            .padding(horizontal = size.padding.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text, color = ink, maxLines = 1, softWrap = false, fontWeight = FontWeight.Medium,
            style = if (size == BadgeSize.sm) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelMedium,
        )
    }
}

/** The xs radius token (design/tokens.json `radius-xs`): badges. */
val RADIUS_XS = 6.dp

// ---- Count ----

/** neutral (the default) or strong (ink fill). Never red inside the app; only the bottom bar's Badge stays Material's. */
enum class CountTone { neutral, strong }

enum class CountSize(val diameter: Int) { compact(14), regular(16), step(20) }

/** Keep real text for accessibility. Centre the digit height about the baseline,
 * independently of the extra leading in Material's label style. */
@Composable
fun Count(n: Int, tone: CountTone = CountTone.neutral, modifier: Modifier = Modifier, size: CountSize = CountSize.regular) {
    val p = LocalPalette.current
    val compact = size == CountSize.compact
    val (fill, ink) = when {
        tone == CountTone.strong -> p.ink to p.onInk
        compact -> p.onInk to p.ink // on a selected provider
        else -> p.surfaceStrong to p.inkMuted
    }
    val label = MaterialTheme.typography.labelSmall
    val style = label.copy(
        lineHeight = if (compact) 14.sp else label.lineHeight,
        fontWeight = FontWeight.SemiBold, letterSpacing = 0.em, fontFeatureSettings = "tnum",
    )
    val face by LocalFontFamilyResolver.current.resolve(style.fontFamily, FontWeight.SemiBold)
    val paint = remember(face) { android.graphics.Paint().apply { typeface = face as android.graphics.Typeface } }
    Text(
        "$n", color = ink, maxLines = 1, softWrap = false, style = style,
        modifier = modifier.background(fill, CircleShape).layout { measurable, constraints ->
            val text = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
            val height = maxOf(size.diameter.dp.roundToPx(), text.height).coerceIn(constraints.minHeight, constraints.maxHeight)
            val width = maxOf(height, text.width + (if (compact) 4.dp else 8.dp).roundToPx()).coerceIn(constraints.minWidth, constraints.maxWidth)
            paint.textSize = style.fontSize.toPx()
            val digit = android.graphics.Rect()
            paint.getTextBounds("0", 0, 1, digit)
            val top = (height - digit.top - digit.bottom) / 2 - text[FirstBaseline]
            layout(width, height) { text.placeRelative((width - text.width) / 2, top) }
        },
    )
}

@Composable
fun NumberedStep(n: Int, text: String, style: TextStyle = LocalTextStyle.current) {
    IconLabel(icon = { Count(n, size = CountSize.step) }, style = style) {
        Text(text, color = LocalPalette.current.ink, style = style)
    }
}

// ---- Chip ----

/** Chip: a round toggle or small action in a row of choices; `on` marks it picked. */
object ChipColors {
    val on = mapOf("fill" to "ink", "text" to "surface")
    val off = mapOf("fill" to "surface", "text" to "ink-muted", "border" to "line")
}

/**
 * Chip: the one filter or toggle in a row of choices, 32 high (sm 28). Off: a line border on the surface, muted text;
 * on: ink fill. [leading]: a small Dot for a group or a 16 dp icon. [role]: Checkbox for a toggle (the default), RadioButton
 * when one of the row is picked. [onLongClick]: a second action (remove a group).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Chip(
    label: String?,
    on: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: PartSize = PartSize.md,
    enabled: Boolean = true,
    role: Role = Role.Checkbox,
    leading: (@Composable () -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    onLongClickLabel: String? = null,
) {
    val p = LocalPalette.current
    val fill = p.part(if (on) ChipColors.on.getValue("fill") else ChipColors.off.getValue("fill")) ?: p.surface
    val text = p.part(if (on) ChipColors.on.getValue("text") else ChipColors.off.getValue("text")) ?: p.ink
    val border = if (on) fill else p.part(ChipColors.off.getValue("border")) ?: p.line
    val click = if (onLongClick != null) Modifier.combinedClickable(enabled = enabled, role = role, onClick = onClick, onLongClick = onLongClick, onLongClickLabel = onLongClickLabel)
        .semantics { selected = on }
    else Modifier.selectable(selected = on, enabled = enabled, role = role, onClick = onClick)
    ChipFrame(fill, border, text, size, enabled, modifier.then(click), leading) { label?.let { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
}

/** An action chip: the chip's shape and off look with an icon and a text (Remind me …, Use “Acme”). */
@Composable
fun ActionChip(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, size: PartSize = PartSize.md, enabled: Boolean = true) {
    val p = LocalPalette.current
    val click = Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
    ChipFrame(p.surface, p.line, p.inkMuted, size, enabled, modifier.then(click), icon?.let { { Icon(it, null, Modifier.size(IconSize.inline)) } }) {
        Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ChipFrame(fill: Color, border: Color, text: Color, size: PartSize, enabled: Boolean, modifier: Modifier, leading: (@Composable () -> Unit)?, content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.heightIn(min = size.phoneChip.dp).clip(CircleShape).background(fill).border(1.dp, border, CircleShape).then(modifier)
            .alpha(if (enabled) 1f else 0.38f)
            .padding(horizontal = if (size == PartSize.sm) 10.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(DOT_GAP),
    ) {
        CompositionLocalProvider(
            LocalContentColor provides text,
            LocalTextStyle provides if (size == PartSize.sm) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge,
        ) {
            leading?.invoke()
            content()
        }
    }
}

// ---- Icon and text ----

/**
 * An icon (or a dot, a mark, an avatar) before a text, centred on the text's FIRST line, also when the text wraps:
 * the icon sits in a box as high as one line of [style] (its lineHeight), the text beside it. A single line needs no
 * more than `Row(verticalAlignment = CenterVertically)`; use this where the text can wrap. [fill]: the text takes the
 * rest of the width.
 */
@Composable
fun IconLabel(
    icon: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    gap: Dp = 8.dp,
    fill: Boolean = false,
    text: @Composable () -> Unit,
) {
    val line = if (style.lineHeight.isSpecified) style.lineHeight else style.fontSize * 1.4f
    Layout(content = { Box { icon() }; Box { text() } }, modifier = modifier) { ms, c ->
        val linePx = line.roundToPx()
        val gapPx = gap.roundToPx()
        val ip = ms[0].measure(c.copy(minWidth = 0, minHeight = 0))
        val room = if (c.hasBoundedWidth) (c.maxWidth - ip.width - gapPx).coerceAtLeast(0) else c.maxWidth
        val tp = ms[1].measure(c.copy(minWidth = if (fill && c.hasBoundedWidth) room else 0, maxWidth = room, minHeight = 0))
        // Centre the icon on the first line; a taller icon moves the text down instead.
        val iconTop = ((linePx - ip.height) / 2).coerceAtLeast(0)
        val textTop = ((ip.height - linePx) / 2).coerceAtLeast(0)
        val w = (ip.width + gapPx + tp.width).coerceIn(c.minWidth, c.maxWidth)
        val h = maxOf(iconTop + ip.height, textTop + tp.height).coerceIn(c.minHeight, c.maxHeight)
        layout(w, h) {
            ip.placeRelative(0, iconTop)
            tp.placeRelative(ip.width + gapPx, textTop)
        }
    }
}

@Composable
fun Disclosure(open: Boolean, modifier: Modifier = Modifier) {
    Icon(if (open) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
        null, modifier.size(IconSize.inline), tint = LocalPalette.current.inkMuted)
}
