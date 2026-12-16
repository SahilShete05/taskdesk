import LocalAuthentication
import SwiftUI

/// Settings › Your computer (server mode): the person's computer itself, in the spec's blocks (SettingsTree.Mac,
/// web/settings.cases.json): the computer (pairing requests, Computer use, Import from your computer, closing it),
/// Security ("Run on my computer without asking", server/macchannel.ts; Approve commands first, the Computer guard on a
/// Mac, server/macguard.ts, MacGuard.swift, with linking this phone), then this phone's own blocks (the computer's open
/// requests and its access now) and the Command history (MacSettingsRows.swift). Where new tasks run is on Settings ›
/// Environments, Your Chrome and the browser retry on Agent browser, the computer's Website logins row on Passwords and
/// keys › Your devices. The one pairing also covers the computer's website-logins key: right after it this phone adds
/// that key (one Face ID; ComputerLogins), so on-request logins can be approved on the computer too, with its own check
/// (ComputerCheck: Touch ID on a Mac, Windows Hello or the desktop app's confirmation on Windows, the confirmation on
/// Linux; docs/logins.md).
/// A computer request's push (open: "mac") and a waiting request when the app comes to the front open this page.
struct MacView: View {
    @EnvironmentObject var store: Store
    @State private var mac: MacPage?
    @State private var guardState: VaultMac?
    @State private var logins: WebLoginsPage?
    @State private var triedAdd = false
    /// Paired: the Mac's logins key and the code, until the person says here that the Mac showed that code.
    @State private var confirmLogins: (key: String, code: String)?
    @State private var error: String?
    @State private var busy: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var pairCode: String?
    /// This iPhone's Mac guard key (nil: none made yet), to tell whether the Mac's paired iPhone is this one.
    @State private var myKey: String? = MacGuardKey.existingPublicKey()
    @AppStorage(MacGuardKey.windowKey) private var macWindow = 120
    /// A load is under way: the 3-second poll skips its turn instead of piling up requests behind a slow one.
    @State private var loading = false
    /// The computer whose Forget waits for the confirmation (then Face ID).
    @State private var forgetting: MacPage.Paired?

    /// The Command history (the `log` of GET /api/mac).
    @State private var log: [MacLogEntry] = []
    private typealias M = SettingsTree.Mac

