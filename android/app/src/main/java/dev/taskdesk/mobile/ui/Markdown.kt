package dev.taskdesk.mobile.ui

import androidx.compose.material3.Icon
import dev.taskdesk.mobile.CardParts
import dev.taskdesk.mobile.gen.HeadingScale
import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalClipboardManager
import kotlinx.coroutines.delay
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** Markdown blocks the chat draws: paragraphs (with headings and list items as lines) and fenced code. */
sealed interface MdBlock {
    data class Text(val text: String) : MdBlock
    data class Code(val code: String) : MdBlock
}

/** Text the person copies: inline code alone on a line (or list item), with an optional "(note)". */
data class CopyLine(val code: String, val note: String)

object Md {
    private val COPY = Regex("^`([^`\\n]{1,400})`(?:[ \\t]+\\(([^\\n`]{1,160})\\))?[ \\t]*$")
    private val ITEM = Regex("^(\\s*)([-*]|\\d{1,3}[.)])\\s+")

    /** The same rule as web/copyline.ts; all three run the cases of web/copyline.cases.json. */
    fun copyLine(src: String): CopyLine? {
        val m = COPY.find(src.trim()) ?: return null
        val code = m.groupValues[1]
        if (code.isBlank()) return null
        return CopyLine(code, m.groupValues[2].trim())
    }

    /** One line of a text block: its list marker ("•", "2.") and its copy line, when it is one. */
    fun copyLineOf(line: String): Pair<String, CopyLine>? {
        val item = ITEM.find(line)
        val rest = if (item != null) line.substring(item.value.length) else line
        val c = copyLine(rest) ?: return null
        val marker = item?.groupValues?.get(2)?.let { if (it == "-" || it == "*") "•" else it } ?: ""
        return marker to c
    }

    fun blocks(src: String): List<MdBlock> {
        val out = mutableListOf<MdBlock>()
        val para = StringBuilder()
        var code: StringBuilder? = null
        fun flush() { if (para.isNotBlank()) out += MdBlock.Text(para.toString().trim('\n')); para.clear() }
        for (line in src.replace("\r\n", "\n").split('\n')) {
            if (line.trimStart().startsWith("```")) {
                if (code == null) { flush(); code = StringBuilder() } else { out += MdBlock.Code(code.toString().trimEnd('\n')); code = null }
                continue
            }
            if (code != null) { code.append(line).append('\n'); continue }
            if (line.isBlank()) flush() else para.append(line).append('\n')
        }
        code?.let { out += MdBlock.Code(it.toString().trimEnd('\n')) }
        flush()
        return out
    }

    /** Unified heading scale over the body size (gen/Headings.kt, from shared/contracts/headings.tokens.json). */
    fun headingScale(level: Int): Float = HeadingScale.ratio(level)

    private val INLINE = Regex("""\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)]\(((?:https?://|/(?!/))[^)\s]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)""")

    /** Inline marks: **bold**, *italic*, `code`, [links](https://…) and [server files](/path); headings bold, "- " items as "• ". */
    fun inline(text: String, linkColor: androidx.compose.ui.graphics.Color): AnnotatedString = buildAnnotatedString {
        text.split('\n').forEachIndexed { i, raw ->
            if (i > 0) append('\n')
            var line = raw
            val heading = Regex("^(#{1,6})\\s+").find(line)
            if (heading != null) line = line.substring(heading.value.length)
            Regex("^(\\s*)[-*]\\s+").find(line)?.let { line = it.groupValues[1] + "• " + line.substring(it.value.length) }
            val start = length
            var at = 0
            for (m in INLINE.findAll(line)) {
                append(line.substring(at, m.range.first))
                val (b, c, label, url, it2) = m.destructured
                when {
                    b.isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(b) }
                    c.isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp)) { append(c) }
                    url.isNotEmpty() -> withLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)))) { append(label) }
                    else -> withStyle(SpanStyle(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic)) { append(it2) }
                }
                at = m.range.last + 1
            }
            append(line.substring(at))
            // Headings stay close to the body (h1 at most 1.4x): h1 1.25x, h2 1.125x, h3 to h6 body size, all semibold.
            if (heading != null) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold, fontSize = headingScale(heading.groupValues[1].length).em), start, length)
        }
    }
}

