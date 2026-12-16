import SwiftUI

/// Which model the task runs on, built like the web's picker (web/ModelPicker.tsx) for a phone: a search over every
/// model, a row of tabs under it (♥ Favorites, then one logo per provider), and the rows of the tab. ♥ shows Automatic,
/// the favourites (the same list on every device, GET/POST /api/settings/favorites), then each ready provider's last
/// used model (kept on this phone) and its recommended one. The rules are ModelRows (the web's, tested with the same
/// cases); Android's ModelSheet is the same picker. A task's pick posts the task action `model`; New task keeps it.
struct ModelPicker: View {
    /// The model in use: a task's, or New task's pick (provider "" = the default model: no options to show).
    let current: ModelRows.Pick
    /// The picks of the model's options so far (a task's `traits`, or New task's).
    var picked: ModelOptions.Traits? = nil
    /// Automatic's mode for this task (`economy`, `balanced`, `quality`), when routing is on.
    var autoMode: String? = nil
    /// The person's default Automatic mode (Settings › AI providers › Automatic choice prefers).
    var personMode: String = "balanced"
    let api: API
    /// The tab to open on instead of the usual one (the simulator shots' `-demoModelTab`).
    var startTab: String? = nil
    /// The model's options changed (the whole set of picks; the `traits` task action).
    var onTraits: (ModelOptions.Traits) -> Void = { _ in }
    /// Automatic's mode changed for this task (the `route-mode` task action).
    var onAutoMode: ((String) -> Void)? = nil
    let onPick: (_ provider: String, _ model: String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var models: [ModelItem]?
    @State private var providers: [ProviderUsage] = []
    @State private var favs: [ModelRows.Pick] = []
    @State private var recents = ModelRows.recents()
    @State private var failed: String?
    @State private var q = ""
    @State private var tab: String?
    @State private var open: Set<String> = []
    /// The picks shown in the options bar: the task's, then every change here at once.
    @State private var traits: ModelOptions.Traits?
    /// Automatic's mode picked here while the sheet is open.
    @State private var pickedAutoMode: String?
    /// The person's default Automatic mode fetched from `/api/settings/personal`.
    @State private var loadedPersonMode: String?

    /// A task's model as the picker shows it (Automatic while its routing is on).
    static func current(of task: TaskItem) -> ModelRows.Pick {
        task.route != nil ? .init(provider: "auto", model: "auto") : .init(provider: task.provider ?? "claude", model: task.model ?? "")
    }
    /// The model in use with its provider as its agent: a task on one of an agent's accounts (`codex-3`) shows on
    /// OpenAI Codex (ProviderUsage.agent, one provider per agent).
    private var here: ModelRows.Pick {
        current.provider == "auto" || current.provider.isEmpty ? current
            : .init(provider: ProviderUsage.agentId(of: current.provider, in: providers), model: current.model)
    }
    private var shown: [ModelRows.Provider] {
        let ids = Set((models ?? []).map(\.provider))
        return providers.filter { $0.ready || $0.id == here.provider || ids.contains($0.id) }
            .map { ModelRows.Provider(id: $0.id, name: $0.name, kind: $0.kind, ready: $0.ready, agent: $0.agent) }
    }
    private var rows: [ModelRows.Row] {
        guard let models else { return [] }
        let list = models.map { ModelRows.Model(provider: $0.provider, id: $0.id, label: $0.label, isDefault: $0.isDefault) }
        return ModelRows.rows(models: list, providers: shown, favs: favs, recents: recents, tab: tab ?? ModelRows.fav, q: q, open: open, auto: true, current: here)
    }
    private static let routeModeId = "routeMode"
    private static func routeModeDescriptor(personMode: String) -> ModelOptions.Descriptor {
        let choices: [(id: String, label: String, tip: String)] = [
            ("economy", "Economy", "More chats on the fast model, Low or Medium effort (never High)"), // i18n-ignore: translated where shown
            ("balanced", "Balanced", "The fast model only when sure; Low, Medium (preferred for standard tasks) or High effort"), // i18n-ignore: translated where shown
            ("quality", "Quality", "Every chat on the strong model, Medium or High effort (never Low)"), // i18n-ignore: translated where shown
        ]
        return ModelOptions.Descriptor(
            id: routeModeId,
            label: "Mode", // i18n-ignore: translated where shown
            description: nil,
            type: "select",
            options: choices.map { ModelOptions.Choice(id: $0.id, label: $0.label, description: $0.tip, isDefault: $0.id == personMode ? true : nil) },
            promptInjectedValues: nil,
            role: "reasoning"
        )
    }

    private var autoCol: Bool { here.provider == "auto" && onAutoMode != nil }
    private var activePersonMode: String { loadedPersonMode ?? personMode }

    /// The options of the task's model (Reasoning, Speed, Ultracode, …), or Automatic's Mode when routing is on.
    private var options: [ModelOptions.Descriptor] {
        autoCol ? [Self.routeModeDescriptor(personMode: activePersonMode)] : Self.options(models ?? [], here)
    }

    /// The options of a model (from its row of `GET /api/models`); none for Automatic and the default model.
    static func options(_ models: [ModelItem], _ current: ModelRows.Pick) -> [ModelOptions.Descriptor] {
        guard current.provider != "auto", !current.provider.isEmpty else { return [] }
        let mine = models.filter { $0.provider == current.provider }
        let m = mine.first { $0.id == current.model } ?? (current.model.isEmpty ? mine.first { $0.isDefault == true } : nil)
        return m?.options ?? []
    }
    private var searching: Bool { !q.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                searchField
                if shown.count > 0 { rail } else if models == nil && failed == nil { skeletonRail }
                Divider()
                content
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .safeAreaInset(edge: .bottom, spacing: 0) { if !options.isEmpty { optionsBar } }
            .navigationTitle(tr("Model"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Close")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .task { await load() }
    }

    /// The last answer per server: a second open shows the models at once while they load again behind.
    nonisolated(unsafe) private static var cache: [String: (models: [ModelItem], providers: [ProviderUsage], favs: [ModelRows.Pick])] = [:]

    private func load() async {
        let key = "\(api.pairing.id)"
        if models == nil, let c = Self.cache[key] {
            models = c.models; providers = c.providers; favs = c.favs
            if tab == nil, let startTab { tab = startTab }
            if tab == nil { tab = ModelRows.initialTab(providers: shown, favs: favs, recents: recents, current: current, auto: true) }
        }
        async let m = api.models()
        async let p = api.providers()
        async let f = api.favorites()
        async let personal = api.personalSettings()
        var fresh: [ModelItem]?
        do { fresh = try await m } catch { if models == nil { failed = tr("Could not load the models: {error}", ["error": error.localizedDescription]) } }
        let freshProviders = try? await p
        // An older server has no favourites route: the picker works without them.
        let freshFavs = try? await f
        if let rm = (try? await personal)?.routeMode { loadedPersonMode = rm }
        if let fresh { models = fresh }
        if let freshProviders { providers = freshProviders }
        if let freshFavs { favs = freshFavs }
        if let fresh { Self.cache[key] = (fresh, freshProviders ?? providers, freshFavs ?? favs) }
        if tab == nil, let startTab { tab = startTab }
        if tab == nil {
            tab = ModelRows.initialTab(providers: shown, favs: favs, recents: recents, current: here, auto: true)
        }
    }

    /// The model's options as chips under the list: a select opens a menu of its choices (the default marked
    /// Recommended), a switch turns on and off. Each change goes out at once (a task's action, or New task's pick).
    private var optionsBar: some View {
        let opts = options
        let picks: ModelOptions.Traits? = autoCol ? [Self.routeModeId: .choice(pickedAutoMode ?? autoMode ?? activePersonMode)] : (traits ?? picked)
        return VStack(spacing: 0) {
            Divider()
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(opts, id: \.id) { d in
                        if d.isSelect {
                            let v = ModelOptions.current(d, picks).string ?? ""
                            let defaultTag = d.id == Self.routeModeId ? tr("Default") : tr("Recommended")
                            Menu {
                                Picker(tr(d.label), selection: Binding(get: { v }, set: { setOption(d.id, .choice($0)) })) {
                                    ForEach(d.choices.filter { !(d.promptInjectedValues ?? []).contains($0.id) }, id: \.id) { o in
                                        Text(o.isDefault == true ? "\(tr(o.label)) · \(defaultTag)" : tr(o.label)).tag(o.id)
                                    }
                                }
                            } label: {
                                chip(on: false) {
                                    Text(tr(d.label)).foregroundStyle(.secondary)
                                    Text(tr(d.choices.first { $0.id == v }?.label ?? v)).fontWeight(.semibold)
                                    Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                            .accessibilityLabel("\(tr(d.label)): \(tr(d.choices.first { $0.id == v }?.label ?? v))")
                        } else {
                            let on = ModelOptions.current(d, picks).isOn
                            Button { setOption(d.id, .on(!on)) } label: {
                                chip(on: on) {
                                    Image(systemName: d.id == "fastMode" ? "bolt.fill" : d.id == "ultracode" ? "point.3.connected.trianglepath.dotted" : "brain")
                                    Text(tr(d.id == "fastMode" ? "Fast" : d.label))
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(d.description.map { "\(tr(d.label)), \(tr($0))" } ?? tr(d.label))
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
            }
        }
        .background(.bar)
    }

    private func chip<C: View>(on: Bool, @ViewBuilder _ content: () -> C) -> some View {
        HStack(spacing: 5) { content() }
            .font(.subheadline)
            .foregroundStyle(on ? Palette.onInk : Palette.ink)
            .padding(.horizontal, 12).frame(height: 34)
            .background(on ? Palette.ink : Color(uiColor: .tertiarySystemFill), in: Capsule())
    }

    private func setOption(_ id: String, _ v: ModelOptions.Value) {
        if autoCol, id == Self.routeModeId, let mode = v.string {
            pickedAutoMode = mode
            onAutoMode?(mode)
            return
        }
        let next = ModelOptions.next(options, traits ?? picked, id: id, value: v)
        traits = next
        onTraits(next)
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(Palette.inkFaint)
            TextField(tr("Search models"), text: $q)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit { if let r = rows.first(where: \.isModel) { pick(r) } }
            if !q.isEmpty {
                Button { q = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.inkFaint) }
                    .accessibilityLabel(tr("Clear"))
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 9)
        .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 8)
    }

    /// ♥ first, then one logo per provider (a number on a logo two providers share), scrolling sideways.
    private var rail: some View {
        let tags = ModelRows.kindTags(shown)
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                railButton(id: ModelRows.fav, label: tr("Favorites"), dim: false) { on in
                    Image(systemName: "heart.fill").font(.system(size: 18)).foregroundStyle(on ? Palette.onInk : Palette.ink)
                }
                Rectangle().fill(Palette.line).frame(width: 1, height: 28)
                ForEach(shown, id: \.id) { p in
                    railButton(id: p.id, label: p.ready == false ? tr("{name}: Not ready", ["name": p.name]) : p.name, dim: p.ready == false) { on in
                        ProviderLogo(key: ModelRows.logoKey(p), size: 22, tint: on ? Palette.onInk : nil)
                            .overlay(alignment: .bottomTrailing) {
                                if let t = tags[p.id] {  // i18n-ignore: a number
                                    Text(t).font(.system(size: 9, weight: .bold)).foregroundStyle(on ? Palette.ink : Palette.onInk)
                                        .padding(.horizontal, 3).background(on ? Palette.onInk : Palette.ink, in: Capsule()).offset(x: 6, y: 5)
                                }
                            }
                    }
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 10)
        }
    }

    /// The rail's shape while the first answer loads: the tab squares, shimmering.
    private var skeletonRail: some View {
        HStack(spacing: 8) {
            ForEach(0..<6, id: \.self) { _ in Skeleton(width: 44, height: 44, radius: 12) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.bottom, 10)
    }

    private func railButton<L: View>(id: String, label: String, dim: Bool, @ViewBuilder _ logo: @escaping (Bool) -> L) -> some View {
        let on = tab == id && !searching
        return Button {
            q = ""
            tab = id
        } label: {
            logo(on)
                .frame(width: 44, height: 44)
                .background(on ? Palette.ink : Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12))
                .opacity(dim && !on ? 0.5 : 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder private var content: some View {
        if models == nil {
            if let failed {
                Text(failed).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).padding()
            } else {
                List { Section { SkeletonRows(count: 6, leading: .circle, trailing: .badge) } }
                    .listStyle(.insetGrouped)
            }
        } else {
            List {
                let all = rows
                if all.isEmpty {
                    Text(tab == ModelRows.fav && !searching ? tr("No favorites yet") : tr("No models found")).foregroundStyle(.secondary)
                } else if tab == ModelRows.fav && !searching {
                    // Automatic and the favourites, then each provider's last used and recommended model.
                    let isFav = { (r: ModelRows.Row) in r.provider == "auto" || favs.contains(.init(provider: r.provider, model: r.id)) }
                    let top = all.filter(isFav)
                    let rest = all.filter { !isFav($0) }
                    if !top.isEmpty { Section { ForEach(top, id: \.key) { rowView($0) } } }
                    if !rest.isEmpty { Section(tr("Last used & recommended")) { ForEach(rest, id: \.key) { rowView($0) } } }
                } else if searching {
                    Section { ForEach(all, id: \.key) { rowView($0) } }
                } else if let p = shown.first(where: { $0.id == tab }) {
                    Section {
                        ForEach(all, id: \.key) { rowView($0) }
                    } header: {
                        HStack(spacing: 6) { ProviderLogo(key: ModelRows.logoKey(p), size: 14); Text(p.name) }
                    } footer: {
                        if p.ready == false, let u = providers.first(where: { $0.id == p.id }) { Text(u.status.isEmpty ? tr("Not ready") : u.status) }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollDismissesKeyboard(.immediately)
        }
    }

    @ViewBuilder private func rowView(_ r: ModelRows.Row) -> some View {
        if r.isModel { modelRow(r) } else {
            Button(r.open == true ? tr("Show less") : tr("Show more")) {
                if open.contains(r.provider) { open.remove(r.provider) } else { open.insert(r.provider) }
            }
        }
    }

    private func modelRow(_ r: ModelRows.Row) -> some View {
        let isAuto = r.provider == "auto"
        let sel = r.provider == here.provider && (r.id == here.model || (here.model.isEmpty && r.isDefault == true))
        let fav = favs.contains(.init(provider: r.provider, model: r.id))
        let inFav = tab == ModelRows.fav && !searching
        let name = providers.first { $0.id == r.provider }?.name ?? r.provider
        // On ♥ and in a search the provider's name says where a model is from; on ♥ also why it shows.
        let why = r.recent == true ? tr("Last used") : r.isDefault == true ? tr("Recommended") : nil
        let sub: String? = isAuto ? tr("Taskdesk picks per turn") : r.typed == true ? nil
            : inFav ? [name, why].compactMap { $0 }.joined(separator: " · ") : searching ? name : nil
        let provider = shown.first { $0.id == r.provider }
        return HStack(spacing: 10) {
            Button { pick(r) } label: {
                HStack(spacing: 10) {
                    if isAuto { Image(systemName: "arrow.triangle.2.circlepath").frame(width: 20).foregroundStyle(Palette.ink) }
                    else { ProviderLogo(key: provider.map(ModelRows.logoKey) ?? "anthropic", size: 20) }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(isAuto ? tr("Automatic") : r.label).foregroundStyle(Palette.ink).lineLimit(1)
                            if !inFav && !searching, let why { tag(why) }
                        }
                        if let sub { Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                    }
                    Spacer(minLength: 4)
                    if sel { Image(systemName: "checkmark").foregroundStyle(Palette.turn).fontWeight(.semibold) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(sel ? .isSelected : [])
            if !isAuto && r.typed != true {
                Button { toggleFav(.init(provider: r.provider, model: r.id)) } label: {
                    Image(systemName: fav ? "heart.fill" : "heart").foregroundStyle(fav ? Color.pink : Palette.inkFaint)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(fav ? tr("Remove from favorites") : tr("Add to favorites"))
            }
        }
    }

    private func tag(_ s: String) -> some View {
        Text(s).font(.caption2).foregroundStyle(.secondary)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .overlay(RoundedRectangle(cornerRadius: 5).stroke(Palette.line))
    }

    private func pick(_ r: ModelRows.Row) {
        guard r.isModel else { return }
        if r.provider == "auto" { onPick("auto", nil); return }
        ModelRows.saveRecent(.init(provider: r.provider, model: r.id))
        recents = ModelRows.recents()
        onPick(r.provider, r.id)
    }

    private func toggleFav(_ f: ModelRows.Pick) {
        let was = favs
        favs = was.contains(f) ? was.filter { $0 != f } : was + [f]
        let next = favs
        Task {
            do { try await api.setFavorites(next) } catch { favs = was }
        }
    }
}

/// A provider's logo (Logos: the web's, as template images), in its brand tint or the ink colour.
struct ProviderLogo: View {
    let key: String
    var size: CGFloat = 18
    /// A colour of its own (the selected tab); nil: the brand tint.
    var tint: Color?
    var body: some View {
        let name = Logos.keys.contains(key) ? key : "anthropic"
        Image("logo-\(name)")
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .foregroundStyle(tint ?? Logos.tints[name].map { Color(uiColor: UIColor(hex: $0)) } ?? Palette.ink)  // design-lint: allow the brands' own logo colours (web/styles.css .logo-*)
            .accessibilityHidden(true)
    }
}
