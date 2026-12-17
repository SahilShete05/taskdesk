import SwiftUI

/// A Bot's page on the phone (docs/bots.md; the web's Bot settings, web/Bots.tsx BotSettings): its state, its work list
/// (what it does now, what waits, Done folded), its routines (what each checks, the last run; pause, resume,
/// run now), its name, face, job, company and team in the org, budget and level, and End Bot. On a shared server also
/// its people (who works with it, who it asks), its owner (hand it over to someone on its team) and, for the person it
/// is offered to, Take it over / No. Opens from the stat tiles over a Bot's chat. Every change is a task action (`bot`,
/// `take-bot`, `rename`, `pause-job`, `resume-job`, `run-job`), the same calls as the web.
struct BotSheet: View {
    let taskId: String
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var face = ""
    @State private var pickFace = false
    @State private var name = ""
    @State private var job = ""
    @State private var budget = ""
    @State private var level = 1
    @State private var company = ""
    @State private var unit = ""
    /// Shared server: the other people on its team, who it asks and how (web Team), and whose it is (web Owner).
    @State private var team: [String] = []
    @State private var manager = ""
    @State private var notify = "manager"
    @State private var owner = ""
    @State private var routeQuestions = "owner"
    @State private var loaded = false
    @State private var busy: String?
    @State private var confirmEnd = false
    @State private var workTitle = ""
    @State private var removing: TaskItem.WorkItem?

    private var b: BotStats? { store.bot(taskId) }
    private var task: TaskItem? { store.task(taskId) }
    private var jobs: [TaskItem.Workflow.Job] { task?.workflow?.jobs ?? [] }
    /// The routines with a stable row id: their own id, else their place.
    private var jobRows: [(key: String, job: TaskItem.Workflow.Job)] {
        jobs.enumerated().map { i, j in (key: j.id.map { id in "id:\(id)" } ?? "#\(i)", job: j) }
    }
    private var budgetValue: Double? { budget.trimmingCharacters(in: .whitespaces).isEmpty ? 0 : Double(budget.replacingOccurrences(of: ",", with: ".")) }
    private var changed: Bool {
        guard let b else { return false }
        if face != b.bot.face || name.trimmingCharacters(in: .whitespaces) != b.bot.name || job.trimmingCharacters(in: .whitespacesAndNewlines) != b.bot.job || budgetValue != b.bot.budget || level != b.bot.level { return true }
        if company.trimmingCharacters(in: .whitespaces) != (b.bot.company ?? "") || unit.trimmingCharacters(in: .whitespaces) != (b.bot.unit ?? "") { return true }
        guard store.multiplayer else { return false }
        return Set(team) != Set(b.bot.team ?? []) || managerSent != b.bot.manager || notify != (b.bot.notify ?? "manager") || offer
    }
    private var me: String? { store.me?.person }
    private var taskOwner: String { task?.owner ?? "" }
    /// Whose it is now, or whom it is offered to: what the Owner picker starts on.
    private var ownerWas: String { task?.ownerOffer?.to ?? taskOwner }
    /// Another owner: an offer, theirs once they take it over. Back to the owner: the offer is taken back.
    private var offer: Bool { store.multiplayer && !owner.isEmpty && owner != ownerWas }
    /// The manager as the server takes it: nil when it is the owner or not on the team (web Bots.tsx save).
    private var managerSent: String? { !manager.isEmpty && manager != taskOwner && team.contains(manager) ? manager : nil }
    /// The person the Bot is offered to sees Take it over / No.
    private var offeredToMe: Bool { store.multiplayer && !taskOwner.isEmpty && me != nil && task?.ownerOffer?.to == me }
    /// The owner may hand it over.
    private var iOwnIt: Bool { store.multiplayer && !taskOwner.isEmpty && taskOwner == me }
    private func personName(_ id: String) -> String { store.personName(id) ?? id }
    /// The people of the server sorted by name, `keep` picks which.
    private func people(_ keep: (String) -> Bool) -> [PersonItem] {
        store.people.values.filter { keep($0.id) }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    /// The person's own Bots (not fixed Bots like the assistant or Inbox manager) for the suggestions.
    private var ownBots: [BotStats] { store.bots.filter { !$0.isFixed } }
    private var valid: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && !job.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && budgetValue != nil }