/**
 * `card`: a card's text (web/cardparts.ts): a line that is only one link becomes a link row with Open, a numbered item
 * a step with its number in a circle, a "> [!WARNING]" quote (NOTE, TIP, IMPORTANT, CAUTION) a callout and any other
 * quote a text with Copy. The chat keeps plain text.
 */
@Composable
fun Markdown(text: String, modifier: Modifier = Modifier, muted: Boolean = false, card: Boolean = false) {
    val p = LocalPalette.current
    // Parsed once per text, not again each time the row scrolls back into the chat (iOS caches the same way).
    val blocks = remember(text) { Md.blocks(text) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (b in blocks) when (b) {
            is MdBlock.Text -> {
                // Lines that are copy lines get their own row; the other lines stay one text, as before.
                val style = if (muted) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodyLarge
                val color = if (muted) p.inkMuted else p.ink
                val run = StringBuilder()
                @Composable fun flushRun() {
                    if (run.isNotEmpty()) Text(Md.inline(run.toString().trimEnd('\n'), p.info), style = style, color = color)
                    run.clear()
                }
                val lines = b.text.split('\n')
                var i = 0
                while (i < lines.size) {
                    val line = lines[i++]
                    if (card && line.trimStart().startsWith(">")) {
                        val quote = mutableListOf(line)
                        while (i < lines.size && lines[i].trimStart().startsWith(">")) quote += lines[i++]
                        flushRun()
                        CardQuote(quote.joinToString("\n") { it.trimStart().removePrefix(">").removePrefix(" ") }, style)
                        continue
                    }
                    if (card) {
                        val step = STEP.find(line)
                        val rest = if (step != null) line.substring(step.value.length) else ITEM_MARK.find(line)?.let { line.substring(it.value.length) } ?: line
                        val link = CardParts.linkLine(rest)
                        if (step != null || link != null) {
                            flushRun()
                            val body: @Composable () -> Unit = {
                                when {
                                    link != null -> CardLinkRow(link)
                                    Md.copyLine(rest) != null -> CopyLineRow(Md.copyLine(rest)!!)
                                    else -> Text(Md.inline(rest, p.info), style = style, color = color)
                                }
                            }
                            if (step != null) CardStep(step.groupValues[1], body) else body()
                            continue
                        }
                    }
                    val c = Md.copyLineOf(line)
                    if (c == null) { run.append(line).append('\n'); continue }
                    flushRun()
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        if (c.first.isNotEmpty()) Text(c.first, style = style, color = p.inkFaint)
                        CopyLineRow(c.second)
                    }
                }
                flushRun()
            }
            is MdBlock.Code -> CodeBlock(b.code)
        }
    }
}

/** A code block with a Copy code button (like the web and iPhone); tapping the button copies the whole block. */
@Composable
private fun CodeBlock(code: String) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1200); copied = false } }
    val copy = { clip.setText(AnnotatedString(code)); copied = true }
    Column(
        Modifier.fillMaxWidth()
            .background(p.bubble, RoundedCornerShape(8.dp))
            .border(0.5.dp, p.line, RoundedCornerShape(8.dp)),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 10.dp, end = 4.dp),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = copy, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)) {
                Text(if (copied) tr("Copied") else tr("Copy code"), fontSize = 12.sp, color = if (copied) p.live else p.inkFaint)
            }
        }
        Text(
            code,
            fontFamily = FontFamily.Monospace,
            fontSize = 12.sp,
            color = p.ink,
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
        )
    }
}

/** A copy line: the text on a tinted line, the note muted, the Copy button on the right; a tap on the line copies too. */
@Composable
private fun CopyLineRow(line: CopyLine) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1200); copied = false } }
    val copy = { clip.setText(AnnotatedString(line.code)); copied = true }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 38.dp)
            .background(p.bubble, RoundedCornerShape(10.dp))
            .border(0.5.dp, p.line, RoundedCornerShape(10.dp))
            .clickable(onClick = copy)
            .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(line.code, fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = p.ink, modifier = Modifier.weight(1f))
        if (line.note.isNotEmpty()) Text(line.note, fontSize = 12.sp, color = p.inkFaint)
        // A word, not an icon: the app ships only the core icon set, which has no copy icon.
        TextButton(onClick = copy, contentPadding = PaddingValues(horizontal = 8.dp)) {
            Text(if (copied) tr("Copied") else tr("Copy"), fontSize = 12.sp, color = if (copied) p.live else p.inkFaint)
        }
    }
}

