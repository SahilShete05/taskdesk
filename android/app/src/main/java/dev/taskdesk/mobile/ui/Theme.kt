package dev.taskdesk.mobile.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.material3.Typography
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import dev.taskdesk.mobile.R

/** The palette of ios/Taskdesk/Theme.swift (the Mac app's web/styles.css): warm neutrals, black primary, green only for live, red only for errors. */
@Immutable
data class Palette(
    val bg: Color, val surface: Color, val surfaceStrong: Color, val line: Color, val ink: Color, val onInk: Color,
    val inkMuted: Color, val inkFaint: Color, val bubble: Color, val live: Color, val danger: Color, val info: Color,
    /** Priority tasks only: the bolt, the time left and the banner's edge. */
    val amber: Color,
    /** Something needs a look but is not broken (Notice, Dot and Progress warn): the web's warn. */
    val warn: Color,
    /** The soft fill of a danger Notice: the web's danger-soft. */
    val dangerSoft: Color,
)

private val Light = Palette(
    bg = Color(0xFFFAFAFA), surface = Color(0xFFFFFFFF), surfaceStrong = Color(0xFFE4E4E7), line = Color(0xFFE4E4E7),
    ink = Color(0xFF09090B), onInk = Color(0xFFFAFAFA), inkMuted = Color(0xFF52525B), inkFaint = Color(0xFF71717A),
    bubble = Color(0xFFF4F4F5), live = Color(0xFF15803D), danger = Color(0xFFB42318), info = Color(0xFF4A5F7A),
    amber = Color(0xFFB45309), warn = Color(0xFFB45309), dangerSoft = Color(0xFFFDECEA),
)
private val Dark = Palette(
    bg = Color(0xFF0C0C0E), surface = Color(0xFF09090B), surfaceStrong = Color(0xFF27272A), line = Color(0xFF27272A),
    ink = Color(0xFFFAFAFA), onInk = Color(0xFF18181B), inkMuted = Color(0xFFA1A1AA), inkFaint = Color(0xFF8B8B94),
    bubble = Color(0xFF27272A), live = Color(0xFF4ADE80), danger = Color(0xFFF07A6E), info = Color(0xFF9FB2CC),
    amber = Color(0xFFFBBF24), warn = Color(0xFFF59E0B), dangerSoft = Color(0xFF2D1A17),
)

val LocalPalette = staticCompositionLocalOf { Light }

/** Whether the app renders dark right now (Settings › App › Appearance, else the system's look). */
@Composable
fun isAppDark(): Boolean {
    val pref by dev.taskdesk.mobile.AppTheme.mode.collectAsState()
    return dev.taskdesk.mobile.AppTheme.isDark(pref, isSystemInDarkTheme())
}

/** Settings › AI cost: each provider keeps one colour on its share bar and the day chart (web/css/ai-cost.css `--pv-*`,
 *  the same set, validated for colour vision deficiencies in light and dark). Never a status colour. */
@Composable
fun providerColor(kind: String): Color {
    val dark = isAppDark()
    return when (kind) {
        "claude" -> if (dark) Color(0xFFE76624) else Color(0xFFF47230)
        "codex" -> if (dark) Color(0xFF338CED) else Color(0xFF257DE0)
        "antigravity" -> if (dark) Color(0xFF00A888) else Color(0xFF00B894)
        "openrouter" -> if (dark) Color(0xFF9887EF) else Color(0xFF6A4CE2)
        "anthropic" -> if (dark) Color(0xFFD28E05) else Color(0xFFF2A600)
        "ollama" -> if (dark) Color(0xFFE24D8B) else Color(0xFFEE7FAC)
        "lmstudio" -> if (dark) Color(0xFF0AAC23) else Color(0xFF008A17)
        else -> LocalPalette.current.inkFaint
    }
}

