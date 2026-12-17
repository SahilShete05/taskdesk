import SwiftUI

/// Settings › Maintenance, its first two blocks (SettingsTree.Care, web/settings.cases.json): the updates (on a server
/// their state and Update now; on a single computer the care run's line), then Update settings (for an admin automatic
/// updates and the channel; the version and how far it is behind). Above them, when this app is not on the server's
/// channel, One track. Sections only: CareView puts them on top of its Form. Android's CarePage (ui/CarePage.kt) shows
/// the same blocks; the words come from ServerInfo (web/serverinfo.ts).
struct ServerUpdatesSections: View {
    @EnvironmentObject var store: Store
    /// Settings › Maintenance's care state: its updates line where the phone is not paired with a server.
    let care: CareStatus?
    @State private var update: ServerUpdate?
    @State private var version: VersionInfo?
    @State private var track: TrackReport?
    @Environment(\.openURL) private var openURL
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?
    /// Update settings › Versions (GET /api/devices) and Your computers (GET /api/mac's paired computers).
    @State private var devices: [SeenDevice]?
    @State private var computers: [MacPage.Paired] = []
    /// The computer whose Update now was just asked for (its answer, with the guard's approval, can take a while).
    @State private var updatingMac: String?
    /// Update now's steps (web/updateprogress.ts): the feed, when the person asked (ms) and the server's state then.
    @State private var progress: UpdateFeed?
    @State private var askedAt: Double = 0
    @State private var before: UpdateBefore?
    @State private var startedAt = Date()
    @State private var following = false
    /// The first read of the server's state ended (or failed): until then the updates block shimmers.
    @State private var loaded = false
    private let timer = Timer.publish(every: 5, on: .main, in: .common).autoconnect()
    private typealias C = SettingsTree.Care

    var body: some View {
        Group {
            if let note {
                Section { ResultLabel(text: note.text, ok: note.ok) }
            }
            if let t = track, t.mismatch { trackSection(t) }
            if let p = progress { progressSection(p) }
            if Host.isServer, let u = update {
                updates(u)
            } else if Host.isServer, !loaded, store.pairing?.isDemo != true {
                Section { SkeletonRows(count: 2, trailing: .value) }
            } else if let c = care {
                let up = CareRules.updateLine(c.update)
                Section {
                    LabeledContent(tr(C.updates)) {
                        Text(up.text).foregroundStyle(up.warn ? Color.orange : .secondary).multilineTextAlignment(.trailing)
                    }
                }
            }
            updateSettings
            computersSection
            versionsSection
        }
        // Another server became current: what the blocks show is read again from it.
        .task(id: store.pairing?.id) {
            update = nil; version = nil; track = nil; note = nil; devices = nil; computers = []; progress = nil
            loaded = false
            await load()
            loaded = true
        }
        .onReceive(timer) { _ in
            // An update that runs on one of the computers: its steps, read again with the computers.
            if Host.isServer, computers.contains(where: { $0.info?.update.map { !CareRules.ended($0) } ?? false }), let api = store.api {
                Task { computers = (try? await api.mac())?.macs ?? computers }
            }
            // An update that runs (started here, on another device or by the timer): its steps, followed every 2 s.
            if !following, update?.pending == true || update?.state == "updating" || update?.state == "waiting" {
                askedAt = Date().timeIntervalSince1970 * 1000
                before = nil
                startedAt = Date()
                follow()
            }
        }
    }