private val STEP = Regex("^(\\d{1,3})[.)]\\s+")
private val ITEM_MARK = Regex("^\\s*[-*]\\s+")

/** A link alone on its line: the site's letter, its label and place, and Open (links open, never copy). */
@Composable
fun CardLinkRow(link: CardParts.LinkLine) {
    val p = LocalPalette.current
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    val open = { runCatching { uri.openUri(link.url) }; Unit }
    val label = CardParts.rowLabel(link)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 50.dp)
            .background(p.surface, RoundedCornerShape(10.dp))
            .border(0.5.dp, p.line, RoundedCornerShape(10.dp))
            .clickable(onClick = open)
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        androidx.compose.foundation.layout.Box(
            Modifier.size(34.dp).background(p.bubble, RoundedCornerShape(8.dp)).border(0.5.dp, p.line, RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) { Text(CardParts.siteOf(link.url).take(1).uppercase().ifEmpty { "↗" }, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = p.inkMuted) }
        Column(Modifier.weight(1f)) {
            Text(label, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            Text(CardParts.linkPlace(link.url), fontSize = 12.sp, color = p.inkFaint, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
        }
        Text(
            tr("Open"),
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            color = p.ink,
            modifier = Modifier
                .background(p.surface, RoundedCornerShape(7.dp))
                .border(0.5.dp, p.line, RoundedCornerShape(7.dp))
                .padding(horizontal = 10.dp, vertical = 5.dp),
        )
    }
}

/** One numbered step: a quiet number on the left, the step's text or control beside it. */
@Composable
private fun CardStep(n: String, body: @Composable () -> Unit) {
    val p = LocalPalette.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("$n.", fontSize = 14.sp, color = p.inkFaint, modifier = Modifier.widthIn(min = 18.dp))
        Column(Modifier.weight(1f)) { body() }
    }
}

/** A quote of a card: a callout when it starts with [!NOTE] etc., else a text the person copies whole. */
@Composable
private fun CardQuote(text: String, style: androidx.compose.ui.text.TextStyle) {
    val p = LocalPalette.current
    val callout = CardParts.calloutOf(text)
    if (callout != null) {
        val (kind, rest) = callout
        val (edge, mark) = when (kind) {
            "warning" -> p.warn to Glyphs.ErrorCircle
            "caution" -> p.danger to Glyphs.ErrorCircle
            "important" -> p.warn to Glyphs.ErrorCircle
            "tip" -> p.inkMuted to Glyphs.CheckCircle
            else -> p.info to Glyphs.Info
        }
        val fill = if (kind == "caution") p.dangerSoft else p.surface
        val border = if (kind == "caution") p.danger.copy(alpha = 0.35f) else p.line
        IconLabel(
            icon = { Icon(mark, null, Modifier.size(IconSize.inline), tint = edge) },
            modifier = Modifier.fillMaxWidth().background(fill, RoundedCornerShape(10.dp)).border(0.5.dp, border, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
            style = style, gap = 10.dp,
        ) {
            Text(Md.inline(rest, p.info), style = style, color = p.ink)
        }
        return
    }
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1200); copied = false } }
    Column(Modifier.fillMaxWidth().background(p.bubble, RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp)).padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 2.dp)) {
        Text(Md.inline(text, p.info), style = style, color = p.ink, modifier = Modifier.padding(end = 8.dp))
        TextButton(onClick = { clip.setText(AnnotatedString(text)); copied = true }, modifier = Modifier.align(Alignment.End), contentPadding = PaddingValues(horizontal = 8.dp)) {
            Text(if (copied) tr("Copied") else tr("Copy"), fontSize = 12.sp, color = if (copied) p.live else p.inkFaint)
        }
    }
}
