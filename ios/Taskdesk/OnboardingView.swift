import SwiftUI

// The setup wizard after the join (docs/phone-setup.md "After the join (P1…P7)"): the desktop app's screens P1, P2, P3
// and P7 (web/Onboarding.tsx, web/TourModel.tsx), driven by SetupFlow.swift on the server (`onServer`), over the server's
// own tour (`GET`/`POST /api/onboarding`, server/onboarding.ts) with the steps hello, use, model, github, intro.
// Finishing starts the setup session, whose chat has the checklist (OnboardingChecklist.swift).

/// `GET /api/onboarding`: the steps and the one to show.
struct TourState: Decodable, Equatable {
    struct Step: Decodable, Equatable { var id: String; var state: String }
    var steps: [Step]
    var current: String?
    var finished: Bool
    /// After `finish` with `then: "agent"`: the setup session's task.
    var task: String?
    /// After `finish`: why no setup session started.
    var note: String?
}

/// `GET /api/github/login/<id>` (server/ghdevice.ts): the sign-in's one-time code and GitHub's device page.
struct GithubDeviceLogin: Decodable, Equatable {
    var code: String?
    var url: String
    var done: Bool
    var ok: Bool
}

/// `GET /api/github/app`: where the person picks the repositories the agents may use.
struct GithubAppInfo: Decodable {
    var installUrl: String?
    var signedIn: Bool?
}

extension API {
    func onboarding() async throws -> TourState {
        try JSONDecoder().decode(TourState.self, from: await send("/api/onboarding"))
    }

    func onboarding(_ body: [String: Any]) async throws -> TourState {
        try JSONDecoder().decode(TourState.self, from: await send("/api/onboarding", method: "POST", body: body, timeout: 60))
    }

    /// Starts the GitHub sign-in by device code (never stars the repository from here); the terminal's id.
    func githubLogin() async throws -> String {
        let o = try JSONSerialization.jsonObject(with: await send("/api/github/login", method: "POST", body: ["star": false])) as? [String: Any]
        guard let id = o?["terminalId"] as? String, !id.isEmpty else { throw APIError.http(500, tr("GitHub did not start the sign-in.")) }
        return id
    }

    func githubLoginState(_ id: String) async throws -> GithubDeviceLogin {
        let safe = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try JSONDecoder().decode(GithubDeviceLogin.self, from: await send("/api/github/login/\(safe)"))
    }

    func githubApp() async throws -> GithubAppInfo {
        try JSONDecoder().decode(GithubAppInfo.self, from: await send("/api/github/app"))
    }
}

/// Shows the tour once per start of the app, over the task list, when the server says it is not finished (a paired
/// server, not the demo).
struct OnboardingGate: ViewModifier {
    let store: Store
    @State private var show = false
    /// The servers whose tour was looked at since the app started.
    @MainActor private static var checked: Set<String> = []

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $show) { OnboardingView { show = false }.environmentObject(store) }
            .task { await check() }
    }

    @MainActor private func check() async {
        guard let p = store.pairing, !p.isDemo, let api = store.api else { return }
        let key = p.mesh?.control ?? "\(p.host):\(p.port)"
        guard !Self.checked.contains(key), let tour = try? await api.onboarding() else { return }
        Self.checked.insert(key)
        if !tour.finished, tour.current != nil { show = true }
    }
}

@MainActor
struct OnboardingView: View {
    @EnvironmentObject var store: Store
    /// Opened again by the person (Settings › App › Welcome tour): a finished tour starts over at its first screen
    /// instead of closing at once, with the name and the developer view as they are now.
    var replay = false
    let close: () -> Void
    /// The server's tour steps this app draws (P1 answers hello and use).
    static let screens = ["hello", "use", "model", "github", "intro"]
    /// The phone on its server: the server phase is done, nothing of a computer.
    static let ctx = SetupFlow.phoneOnServer

    /// P2's four ways (web/TourModel.tsx CHOICES). ChatGPT and Google Gemini sign in with a terminal on the server, which
    /// the phone has not (PHONE_WHY "model:signin"): the phone says where to do it and goes on once a model is connected.
    private struct ModelChoice: Identifiable {
        var id: String
        var label: String
        var note: String
        var go: String
    }