    /// Update now's steps (the web's update panel, web/UpdateProgress.tsx): its steps, a progress bar, what happens now
    /// and how long it runs. "Updated" and "Up to date" go after 2 s; a failure stays until closed.
    @ViewBuilder private func progressSection(_ f: UpdateFeed) -> some View {
        let v = CareRules.updateView(f)
        let color: Color = v.tone == "failed" ? .red : v.tone == "done" ? .green : Palette.live
        Section {
            HStack {
                Text(v.title).font(.headline)
                Spacer()
                if v.tone == "busy" {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(clock(ctx.date.timeIntervalSince(startedAt))).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
            HStack(spacing: 6) {
                ForEach(Array(v.steps.enumerated()), id: \.offset) { i, s in
                    if i > 0 { Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary) }
                    Text(s.label)
                        .font(.caption.weight(s.state == "now" ? .semibold : .regular))
                        .foregroundStyle(s.state == "todo" ? Color.secondary : s.state == "now" ? color : Palette.ink)
                }
            }
            ProgressView(value: v.percent, total: 100)
                .tint(color)
                .opacity(v.moving ? 0.7 : 1)
                .accessibilityLabel(tr("Update progress"))
            VStack(alignment: .leading, spacing: 2) {
                Text(v.line)
                if let d = v.detail, !d.isEmpty { Text(d).font(.footnote).foregroundStyle(.secondary) }
            }
            if v.tone == "failed" {
                Button(tr("Try again")) { startUpdate() }.disabled(store.offline)
                Button(tr("Close")) { progress = nil }
            }
        } header: { Text(tr("Update progress")) }
    }

    private func clock(_ s: TimeInterval) -> String {
        let n = max(0, Int(s))
        return String(format: "%d:%02d", n / 60, n % 60) // i18n-ignore: a time
    }

    /// Update now: the steps show at once; the server's answer says where it stood, then it is read every 2 s.
    private func startUpdate() {
        guard let api = store.api else { return }
        askedAt = Date().timeIntervalSince1970 * 1000
        before = nil
        startedAt = Date()
        progress = UpdateFeed(where: "server", phase: "starting")
        Task {
            busy = true
            defer { busy = false }
            do {
                let s = try await api.askServerUpdate(["now": true])
                update = s
                before = CareRules.serverBefore(s)
                follow()
            } catch {
                progress = UpdateFeed(where: "server", phase: "failed", message: error.localizedDescription)
            }
        }
    }

    /// Reads the server's update state every 2 s until the update ended (or 30 minutes passed without an end).
    private func follow() {
        guard !following else { return }
        following = true
        Task { @MainActor in
            defer { following = false }
            while true {
                guard let api = store.api else { return }
                let f: UpdateFeed
                do {
                    let s = try await api.serverUpdate()
                    update = s
                    f = CareRules.serverFeed(s, askedAt: askedAt, before: before)
                } catch {
                    // The service restarts during the install: unreachable for a moment.
                    f = CareRules.serverFeed(nil, askedAt: askedAt, unreachable: ["installing", "restarting"].contains(progress?.phase ?? ""))
                }
                let over = Date().timeIntervalSince1970 * 1000 - askedAt > 30 * 60_000
                progress = over && !CareRules.ended(f) ? nil : f
                if CareRules.ended(f) || over {
                    if f.phase != "failed" {
                        try? await Task.sleep(nanoseconds: 2_000_000_000)
                        if progress == f { progress = nil }
                    }
                    await load()
                    return
                }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    /// Update settings › Your computers: the update channel of Taskdesk on each paired computer (a Mac's service, the
    /// desktop app on Windows and Linux); the person picks it here, the computer switches it itself.
    @ViewBuilder private var computersSection: some View {
        if Host.isServer, !computers.isEmpty {
            Section {
                ForEach(computers) { m in
                    if m.canSwitchChannel {
                        Picker(m.label, selection: Binding(get: { ServerInfo.channelId(m.info?.channel) }, set: { c in
                            if c != ServerInfo.channelId(m.info?.channel) { Task { await pickChannel(m, c) } }
                        })) {
                            ForEach(ServerInfo.channels, id: \.id) { c in Text(c.label).tag(c.id) }
                        }
                        .disabled(busy || store.offline)
                        if m.canUpdate { computerUpdateRow(m) }
                    } else {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(m.label)
                            Text(m.online == true ? tr("Taskdesk there is too old to switch its channel from here: update it there first") : tr("Offline: open Taskdesk there to switch its channel"))
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            } header: { Text(tr("Your computers")) } footer: {
                Text(tr("The update channel of Taskdesk on each of your computers; the computer switches it itself"))
            }
        }
    }

    /// Update now on that computer: its own install updates to the newest version of its channel; the steps show
    /// here as the computer reports them. Off while it runs, when it is up to date, and offline.
    @ViewBuilder private func computerUpdateRow(_ m: MacPage.Paired) -> some View {
        let feed = m.info?.update
        let running = feed.map { !CareRules.ended($0) } ?? false
        let upToDate = m.info?.available == false
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                if let f = feed {
                    let v = CareRules.updateView(f)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(v.line).font(.subheadline)
                        if let d = v.detail, !d.isEmpty { Text(d).font(.caption).foregroundStyle(.secondary) }
                    }
                } else if upToDate {
                    Text(tr("Taskdesk there is up to date")).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                Button {
                    Task { await updateComputer(m) }
                } label: {
                    Text(running ? tr("Updating…") : upToDate ? tr("Up to date") : tr("Update now"))
                }
                .buttonStyle(.bordered)
                .busy(updatingMac == m.id)
                .disabled(busy || store.offline || running || upToDate || updatingMac != nil)
            }
            if let f = feed, running {
                let v = CareRules.updateView(f)
                ProgressView(value: v.percent, total: 100)
                    .tint(v.tone == "failed" ? .red : Palette.live)
                    .opacity(v.moving ? 0.7 : 1)
                    .accessibilityLabel(tr("Update progress"))
            }
        }
    }

    private func updateComputer(_ m: MacPage.Paired) async {
        guard let api = store.api else { return }
        updatingMac = m.id
        defer { updatingMac = nil }
        do {
            let state = try await api.updateComputer(mac: m.id)
            switch state {
            case "latest": note = (true, tr("Taskdesk on {computer} is up to date", ["computer": m.label]))
            case "package": note = (true, tr("Taskdesk on {computer} is updated by its system's package manager (sudo apt upgrade or sudo dnf upgrade)", ["computer": m.label]))
            default: note = (true, tr("Updating Taskdesk on {computer}…", ["computer": m.label]))
            }
            computers = (try? await api.mac())?.macs ?? computers
        } catch {
            note = (false, error.localizedDescription)
        }
    }

    /// Update settings › Versions: which Taskdesk version runs where, and on which channel (the web's Versions list).
    @ViewBuilder private var versionsSection: some View {
        if let list = devices, !list.isEmpty {
            let rows = CareRules.deviceRows(list)
            Section {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                    LabeledContent {
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(r.version).font(.footnote.monospaced())
                            if let c = r.channel {
                                Text(c).font(.caption.weight(.semibold)).foregroundStyle(r.mismatch ? Color.orange : tone(r.tone))
                            }
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.title)
                            Text(r.what).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            } header: { Text(tr("Versions")) } footer: {
                Text(rows.contains { $0.mismatch } ? tr("The Taskdesk version and update channel of each of your devices that talked to this server in the last 30 days") + " " + tr("Not on the server's channel: keep server, desktop app and phone on one channel (Settings › Maintenance)") : tr("The Taskdesk version and update channel of each of your devices that talked to this server in the last 30 days"))
            }
        }
    }

    private func tone(_ t: String) -> Color {
        switch t {
        case "ok": return .green
        case "now": return Palette.live
        default: return .secondary
        }
    }

    private func pickChannel(_ m: MacPage.Paired, _ c: String) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let now = try await api.setComputerChannel(c, mac: m.id)
            note = (true, tr("{computer} follows {channel} from its next update (never back to an older version)", ["computer": m.label, "channel": ServerInfo.channelName(now)]))
            await load()
        } catch {
            note = (false, error.localizedDescription)
        }
    }

    /// Update settings: for an admin automatic updates and the channel, for everyone the version and how far it is behind.
    @ViewBuilder private var updateSettings: some View {
        let v = version ?? update?.version
        let u = Host.isServer ? update : nil
        if u?.installed == true || v?.commit != nil {
            Section {
                if let u, u.installed {
                    if u.admin == true {
                        Toggle(tr("Update automatically"), isOn: Binding(get: { u.auto != false }, set: { on in
                            Task { await ask(["auto": on], done: on ? tr("Automatic updates on") : tr("Automatic updates paused (Update now still works)")) }
                        }))
                        .tint(Palette.live)
                        .disabled(busy || store.offline)
                        Picker(tr("Channel"), selection: Binding(get: { ServerInfo.channelId(u.channel) }, set: { c in
                            if c != ServerInfo.channelId(u.channel) {
                                Task { await ask(["channel": c], done: tr("Channel: {channel}. The server follows it from the next check.", ["channel": ServerInfo.channelName(c)])) }
                            }
                        })) {
                            ForEach(ServerInfo.channels, id: \.id) { c in Text(c.label).tag(c.id) }
                        }
                        .disabled(busy || store.offline)
                    } else {
                        LabeledContent(tr("Update automatically"), value: u.auto == false ? tr("Paused") : tr("On"))
                    }
                }
                if let v, let c = v.commit {
                    LabeledContent(tr("Running")) {
                        HStack(spacing: 6) {
                            Text(ServerInfo.serverVersion(v.version, commit: c) ?? String(c.prefix(7))).font(.body.monospaced())
                            if let at = v.at { Text("· \(Date(timeIntervalSince1970: at / 1000), format: .dateTime.day().month())") } // i18n-ignore: a date only
                        }
                    }
                    if let app = ServerInfo.thisApp { LabeledContent(tr("This app"), value: app) }
                    // When the person can switch the channel above, don't show a duplicate display-only Channel row (#1325).
                    if !(Host.isServer && ServerInfo.canSwitchChannel(update)) {
                        LabeledContent(tr("Channel"), value: ServerInfo.channelName(update?.channel ?? v.channel))
                    }
                    LabeledContent(tr("Newest"), value: ServerInfo.behindLabel(v.behind?.commits) ?? tr("Up to date"))
                }
            } header: { Text(tr(C.updateSettings)) } footer: {
                Text(updateSettingsNote(u, v))
            }
        }
    }

    private func updateSettingsNote(_ u: ServerUpdate?, _ v: VersionInfo?) -> String {
        var parts: [String] = []
        if let u, u.installed {
            if u.admin == true {
                parts.append(tr("Checks every 5 minutes and installs a new version by itself. While chats work, a restart waits: at most one every 15 minutes") + ". " + (ServerInfo.channels.first { $0.id == ServerInfo.channelId(u.channel) }?.tip ?? ""))
            } else {
                parts.append(u.admins?.isEmpty == false ? tr("{admins} can change the channel and automatic updates.", ["admins": u.admins!.joined(separator: ", ")]) : tr("An admin of the server can change the channel and automatic updates."))
            }
        }
        if let b = v?.behind, b.commits > 0, let latest = b.latest {
            parts.append(tr("Compared with the newest Taskdesk of its channel on GitHub ({latest}).", ["latest": latest]))
        }
        return parts.joined(separator: " ")
    }

    /// The updates of a server, first on the page: their state and Update now (everyone of the server). Automatic updates
    /// and the channel are in Update settings.
    @ViewBuilder private func updates(_ u: ServerUpdate) -> some View {
        Section {
            if let l = ServerInfo.updateLabel(u) {
                LabeledContent(tr(C.updates)) {
                    Text(l.text).foregroundStyle(l.tone == "warn" ? Color.orange : l.tone == "now" ? Palette.live : .secondary)
                }
            }
            // Says that nobody has to update by hand (web: the Updates row of Settings › Maintenance).
            if u.installed && u.auto != false && u.state != "failed" {
                Text(tr("Updates itself")).font(.footnote).foregroundStyle(.secondary)
            }
            if u.state == "waiting" {
                LabeledContent(tr("Why it waits"), value: waitLine(u))
            }
            if u.state == "failed", let m = u.message, !m.isEmpty {
                Text(m).font(.footnote).foregroundStyle(.secondary)
            }
            if let at = u.checkedAt {
                LabeledContent(tr("Last check")) { Text(Date(timeIntervalSince1970: at / 1000), style: .relative) }
            }
            if u.installed {
                Button {
                    startUpdate()
                } label: {
                    HStack {
                        Text(u.state == "waiting" ? tr("Update now, chats resume") : tr("Update now"))
                        Spacer()
                    }
                }
                .shimmer(busy)
                .disabled(busy || store.offline || u.pending == true || u.state == "updating" || (progress.map { !CareRules.ended($0) } ?? false))
            }
        } footer: {
            if !u.installed {
                Text(tr("Automatic updates are not set up on this server yet. Once as root on the server: sudo /opt/taskdesk-deploy/scripts/update-server.sh. After that every update goes through Taskdesk."))
            } else if u.admin != true {
                Text(tr("Everyone of the server can update it now."))
            }
        }
    }

    /// SERVER = DESKTOP = MOBILE: this app is not on the server's channel. Switching moves the server and the desktop app
    /// to this app's channel (an admin; the desktop app follows the server); or move this app: store, beta or the team's test.
    @ViewBuilder private func trackSection(_ t: TrackReport) -> some View {
        Section {
            Label(t.warning ?? tr("This app is not on the server's channel."), systemImage: "exclamationmark.triangle")
                .foregroundStyle(Color.orange).font(.subheadline)
            ForEach(Array(t.actions.enumerated()), id: \.offset) { _, a in
                if a.kind == "switch", let c = a.channel {
                    Button(a.label) { Task { await ask(["channel": c], done: tr("Channel: {name}. The server and the desktop app follow it from the next check.", ["name": ServerInfo.channelName(c)])) } }
                        .disabled(busy || store.offline || update?.admin != true)
                } else if let u = a.url, let url = URL(string: u) {
                    Button(a.label) { openURL(url) }
                }
            }
        } header: { Text(tr("One track")) } footer: {
            Text(update?.admin == true ? tr("Server, desktop app and phone app belong on the same channel.") : tr("Server, desktop app and phone app belong on the same channel. Only an admin can switch the server and the desktop app."))
        }
    }

    private func waitLine(_ u: ServerUpdate) -> String {
        var s = u.working.map { $0 == 1 ? tr("1 chat works") : tr("{n} chats work", ["n": $0]) } ?? tr("Waits for no chat working")
        if let w = u.waitUntil { s += tr(", by {time} at the latest", ["time": Date(timeIntervalSince1970: w / 1000).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale))]) }
        return s
    }

    private func load() async {
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        if Host.isServer { update = try? await api.serverUpdate() }
        if update?.version == nil { version = try? await api.version() }
        track = try? await api.track()
        devices = try? await api.devices()
        if Host.isServer { computers = (try? await api.mac())?.macs ?? [] }
    }

    private func ask(_ body: [String: Any], done: String) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            var next = try await api.askServerUpdate(body)
            if let picked = body["channel"] as? String {
                // The server writes the channel request to disk and updates status.json asynchronously: show the picked channel right away.
                next.channel = picked
            }
            update = next
            note = (true, done)
            // The answer has no version: keep the one we have, and read it all again once the request is picked up.
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            await load()
        } catch {
            note = (false, error.localizedDescription)
        }
    }
}
