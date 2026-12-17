import SwiftUI

/// Hire a Bot (web/HireBot.tsx, android ui/HireBot.kt): pick a template or start from scratch, edit the job,
/// optionally set company and team, and start the Bot's setup chat via POST /api/bots/brief + POST /api/tasks.
struct HireBotSheet: View {
    var initial: String = ""
    let onCreated: (String) -> Void
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss

    @State private var templates: [BotTemplate] = []
    @State private var loading = true
    @State private var selectedId = ""
    @State private var want: String
    @State private var company = ""
    @State private var unit = ""
    @State private var busy = false
    @State private var error: String?
    /// Stable 8-hex-char id per draft so retries keep the same Idempotency-Key.
    @State private var draftId = String(UUID().uuidString.lowercased().prefix(8))

    init(initial: String = "", onCreated: @escaping (String) -> Void) {
        self.initial = initial
        self.onCreated = onCreated
        _want = State(initialValue: initial)
    }

    private var ownBots: [BotStats] { store.bots.filter { !$0.isFixed } }
    private var companySuggestions: [String] {
        let names = Set(ownBots.compactMap { $0.bot.company?.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && $0.lowercased() != "personal" })
        return names.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending } + ["Personal"]
    }
    private var unitSuggestions: [String] {
        var out: [String] = []
        for b in ownBots {
            let parts = BotTree.units(b)
            for i in parts.indices {
                let u = parts.prefix(i + 1).joined(separator: " / ")
                if !out.contains(where: { $0.localizedCaseInsensitiveCompare(u) == .orderedSame }) { out.append(u) }
            }
        }
        return out.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    var body: some View {
        NavigationStack {
            Form {
                if store.offline {
                    Section { OfflineNote() }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                Section(tr("Template")) {
                    if loading && templates.isEmpty {
                        ShimmerText(tr("Loading…"), font: .footnote)
                    } else {
                        Picker(tr("Choose a template"), selection: $selectedId) {
                            Text(tr("Start from scratch")).tag("")
                            ForEach(templates) { t in
                                Text(tr(t.name)).tag(t.id)
                            }
                        }
                        .pickerStyle(.navigationLink)
                        if let t = templates.first(where: { $0.id == selectedId }) {
                            HStack(alignment: .top, spacing: 10) {
                                BotFaceView(face: BotGlyph.defaultFace, size: 28)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(tr(t.name)).font(.subheadline.weight(.semibold))
                                    Text(tr(t.tagline)).font(.caption).foregroundStyle(Palette.inkMuted)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
                Section(tr("Job")) {
                    TextField(tr("What it owns, in one or two sentences"), text: $want, axis: .vertical)
                        .lineLimit(3 ... 8)
                }
                Section {
                    TextField(tr("Company"), text: $company)
                    suggestionRow(companySuggestions, current: company) { company = $0 }
                    TextField(tr("Team"), text: $unit)
                    suggestionRow(unitSuggestions, current: unit) { unit = $0 }
                } footer: {
                    Text(tr("Its team in your org. Use / for a subteam, e.g. Engineering / Platform. All Bots shows each company as a tree of teams."))
                }
                if let error {
                    Section { Text(error).foregroundStyle(Palette.danger) }
                }
            }
            .navigationTitle(tr("Hire a Bot"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("Cancel")) { dismiss() }.disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        hire()
                    } label: {
                        if busy { ShimmerMark() } else { Text(tr("Hire a Bot")) }
                    }
                    .disabled(busy || store.offline || want.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onChange(of: selectedId) { _, next in
                draftId = String(UUID().uuidString.lowercased().prefix(8))
                if let t = templates.first(where: { $0.id == next }) {
                    want = tr(t.job)
                } else if next.isEmpty {
                    want = initial
                }
            }
            .onChange(of: want) { _, _ in draftId = String(UUID().uuidString.lowercased().prefix(8)) }
            .onChange(of: company) { _, _ in draftId = String(UUID().uuidString.lowercased().prefix(8)) }
            .onChange(of: unit) { _, _ in draftId = String(UUID().uuidString.lowercased().prefix(8)) }
            .task {
                defer { loading = false }
                guard let api = store.api else { return }
                do { templates = try await api.botTemplates() }
                catch { self.error = error.localizedDescription }
            }
        }
    }

    @ViewBuilder private func suggestionRow(_ all: [String], current: String, pick: @escaping (String) -> Void) -> some View {
        let q = current.trimmingCharacters(in: .whitespaces)
        let shown = all.contains(where: { $0 == q }) ? [] : Array(all.filter { q.isEmpty || $0.localizedCaseInsensitiveContains(q) }.prefix(6))
        if !shown.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(shown, id: \.self) { s in
                        let label = s.lowercased() == "personal" ? tr("Personal") : s
                        Button { pick(s) } label: {
                            Text(label).font(.caption).padding(.horizontal, 10).padding(.vertical, 5)
                                .background(Palette.surface, in: Capsule())
                                .overlay(Capsule().stroke(Palette.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func hire() {
        guard let api = store.api else { return }
        let trimmed = want.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                let task = try await api.hireBot(id: draftId, want: trimmed, template: selectedId, bots: store.bots, company: company.trimmingCharacters(in: .whitespaces), unit: unit.trimmingCharacters(in: .whitespaces))
                await store.refresh()
                dismiss()
                onCreated(task.id)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
