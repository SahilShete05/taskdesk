import SwiftUI

/// The first screen of an app that is not paired (docs/phone-setup.md "The same wizard as the desktop app"): the
/// desktop app's setup wizard (web/setupflow.ts, web/ServerWizard.tsx), its server screens S1 to S9 and J1, driven by
/// SetupFlow.swift with the phone's context (`SetupFlow.phone`). Renting a server and the setup watch run in the
/// desktop app's own engine (PhoneSetupEngine, CreateServer.swift). After the join the app shows the task list and the
/// server's tour (OnboardingView.swift, P1 to P7). Phone only: "Try the demo" under S1 and the QR scan on J1
/// (`PHONE_WHY` in web/setupflow.ts).
@MainActor
struct SetupWizardView: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var engine = PhoneSetupEngine.shared
    @State private var flow = SetupFlow.begin(SetupFlow.phone)
    @State private var started = false
    @State private var scanning = false

    // S1: "I already have a server" open.
    @State private var ownOpen = false
    // S2 and S6: the marked answer (kept in the flow's answers once the person goes on).
    @State private var host = ""
    @State private var other = ""
    // S3: the key field, sent once to the engine and emptied; never kept anywhere else.
    @State private var key = ""
    @State private var sentKey = false
    // S4: Rent was pressed; on to the progress once the engine says it creates.
    @State private var renting = false
    // S7, S8, S9: on to the progress once, by themselves.
    @State private var autoOn = false
    @State private var showText = false
    @State private var copied = ""
    @State private var flash: String?
    // S5 and J1: the join.
    @State private var askJoin = false
    @State private var joining = false
    @State private var joinError: String?
    @State private var invite = ""

    private let ctx = SetupFlow.phone
    private static let tz = TimeZone.current.identifier

    private struct Host {
        var id: String
        var name: String
        var note: String
    }

    /// S2: the hosting companies Taskdesk rents a server at, with one line each (web/ServerWizard.tsx HOSTS).
    private static let hosts: [Host] = [
        Host(id: "hetzner", name: "Hetzner", note: "Lowest price in Europe. Data centers in Germany and Finland, the US and Singapore."), // i18n-ignore: names; the notes go through tr
        Host(id: "digitalocean", name: "DigitalOcean", note: "Simple key setup. Data centers in North America, Europe, Asia and Australia."), // i18n-ignore
        Host(id: "vultr", name: "Vultr", note: "Data centers worldwide."), // i18n-ignore
        Host(id: "linode", name: "Akamai (Linode)", note: "Data centers worldwide."), // i18n-ignore
    ]

    /// S2: the recommended company first, the others after it in their order.
    private static var hostsShown: [Host] {
        let rec = SetupFlow.recommendedHost(tz)
        return hosts.filter { $0.id == rec } + hosts.filter { $0.id != rec }
    }

    /// S3: where the API key is made, per hosting company (the company's own menu words).
    private static let keySteps: [String: [String]] = [
        "hetzner": ["Open a project (or create one), then go to Security › API tokens.", "Click “Generate API token”, pick “Read & Write”, and copy it."], // i18n-ignore: keys of tr
        "digitalocean": ["Go to API › Tokens and click “Generate New Token”.", "Give it full access and copy it."], // i18n-ignore
        "vultr": ["Go to Account › API and click “Enable API”.", "Under Access Control, allow “Any IPv4” (your phone’s IP address changes with its network), then copy the key."], // i18n-ignore
        "linode": ["Go to your profile › API Tokens and click “Create a Personal Access Token”.", "Set “Linodes” to Read/Write, then copy the token."], // i18n-ignore
        "hostinger": ["Go to your profile › API and click “New token”.", "Copy the token."], // i18n-ignore
    ]

    /// S4: the three sizes in plain words (web/ServerWizard.tsx TIER).
    private static let tiers: [String: (name: String, spec: String, about: String)] = [
        "small": ("Small", "2 CPUs, 4 GB", "Fine to try it out."), // i18n-ignore: keys of tr
        "rec": ("Recommended", "4 CPUs, 8 GB", "Fits one person with several agents at once."), // i18n-ignore
        "team": ("Team", "8 CPUs, 16 GB", "For a team."), // i18n-ignore
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SetupPhaseBar(flow: flow, ctx: ctx)
                    screen
                    if let f = engine.failure { Text(f).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
                    if let flash { Text(flash).font(.footnote).foregroundStyle(Palette.inkMuted) }
                }
                .padding(20)
            }
            .id(flow.atId)
            .background(Palette.bg)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if SetupFlow.canBack(flow) {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { goBack() } label: { Label(tr("Back"), systemImage: "chevron.left") }
                            .disabled(renting || joining)
                    }
                }
            }
            .navigationDestination(isPresented: $scanning) { PairView() }
        }
        .onAppear(perform: start)
        .onChange(of: engine.model) { _, m in modelChanged(m) }
        .onChange(of: engine.watch?.phase) { _, _ in reported() }
        // The new server's join code: joined only on the person's yes, named with its address.
        .alert(tr("Connect to your new server?"), isPresented: $askJoin, presenting: engine.join) { offer in
            Button(tr("Connect")) { connect(offer) }
            Button(tr("Not now"), role: .cancel) {}
        } message: { offer in
            Text(tr("Taskdesk at {control} ({ip}). Connect only to your own server.", ["control": offer.control, "ip": offer.ip]))
        }
        .alert(tr("Cannot connect"), isPresented: Binding(get: { joinError != nil && flow.at == .progress }, set: { if !$0 { joinError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(joinError ?? "") }
    }

    // MARK: The flow

    /// A setup that already runs (the app was closed meanwhile) opens at its progress.
    private func start() {
        guard !started else { return }
        started = true
        if engine.hasSetup || engine.model?.creating == true { flow = SetupFlow.begin(ctx, at: ScreenId.progress.rawValue) }
    }

    private func go(_ patch: SetupFlow.Answers = SetupFlow.Answers()) {
        let r = SetupFlow.forward(flow, ctx, patch)
        autoOn = false
        showText = false
        copied = ""
        flash = nil
        withAnimation(.snappy) { flow = r.flow }
    }

    private func jump(_ to: ScreenId, commit: Bool = false) {
        autoOn = false
        withAnimation(.snappy) { flow = SetupFlow.jump(flow, to: to, commit: commit) }
    }

    /// Back: leaving S3 for the list drops the key and the rent flow; leaving S4 goes back to the key step.
    private func goBack() {
        if flow.at == .hostKey {
            key = ""
            sentKey = false
            engine.act("cancel")
        }
        if flow.at == .hostPlan { engine.act("back") }
        autoOn = false
        flash = nil
        withAnimation(.snappy) { flow = SetupFlow.back(flow) }
    }

    private func modelChanged(_ m: CreateModel?) {
        guard let m else { return }
        // S3: once the engine read the account with the key (its plan step), on to S4.
        if flow.at == .hostKey, sentKey, m.step == "plan", m.busy.isEmpty {
            sentKey = false
            go(SetupFlow.Answers(byHand: false))
            return
        }
        if sentKey, !m.error.isEmpty { sentKey = false }
        // S4: the Create started (it says `creating` at once): on to the progress, no way back into renting.
        if flow.at == .hostPlan, renting, m.creating || m.step == "creating" || m.step == "done" {
            renting = false
            go()
            return
        }
        if renting, !m.error.isEmpty, m.step == "plan" { renting = false }
    }

    /// S7, S8, S9: once the new server reports its first step, the install has started: on to its progress.
    private func reported() {
        guard let at = flow.at, at == .manual || at == .command || at == .agent, !autoOn,
              let phase = engine.watch?.phase, phase != "waiting" else { return }
        autoOn = true
        go(at == .manual ? SetupFlow.Answers(useKey: false) : SetupFlow.Answers())
    }

    /// The hosting company of the screen shown and its name.
    private var who: String { SetupFlow.company(flow) ?? "" }
    private var companyName: String {
        if let h = Self.hosts.first(where: { $0.id == who }) { return h.name }
        if who == "other" { return tr("your hosting company") }
        if let p = engine.texts?.providers.first(where: { $0.id == who }) { return p.name }
        return engine.model?.providerName ?? ""
    }

    // MARK: Screens

    @ViewBuilder private var screen: some View {
        switch flow.at {
        case .whereTo?: whereScreen
        case .host?: hostScreen
        case .hostKey?: keyScreen
        case .hostPlan?: planScreen
        case .hostOther?: otherScreen
        case .manual?: manualScreen
        case .command?: commandScreen
        case .agent?: agentScreen
        case .progress?: progressScreen
        case .invite?: inviteScreen
        default: VStack(alignment: .leading, spacing: 10) { SkeletonRows(count: 3) }
        }
    }

    /// S1: one clear recommendation; a server the person already has sits behind "I already have a server".
    private var whereScreen: some View {
        VStack(alignment: .leading, spacing: 16) {
            heading(tr("Your agents need a computer that never sleeps"),
                    tr("Taskdesk rents a small server for you at a hosting company. It costs about $10 to $50 a month, depending on the company and size, and you pay them directly. Your agents keep working while your phone and computer are off."))
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "server.rack").foregroundStyle(Palette.ink)
                    Text(tr("Set up a server for me")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                    Badge(tr("Recommended"), tone: .outline, size: .sm)
                }
                numbered([tr("You pick a hosting company."), tr("You copy a key from your account there and paste it here."), tr("Taskdesk creates the server and sets it up. You only watch.")])
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
            SetupPrimaryButton(title: tr("Set up a server for me")) { go(SetupFlow.Answers(where: "rent")) }
            DisclosureGroup(isExpanded: $ownOpen) {
                VStack(spacing: 10) {
                    SetupChoiceRow(selected: false, title: tr("Taskdesk is not on it yet"), subtitle: tr("A server you rent with Ubuntu on it (a VPS). You run one command on it, Taskdesk does the rest.")) {
                        go(SetupFlow.Answers(where: "own"))
                    }
                    SetupChoiceRow(selected: false, title: tr("Taskdesk is already on it"), subtitle: tr("You set it up before and have an invite link from it.")) {
                        go(SetupFlow.Answers(where: "invite"))
                    }
                }
                .padding(.top, 10)
            } label: {
                Text(tr("I already have a server")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
            }
            .tint(Palette.ink)
            // Phone only (PHONE_WHY "where:demo"): a look at the app without a server.
            Button(tr("Try the demo")) { store.startDemo() }
                .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity)
                .padding(.top, 8)
        }
    }

    /// S2: the hosting companies Taskdesk rents at, or another one.
    private var hostScreen: some View {
        let rec = SetupFlow.recommendedHost(Self.tz)
        let ids = Self.hostsShown.map(\.id) + ["other"]
        let pick = ids.contains(host) ? host : (ids.contains(flow.answers.host ?? "") ? flow.answers.host! : rec)
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.host).title), tr("You rent the server there and pay them directly. Taskdesk does the setup."))
            ForEach(Self.hostsShown, id: \.id) { h in
                SetupChoiceRow(selected: pick == h.id, title: h.name,
                               subtitle: h.id == "hetzner" && !SetupFlow.inEurope(Self.tz) ? tr("Lowest price in Europe, but much more expensive outside Europe.") : tr(h.note),
                               badge: h.id == rec ? tr("Recommended") : "") { host = h.id }
            }
            SetupChoiceRow(selected: pick == "other", title: tr("Another hosting company"), subtitle: tr("AWS, Hostinger, OVHcloud and more, or let a coding agent do it.")) { host = "other" }
            SetupPrimaryButton(title: tr(SetupFlow.screen(.host).primary)) {
                if pick != "other" {
                    key = ""
                    sentKey = false
                    engine.open(provider: pick)
                }
                go(SetupFlow.Answers(host: pick))
            }
        }
    }

    /// S3: the company's API key (sent once to the engine, which checks it), or by hand instead.
    private var keyScreen: some View {
        let m = engine.model
        let fromSteps = flow.history.last == .manual
        let busy = sentKey || !(m?.busy.isEmpty ?? true)
        let name = companyName
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.hostKey).title, ["company": name]),
                    tr("Taskdesk rents the server in your {company} account. For that it needs an API key: a password that only lets Taskdesk manage servers there.", ["company": name]))
            VStack(alignment: .leading, spacing: 10) {
                stepLine(1, tr("Open {company} and sign in, or create a free account.", ["company": name]))
                if let s = m?.tokenUrl, let u = URL(string: s), PhoneSetupRules.allowed(u) {
                    Button(tr("Open {company}", ["company": name])) { UIApplication.shared.open(u) }
                        .font(.footnote.weight(.semibold)).padding(.leading, 28)
                }
                let steps = Self.keySteps[who] ?? ["Make an API key with permission to create servers, and copy it."] // i18n-ignore: a key of tr
                ForEach(Array(steps.enumerated()), id: \.offset) { i, s in stepLine(i + 2, tr(s)) }
                stepLine(steps.count + 2, tr("Paste it here:"))
            }
            Text(tr("API key")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            HStack(spacing: 8) {
                SecureField(m?.tokenMasked ?? "", text: $key)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textContentType(.password)
                    .submitLabel(.continue).onSubmit(sendKey)
                    .disabled(busy)
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                Button { if let s = UIPasteboard.general.string { key = s.trimmingCharacters(in: .whitespacesAndNewlines) } } label: {
                    Image(systemName: "doc.on.clipboard")
                }
                .accessibilityLabel(tr("Paste"))
                .disabled(busy)
            }
            if let m, !m.error.isEmpty { Text(m.errorShown).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
            if let m, !m.busy.isEmpty { Text(m.busyShown).font(.footnote).foregroundStyle(Palette.inkMuted) }
            Text(tr("The key stays in this app’s memory and is deleted once your server runs.")).font(.caption).foregroundStyle(Palette.inkFaint)
            SetupPrimaryButton(title: busy ? tr("Checking the key…") : tr(SetupFlow.screen(.hostKey).primary),
                               disabled: key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, busy: busy) { sendKey() }
            if !fromSteps && who != "hostinger" {
                Button(tr("Create the server by hand instead")) { go(SetupFlow.Answers(byHand: true)) }
                    .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    /// The key goes to the engine once and leaves the field at once.
    private func sendKey() {
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !k.isEmpty, !sentKey else { return }
        key = ""
        sentKey = true
        engine.act("token", token: k)
    }

    /// S4: location and size (or the VPS bought at Hostinger), and the monthly price. Renting cannot be undone.
    private var planScreen: some View {
        let m = engine.model
        let setupKind = m?.kind == "setup"
        let price = m?.price ?? ""
        let name = companyName
        let label = setupKind ? tr("Set up this VPS") : price.isEmpty ? tr("Rent server") : tr(SetupFlow.screen(.hostPlan).primary, ["price": price])
        let ready = m?.step == "plan" && (setupKind ? !(m?.vpsId.isEmpty ?? true) : !(m?.tier.isEmpty ?? true) || !price.isEmpty)
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.hostPlan).title),
                    setupKind ? tr("Taskdesk sets up one VPS you bought at {company}. Only a VPS that is not set up yet shows here.", ["company": name]) : tr("The recommended size fits one person with several agents at once."))
            if let m, m.step == "plan" {
                if setupKind {
                    if m.vps.isEmpty {
                        Text(tr("No VPS waits for its setup at {company}.", ["company": name])).font(.footnote).foregroundStyle(Palette.inkMuted)
                    }
                    ForEach(m.vps) { v in
                        SetupChoiceRow(selected: m.vpsId == v.id, title: v.hostname.isEmpty ? v.plan : v.hostname,
                                       subtitle: [v.plan, v.specShown, v.ip].filter { !$0.isEmpty }.joined(separator: " · ")) { engine.act("vps", ["id": v.id]) }
                    }
                    HStack(spacing: 8) {
                        CapsuleButton(tr("Look again")) { engine.act("reload") }
                        if let u = URL(string: m.buyUrl), PhoneSetupRules.allowed(u) {
                            CapsuleButton(tr("Buy a VPS at {company}", ["company": name])) { UIApplication.shared.open(u) }
                        }
                    }
                } else {
                    if !m.regions.isEmpty {
                        Text(tr("Location")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        Picker(tr("Location"), selection: Binding(get: { m.region }, set: { engine.act("region", ["id": $0]) })) {
                            ForEach(m.regions) { r in Text(r.label).tag(r.id) }
                        }
                        .pickerStyle(.menu)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                    }
                    Text(tr("Size")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    ForEach(m.tiers) { t in
                        SetupChoiceRow(selected: m.tier == t.id, title: tierTitle(t), subtitle: tierAbout(t)) {
                            if t.available { engine.act("tier", ["id": t.id]) }
                        }
                        .opacity(t.available ? 1 : 0.5)
                    }
                }
                pendingBlock(m)
                if !m.error.isEmpty { Text(m.errorShown).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
                if !m.busy.isEmpty { Text(m.busyShown).font(.footnote).foregroundStyle(Palette.inkMuted) }
                if !setupKind && !price.isEmpty {
                    Text(tr("{company} bills you {price} a month until you delete the server.", ["company": name, "price": price])).font(.caption).foregroundStyle(Palette.inkFaint)
                }
            } else {
                ShimmerText((m?.busyShown).flatMap { $0.isEmpty ? nil : $0 } ?? tr("Loading…"), font: .footnote)
            }
            SetupPrimaryButton(title: label, disabled: !ready || !(m?.busy.isEmpty ?? true), busy: renting) {
                guard let m = engine.model, m.step == "plan", m.busy.isEmpty else { return }
                renting = true
                engine.act("create")
            }
        }
    }

    /// S4: a size's name in plain words ("Recommended · 4 CPUs, 8 GB"), else the engine's label.
    private func tierTitle(_ t: CreateModel.Tier) -> String {
        guard let w = Self.tiers[t.id] else { return t.label }
        return tr(w.name) + " · " + tr(w.spec)
    }

    /// S4: a size's price and what it fits, or why it cannot be picked here.
    private func tierAbout(_ t: CreateModel.Tier) -> String {
        guard t.available else { return tr("Not offered in this location. Pick another location.") }
        var parts: [String] = []
        if !t.price.isEmpty { parts.append(tr("{price} a month.", ["price": t.price])) }
        if let w = Self.tiers[t.id] { parts.append(tr(w.about)) } else if !t.note.isEmpty { parts.append(tr(t.note)) }
        return parts.joined(separator: " ")
    }

    @ViewBuilder private func pendingBlock(_ m: CreateModel) -> some View {
        if let p = m.pending {
            VStack(alignment: .leading, spacing: 10) {
                Notice(tone: .warn) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("A server creation at {company} did not finish", ["company": p.providerName])).fontWeight(.semibold)
                        Text(tr("It may have made a server. Taskdesk looks for that server before it makes a new one."))
                    }
                }
                FlowLayout(spacing: 8) {
                    if let u = URL(string: p.consoleUrl), PhoneSetupRules.allowed(u) {
                        CapsuleButton(tr("Open {company}", ["company": p.providerName])) { UIApplication.shared.open(u) }
                    }
                    if m.confirmForget {
                        CapsuleButton(tr("Yes, forget it"), danger: true) { engine.act("forget", ["sure": "1"]) }
                        CapsuleButton(tr("Keep it")) { engine.act("unforget") }
                    } else {
                        CapsuleButton(tr("Forget it")) { engine.act("forget") }
                    }
                }
            }
        }
    }

    /// The companies with steps (S6, S7): the ones Taskdesk rents at are on S2 already.
    private var others: [SetupTexts.Provider] {
        (engine.texts?.providers ?? []).filter { !SetupFlow.rent.contains($0.id) }
    }

    /// S6: another hosting company (its steps), or a coding agent.
    private var otherScreen: some View {
        let list = others
        let ids = list.map(\.id) + ["agent"]
        let pick = ids.contains(other) ? other : (ids.contains(flow.answers.other ?? "") ? flow.answers.other! : (ids.first ?? "agent"))
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.hostOther).title), tr("You create the server there yourself, with a short setup text from Taskdesk. Or a coding agent does it for you."))
            if list.isEmpty { SkeletonRows(count: 3) }
            ForEach(list) { p in
                SetupChoiceRow(selected: pick == p.id, title: p.id == "other" ? tr("Any other hosting company") : p.name,
                               subtitle: p.id == "other" ? tr("Any server with Ubuntu 24.04.") : tr(p.place)) { other = p.id }
            }
            SetupChoiceRow(selected: pick == "agent", title: tr("Let my coding agent do it"), subtitle: tr("Claude Code, Codex or another coding agent creates the server for you.")) { other = "agent" }
            SetupPrimaryButton(title: tr(SetupFlow.screen(.hostOther).primary), disabled: list.isEmpty && pick != "agent") {
                go(SetupFlow.Answers(other: pick))
            }
        }
        .onAppear { engine.startSetup() }
    }

    /// S7: the steps at that company with its setup text; at Hostinger also its API key way.
    private var manualScreen: some View {
        let name = companyName
        let p = engine.texts?.providers.first { $0.id == who }
        let viaKey = SetupFlow.keySetup.contains(who) && flow.history.last != .hostKey
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.manual).title, ["company": name]),
                    p?.kind == "line" ? tr("You create the server in your {company} account, then paste a short setup text into its console. It installs Taskdesk on its own.", ["company": name])
                        : tr("You create the server in your {company} account. A short setup text makes it install Taskdesk on its own.", ["company": name]))
            if let p {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(p.steps.enumerated()), id: \.offset) { i, s in stepLine(i + 1, tr(s)) }
                }
                HStack(spacing: 10) {
                    Button { copy(p.userData, "text") } label: {
                        Label(copied == "text" ? tr("Copied") : tr("Copy setup text"), systemImage: copied == "text" ? "checkmark" : "doc.on.doc")
                    }
                    if let u = URL(string: p.url), PhoneSetupRules.allowed(u) {
                        Button {
                            UIPasteboard.general.string = p.userData
                            UIApplication.shared.open(u)
                            flash = tr("The setup text is on your clipboard, and {name} opened in your browser.", ["name": p.name])
                        } label: { Label(tr("Open {company}", ["company": name]), systemImage: "arrow.up.right") }
                    }
                }
                .font(.subheadline.weight(.semibold))
                DisclosureGroup(tr("Show the setup text"), isExpanded: $showText) {
                    Text(p.userData).font(.system(.caption, design: .monospaced)).foregroundStyle(Palette.ink)
                        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                }
                .font(.footnote.weight(.semibold)).tint(Palette.ink)
                Text(tr("This screen moves on by itself once your server starts the install.")).font(.caption).foregroundStyle(Palette.inkFaint)
                if viaKey {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("Bought a VPS there already?")).font(.footnote).foregroundStyle(Palette.inkMuted)
                        Button(tr("Let Taskdesk set it up with an API key")) {
                            key = ""
                            sentKey = false
                            engine.open(provider: who)
                            go(SetupFlow.Answers(useKey: true))
                        }
                        .font(.footnote.weight(.semibold))
                    }
                }
            } else {
                SkeletonRows(count: 3)
            }
            SetupPrimaryButton(title: tr(SetupFlow.screen(.manual).primary), disabled: p == nil) { go(SetupFlow.Answers(useKey: false)) }
        }
        .onAppear {
            engine.startSetup()
            reported()
        }
    }

    /// S8: the one command for a server the person has.
    private var commandScreen: some View {
        let line = engine.texts?.line ?? ""
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.command).title), tr("Sign in to your server (SSH, or the browser console of your hosting company) and run this as root. It installs Taskdesk; you watch the progress here."))
            if line.isEmpty {
                Skeleton(height: 56, radius: 10)
            } else {
                paste(tr("The command"), line, copyLabel: copied == "line" ? tr("Copied") : tr("Copy command")) { copy(line, "line") }
            }
            Text(tr("Your server needs Ubuntu 24.04, 4 CPUs and 8 GB memory, and should be used only for Taskdesk. The command works once, for this setup.")).font(.caption).foregroundStyle(Palette.inkFaint)
            Text(tr("This screen moves on by itself once your server starts the install.")).font(.caption).foregroundStyle(Palette.inkFaint)
            SetupPrimaryButton(title: tr(SetupFlow.screen(.command).primary), disabled: line.isEmpty) { go() }
        }
        .onAppear {
            engine.startSetup()
            reported()
        }
    }

    /// S9: the prompt for a coding agent.
    private var agentScreen: some View {
        let prompt = engine.texts?.prompt ?? ""
        return VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.agent).title), tr("Paste this into Claude Code, Codex or another coding agent. It creates a server or uses one you have, and installs Taskdesk on it."))
            if prompt.isEmpty {
                Skeleton(height: 120, radius: 10)
            } else {
                paste(tr("The prompt"), prompt, copyLabel: copied == "prompt" ? tr("Copied") : tr("Copy")) { copy(prompt, "prompt") }
            }
            Text(tr("This screen moves on by itself once your server starts the install.")).font(.caption).foregroundStyle(Palette.inkFaint)
            SetupPrimaryButton(title: tr(SetupFlow.screen(.agent).primary), disabled: prompt.isEmpty) { go() }
        }
        .onAppear {
            engine.startSetup()
            reported()
        }
    }

    /// S5: the install, live, until its join code; Connect to my server asks once.
    private var progressScreen: some View {
        let m = engine.model
        let w = engine.watch
        let creatingNow = m.map { $0.creating || $0.step == "creating" } ?? false
        let createFailed = w == nil && (m.map { !$0.creating && ($0.step == "failed" || ($0.step == "plan" && !$0.error.isEmpty)) } ?? false)
        let failed = w?.phase == "failed" || createFailed || engine.ended != nil
        let canConnect = engine.join != nil && !joining
        let title = failed ? tr("Something stopped the setup") : canConnect ? tr("Your server is ready") : tr(SetupFlow.screen(.progress).title)
        return VStack(alignment: .leading, spacing: 14) {
            heading(title, nil)
            if let end = engine.ended {
                Text(tr(end.title.isEmpty ? "The setup ended" : end.title)).font(.headline).foregroundStyle(Palette.ink)
                if !end.body.isEmpty { Text(tr(end.body)).font(.callout).foregroundStyle(Palette.inkMuted).textSelection(.enabled) }
            } else if let w {
                WatchView(watch: w, copied: Binding(get: { copied == "help" }, set: { copied = $0 ? "help" : "" }))
            } else if let m, creatingNow || m.step == "done" {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr("Renting the server at {company}", ["company": m.providerName])).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).shimmer()
                        if !m.busy.isEmpty { Text(m.busyShown).font(.footnote).foregroundStyle(Palette.inkMuted) }
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
            } else if let m, createFailed {
                Text(m.errorShown).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled)
                if m.step == "plan" {
                    Button(tr("Try again")) { jump(.hostPlan, commit: true) }.font(.subheadline.weight(.semibold))
                }
            } else {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr("Waiting for your server")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).shimmer()
                        Text(tr("It reports here a minute or two after it started.")).font(.footnote).foregroundStyle(Palette.inkMuted)
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
            }
            SetupPrimaryButton(title: joining ? tr("Connecting…") : tr(SetupFlow.screen(.progress).primary), disabled: !canConnect, busy: joining) {
                askJoin = true
            }
            // Start over: when it stopped, and where no Back leads out (a setup that was running when the app opened).
            if failed || !SetupFlow.canBack(flow) {
                Button(tr("Start over")) { startOver() }
                    .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    .frame(maxWidth: .infinity)
                    .disabled(joining || creatingNow)
            }
        }
    }

    /// Forgets this setup on the phone (a rented server keeps running at the hosting company) and starts at S1.
    private func startOver() {
        engine.forget(joined: false)
        engine.clearEnded()
        engine.act("cancel")
        engine.join = nil
        jump(.whereTo, commit: true)
    }

    /// J1: the invite link, pasted or scanned (phone only: PHONE_WHY "invite:scan").
    private var inviteScreen: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr(SetupFlow.screen(.invite).title), tr("Paste the invite link from your server."))
            Text(tr("Invite link")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            HStack(spacing: 8) {
                TextField("taskdesk://join?…", text: $invite) // i18n-ignore: an address
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .keyboardType(.URL)
                    .submitLabel(.go).onSubmit(joinInvite)
                    .disabled(joining)
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                Button(tr("Paste")) {
                    if let s = UIPasteboard.general.string { invite = s.trimmingCharacters(in: .whitespacesAndNewlines) }
                    joinError = nil
                }
                .font(.subheadline.weight(.semibold))
                .disabled(joining)
            }
            Button { scanning = true } label: { Label(tr("Scan the QR code"), systemImage: "qrcode.viewfinder") }
                .font(.subheadline.weight(.semibold))
                .disabled(joining)
            if let joinError { Text(joinError).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
            Text(tr("Where to find it: on a computer that already uses this server, open Settings › Environments › Taskdesk network › Add a computer. Or ask the person who set it up. On the server itself, {cmd} makes a new one.", ["cmd": "sudo taskdesk-join"]))
                .font(.caption).foregroundStyle(Palette.inkFaint)
            SetupPrimaryButton(title: joining ? tr("Connecting…") : tr(SetupFlow.screen(.invite).primary),
                               disabled: invite.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, busy: joining) { joinInvite() }
        }
    }

    // MARK: Joining

    private func joinInvite() {
        guard !joining else { return }
        guard let url = URL(string: invite.trimmingCharacters(in: .whitespacesAndNewlines)), let p = Pairing.from(url: url) else {
            joinError = tr("Not a Taskdesk connection code")
            return
        }
        joinError = nil
        joining = true
        Task {
            // A phone code pairs at once, a server's invite link joins its network first (Store.join).
            do { try await store.join(p) } catch { joinError = error.localizedDescription }
            joining = false
        }
    }

    private func connect(_ offer: PhoneSetupEngine.JoinOffer) {
        guard let url = URL(string: offer.code), let p = Pairing.from(url: url) else {
            engine.join = nil
            joinError = tr("Not a Taskdesk connection code")
            return
        }
        joining = true
        Task {
            do {
                try await store.join(p)
                engine.join = nil
                engine.forget(joined: true)
            } catch {
                joinError = error.localizedDescription
            }
            joining = false
        }
    }

    // MARK: Parts

    private func heading(_ title: String, _ lede: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title2.weight(.bold)).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
            if let lede { Text(lede).font(.callout).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func stepLine(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(n)").font(.caption.weight(.bold)).foregroundStyle(Palette.inkMuted)
                .frame(width: 20, height: 20).overlay(Circle().strokeBorder(Palette.line))
            Text(text).font(.subheadline).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func numbered(_ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(lines.enumerated()), id: \.offset) { i, s in stepLine(i + 1, s) }
        }
    }

    /// A command or prompt to copy, with its head and Copy button.
    private func paste(_ head: String, _ text: String, copyLabel: String, copy: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(head).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                Spacer()
                Button(action: copy) { Label(copyLabel, systemImage: "doc.on.doc") }.font(.footnote.weight(.semibold))
            }
            Text(text).font(.system(.caption, design: .monospaced)).foregroundStyle(Palette.ink)
                .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14).raisedCard()
    }

    private func copy(_ text: String, _ which: String) {
        UIPasteboard.general.string = text
        copied = which
    }
}