    var body: some View {
        // The spec's blocks (SettingsTree.Mac, web/settings.cases.json): the computer, Security, then this phone's own
        // requests and access, then the Command history.
        List {
            if let note {
                Section { ResultLabel(text: note.text, ok: note.ok) }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red).font(.subheadline) }
            }
            if let r = logins?.relink, let g = guardState {
                relinkSection(r, g).onAppear {
                    if let pairing = store.pairing { ApprovalCenter.shared.displayedRelink(r, on: pairing) }
                }
            }
            computerSection
            if let m = mac, m.paired != nil || guardState != nil { securitySection(m) }
            if let g = guardState {
                let open = g.grants.filter { $0.state == "pending" }
                if !open.isEmpty { Section(tr(M.asksForComputer)) { ForEach(open) { r in macRequestRow(r) } } }
                let active = g.grants.filter { $0.state == "active" }
                if !active.isEmpty { Section(tr(M.computerAccessNow)) { ForEach(active) { r in macActiveRow(r) } } }
            }
            if let m = mac, m.paired != nil {
                Section {
                    NavigationLink { MacLogView(log: log) } label: {
                        LabeledContent(tr(M.commandHistory), value: log.isEmpty ? "" : "\(log.count)")
                    }
                } header: { Text(tr(M.commandHistory)) }
            }
        }
        .navigationTitle(tr("Your computer"))
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(tr("Forget {name}?", ["name": forgetting?.label ?? ""]), isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible, presenting: forgetting) { c in
            Button(tr("Forget this computer"), role: .destructive) { Task { await forgetComputer(c) } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: { _ in
            Text(tr("Agents can no longer run anything on it. It asks again the next time it connects."))
        }
        // Reads again every 3 s while the page is open: a loop in .task (ends with the page), not a Timer.publish kept in
        // the view, which started over each time the parent drew it again.
        .task {
            await load()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if !loading { await load(quiet: true) }
            }
        }
    }

    /// The security switch's last step (web/BindSwitch.tsx): the computer made a new, safer key and waits for this phone.
    /// One block on top with one button; the code to compare and the Face ID confirmation follow right here.
    private func relinkSection(_ r: LoginRelink, _ g: VaultMac) -> some View {
        let name = ComputerName.label(r.label, r.host)
        return Section {
            VStack(alignment: .leading, spacing: 6) {
                Label(tr("Link {host} again", ["host": name]), systemImage: "lock.shield").font(.headline)
                Text(tr("{host} has a new, safer key for your passwords. Link this phone once more so both open the same vaults.", ["host": name]))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            .padding(.vertical, 2)
            if confirmLogins != nil {
                confirmLoginsRows
            } else if let pairCode {
                VStack(alignment: .leading, spacing: 6) {
                    Text(tr("Your computer shows a code now:")).font(.subheadline)
                    Text(pairCode).font(.title2.monospaced().weight(.semibold))
                    Text(tr("Click Trust on your computer if it shows exactly this code.")).font(.caption).foregroundStyle(.secondary)
                }
                .padding(.vertical, 4)
            } else {
                pairButton(g, label: tr("Link again"))
                if !g.connected { Text(tr("Your computer must be online for this.")).font(.caption).foregroundStyle(.secondary) }
            }
        }
    }

    /// The first block (no title): the computer, computers that wait for an OK or were refused, then the spec's rows
    /// Computer use (its own switch), Import from your computer and Closing your computer.
    private var computerSection: some View {
        Section {
            if let m = mac {
                // One row per paired computer (web/Mac.tsx); an older server sends only `paired` (one line).
                let computers = m.macs ?? []
                if computers.isEmpty {
                    LabeledContent(tr("Computer"), value: m.paired == nil ? tr("Not set up") : "\(m.shownName) · \(m.online == true ? tr("Connected") : tr("Offline"))") // i18n-ignore
                } else {
                    ForEach(computers) { c in computerRow(c, several: computers.count > 1) }
                }
                ForEach(m.pendingList ?? []) { c in pairingRow(c) }
                ForEach(m.refused ?? []) { c in refusedRow(c) }
                if m.paired != nil {
                    FeatureSwitch(id: "computerUse")
                    NavigationLink { ImportComputerView() } label: { Text(tr(M.importFromComputer)) }
                }
                if m.online == true {
                    Button { Task { await closing() } } label: {
                        Label(tr(M.closing), systemImage: "laptopcomputer.slash")
                    }
                    .disabled(busy == "closing")
                }
            } else if error == nil {
                SkeletonRows(count: 2)
            }
        } footer: {
            if mac != nil && mac?.paired == nil { Text(tr("Connect your computer first: Settings › Your computer in Taskdesk on the computer.")) }
            else if mac?.refused?.isEmpty == false { Text(tr("A refused computer cannot ask again. Forget lets it ask once more.")) }
            else if mac?.online == true { Text(tr("Closing: every chat on your computer finishes its current step, pushes its work to its branch and goes on on the server. No new chats go there until it connects again.")) }
        }
    }

    @ViewBuilder private func securitySection(_ m: MacPage) -> some View {
        Section {
            if m.paired != nil {
                VStack(alignment: .leading, spacing: 4) {
                    Toggle(tr(M.runWithoutAsking), isOn: Binding(get: { m.auto?.on ?? false }, set: { on in Task { await setMacAuto(on: on) } }))
                        .tint(Palette.live) // the global tint (ink) is near white in dark mode: the white knob would vanish
                    Text(tr("On: your agents' commands and moving a chat to your computer run at once, without a card. While the computer is offline they wait and run when it is back. Every run is in the log: Settings › Your computer in Taskdesk on the computer."))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if let g = guardState { guardRows(g) }
            if let g = guardState, pairedHere(g), logins?.relink == nil { confirmLoginsRows }
        } header: { Text(tr(M.security)) } footer: {
            if let g = guardState {
                let hasGuard = ComputerCheck.hasGuard(platform)
                Text(hasGuard ? guardFooter(g, here: pairedHere(g), on: hasGuard && (g.on ?? g.paired)) : linkFooter(g, here: pairedHere(g)))
            }
        }
    }

    /// This iPhone is the one the Mac trusts (the Mac's hello names the key; a hacked server could only lie about the
    /// display here, never about a grant).
    private func pairedHere(_ g: VaultMac) -> Bool { g.paired && g.phone != nil && g.phone == myKey }

    /// The guard's computer's platform (/api/vault's `mac`, else /api/mac `macs`; older servers: a Mac).
    private var platform: String {
        if let p = guardState?.platform { return p }
        let list = mac?.macs ?? []
        return (list.first { $0.id == guardState?.id } ?? list.first)?.platform ?? "mac"
    }
    /// How that computer approves (Touch ID, Windows Hello or the desktop app's confirmation), from the logins page.
    private var check: String {
        let c = logins?.computers?.first { ($0.platform ?? "mac") == platform } ?? ((logins?.mac?.platform ?? "mac") == platform ? logins?.mac : nil)
        return ComputerCheck.name(platform, presence: c?.presence)
    }

    /// Approve commands first (the Computer guard, a Mac's alone: its signed Touch ID helper) and, for every computer,
    /// which phone approves and linking this one. A Windows or Linux computer only links.
    @ViewBuilder private func guardRows(_ g: VaultMac) -> some View {
        let here = pairedHere(g)
        let hasGuard = ComputerCheck.hasGuard(platform)
        let on = hasGuard && (g.on ?? g.paired)
        if hasGuard {
            LabeledContent(tr(M.approveFirst)) {
                // Offline: what the Mac said last (the server keeps it), so a paired iPhone still shows as paired.
                Text(g.id == nil ? tr("Computer offline") : g.connected ? (on ? tr("On") : tr("Off")) : "\(on ? tr("On") : tr("Off")) · " + tr("Computer offline")).foregroundStyle(on ? Color.green : .secondary) // i18n-ignore
            }
            guardSwitchRows(g, here: here, on: on)
        } else if g.id == nil || !g.connected {
            LabeledContent(tr("Computer"), value: tr("Computer offline"))
        }
        // The phone app is paired with Taskdesk already; this row only says which phone approves the guard's requests.
        if g.paired || g.unpairQueued == true {
            LabeledContent(tr("Approvals"), value: here ? tr("On this phone") : g.unpairQueued == true ? tr("Ending (the computer hears it when back)") : tr("On another phone"))
        }
        if here && on {
            Picker(tr("One approval lasts"), selection: $macWindow) {
                ForEach(MacGuardKey.windows, id: \.minutes) { w in Text(tr(w.label)).tag(w.minutes) }
            }
        }
        if here {
            if on {
                Button(tr("Turn Computer guard off"), role: .destructive) { Task { await unpairMac(g, keep: false) } }
                    .disabled(busy != nil || !g.connected)
            }
        } else {
            pairButton(g, label: g.paired ? tr("Approve on this phone instead") : on ? tr("Approve on this phone too") : tr("Link with your computer"))
            if !g.connected { Text(tr("Your computer must be online for this.")).font(.caption).foregroundStyle(.secondary) }
            if logins?.relink == nil { pairCodeView }
        }
        if here && g.unpairQueued != true {
            // Only for the phone that approves: without it there is nothing to stop (turning on again replaces a half-done key).
            Button(tr("Stop approvals on this phone"), role: .destructive) { Task { await unpairMac(g, keep: true) } }
                .disabled(busy != nil)
        }
    }

    /// Approve commands first from this phone (the web's Turn on / Turn off / Forget the phone): these only ask the computer,
    /// which decides with its own Touch ID (server/macguard.ts setMacGuard, forgetMacPhone). The phone that approves turns
    /// the guard off with its own signed message instead (Turn Computer guard off, unpairMac): never unsigned.
    @ViewBuilder private func guardSwitchRows(_ g: VaultMac, here: Bool, on: Bool) -> some View {
        if g.connected && g.setOnMac == true {
            if !on {
                Button { Task { await switchGuard(on: true) } } label: {
                    Label(tr("Turn on"), systemImage: "lock").shimmer(busy == "guard-on")
                }
                .disabled(busy != nil)
            } else if !here {
                Button(role: .destructive) { Task { await switchGuard(on: false) } } label: {
                    Label(tr("Turn off"), systemImage: "lock.open").shimmer(busy == "guard-off")
                }
                .disabled(busy != nil)
            }
            if g.paired && !here {
                Button(role: .destructive) { Task { await forgetPhone() } } label: {
                    Text(tr("Forget the phone")).shimmer(busy == "guard-forget")
                }
                .disabled(busy != nil)
            }
            if busy?.hasPrefix("guard-") == true { Text(tr("Confirm on your computer (fingerprint, face or password)…")).font(.caption).foregroundStyle(.secondary) }
        } else if g.connected {
            Text(tr("Update Taskdesk on your computer to switch the guard there.")).font(.caption).foregroundStyle(.secondary)
        }
    }

    /// A paired computer: its name, platform word, state and Default; its menu has Make default and Forget this computer.
    private func computerRow(_ c: MacPage.Paired, several: Bool) -> some View {
        HStack(spacing: 10) {
            Dot(tone: c.online == true ? .ok : .muted)
            VStack(alignment: .leading, spacing: 2) {
                Text(c.label)
                Text([ComputerCheck.word(c.platform ?? "mac"), c.online == true ? tr("Connected") : tr("Offline"), several && c.primary == true ? tr("Default") : nil].compactMap { $0 }.joined(separator: " · ")) // i18n-ignore: its parts go through tr()
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Menu {
                if several && c.primary != true {
                    Button { Task { await makeDefault(c) } } label: { Label(tr("Make default"), systemImage: "star") }
                }
                Button(role: .destructive) { forgetting = c } label: { Label(tr("Forget this computer"), systemImage: "trash") }
            } label: {
                Image(systemName: "ellipsis.circle").imageScale(.large).shimmer(busy == "computer-\(c.id)")
            }
            .disabled(busy != nil)
            .accessibilityLabel(tr("Computer"))
        }
    }

    private func makeDefault(_ c: MacPage.Paired) async {
        guard let api = store.api else { return }
        busy = "computer-\(c.id)"
        defer { busy = nil }
        do {
            try await api.macPrimary(mac: c.id)
            note = (true, tr("{name} is the default now: agents use it when they name no computer.", ["name": c.label]))
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    /// Forget a computer: the confirmation, then this phone's own Face ID (or passcode), then the call.
    private func forgetComputer(_ c: MacPage.Paired) async {
        guard let api = store.api else { return }
        do {
            try await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("Forget {name}: agents can no longer run anything on it", ["name": c.label]))
        } catch { return }
        busy = "computer-\(c.id)"
        defer { busy = nil }
        do {
            try await api.macUnpair(mac: c.id)
            note = (true, tr("Forgot {name}. It asks again the next time it connects.", ["name": c.label]))
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    private func switchGuard(on: Bool) async {
        guard let api = store.api else { return }
        busy = on ? "guard-on" : "guard-off"
        defer { busy = nil }
        do {
            try await api.macGuard(on: on)
            note = (true, on ? tr("Computer guard is on.") : tr("Computer guard is off."))
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    private func forgetPhone() async {
        guard let api = store.api else { return }
        busy = "guard-forget"
        defer { busy = nil }
        do {
            try await api.macGuardForget()
            note = (true, tr("Your computer forgot the phone. Requests now ask on the computer."))
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    /// Right after the pairing: the person confirms here that the computer showed the same code; then one Face ID lets
    /// the computer approve website logins too (its row is on Passwords and keys › Your devices, ComputerLoginsRows).
    @ViewBuilder private var confirmLoginsRows: some View {
        if let c = confirmLogins {
            // The server's "paired" alone proves nothing to this iPhone: only the person saw the Mac's dialog.
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("Did your computer show exactly {code}, and did you click Trust there?", ["code": c.code])).font(.subheadline)
                Text(tr("Then your computer can approve website logins too, with {check}: {biometry} once, this phone seals your on-request vaults to the computer's key.", ["check": check, "biometry": Biometry.name])).font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button {
                        MacGuardKey.pairedLoginsKey = c.key
                        confirmLogins = nil
                        triedAdd = true
                        Task { await addMacLogins(c.key, code: c.code) }
                    } label: { Label(tr("Yes, the same code"), systemImage: "faceid").frame(maxWidth: .infinity) }
                        .buttonStyle(InkButtonStyle())
                    Button(tr("No"), role: .destructive) {
                        confirmLogins = nil
                        note = (false, tr("Then something between your phone and your computer is wrong: nothing was sealed. Stop approvals on this phone below and turn them on again."))
                    }
                    .buttonStyle(.bordered)
                }
            }
            .padding(.vertical, 4)
        }
    }

    /// A Windows or Linux computer: no guard there, only the linking (its commands ask in the desktop app itself).
    private func linkFooter(_ g: VaultMac, here: Bool) -> String {
        if !g.connected && g.id != nil && here { return tr("Your computer is offline right now; this is what it said last.") }
        if here { return tr("Linked: your vaults are on this phone and on your computer, and either one approves website logins (on the computer with {check}). Commands there ask you in the desktop app once per chat.", ["check": check]) }
        return g.connected ? tr("Link this phone to share your vaults with your computer; then it approves website logins too, with {check}. Commands there ask you in the desktop app once per chat.", ["check": check]) : tr("Your computer is not connected to Taskdesk right now.")
    }

    private func guardFooter(_ g: VaultMac, here: Bool, on: Bool) -> String {
        let set = tr("You can also turn the guard on or off on your computer (Settings › Your computer in Taskdesk there), each time with Touch ID.")
        if !g.connected && g.id != nil && here { return tr("Your computer is offline right now; this is what it said last. This phone approves its requests again as soon as it is back.") + " " + set }
        if on && here {
            return macWindow == 0
                ? tr("Your computer runs nothing for the server (commands, chats, Cua) without your approval: Touch ID on the computer, or {biometry} here, one for every step. The computer checks it itself, so a hacked server cannot get past it.", ["biometry": Biometry.name]) + " " + set
                : tr("Your computer runs nothing for the server (commands, chats, Cua) without your approval: Touch ID on the computer, or {biometry} here. One approval opens it for all chats for {time}; then it asks again. The computer checks the signature and the time itself.", ["biometry": Biometry.name, "time": MacGuardKey.windowText(macWindow)]) + " " + set
        }
        if on { return tr("On: your computer runs nothing for the server without Touch ID there. With “Approve on this phone too” you approve here with {biometry} as well, and website logins on the computer.", ["biometry": Biometry.name]) + " " + set }
        if here { return tr("Off: the server may use your computer without asking. Linked: you share your vaults, and once the guard is on this phone approves the computer's requests too.") + " " + set }
        return (g.connected ? tr("Off: the server may use your computer without asking. The guard is a switch on your computer. Link this phone to share your vaults with the computer and, with the guard on, to approve its requests here with {biometry}.", ["biometry": Biometry.name]) : tr("Your computer is not connected to Taskdesk right now.")) + " " + set
    }

    private func pairButton(_ g: VaultMac, label: String) -> some View {
        Button {
            Task { await pairMac(g) }
        } label: {
            // A filled button: as a plain list row it did not look like something to tap.
            Label(label, systemImage: "laptopcomputer.and.iphone").frame(maxWidth: .infinity)
        }
        .buttonStyle(InkButtonStyle())
        .shimmer(busy == "pair")
        .disabled(busy != nil || !g.connected)
    }

    @ViewBuilder private var pairCodeView: some View {
        if let pairCode {
            VStack(alignment: .leading, spacing: 4) {
                Text(pairCode).font(.title3.monospaced().weight(.semibold))
                Text(tr("Your computer shows a dialog now. Click Trust there only if it shows exactly this code.")).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func macRequestRow(_ g: MacGrantItem) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(tr("Your computer")).font(.subheadline.weight(.semibold))
                Spacer()
                Text(g.scopeText).font(.caption2.weight(.bold)).foregroundStyle(.red)
            }
            Text(g.reason).font(.body.monospaced()).lineLimit(10)
            Text("\(g.taskTitle) · " + (macWindow == 0 ? tr("this step only") : tr("all chats for {time}", ["time": MacGuardKey.windowText(macWindow)]))).font(.caption).foregroundStyle(.secondary)
            HStack {
                Button {
                    Task { await approveMac(g) }
                } label: {
                    Label(tr("Approve"), systemImage: "faceid").frame(maxWidth: .infinity)
                }
                .buttonStyle(InkButtonStyle())
                .shimmer(busy == g.id)
                Button(tr("Deny"), role: .destructive) { Task { await macAct(g, "deny") } }.buttonStyle(.bordered)
            }
            .disabled(busy != nil)
        }
        .padding(.vertical, 4)
    }

    private func macActiveRow(_ g: MacGrantItem) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(g.allTasks == true ? tr("Your computer: open for all chats") : tr("Your computer: {scope}", ["scope": g.scopeText])).font(.subheadline.weight(.semibold))
                Spacer()
                if let until = g.until { Text(Date(timeIntervalSince1970: until / 1000), style: .timer).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
            }
            Text(g.allTasks == true ? tr("Approved for {task}", ["task": g.taskTitle]) + ": \(g.reason)" : "\(g.taskTitle): \(g.reason)").font(.caption).foregroundStyle(.secondary)
            Button(tr("End now"), role: .destructive) { Task { await endMac(g) } }.buttonStyle(.bordered)
        }
        .padding(.vertical, 4)
    }

    private func pairingRow(_ c: MacPage.Asking) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("{name} waits for your OK to run your chats. Allow it if it is yours.", ["name": c.label])).font(.subheadline)
            HStack {
                Button {
                    Task { await pairing(c, allow: true) }
                } label: {
                    Label(tr("Allow"), systemImage: "checkmark").frame(maxWidth: .infinity)
                }
                .buttonStyle(InkButtonStyle())
                .shimmer(busy == "pairing-\(c.id)")
                Button(tr("Refuse"), role: .destructive) { Task { await pairing(c, allow: false) } }.buttonStyle(.bordered)
            }
            .disabled(busy != nil)
        }
        .padding(.vertical, 4)
    }

    private func refusedRow(_ c: MacPage.Asking) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(c.label).font(.subheadline)
            HStack {
                Button(tr("Allow")) { Task { await pairing(c, allow: true) } }.buttonStyle(.bordered)
                Button(tr("Forget"), role: .destructive) { Task { await forgetRefused(c) } }.buttonStyle(.bordered)
            }
            .disabled(busy != nil)
        }
        .padding(.vertical, 4)
    }

    private func pairing(_ c: MacPage.Asking, allow: Bool) async {
        guard let api = store.api else { return }
        busy = "pairing-\(c.id)"
        defer { busy = nil }
        do {
            try await api.macPairing(allow: allow, mac: c.id)
            note = (true, allow ? tr("{name} is paired. It can run your chats now.", ["name": c.label]) : tr("Refused. {name} stops asking.", ["name": c.label]))
        } catch {
            note = (false, error.localizedDescription)
        }
        await load()
    }

    private func forgetRefused(_ c: MacPage.Asking) async {
        guard let api = store.api else { return }
        busy = "pairing-\(c.id)"
        defer { busy = nil }
        do {
            try await api.macForgetRefused(mac: c.id)
            note = (true, tr("Forgotten. {name} may ask again.", ["name": c.label]))
        } catch {
            note = (false, error.localizedDescription)
        }
        await load()
    }

    /// One pairing for everything (commit, then reveal; server/macguardsig.ts pairCode): this iPhone sends a commitment
    /// to its key and a fresh nonce, the Mac answers with its logins key and its own nonce, then this iPhone reveals
    /// key and nonce and both screens show one code over all of it. After the Mac's Trust the person confirms here that
    /// it was the same code; then one Face ID adds the Mac's logins key (addMacLogins).
    private func pairMac(_ g: VaultMac) async {
        guard let api = store.api else { return }
        busy = "pair"
        defer { busy = nil }
        confirmLogins = nil
        do {
            let key = try MacGuardKey.publicKey()
            let nonce = MacGuardKey.pairNonce()
            let begin = try await api.send("/api/vault/mac/pair/begin", method: "POST", body: ["commit": MacGuardKey.pairCommit(key, nonce: nonce)], timeout: 70)
            let b = (try? JSONSerialization.jsonObject(with: begin) as? [String: Any]) ?? [:]
            guard b["ok"] as? Bool == true, let macNonce = b["macNonce"] as? String else { throw APIError.http(0, (b["error"] as? String) ?? tr("The computer did not answer. Update Taskdesk on the computer.")) }
            let loginsKey = b["loginsKey"] as? String
            // A new pairing replaces what the last one covered.
            MacGuardKey.pairedLoginsKey = nil
            let code = MacGuardKey.pairCode(key, loginsKey: loginsKey, nonce: nonce, macNonce: macNonce)
            pairCode = code
            let data = try await api.send("/api/vault/mac/pair", method: "POST", body: ["publicKey": key, "nonce": nonce], timeout: 330)
            let o = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            pairCode = nil
            if o["ok"] as? Bool == true {
                if let loginsKey {
                    confirmLogins = (loginsKey, code)
                    note = (true, tr("Your computer says yes. Confirm the code below."))
                } else {
                    note = (true, ComputerCheck.hasGuard(platform) ? tr("Computer guard is on, if your computer showed {code} and you clicked Trust. Your computer now asks here before it runs anything for the server.", ["code": code]) : tr("Linked, if your computer showed {code} and you clicked Trust.", ["code": code]))
                }
            } else {
                note = (false, (o["error"] as? String) ?? tr("The computer did not confirm."))
            }
        } catch {
            pairCode = nil
            note = (false, error.localizedDescription)
        }
        await load()
    }

    /// Face ID once: the computer approves website logins too (ComputerLogins.approve).
    private func addMacLogins(_ macKey: String, code: String? = nil) async {
        guard let api = store.api, let page = logins else { return }
        busy = "logins"
        defer { busy = nil }
        triedAdd = true
        do {
            guard try await ComputerLogins.approve(api: api, page: page, macKey: macKey, check: check, code: code) else { return }
            note = (true, tr("Website logins on request can now be approved on your computer too, with {check}.", ["check": check]))
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    /// Unpair (keep: the guard stays as set on the Mac) or turn the guard off: signed here, so only this iPhone can do it
    /// (the Mac checks the signature). Unpairing always works: this iPhone forgets its side at once, and the signed
    /// unpair waits on the server while the Mac is offline. Without a key or a Mac id there is nothing to sign: then only
    /// this iPhone and the server forget.
    private func unpairMac(_ mac: VaultMac, keep: Bool) async {
        guard let api = store.api else { return }
        busy = "pair"
        defer { busy = nil }
        do {
            var signed: (text: String, signature: String)?
            if let id = mac.id, MacGuardKey.existingPublicKey() != nil {
                let text = MacGuardKey.unpairText(mac: id, keep: keep)
                let reason = keep ? tr("Stop approving your computer's requests on this phone") : tr("Turn the Computer guard off: the server may use your computer without asking again")
                signed = (text, try await MacGuardKey.sign(text, reason: reason))
            } else if !keep {
                return
            }
            // This iPhone's side goes now, whatever the Mac says.
            MacGuardKey.pairedLoginsKey = nil
            confirmLogins = nil
            pairCode = nil
            var o: [String: Any] = [:]
            if let signed {
                let data = try await api.send("/api/vault/mac/unpair", method: "POST", body: ["text": signed.text, "signature": signed.signature, "queue": keep], timeout: 40)
                o = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            }
            if o["ok"] as? Bool != true {
                // The server's copy of the pairing goes too (the Mac's logins key it sealed to).
                _ = try? await api.send("/api/vault/logins/mac/remove", method: "POST", body: [:], timeout: 20)
            }
            if o["ok"] as? Bool == true {
                note = (true, o["queued"] as? Bool == true
                    ? tr("Stopped here. Your computer forgets this phone as soon as it is online again.")
                    : keep ? (!ComputerCheck.hasGuard(platform) ? tr("This phone no longer approves. Requests now ask on the computer, with {check}.", ["check": check]) : mac.on == true ? tr("This phone no longer approves. Your Computer guard stays as it is: requests now ask on the computer with Touch ID.") : tr("This phone no longer approves. Your Computer guard stays as it is: off.")) : tr("Computer guard is off."))
            } else if signed == nil {
                note = (true, tr("Stopped here."))
            } else {
                let why = (o["error"] as? String) ?? tr("no answer")
                note = (false, ComputerCheck.hasGuard(platform) ? tr("Stopped here, but your computer did not take it ({error}). On the computer: Settings › Your computer › Computer guard › Forget the phone (Touch ID). Turning it on again here also replaces it.", ["error": why]) : tr("Stopped here, but your computer did not take it ({error}). Linking this phone again replaces it.", ["error": why]))
            }
        } catch MacGuardKey.Failure.cancelled {
            return
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    private func approveMac(_ g: MacGrantItem) async {
        guard let api = store.api else { return }
        busy = g.id
        defer { busy = nil }
        guard let n = await ApproveActions.mac(api: api, g) else { return }
        Haptics.decided(ok: n.ok)
        note = n
        await load()
    }

    private func endMac(_ g: MacGrantItem) async {
        guard let api = store.api else { return }
        do {
            let text = MacGuardKey.revokeText(g)
            let signature = try await MacGuardKey.sign(text, reason: tr("End the computer access now"))
            _ = try await api.send("/api/vault/mac/\(g.id)/end", method: "POST", body: ["text": text, "signature": signature], timeout: 40)
        } catch MacGuardKey.Failure.cancelled {
            return
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    private func macAct(_ g: MacGrantItem, _ action: String) async {
        guard let api = store.api else { return }
        do {
            _ = try await api.send("/api/vault/mac/\(g.id)/\(action)", method: "POST", body: [:], timeout: 20)
        } catch { note = (false, error.localizedDescription) }
        await load()
    }


    private func load(quiet: Bool = false) async {
        guard let api = store.api else { return }
        loading = true
        defer { loading = false }
        do {
            async let m = api.macRaw()
            async let v = api.send("/api/vault", timeout: 20)
            let (raw, data) = try await (m, v)
            mac = try JSONDecoder().decode(MacPage.self, from: raw)
            log = (try? JSONDecoder().decode(MacLogPage.self, from: raw))?.log ?? []
            guardState = try JSONDecoder().decode(MacGuardPage.self, from: data).mac
            logins = (try? JSONDecoder().decode(LoginsEnvelope.self, from: data))?.logins
            if let logins { ItemVaults.learn(logins) }
            error = nil
            // Paired, but the Mac's logins key is not added yet (Face ID was cancelled, or the app opened for it): ask
            // once per visit, with Face ID only.
            myKey = MacGuardKey.existingPublicKey()
            if !triedAdd, busy == nil, confirmLogins == nil, let g = guardState, pairedHere(g), let k = MacGuardKey.pairedLoginsKey, g.loginsMac != k, logins?.macToAdd != nil {
                triedAdd = true
                Task { await addMacLogins(k) }
            }
        } catch { if !quiet { self.error = error.localizedDescription } }
    }

    private func closing() async {
        guard let api = store.api else { return }
        busy = "closing"
        defer { busy = nil }
        do {
            let r = try await api.macClosing()
            note = (true, r.moving == 0 ? tr("No chat runs on your computer: close it whenever you like.") : r.working > 0 ? (r.moving == 1 ? tr("Moving 1 chat to the server: working ones finish their step, push and go on there (up to a minute).") : tr("Moving {n} chats to the server: working ones finish their step, push and go on there (up to a minute).", ["n": r.moving])) : (r.moving == 1 ? tr("Moving 1 chat to the server.") : tr("Moving {n} chats to the server.", ["n": r.moving])))
        } catch {
            note = (false, error.localizedDescription)
        }
    }

    private func setMacAuto(on: Bool) async {
        guard let api = store.api else { return }
        let before = mac?.auto
        mac?.auto = MacAuto(on: on)
        do {
            mac?.auto = try await api.setMacAuto(on: on)
        } catch {
            mac?.auto = before
            note = (false, error.localizedDescription)
        }
    }
}

/// The Mac part of /api/vault.
struct MacGuardPage: Decodable { var mac: VaultMac? }