    var body: some View {
        NavigationStack {
            Form {
                if let b {
                    Section {
                        LabeledContent(tr("State"), value: b.stateText)
                        if let m = b.bot.metric?.text { LabeledContent(tr("Outcome"), value: m) }
                        LabeledContent(tr("Spend"), value: b.spendText)
                        if let c = b.aiCost { LabeledContent(tr("AI use this week"), value: BotStats.money(c)) }
                    }
                    if offeredToMe { takeOverSection }
                    workSection
                    Section {
                        if jobs.isEmpty { Text(tr("No routine: it wakes up only when you write to it.")).foregroundStyle(Palette.inkMuted) }
                        // A routine's own id (its place only for one without): a routine removed above another never hands its row over.
                        ForEach(jobRows, id: \.key) { r in routine(r.job) }
                    } header: { Text(tr("Routines")) } footer: { Text(tr("Run now starts a wake-up at once. A paused routine does not run and costs nothing.")) }
                    Section("Bot") {
                        HStack(spacing: 10) {
                            Button { pickFace = true } label: { BotFaceView(face: face.isEmpty ? BotGlyph.defaultFace : face, size: 30) }
                                .buttonStyle(.plain).accessibilityLabel(tr("Change the icon"))
                                .popover(isPresented: $pickFace) { BotFacePicker(face: $face).padding(18).presentationCompactAdaptation(.popover) }
                            Divider()
                            TextField(tr("Name"), text: $name).textInputAutocapitalization(.words)
                        }
                        TextField(tr("What it owns, in one or two sentences"), text: $job, axis: .vertical).lineLimit(2 ... 6)
                    }
                    Section {
                        LabeledContent(tr("Company")) {
                            HStack(spacing: 6) {
                                TextField(tr("e.g. Acme"), text: $company).multilineTextAlignment(.trailing).textInputAutocapitalization(.words)
                                    .accessibilityLabel(tr("Company"))
                                suggestions(BotSheet.companies(ownBots) + ["Personal"], label: tr("Company")) { company = $0 }
                            }
                        }
                        LabeledContent(tr("Team")) {
                            HStack(spacing: 6) {
                                TextField(tr("e.g. Engineering / Platform"), text: $unit).multilineTextAlignment(.trailing).textInputAutocapitalization(.words)
                                    .accessibilityLabel(tr("Team"))
                                suggestions(BotSheet.units(ownBots), label: tr("Team")) { unit = $0 }
                            }
                        }
                    } footer: {
                        Text(tr("Group Bots by company or area on All Bots and in the sidebar") + ". " + tr("Its team in your org. Use / for a subteam, e.g. Engineering / Platform. All Bots shows each company as a tree of teams."))
                    }
                    Section {
                        HStack {
                            Text(tr("Budget"))
                            Spacer()
                            Text("$").foregroundStyle(Palette.inkMuted)
                            TextField("0", text: $budget).keyboardType(.decimalPad).multilineTextAlignment(.trailing).frame(width: 90)
                            Text(tr("a month")).foregroundStyle(Palette.inkMuted)
                        }
                        Picker(tr("Level"), selection: $level) {
                            ForEach(BotStats.levels.indices, id: \.self) { i in Text("\(i) · \(BotStats.levels[i])").tag(i) }
                        }
                    } footer: {
                        Text(tr("Budget: company spend it may decide on (domains, tools), not AI use; 0 = every payment is a card first. Level: what it may do without asking; everything above it becomes a card."))
                    }
                    if iOwnIt { ownerSection }
                    if store.multiplayer { teamSection }
                    if !b.isFixed {
                        Section {
                            Button(tr("End Bot…"), role: .destructive) { confirmEnd = true }.disabled(busy != nil)
                        } footer: { Text(tr("The chat and its routines stay; it is a normal chat again.")) }
                    }
                } else {
                    Text(tr("This is no longer a Bot.")).foregroundStyle(Palette.inkMuted)
                }
            }
            .navigationTitle(b.map { BotGlyph.title($0.bot.face, $0.bot.name) } ?? "Bot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Close")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) { Task { await save() } }.disabled(!changed || !valid || busy != nil).shimmer(busy == "save")
                }
            }
            .confirmationDialog(tr("End the Bot? The chat and its routines stay."), isPresented: $confirmEnd, titleVisibility: .visible) {
                Button(tr("End Bot"), role: .destructive) { Task { await end() } }
            }
            .onAppear(perform: fill)
            // Opened before the Bots were loaded (the app just started): fill once they are there.
            .onChange(of: store.bots) { _, _ in fill() }
        }
    }

    /// The names in use as a menu next to a free-text field ("Company", "Team"); picking one fills the field.
    @ViewBuilder private func suggestions(_ names: [String], label: String, pick: @escaping (String) -> Void) -> some View {
        if !names.isEmpty {
            Menu {
                ForEach(names, id: \.self) { n in Button(n == "Personal" ? tr("Personal") : n) { pick(n) } }
            } label: {
                Image(systemName: "chevron.down.circle").foregroundStyle(Palette.inkMuted)
            }
            .accessibilityLabel(tr("Suggestions: {field}", ["field": label]))
        }
    }

    /// The person the Bot was offered to: take it over, or say no (web Bots.tsx TakeOver).
    private var takeOverSection: some View {
        Section {
            HStack(spacing: 10) {
                Button { Task { await take(no: false) } } label: { Text(tr("Take it over")).frame(maxWidth: .infinity) }
                    .buttonStyle(InkButtonStyle())
                Button { Task { await take(no: true) } } label: { Text(tr("No")).frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                if busy == "take" { ShimmerMark() }
            }
            .disabled(busy != nil)
        } header: {
            Text(tr("{name} hands this Bot over to you", ["name": personName(taskOwner)]))
        } footer: {
            Text(tr("It then runs as you, with your accounts and logins; its cards, approvals and to-dos come to you, and {name} leaves it. The open chats it started for {name} come along. Its routines pause: resume them after a look.", ["name": personName(taskOwner)]))
        }
    }

    /// Whose Bot it is: picking someone on its team offers it to them on Save (web Bots.tsx Owner).
    private var ownerSection: some View {
        let choices = people { $0 == taskOwner || team.contains($0) }
        return Section {
            Picker(tr("Owner"), selection: $owner) {
                ForEach(choices) { p in Text(p.name).tag(p.id) }
            }
            if offer && owner != taskOwner {
                Picker(tr("Also change where questions go to?"), selection: $routeQuestions) {
                    Text(tr("Send to {name}", ["name": personName(owner)])).tag("owner")
                    Text(tr("Keep current")).tag("keep")
                }
            }
        } footer: {
            Text(owner != taskOwner
                ? tr("Save offers it to {name}. Once {name} takes it over, it runs as {name} with their accounts and logins, its cards, approvals and to-dos go to them, and you leave it. Files in your home stay there.", ["name": personName(owner)])
                : choices.count > 1 ? tr("To hand it over, pick someone on its team.") : tr("To hand it over, put the person on its team first."))
        }
    }

    /// Who works with the Bot (they see it and write in its thread like a group chat), who it asks, and whether it asks
    /// only the manager or everyone on the team (web Bots.tsx Team).
    private var teamSection: some View {
        let others = people { $0 != taskOwner }
        let crew = ([taskOwner] + team).filter { !$0.isEmpty }
        return Group {
            Section {
                Toggle(isOn: .constant(true)) { Text(tr("{name} · owner", ["name": personName(taskOwner)])) }
                    .disabled(true)
                    .accessibilityHint(tr("The owner is always on the team"))
                ForEach(others) { p in
                    Toggle(p.name, isOn: Binding(get: { team.contains(p.id) }, set: { _ in flip(p.id) }))
                }
            } header: { Text(tr("People")) }
            if !team.isEmpty {
                Section {
                    Picker(tr("Who it asks"), selection: $notify) {
                        Text(tr("Ask the manager")).tag("manager")
                        Text(tr("Ask everyone")).tag("team")
                    }
                    .pickerStyle(.segmented)
                    if notify == "manager" {
                        Picker(tr("Manager"), selection: $manager) {
                            ForEach(crew, id: \.self) { id in Text(personName(id)).tag(id) }
                        }
                    }
                } header: {
                    Text(tr("When it needs someone"))
                } footer: {
                    Text(tr("Everyone on the team sees the Bot and writes in its thread like in a group chat; it knows who wrote what.") + " "
                        + (notify == "manager" ? tr("Its cards go to {name}'s Needs you.", ["name": personName(manager.isEmpty ? taskOwner : manager)]) : tr("Its cards go to everyone's Needs you; the first answer counts.")))
                }
            }
        }
    }

    /// On or off the team; a manager who leaves it gives the job back to the owner, as on the web.
    private func flip(_ id: String) {
        let next = team.contains(id) ? team.filter { $0 != id } : team + [id]
        team = next
        if !next.contains(manager), manager != taskOwner { manager = taskOwner }
        // An owner pick who left the team: back to whose it is.
        if owner != taskOwner, !next.contains(owner) { owner = taskOwner }
    }

    private func routine(_ j: TaskItem.Workflow.Job) -> some View {
        let id = j.id ?? ""
        let paused = j.paused != nil
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(CronText.words(j.cron)).font(.body.weight(.medium))
                Spacer()
                Text(paused ? tr("Paused") : j.nextRunAt.map { tr("Next {when}", ["when": BotStats.when($0)]) } ?? "").font(.caption).foregroundStyle(paused ? Palette.danger : Palette.inkMuted)
            }
            if let n = j.title, !n.isEmpty { Text(n).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(1) } else if let p = j.prompt, !p.isEmpty { Text(p).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(2) }
            if let a = j.about, !a.isEmpty { Text(a).font(.caption).foregroundStyle(Palette.ink) }
            if let l = j.last {
                Label(l.text.isEmpty ? (l.end == "quiet" ? tr("Nothing new") : l.end == "failed" ? tr("Failed") : tr("Reported")) : l.text, systemImage: "circle.fill")
                    .labelStyle(LastRunStyle(color: l.end == "failed" ? Palette.danger : l.end == "quiet" ? Palette.live : Palette.info, when: BotStats.when(l.at)))
                    .font(.caption).foregroundStyle(l.end == "failed" ? Palette.danger : Palette.inkMuted).lineLimit(2)
            }
            HStack(spacing: 10) {
                Button { Task { await act("run-job", id) } } label: { Label(tr("Run now"), systemImage: "play.fill") }
                    .disabled(b?.working == true || busy != nil)
                Button { Task { await act(paused ? "resume-job" : "pause-job", id) } } label: { Label(paused ? tr("Resume") : tr("Pause"), systemImage: paused ? "arrow.clockwise" : "pause.fill") }
                    .disabled(busy != nil)
                if !store.multiplayer || iOwnIt {
                    RoutineEdit(job: j) { action, body in
                        Task {
                            busy = id
                            defer { busy = nil }
                            await store.run(taskId, action, body: body)
                        }
                    }.disabled(busy != nil || store.offline)
                }
                if busy == id { ShimmerMark() }
            }
            .buttonStyle(.bordered).controlSize(.small).disabled(id.isEmpty)
        }
        .padding(.vertical, 2)
    }

    private var workSection: some View {
        let w = task?.workSorted ?? []
        let open = w.filter { $0.status != "done" }, done = w.filter { $0.status == "done" }
        return Section {
            HStack {
                TextField(tr("Add work"), text: $workTitle)
                Button { changeWork(["title": workTitle.trimmingCharacters(in: .whitespacesAndNewlines), "status": "backlog"], clear: true) } label: {
                    Image(systemName: "plus.circle.fill")
                }.buttonStyle(.borderless).accessibilityLabel(tr("Add work"))
                    .disabled(workTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.disabled(busy != nil || store.offline)
            if open.isEmpty { Text(tr("Nothing in progress or waiting.")).foregroundStyle(Palette.inkMuted) }
            ForEach(open) { workRow($0) }
            if !done.isEmpty {
                DisclosureGroup(tr("Done ({n})", ["n": done.count])) { ForEach(done) { workRow($0) } }.foregroundStyle(Palette.inkMuted)
            }
        } header: { Text(tr("Work")) }
        .confirmationDialog(removing?.title ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { w in
            Button(tr("Remove"), role: .destructive) { changeWork(["id": w.id, "remove": true]) }
        }
    }

    private func changeWork(_ body: [String: Any], clear: Bool = false) {
        busy = "work"
        Task {
            defer { busy = nil }
            if await store.run(taskId, "work", body: body), clear { workTitle = "" }
        }
    }

    /// One item of the work list: a status dot, the title (a link when it has one), its note and who asked.
    private func workRow(_ w: TaskItem.WorkItem) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            StatusMark(w.status == "done" ? .done : w.status == "doing" ? .progress : .todo, size: .inline,
                       label: w.status == "done" ? tr("Done") : w.status == "doing" ? tr("In progress") : tr("Backlog"))
                .firstLineCentered(.body)
            VStack(alignment: .leading, spacing: 2) {
                if let u = w.url.flatMap(URL.init(string:)) { Link(w.title, destination: u).foregroundStyle(Palette.ink) } else { Text(w.title) }
                if let n = w.note, !n.isEmpty { Text(n).font(.caption).foregroundStyle(Palette.inkMuted) }
                if let f = w.from, !f.isEmpty { Text(tr("from {source}", ["source": f])).font(.caption2).foregroundStyle(Palette.inkMuted) }
            }
            Spacer()
            Menu {
                if w.status != "doing" { Button(tr("In progress")) { changeWork(["id": w.id, "status": "doing"]) } }
                if w.status != "done" { Button(tr("Done")) { changeWork(["id": w.id, "status": "done"]) } }
                if w.status != "backlog" { Button(tr("Backlog")) { changeWork(["id": w.id, "status": "backlog"]) } }
                Button(tr("Remove"), role: .destructive) { removing = w }
            } label: { Image(systemName: "ellipsis.circle") }
                .buttonStyle(.borderless).accessibilityLabel(tr("More")).disabled(busy != nil || store.offline)
        }
        .padding(.vertical, 1)
    }

    private func fill() {
        guard !loaded, let b else { return }
        loaded = true
        face = b.bot.face
        name = b.bot.name
        job = b.bot.job
        budget = b.bot.budget == 0 ? "" : BotStats.money(b.bot.budget).replacingOccurrences(of: "$", with: "")
        level = b.bot.level
        company = b.bot.company ?? ""
        unit = b.bot.unit ?? ""
        team = b.bot.team ?? []
        manager = b.bot.manager ?? taskOwner
        notify = b.bot.notify ?? "manager"
        owner = ownerWas
    }

    private func act(_ action: String, _ jobId: String) async {
        busy = jobId
        defer { busy = nil }
        await store.run(taskId, action, body: ["jobId": jobId])
    }

    private func save() async {
        guard let b, let budgetValue else { return }
        busy = "save"
        defer { busy = nil }
        let f = face.trimmingCharacters(in: .whitespaces), n = name.trimmingCharacters(in: .whitespaces)
        var body: [String: Any] = ["face": f, "name": n, "job": job.trimmingCharacters(in: .whitespacesAndNewlines), "budget": budgetValue, "level": level,
                                   "company": company.trimmingCharacters(in: .whitespaces), "unit": unit.trimmingCharacters(in: .whitespaces)]
        if store.multiplayer {
            body["team"] = team
            body["manager"] = managerSent ?? NSNull()
            body["notify"] = notify
            if offer {
                body["owner"] = owner
                if owner != taskOwner { body["routeQuestions"] = routeQuestions }
            }
        }
        guard await store.run(taskId, "bot", body: body) else { return }
        // The title follows the name while it is still the Bot's own ("🤖 Name"), like when the Bot was made.
        if let t = task, t.title == BotGlyph.title(b.bot.face, b.bot.name), BotGlyph.title(f, n) != t.title { await store.run(taskId, "rename", body: ["title": BotGlyph.title(f, n)]) }
        dismiss()
    }

    /// Take the offered Bot over, or say no (`take-bot`, server handover.ts).
    private func take(no: Bool) async {
        busy = "take"
        defer { busy = nil }
        if await store.run(taskId, "take-bot", body: no ? ["no": true] : [:]) { dismiss() }
    }

    /// The companies in use, A-Z ("Personal" not counted: it has its own group; web Bots.tsx companiesOf).
    static func companies(_ bots: [BotStats]) -> [String] {
        let names = bots.compactMap { $0.bot.company?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && $0.lowercased() != "personal" }
        return Array(Set(names)).sorted { $0.localizedCompare($1) == .orderedAscending }
    }

    /// The teams in use with every level above them ("Engineering" and "Engineering / Platform"), A-Z (web unitsOf).
    static func units(_ bots: [BotStats]) -> [String] {
        var out: [String] = []
        for b in bots {
            let parts = (b.bot.unit ?? "").split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            for i in parts.indices {
                let u = parts[0 ... i].joined(separator: " / ")
                if !out.contains(where: { $0.lowercased() == u.lowercased() }) { out.append(u) }
            }
        }
        return out.sorted { $0.localizedCompare($1) == .orderedAscending }
    }

    private func end() async {
        busy = "end"
        defer { busy = nil }
        if await store.run(taskId, "bot", body: ["off": true]) { dismiss() }
    }
}