/// The setup of the new server, live (setupclaim.cjs `viewOf`): its steps, a firewall fix, and a text for an agent
/// when it stopped.
struct WatchView: View {
    let watch: WatchState
    @Binding var copied: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !watch.steps.isEmpty {
                ProgressView(value: Double(watch.doneSteps), total: Double(max(watch.steps.count, 1))).tint(Palette.ink)
            }
            Text(tr(watch.title)).font(.title3.weight(.semibold)).foregroundStyle(Palette.ink)
            if !watch.body.isEmpty { Text(tr(watch.body)).font(.callout).foregroundStyle(Palette.inkMuted).textSelection(.enabled) }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(watch.steps) { s in
                    HStack(alignment: .top, spacing: 10) {
                        icon(s.status).frame(width: 20, height: 20)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr(s.label)).font(.subheadline).foregroundStyle(s.status == "pending" ? Palette.inkMuted : Palette.ink)
                            if !s.text.isEmpty { Text(s.text).font(.caption).foregroundStyle(s.status == "failed" ? Palette.danger : Palette.inkMuted) }
                        }
                    }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
            if let fix = watch.fix {
                Notice(tone: .warn) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("Open these ports in {name}'s firewall: {ports}", ["name": fix.name, "ports": fix.ports])).fontWeight(.semibold)
                        Text(tr(fix.text)).font(.caption)
                    }
                }
            }
            if !watch.error.isEmpty { Text(watch.error).font(.footnote).foregroundStyle(Palette.danger) }
            if watch.needsHelp {
                Button {
                    UIPasteboard.general.string = PhoneSetupRules.agentText(watch)
                    copied = true
                } label: {
                    Label(copied ? tr("Copied") : tr("Copy for my agent"), systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(.subheadline.weight(.semibold))
                }
            }
            Text(tr("This takes about 10 minutes. You can close the app: it goes on when you open it again."))
                .font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    @ViewBuilder private func icon(_ status: String) -> some View {
        switch status {
        case "done": StatusMark(.done, size: .inline)
        case "running": ShimmerMark()
        case "failed": StatusMark(.failed, size: .inline)
        default: StatusMark(.todo, size: .inline)
        }
    }
}