    /// In the app's language (made on each use; the names stay as they are).
    private static var choices: [ModelChoice] {
        [
            ModelChoice(id: "claude", label: "Claude", note: tr("Pro or Max plan."), go: tr("Sign in with Claude")),
            ModelChoice(id: "codex", label: "ChatGPT", note: tr("Plus or Pro plan."), go: tr("Sign in with ChatGPT")), // i18n-ignore: a name
            ModelChoice(id: "antigravity", label: "Google Gemini", note: tr("A Google account."), go: tr("Sign in with Google")), // i18n-ignore: a name
            ModelChoice(id: "openrouter", label: "OpenRouter", note: tr("Pay per use, or free with Ollama or LM Studio."), go: tr("Continue")),
        ]
    }

    @State private var flow = SetupFlow.begin(SetupFlow.phoneOnServer)
    @State private var tour: TourState?
    @State private var busy = false
    @State private var error: String?
    // P1
    @State private var name = ""
    @State private var everyday = false
    @State private var dev = false
    // P2
    @State private var pick = "claude"
    @State private var opened: String?
    @State private var showKeys = false
    @State private var modelReady = false
    @State private var sawNotReady = false
    @State private var readyPoll: Task<Void, Never>?
    // P3
    @State private var gh: GithubDeviceLogin?
    @State private var ghPoll: Task<Void, Never>?
    @State private var ghSignedIn = false
    @State private var installUrl: String?
    @State private var copied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SetupPhaseBar(flow: flow, ctx: Self.ctx)
                    if tour == nil {
                        if error == nil { VStack(alignment: .leading, spacing: 12) { SkeletonRows(count: 3) }.padding(.top, 24) }
                    } else {
                        screen
                    }
                    if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
                }
                .padding(20)
            }
            .id(flow.atId)
            .background(Palette.bg)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if SetupFlow.canBack(flow) {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { goBack() } label: { Label(tr("Back"), systemImage: "chevron.left") }.disabled(busy)
                    }
                }
                if replay {
                    ToolbarItem(placement: .topBarTrailing) { Button(tr("Close")) { close() } }
                }
            }
        }
        .task { await begin() }
        .onChange(of: flow.at) { _, at in arrived(at) }
        .onDisappear {
            ghPoll?.cancel()
            readyPoll?.cancel()
        }
        .sheet(isPresented: $showKeys, onDismiss: { Task { await checkReady() } }) {
            AddAccountsView(onChange: { Task { await checkReady() } }).environmentObject(store)
        }
    }

    // MARK: Screens

    @ViewBuilder private var screen: some View {
        switch flow.at {
        case .hello?: hello
        case .model?: model
        case .github?: github
        case .intro?: intro
        default: VStack(alignment: .leading, spacing: 12) { SkeletonRows(count: 3) }
        }
    }

    /// P1: the first name and what Taskdesk is for (neither ticked at first).
    private var hello: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("What should your agents call you?"), nil)
            Text(tr("First name")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            TextField(tr("First name"), text: $name)
                .textContentType(.givenName).submitLabel(.continue)
                .padding(12).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.line))
            Text(tr("What will you use Taskdesk for? Pick one or both.")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
            SetupChoiceRow(selected: everyday, title: tr("Everyday work"), subtitle: tr("Email, documents, research, websites."), multi: true) { everyday.toggle() }
            SetupChoiceRow(selected: dev, title: tr("Also for code"), subtitle: tr("Agents work in your GitHub repositories. Turns on the developer view; Settings › App can change it."), multi: true) { dev.toggle() }
            SetupPrimaryButton(title: tr("Continue"), busy: busy) { Task { await sendHello() } }
        }
    }

    /// P2: an AI account, required on a server (no Skip).
    private var model: some View {
        let choice = Self.choices.first { $0.id == pick } ?? Self.choices[0]
        return VStack(alignment: .leading, spacing: 14) {
            heading(modelReady ? tr("Your AI account is connected") : tr("Connect your AI account"),
                    modelReady ? tr("That is the one thing Taskdesk needs. Then an agent sets up the rest with you: your apps and the phone.")
                        : tr("Your agents think with an AI subscription you already have. Sign in once; Taskdesk uses it for every chat."))
            if modelReady {
                Label(tr("Ready"), systemImage: "checkmark.circle").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.live)
                SetupPrimaryButton(title: tr("Continue"), busy: busy) { Task { await modelDone() } }
            } else {
                ForEach(Self.choices) { c in
                    SetupChoiceRow(selected: pick == c.id, title: c.label, subtitle: c.note) {
                        pick = c.id
                        opened = nil
                    }
                }
                if opened == "claude" {
                    AddClaudeCard { _ in Task { await checkReady() } }
                } else if let o = opened, o == "codex" || o == "antigravity" {
                    Notice(tone: .info) {
                        Text(tr("{name} signs in with a terminal on the server, which the phone does not have. Sign in from the desktop app or a browser in Settings › AI providers: this screen goes on by itself once it is connected.", ["name": choice.label]))
                    }
                }
                SetupPrimaryButton(title: choice.go, disabled: opened == pick && pick != "openrouter") { openModel(choice) }
            }
        }
    }

    /// P3: GitHub by device code, only when Also for code was ticked; Skip for now.
    private var github: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(ghSignedIn ? tr("GitHub is connected") : tr("Connect GitHub"),
                    tr("Agents report bugs as issues for you, and code only in the repositories you pick. You can do it later too: it stays on the setup checklist."))
            if ghSignedIn {
                Label(tr("Signed in to GitHub."), systemImage: "checkmark.circle").foregroundStyle(Palette.live)
                if let s = installUrl, let u = URL(string: s), u.scheme == "https" {
                    Button(tr("Pick repositories")) { UIApplication.shared.open(u) }.font(.subheadline.weight(.semibold))
                }
                SetupPrimaryButton(title: tr("Continue"), busy: busy) { Task { await stepDone("github") } }
            } else {
                if let g = gh, let code = g.code {
                    Text(tr("Type this code on GitHub:")).font(.footnote).foregroundStyle(Palette.inkMuted)
                    Text(code).font(.system(.largeTitle, design: .monospaced).weight(.bold)).foregroundStyle(Palette.ink).textSelection(.enabled)
                    HStack(spacing: 16) {
                        Button {
                            UIPasteboard.general.string = code
                            copied = true
                        } label: { Label(copied ? tr("Copied") : tr("Copy"), systemImage: copied ? "checkmark" : "doc.on.doc") }
                        if let u = URL(string: g.url), u.host == "github.com" {
                            Button(tr("Open github.com/login/device")) { UIApplication.shared.open(u) }
                        }
                    }
                    .font(.subheadline.weight(.semibold))
                    Text(tr("Finish signing in on GitHub. Taskdesk continues automatically.")).font(.footnote).foregroundStyle(Palette.inkMuted)
                } else if gh != nil {
                    ShimmerText(tr("Starting…"), font: .footnote)
                } else {
                    SetupPrimaryButton(title: tr("Sign in"), busy: busy) { Task { await startGithub() } }
                }
                Button(tr("Skip for now")) { Task { await stepSkip("github") } }
                    .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    .frame(maxWidth: .infinity)
                    .disabled(busy)
            }
        }
        .task { await githubKnown() }
    }

    /// P7: the launch screen: the setup chat with the agent, or a look around first.
    private var intro: some View {
        let first = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: .leading, spacing: 14) {
            Text(tr("You’re ready")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            heading(first.isEmpty ? tr("Nice work. Now let’s make Taskdesk yours.") : tr("Nice work, {name}. Now let’s make Taskdesk yours.", ["name": first]),
                    tr("Finish setting up and customizing Taskdesk with your agent, in a chat: it asks what you work on and walks you through each step. Every step can be skipped."))
            SetupPrimaryButton(title: tr("Start setup with my agent"), busy: busy) { Task { await finish(then: "agent") } }
            Button(tr("Look around first")) { Task { await finish(then: "none") } }
                .font(.subheadline.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity)
                .disabled(busy)
        }
    }

    // MARK: Parts

    private func heading(_ title: String, _ lede: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title2.weight(.bold)).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
            if let lede { Text(lede).font(.callout).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true) }
        }
    }

    // MARK: The flow

    private func go(_ patch: SetupFlow.Answers = SetupFlow.Answers()) {
        error = nil
        let r = SetupFlow.forward(flow, Self.ctx, patch)
        withAnimation(.snappy) { flow = r.flow }
        if r.flow.at == nil { close() }
    }

    private func goBack() {
        error = nil
        ghPoll?.cancel()
        withAnimation(.snappy) { flow = SetupFlow.back(flow) }
    }

    /// The screen shown changed: P2 looks for a connected model every few seconds while it shows.
    private func arrived(_ at: ScreenId?) {
        readyPoll?.cancel()
        guard at == .model else { return }
        sawNotReady = false
        readyPoll = Task {
            while !Task.isCancelled {
                await checkReady()
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    /// Is a model ready on the server (a Claude account, a key, or a sign-in done elsewhere)? A model connected while
    /// P2 shows moves the screen on by itself.
    private func checkReady() async {
        guard let api = store.api else { return }
        var ready = false
        if let list = try? await api.providers() {
            ready = list.contains { $0.ready }
        } else if let t = try? await api.onboarding() {
            ready = t.steps.contains { $0.id == "model" && $0.state == "done" }
        }
        if ready != modelReady { modelReady = ready }
        if !ready { sawNotReady = true }
        if ready, sawNotReady, flow.at == .model, !busy {
            sawNotReady = false
            await modelDone()
        }
    }

    private func openModel(_ c: ModelChoice) {
        if c.id == "openrouter" {
            showKeys = true
            return
        }
        opened = c.id
    }

    // MARK: Actions

    /// Registers the phone's screens, then opens the screen of the server's first open step.
    private func begin() async {
        guard tour == nil else { return }
        await post(["action": "steps", "steps": Self.screens])
        guard let t = tour else { return }
        if t.finished || t.current == nil {
            guard replay else { return close() }
            await prefill()
            flow = SetupFlow.jump(flow, to: .hello, commit: true)
            arrived(flow.at)
            return
        }
        let target: ScreenId? = t.current == "use" ? .hello : t.current.flatMap { ScreenId(rawValue: $0) }
        if let target, target != flow.at, Self.screens.contains(target.rawValue) {
            flow = SetupFlow.jump(flow, to: target)
        }
        arrived(flow.at)
    }

    /// A replay starts with today's answers, so going through it changes nothing by itself: the name, and the
    /// developer view as it is (an untouched box would turn it off).
    private func prefill() async {
        name = store.me?.name ?? ""
        everyday = true
        if let api = store.api, let f = try? await FeatureFacts.load(api) { dev = f.on("developer") }
    }

    /// One POST; the answer is the tour as it is now. Errors (a 409 with the server's reason) show on the screen.
    @discardableResult
    private func post(_ body: [String: Any]) async -> Bool {
        guard let api = store.api, !busy else { return false }
        busy = true
        defer { busy = false }
        do {
            tour = try await api.onboarding(body)
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// P1: hello with the name (or skipped without one), use with the two answers (or skipped with none), then on.
    private func sendHello() async {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let helloBody: [String: Any] = n.isEmpty ? ["step": "hello", "action": "skip"] : ["step": "hello", "action": "done", "value": n]
        guard await post(helloBody) else { return }
        let useBody: [String: Any] = !everyday && !dev ? ["step": "use", "action": "skip"] : ["step": "use", "action": "done", "value": ["everyday": everyday, "dev": dev]]
        guard await post(useBody) else { return }
        go(SetupFlow.Answers(dev: dev))
    }

    /// P2: the server says no (409) while no model works; its reason shows.
    private func modelDone() async {
        if await post(["step": "model", "action": "done"]) { go() }
    }

    private func stepDone(_ step: String) async {
        if await post(["step": step, "action": "done"]) { go() }
    }

    private func stepSkip(_ step: String) async {
        ghPoll?.cancel()
        if await post(["step": step, "action": "skip"]) { go() }
    }

    /// Finish: with `then: "agent"` the server starts the setup session, which opens here.
    private func finish(then: String) async {
        guard await post(["action": "finish", "then": then]) else { return }
        let task = tour?.task
        let note = tour?.note
        close()
        if let note, !note.isEmpty { store.show(note) }
        guard let task else { return }
        _ = await store.refresh()
        Push.shared.openTask = task
    }

    /// P3 opens: a GitHub sign-in done before shows as connected.
    private func githubKnown() async {
        guard !ghSignedIn, let api = store.api, let info = try? await api.githubApp(), info.signedIn == true else { return }
        ghSignedIn = true
        installUrl = info.installUrl
    }

    private func startGithub() async {
        guard let api = store.api else { return }
        error = nil
        busy = true
        defer { busy = false }
        do {
            let id = try await api.githubLogin()
            gh = GithubDeviceLogin(code: nil, url: "", done: false, ok: false)
            ghPoll?.cancel()
            ghPoll = Task { await pollGithub(api, id) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The sign-in's state every 2 s until it ends.
    private func pollGithub(_ api: API, _ id: String) async {
        while !Task.isCancelled {
            if let s = try? await api.githubLoginState(id) {
                gh = s
                if s.done {
                    if s.ok {
                        ghSignedIn = true
                        installUrl = (try? await api.githubApp())?.installUrl
                    } else {
                        gh = nil
                        error = tr("The sign-in did not finish. Try again.")
                    }
                    return
                }
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
}