@Composable
fun TaskdeskTheme(content: @Composable () -> Unit) {
    val dark = isAppDark()
    val p = if (dark) Dark else Light
    val scheme = if (dark) {
        darkColorScheme(primary = p.ink, onPrimary = p.onInk, background = p.bg, onBackground = p.ink, surface = p.bg, onSurface = p.ink,
            surfaceVariant = p.surfaceStrong, onSurfaceVariant = p.inkMuted, secondaryContainer = p.surfaceStrong, onSecondaryContainer = p.ink,
            outline = p.line, outlineVariant = p.line, error = p.danger,
            primaryContainer = p.ink, onPrimaryContainer = p.onInk, surfaceContainer = p.surface, surfaceContainerLow = p.surface,
            surfaceContainerHigh = p.surface, surfaceContainerHighest = p.surfaceStrong, surfaceContainerLowest = p.surface, surfaceTint = p.ink,
            secondary = p.ink, onSecondary = p.onInk, tertiary = p.live, onTertiary = p.onInk, tertiaryContainer = p.surfaceStrong,
            onTertiaryContainer = p.ink, inverseSurface = p.ink, inverseOnSurface = p.onInk, inversePrimary = p.surfaceStrong, scrim = Color.Black)
    } else {
        lightColorScheme(primary = p.ink, onPrimary = p.onInk, background = p.bg, onBackground = p.ink, surface = p.bg, onSurface = p.ink,
            surfaceVariant = p.surfaceStrong, onSurfaceVariant = p.inkMuted, secondaryContainer = p.surfaceStrong, onSecondaryContainer = p.ink,
            outline = p.line, outlineVariant = p.line, error = p.danger,
            primaryContainer = p.ink, onPrimaryContainer = p.onInk, surfaceContainer = p.surface, surfaceContainerLow = p.surface,
            surfaceContainerHigh = p.surface, surfaceContainerHighest = p.surfaceStrong, surfaceContainerLowest = p.surface, surfaceTint = p.ink,
            secondary = p.ink, onSecondary = p.onInk, tertiary = p.live, onTertiary = p.onInk, tertiaryContainer = p.surfaceStrong,
            onTertiaryContainer = p.ink, inverseSurface = p.ink, inverseOnSurface = p.onInk, inversePrimary = p.surfaceStrong, scrim = Color.Black)
    }
    androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides p) {
        MaterialTheme(colorScheme = scheme, typography = TaskdeskType, content = content)
    }
}

/** Geist (Vercel, SIL OFL 1.1; the license ships in assets/licenses), the typeface of the website and the desktop app. */
val Geist = FontFamily(
    Font(R.font.geist_regular, FontWeight.Normal),
    Font(R.font.geist_medium, FontWeight.Medium),
    Font(R.font.geist_semibold, FontWeight.SemiBold),
    Font(R.font.geist_bold, FontWeight.Bold),
)
val GeistMono = FontFamily(Font(R.font.geist_mono_regular, FontWeight.Normal))

/** Material's type scale in Geist: tighter tracking than Roboto's defaults (body 0, titles a touch negative), so text
 *  reads compact and calm like the desktop app. */
private val TaskdeskType = Typography().let { t ->
    fun TextStyle.g(track: Double = 0.0, weight: FontWeight? = null) = copy(fontFamily = Geist, letterSpacing = track.em, fontWeight = weight ?: fontWeight)
    Typography(
        displayLarge = t.displayLarge.g(-0.02), displayMedium = t.displayMedium.g(-0.02), displaySmall = t.displaySmall.g(-0.02),
        headlineLarge = t.headlineLarge.g(-0.02, FontWeight.SemiBold), headlineMedium = t.headlineMedium.g(-0.02, FontWeight.SemiBold),
        headlineSmall = t.headlineSmall.g(-0.015, FontWeight.SemiBold),
        titleLarge = t.titleLarge.g(-0.01, FontWeight.SemiBold), titleMedium = t.titleMedium.g(-0.005, FontWeight.SemiBold),
        titleSmall = t.titleSmall.g(0.0, FontWeight.SemiBold),
        bodyLarge = t.bodyLarge.g(), bodyMedium = t.bodyMedium.g(), bodySmall = t.bodySmall.g(),
        labelLarge = t.labelLarge.g(0.0), labelMedium = t.labelMedium.g(0.0), labelSmall = t.labelSmall.g(0.02),
    )
}

