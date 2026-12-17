package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BotRules
import dev.taskdesk.mobile.RowStatus
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.tr
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

enum class BotAvatarState {
    IDLE, WORKING, QUESTION, PASSKEY, ERROR, LIMIT, DONE, SLEEP;

    companion object {
        fun from(mark: RowStatus.Mark): BotAvatarState = when (mark) {
            RowStatus.Mark.WORKING -> WORKING
            RowStatus.Mark.QUESTION -> QUESTION
            RowStatus.Mark.PASSKEY -> PASSKEY
            RowStatus.Mark.ERROR -> ERROR
            RowStatus.Mark.LIMIT -> LIMIT
            RowStatus.Mark.DONE -> DONE
            RowStatus.Mark.WORKFLOW, RowStatus.Mark.LATER -> SLEEP
            RowStatus.Mark.ARCHIVED, RowStatus.Mark.IDLE -> IDLE
        }

        fun from(bot: BotStats): BotAvatarState = when {
            bot.working -> WORKING
            bot.stuck != null -> ERROR
            bot.needsYou -> QUESTION
            bot.nextWake != null -> SLEEP
            else -> IDLE
        }
    }
}

private data class PastelSwatch(val id: String, val light: Color, val dark: Color, val dot: Color)

private val PASTEL_SWATCHES = listOf(
    PastelSwatch("", Color(0xFFA7F3D0), Color(0xFF86EFAC), Color(0xFF22C55E)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("teal", Color(0xFF99F6E4), Color(0xFF5EEAD4), Color(0xFF0D9488)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("blue", Color(0xFFBFDBFE), Color(0xFF93C5FD), Color(0xFF2563EB)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("purple", Color(0xFFDDD6FE), Color(0xFFC4B5FD), Color(0xFF7C3AED)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("pink", Color(0xFFFBCFE8), Color(0xFFF9A8D4), Color(0xFFDB2777)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("red", Color(0xFFFECACA), Color(0xFFFCA5A5), Color(0xFFDC2626)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("orange", Color(0xFFFED7AA), Color(0xFFFDBA74), Color(0xFFEA580C)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("yellow", Color(0xFFFEF08A), Color(0xFFFDE047), Color(0xFFCA8A04)), // design-lint: allow Bot avatar pastel palette
)

private fun swatchFor(face: String): PastelSwatch {
    val id = BotRules.pastelColorId(face)
    return PASTEL_SWATCHES.firstOrNull { it.id == id } ?: PASTEL_SWATCHES.first()
}

/**
 * Round onboarding-style Taskdesk Bot avatar matching web/BotFace.tsx and ios/Taskdesk/BotFace.swift:
 * pastel circle, open 3/4 ring with 10-o'clock gap, expressive eyes/mouth, on-Bot status indicator,
 * and subtle orbital motion while working.
 */
@Composable
fun BotFace(
    face: String,
    modifier: Modifier = Modifier,
    state: BotAvatarState = BotAvatarState.IDLE,
    size: Dp = 24.dp,
) {
    val p = LocalPalette.current
    val dark = isAppDark()
    val swatch = swatchFor(face)
    val fill = if (dark) swatch.dark else swatch.light
    val ringColor = p.ink
    val featureColor = Color(0xFF18181B) // design-lint: allow dark eyes on pastel Bot face
    val dotColor = if (state == BotAvatarState.WORKING) p.live else swatch.dot
    val knockout = p.bg

    var motionMod = modifier
    var pulse = 1f
    if (state == BotAvatarState.WORKING) {
        val inf = rememberInfiniteTransition(label = "bot-work")
        val phase by inf.animateFloat(
            initialValue = 0f,
            targetValue = (2.0 * PI).toFloat(),
            animationSpec = infiniteRepeatable(tween(1650, easing = LinearEasing), RepeatMode.Restart),
            label = "bot-orbit",
        )
        val dx = sin(phase.toDouble()).toFloat()
        val dy = (-abs(cos(phase.toDouble() * 0.5)) * 1.4 + 0.4).toFloat()
        val tilt = (sin(phase.toDouble()) * 4.0).toFloat()
        pulse = (0.72 + 0.28 * sin(phase.toDouble() * 1.3)).toFloat()
        motionMod = modifier
            .offset { IntOffset((dx * 1.8.dp.toPx()).roundToInt(), (dy * 1.6.dp.toPx()).roundToInt()) }
            .rotate(tilt)
    }

    Canvas(motionMod.size(size)) {
        val s = minOf(this.size.width, this.size.height) / 64f
        val cx = this.size.width / 2f
        val cy = this.size.height / 2f
        val r = 23f * s

        // 1. Pastel circle face
        drawCircle(color = fill, radius = r, center = Offset(cx, cy))

        // 2. Open 3/4 Taskdesk ring (gap near 10 o'clock)
        drawArc(
            color = ringColor,
            startAngle = -102f,
            sweepAngle = 266f,
            useCenter = false,
            topLeft = Offset(cx - r, cy - r),
            size = Size(r * 2f, r * 2f),
            style = Stroke(width = 4.1f * s, cap = StrokeCap.Round),
        )

        // 3. Eyes & mouth
        when (state) {
            BotAvatarState.SLEEP -> {
                val leftEye = Path().apply {
                    moveTo(cx - 9.5f * s, cy - 1.5f * s)
                    quadraticTo(cx - 6.5f * s, cy + 2.0f * s, cx - 3.5f * s, cy - 1.5f * s)
                }
                val rightEye = Path().apply {
                    moveTo(cx + 3.5f * s, cy - 1.5f * s)
                    quadraticTo(cx + 6.5f * s, cy + 2.0f * s, cx + 9.5f * s, cy - 1.5f * s)
                }
                drawPath(leftEye, featureColor, style = Stroke(width = 3.0f * s, cap = StrokeCap.Round))
                drawPath(rightEye, featureColor, style = Stroke(width = 3.0f * s, cap = StrokeCap.Round))
                drawLine(featureColor, Offset(cx - 4.0f * s, cy + 8.0f * s), Offset(cx + 4.0f * s, cy + 8.0f * s), strokeWidth = 2.8f * s, cap = StrokeCap.Round)
            }
            BotAvatarState.DONE -> {
                val leftEye = Path().apply {
                    moveTo(cx - 9.5f * s, cy - 1.5f * s)
                    quadraticTo(cx - 6.5f * s, cy - 6.0f * s, cx - 3.5f * s, cy - 1.5f * s)
                }
                val rightEye = Path().apply {
                    moveTo(cx + 3.5f * s, cy - 1.5f * s)
                    quadraticTo(cx + 6.5f * s, cy - 6.0f * s, cx + 9.5f * s, cy - 1.5f * s)
                }
                drawPath(leftEye, featureColor, style = Stroke(width = 3.0f * s, cap = StrokeCap.Round))
                drawPath(rightEye, featureColor, style = Stroke(width = 3.0f * s, cap = StrokeCap.Round))
                val smile = Path().apply {
                    moveTo(cx - 6.5f * s, cy + 6.5f * s)
                    quadraticTo(cx, cy + 12.5f * s, cx + 6.5f * s, cy + 6.5f * s)
                }
                drawPath(smile, featureColor, style = Stroke(width = 3.2f * s, cap = StrokeCap.Round))
            }
            BotAvatarState.QUESTION, BotAvatarState.PASSKEY, BotAvatarState.ERROR, BotAvatarState.LIMIT -> {
                drawCircle(featureColor, radius = 3.1f * s, center = Offset(cx - 6.2f * s, cy - 3.5f * s))
                drawCircle(featureColor, radius = 3.1f * s, center = Offset(cx + 6.2f * s, cy - 3.5f * s))
                drawCircle(featureColor, radius = 2.6f * s, center = Offset(cx, cy + 8.0f * s))
            }
            BotAvatarState.IDLE, BotAvatarState.WORKING -> {
                val ew = 4.2f * s
                val eh = 7.4f * s
                val cr = CornerRadius(ew / 2f, ew / 2f)
                drawRoundRect(featureColor, topLeft = Offset(cx - 6.2f * s - ew / 2f, cy - 3.5f * s - eh / 2f), size = Size(ew, eh), cornerRadius = cr)
                drawRoundRect(featureColor, topLeft = Offset(cx + 6.2f * s - ew / 2f, cy - 3.5f * s - eh / 2f), size = Size(ew, eh), cornerRadius = cr)
                val smile = Path().apply {
                    moveTo(cx - 6.2f * s, cy + 6.2f * s)
                    quadraticTo(cx, cy + 12.2f * s, cx + 6.2f * s, cy + 6.2f * s)
                }
                drawPath(smile, featureColor, style = Stroke(width = 3.2f * s, cap = StrokeCap.Round))
            }
        }

        // 4. Status indicator in the 10-o'clock gap
        val bx = cx - 17.0f * s
        val by = cy - 14.5f * s
        when (state) {
            BotAvatarState.IDLE -> {
                drawCircle(dotColor, radius = 4.6f * s, center = Offset(bx, by))
            }
            BotAvatarState.WORKING -> {
                drawCircle(dotColor.copy(alpha = 0.28f * pulse), radius = 7.2f * s * (0.85f + 0.25f * pulse), center = Offset(bx, by))
                drawCircle(dotColor, radius = 4.8f * s, center = Offset(bx, by))
            }
            BotAvatarState.DONE -> {
                drawCircle(knockout, radius = 11.2f * s, center = Offset(bx, by))
                drawCircle(p.inkFaint, radius = 9.0f * s, center = Offset(bx, by), style = Stroke(width = 2.4f * s))
                val chk = Path().apply {
                    moveTo(bx - 4.0f * s, by + 0.5f * s)
                    lineTo(bx - 1.0f * s, by + 3.5f * s)
                    lineTo(bx + 4.5f * s, by - 3.2f * s)
                }
                drawPath(chk, p.inkFaint, style = Stroke(width = 2.4f * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            BotAvatarState.QUESTION, BotAvatarState.PASSKEY -> {
                drawCircle(knockout, radius = 11.2f * s, center = Offset(bx, by))
                drawCircle(p.info, radius = 9.0f * s, center = Offset(bx, by), style = Stroke(width = 2.4f * s))
                val q = Path().apply {
                    moveTo(bx - 2.6f * s, by - 2.6f * s)
                    cubicTo(bx - 2.6f * s, by - 5.4f * s, bx + 2.8f * s, by - 5.4f * s, bx + 2.8f * s, by - 2.4f * s)
                    cubicTo(bx + 2.8f * s, by - 0.6f * s, bx, by - 0.4f * s, bx, by + 1.4f * s)
                }
                drawPath(q, p.info, style = Stroke(width = 2.1f * s, cap = StrokeCap.Round))
                drawCircle(p.info, radius = 1.2f * s, center = Offset(bx, by + 4.4f * s))
            }
            BotAvatarState.ERROR, BotAvatarState.LIMIT -> {
                val tone = if (state == BotAvatarState.LIMIT) p.amber else p.danger
                drawCircle(knockout, radius = 11.2f * s, center = Offset(bx, by))
                drawCircle(tone, radius = 9.0f * s, center = Offset(bx, by), style = Stroke(width = 2.4f * s))
                drawLine(tone, Offset(bx, by - 4.4f * s), Offset(bx, by + 1.0f * s), strokeWidth = 2.2f * s, cap = StrokeCap.Round)
                drawCircle(tone, radius = 1.25f * s, center = Offset(bx, by + 4.3f * s))
            }
            BotAvatarState.SLEEP -> {
                // Crisp outline zZ
                val z1 = Path().apply {
                    moveTo(bx - 6.0f * s, by + 0.5f * s)
                    lineTo(bx - 1.2f * s, by + 0.5f * s)
                    lineTo(bx - 6.0f * s, by + 5.2f * s)
                    lineTo(bx - 1.2f * s, by + 5.2f * s)
                }
                val z2 = Path().apply {
                    moveTo(bx + 0.2f * s, by - 6.0f * s)
                    lineTo(bx + 6.4f * s, by - 6.0f * s)
                    lineTo(bx + 0.2f * s, by + 0.2f * s)
                    lineTo(bx + 6.4f * s, by + 0.2f * s)
                }
                drawPath(z1, p.inkMuted, style = Stroke(width = 1.9f * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
                drawPath(z2, p.inkMuted, style = Stroke(width = 2.1f * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
}

/** Settings-only Bot color picker (8 pastel swatches, circle-only; matches web/BotDetails.tsx). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotColorPicker(face: String, onPick: (String) -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val dark = isAppDark()
    val current = BotRules.pastelColorId(face)
    FlowRow(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PASTEL_SWATCHES.forEach { sw ->
            val active = current == sw.id
            val label = if (sw.id.isEmpty()) tr("Default") else sw.id
            Box(
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(if (dark) sw.dark else sw.light)
                    .border(if (active) 2.5.dp else 1.dp, if (active) p.ink else p.line, CircleShape)
                    .clickable { onPick(BotRules.makeFace(sw.id)) }
                    .semantics {
                        contentDescription = label
                        role = Role.RadioButton
                        selected = active
                    }
            )
        }
    }
}
