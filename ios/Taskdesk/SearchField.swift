import SwiftUI

/// The one search field of the iPhone and iPad app (docs/search.md), like the web's web/ui/SearchField.tsx: a magnifier,
/// the field, a clear button while it has text. An inline Taskdesk field, not `.searchable`: no system search
/// controller, so nothing dims or blurs the page and no Liquid Glass capsule can stay behind (#2712). Pin it at the
/// top of a page with `.pinnedSearch($query, prompt: tr("Search to-dos"))`; the matching is SearchMatch.swift.
struct SearchField: View {
    @Binding var text: String
    /// "Search <things>": "Search to-dos", "Search 214 services".
    let prompt: String
    let onSearch: (() -> Void)?
    @FocusState private var focused: Bool
    @ObservedObject private var reset = SearchReset.shared

    init(text: Binding<String>, prompt: String, onSearch: (() -> Void)? = nil) {
        _text = text
        self.prompt = prompt
        self.onSearch = onSearch
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.inkFaint)
                .accessibilityHidden(true)
            TextField(prompt, text: $text)
                .textFieldStyle(.plain)
                .font(.body)
                .foregroundStyle(Palette.ink)
                .focused($focused)
                .submitLabel(.search)
                .onSubmit { focused = false; onSearch?() }
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                // A hardware keyboard (iPad): Esc clears the text, a second Esc leaves the field, as on the web.
                .onKeyPress(.escape) {
                    if text.isEmpty { focused = false } else { text = "" }
                    return .handled
                }
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.body)
                        .foregroundStyle(Palette.inkFaint)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tr("Clear search"))
            }
        }
        .padding(.leading, 10)
        .padding(.trailing, text.isEmpty ? 10 : 3)
        .frame(minHeight: 44)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        // A tab switch or a Duo posture change leaves no search behind.
        .onChange(of: reset.token) { _, _ in
            focused = false
            if !text.isEmpty { text = "" }
        }
        .onDisappear { focused = false; text = "" }
    }
}

extension View {
    /// The page's search field, pinned at the top on the page's background: rows never go under a blur or a dimming,
    /// and a drag on the list puts the keyboard away.
    func pinnedSearch(_ text: Binding<String>, prompt: String, shows: Bool = true, onSearch: (() -> Void)? = nil) -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            if shows {
                SearchField(text: text, prompt: prompt, onSearch: onSearch)
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                    .padding(.bottom, 8)
                    .frame(maxWidth: .infinity)
                    .background(Palette.bg)
            }
        }
        .scrollDismissesKeyboard(.immediately)
    }
}

/// What a searched list shows when nothing matches (web SearchEmpty): "No <things> match “<q>”." and Clear search.
/// `things` is the page's noun, translated (tr("to-dos")). Works as a List row (clear background, no separator).
struct SearchEmptyView: View {
    let query: String
    let things: String
    let onClear: () -> Void

    var body: some View {
        VStack(spacing: 10) {
            Text(tr("No {things} match “{q}”.", ["things": things, "q": query.trimmingCharacters(in: .whitespacesAndNewlines)]))
                .font(.subheadline)
                .foregroundStyle(Palette.inkMuted)
                .multilineTextAlignment(.center)
            Button(tr("Clear search"), action: onClear)
                .buttonStyle(.bordered)
                .controlSize(.small)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }
}

extension SearchMatch {
    /// `text` with the terms of `q` marked (the web's `<mark class="search-hit">`): a row's title in a searched list.
    static func highlighted(_ text: String, _ q: String) -> AttributedString {
        var a = AttributedString(text)
        for r in highlight(text, q) {
            let lo = String.Index(utf16Offset: r.lowerBound, in: text)
            let hi = String.Index(utf16Offset: r.upperBound, in: text)
            guard let ar = Range<AttributedString.Index>(lo..<hi, in: a) else { continue }
            a[ar].backgroundColor = Palette.warn.opacity(0.22)
        }
        return a
    }
}

extension Text {
    /// A row title with the matched terms marked: `Text(issue.text, highlighting: query)`.
    init(_ text: String, highlighting query: String) {
        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            self.init(verbatim: text)
        } else {
            self.init(SearchMatch.highlighted(text, query))
        }
    }
}