/// The last run of a routine: a colored dot, its words, and when.
private struct LastRunStyle: LabelStyle {
    let color: Color
    let when: String
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            configuration.icon.font(.system(size: 6)).foregroundStyle(color)
            configuration.title
            Text("· \(when)").foregroundStyle(Palette.inkMuted)
        }
    }
}

/// A cron line in a few words ("Every day 07:00", "Every 30 min"); anything unusual shows as it is.
enum CronText {
    static func words(_ cron: String) -> String {
        let p = cron.split(separator: " ").map(String.init)
        guard p.count == 5 else { return cron }
        let (m, h, dom, mon, dow) = (p[0], p[1], p[2], p[3], p[4])
        guard dom == "*", mon == "*" else { return cron }
        if h == "*", let n = m.split(separator: "/").last.flatMap({ Int($0) }), m.hasPrefix("*/") { return tr("Every {n} min", ["n": n]) }
        if h == "*", let mm = Int(m) { return tr("Every hour at :{min}", ["min": String(format: "%02d", mm)]) }
        if m.allSatisfy(\.isNumber), let mm = Int(m) {
            if h.hasPrefix("*/"), let n = Int(h.dropFirst(2)) { return tr("Every {n} h at :{min}", ["n": n, "min": String(format: "%02d", mm)]) }
            let hours = h.split(separator: ",").compactMap { Int($0) }
            guard !hours.isEmpty, hours.count == h.split(separator: ",").count else { return cron }
            let times = hours.map { String(format: "%02d:%02d", $0, mm) }.joined(separator: ", ")
            switch dow {
            case "*": return tr("Every day {time}", ["time": times])
            case "1-5": return tr("Weekdays {time}", ["time": times])
            default:
                let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map { tr($0) }
                let days = dow.split(separator: ",").compactMap { Int($0) }
                guard !days.isEmpty, days.allSatisfy({ (0 ... 7).contains($0) }) else { return cron }
                return "\(days.map { names[$0] }.joined(separator: ", ")) \(times)"
            }
        }
        return cron
    }
}

private struct RoutineEdit: View {
    let job: TaskItem.Workflow.Job
    let act: (String, [String: Any]) -> Void
    @State private var renaming = false
    @State private var deleting = false
    @State private var name = ""

    var body: some View {
        if let id = job.id, !id.isEmpty {
            Menu {
                Button(tr("Rename")) { name = job.title ?? ""; renaming = true }
                Button(tr("Delete"), role: .destructive) { deleting = true }
            } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel(tr("More"))
                .alert(tr("Name of this schedule"), isPresented: $renaming) {
                    TextField(tr("Name"), text: $name)
                    Button(tr("Rename")) { act("schedule-title", ["jobId": id, "title": name]) }
                    Button(tr("Cancel"), role: .cancel) {}
                }
                .confirmationDialog(job.title ?? CronText.words(job.cron), isPresented: $deleting, titleVisibility: .visible) {
                    Button(tr("Delete"), role: .destructive) { act("unschedule", ["jobId": id]) }
                }
        }
    }
}
