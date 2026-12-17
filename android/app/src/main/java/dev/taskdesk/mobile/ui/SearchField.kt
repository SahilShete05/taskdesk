package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.SearchMatch
import dev.taskdesk.mobile.tr

/**
 * The one search field of the Android app (docs/search.md), like the web's web/ui/SearchField.tsx and the iPhone's
 * SearchField.swift: a magnifier, the field, a clear button while it has text. Search on the keyboard puts it away;
 * a hardware keyboard's Esc clears the text, a second Esc leaves the field. Pin it at the top of the page, above the
 * list (not inside it), with `Modifier.padding(horizontal = 16.dp, vertical = 4.dp)`. The matching is SearchMatch.kt.
 */
@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    /** "Search <things>": "Search to-dos", "Search 214 services". */
    placeholder: String,
    modifier: Modifier = Modifier,
    focusRequester: FocusRequester? = null,
    onSearch: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    val focus = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val shape = RoundedCornerShape(10.dp)
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.ink),
        cursorBrush = SolidColor(p.ink),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None),
        keyboardActions = KeyboardActions(onSearch = {
            keyboard?.hide()
            focus.clearFocus()
            onSearch?.invoke()
        }),
        modifier = modifier
            .fillMaxWidth()
            .let { m -> focusRequester?.let { m.focusRequester(it) } ?: m }
            .semantics { contentDescription = placeholder }
            .onPreviewKeyEvent { e ->
                if (e.key != Key.Escape || e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                if (value.isNotEmpty()) onValueChange("") else focus.clearFocus()
                true
            },
        decorationBox = { inner ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 40.dp).background(p.surface, shape).border(0.5.dp, p.line, shape)
                    .padding(start = 10.dp, end = if (value.isEmpty()) 10.dp else 0.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(Icons.Filled.Search, null, tint = p.inkFaint, modifier = Modifier.size(18.dp))
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) Text(placeholder, color = p.inkFaint, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                    inner()
                }
                if (value.isNotEmpty()) {
                    IconButton(onClick = { onValueChange("") }, modifier = Modifier.size(40.dp)) {
                        Icon(Icons.Filled.Clear, tr("Clear search"), tint = p.inkFaint, modifier = Modifier.size(18.dp))
                    }
                }
            }
        },
    )
}

/**
 * What a searched list shows when nothing matches (web SearchEmpty, iPhone SearchEmptyView): "No <things> match
 * “<q>”." and Clear search. `things` is the page's noun, translated (tr("to-dos")).
 */
@Composable
fun SearchEmpty(query: String, things: String, onClear: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth().padding(vertical = 40.dp, horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(tr("No {things} match “{q}”.", "things" to things, "q" to query.trim()), color = p.inkMuted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
        OutlinedButton(onClick = onClear) { Text(tr("Clear search"), color = p.ink) }
    }
}

/** `text` with the terms of `query` marked (the web's `<mark class="search-hit">`): a row's title in a searched list. */
fun highlighted(text: String, query: String, mark: Color): AnnotatedString {
    val hits = SearchMatch.highlight(text, query)
    if (hits.isEmpty()) return AnnotatedString(text)
    return buildAnnotatedString {
        append(text)
        for (h in hits) addStyle(SpanStyle(background = mark), h.start, h.end)
    }
}

/** The colour of a highlight on this theme: the warn colour, light. */
@Composable
fun searchHitColor(): Color = LocalPalette.current.warn.copy(alpha = 0.22f)