// Shared parts: the web's Notice and Progress (web/ui/parts.tsx) with the same names, variants and sizes; Dot, Chip,
// Badge, Count, StatusMark and the icon sizes are in Parts.kt.
// web/ui/parts.cases.json is the spec; PartsTest checks these against it, and scripts/tokens.mjs checks that each
// palette colour is its web token's value (design/tokens.json, `mobile`).

/** A web token's colour on the phone (the names parts.cases.json uses); null for a name the phones do not have. */
fun Palette.part(token: String): Color? = when (token) {
    "ink", "action" -> ink
    "ink-muted" -> inkMuted
    "ink-faint" -> inkFaint
    "surface" -> surface
    "surface-strong" -> surfaceStrong
    "line" -> line
    "live" -> live
    "danger" -> danger
    "danger-soft" -> dangerSoft
    "info" -> info
    "warn" -> warn
    "prio" -> amber
    else -> null
}

/** Progress: a track with a fill, 0–100. */
enum class ProgressTone(val token: String) { neutral("ink"), muted("ink-muted"), accent("action"), ok("live"), info("info"), warn("warn"), bad("danger") }
enum class ProgressSize(val height: Int) { xs(3), sm(4), md(6) }
const val PROGRESS_TRACK = "surface-strong"

/** The value clamped to 0–100; null or not a number is empty (parts.cases.json `progress.clamp`). */
fun progressValue(v: Double?): Double = if (v == null || !v.isFinite()) 0.0 else v.coerceIn(0.0, 100.0)

@Composable
fun Progress(value: Double?, tone: ProgressTone = ProgressTone.neutral, size: ProgressSize = ProgressSize.md, label: String? = null, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val v = progressValue(value)
    Box(
        modifier.fillMaxWidth().height(size.height.dp).clip(CircleShape).background(p.part(PROGRESS_TRACK) ?: p.surfaceStrong)
            .semantics { if (label != null) contentDescription = label; progressBarRangeInfo = ProgressBarRangeInfo((v / 100).toFloat(), 0f..1f) },
    ) {
        Box(Modifier.fillMaxWidth((v / 100).toFloat()).fillMaxHeight().clip(CircleShape).background(p.part(tone.token) ?: p.ink))
    }
}

/** Notice: a message about the state of things, a box with a soft fill per tone. `fillPercent` is the share of `fill` over
 *  the background (null: the colour as it is); a danger notice is announced at once (alert), the rest politely (status). */
enum class NoticeTone(val text: String, val fill: String, val fillPercent: Int? = null) {
    neutral("ink", "surface-strong"), info("ink-muted", "info", 8), warn("warn", "warn", 12), danger("danger", "danger-soft");
    val role: String get() = if (this == danger) "alert" else "status"
}

@Composable
fun Notice(tone: NoticeTone = NoticeTone.neutral, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    val fill = p.part(tone.fill) ?: p.surfaceStrong
    val shape = RoundedCornerShape(10.dp)
    Box(
        modifier.fillMaxWidth().clip(shape).background(tone.fillPercent?.let { fill.copy(alpha = it / 100f) } ?: fill)
            .let { if (tone == NoticeTone.info) it.border(1.dp, fill.copy(alpha = 0.25f), shape) else it }
            .semantics(mergeDescendants = true) { liveRegion = if (tone.role == "alert") LiveRegionMode.Assertive else LiveRegionMode.Polite }
            .padding(horizontal = 12.dp, vertical = 9.dp),
    ) {
        CompositionLocalProvider(LocalContentColor provides (p.part(tone.text) ?: p.ink), LocalTextStyle provides MaterialTheme.typography.bodySmall) { content() }
    }
}
