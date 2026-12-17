import SwiftUI

// The cards (docs/cards.md): the dock between the chat and the reply box, the folded cards in the chat, the
// "Answer ready" pill and the "Up next" bar.

/// An option, step or chip with its index on the card (the index the server wants).
struct Indexed<T>: Identifiable {
    let id: Int
    let value: T
}

/// A remind option or step: its index, label and when.
struct RemindItem: Identifiable {
    let id: Int
    let label: String
    let at: String?
    var atMs: Double? = nil
}

/// One option in the dock: the first (recommended) one dark, the others quiet. With text in the reply box it reads
/// "EU + note" and the dark one says "Send".
struct DockOption: View {
    let label: String
    var description: String? = nil
    let primary: Bool
    /// A small tag on the right ("Recommended", "New chat").
    var tag: String? = nil
    var tagIcon: String? = nil
    /// The reply box has text: the option sends it along.
    var note = false
    /// The label while `note` is on; nil: "{label} + note".
    var noteLabel: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    // Long labels wrap; they never end in "…".
                    Text(note ? (noteLabel ?? tr("{label} + note", ["label": label])) : label).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                        .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    if let d = description, !d.isEmpty, !note {
                        Text(d).font(.caption).opacity(0.72).multilineTextAlignment(.leading)
                            .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if note && primary {
                    Text(tr("Send")).font(.caption.weight(.semibold)).opacity(0.8)
                } else if let tag {
                    HStack(spacing: 3) {
                        if let tagIcon { Image(systemName: tagIcon).font(.caption2.weight(.bold)) }
                        Text(tag)
                    }
                    .font(.caption.weight(.medium)).opacity(0.75).fixedSize()
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .foregroundStyle(primary ? Palette.onInk : Palette.ink)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
    }
}

/// The agent's remind options or steps: one row of small bell chips ("🔔 Fri 9:35"), not big buttons.
struct BellChips: View {
    let items: [RemindItem]
    let tap: ((Int) -> Void)?

    var body: some View {
        if !items.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(items) { item in
                    let when = RemindTime.tag(item.at, atMs: item.atMs)
                    Button { tap?(item.id) } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "bell").font(.system(size: 10, weight: .semibold))
                            Text(when.isEmpty ? item.label : when).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, 10).padding(.vertical, 4).frame(minHeight: 28)
                        .background(Palette.surfaceHover, in: Capsule())
                        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                        .foregroundStyle(Palette.ink)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressableStyle())
                    .disabled(tap == nil)
                    .accessibilityLabel(tr("{label}, remind {when}", ["label": item.label, "when": when]))
                }
            }
        }
    }
}

/// A question card in the dock: question, context (3 lines), the options (tap = send, single choice unless `multi`),
/// remind chips, commands with Run, the server browser button, links and media. No text field: the reply box answers;
/// a card with several questions (`more`) shows them as pages with Other and its text field (DockPages).
struct DockAskCard: View {
    let event: ChatEvent
    var taskId: String? = nil
    /// Shared server: the owner of a teammate's task ("Needs Alice").
    var owner: String? = nil
    /// The reply box has text: options read "X + note".
    let note: Bool
    /// One option (by index), sent at once (with the note, if any).
    let pick: (Int) -> Void
    /// Several options (a `multi` card).
    let pickMany: ([Int]) -> Void
    /// A question on an option (its index; the text, nil or empty: "Explain this option"): the answer shows in the card.
    var explain: ((Int, String?) -> Void)? = nil
    var remindOption: ((Int) -> Void)? = nil
    /// Runs a command of the card (`card-command`); returns what happened, or throws.
    var run: ((Int) async throws -> String)? = nil
    var runSecret: ((Int) -> Void)? = nil
    /// Sends the card's form (ask_user `fields`), or all answers of a card with several questions (`more`, MultiAsk.text), as one answer.
    var answer: ((String) -> Void)? = nil
    @State private var picked: [Int] = Picks.demo
    @State private var ran: [Int: String] = [:]
    /// The option whose question field is open ("?").
    @State private var asking: Int?

    private var options: [Indexed<Option>] { (event.options ?? []).enumerated().filter { !$0.element.isRemind }.map { Indexed(id: $0.offset, value: $0.element) } }
    private var reminds: [RemindItem] { (event.options ?? []).enumerated().filter { $0.element.isRemind }.map { RemindItem(id: $0.offset, label: $0.element.label, at: $0.element.at, atMs: $0.element.atMs) } }
    /// Several questions (ask_user `more`): one page each, sent together (DockPages; web Dock.tsx `paged`).
    private var paged: Bool { answer != nil && MultiAsk.paged(event) }
    private var multi: Bool { !paged && event.multi == true && options.count > 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                CardHead(icon: event.approval != nil ? "lock.fill" : "questionmark", title: event.approval != nil ? (owner.map { tr("Needs {name}'s passkey", ["name": $0]) } ?? tr("Needs your passkey")) : (owner.map { tr("Needs {what}", ["what": $0]) } ?? tr("Needs you")), strong: true)
                if event.canDismissOffer {
                    Button { pick(1) } label: {
                        Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle())
                    }.accessibilityLabel(tr("Not now"))
                }
            }
            if !paged {
                Text(Markdown.inline(event.question ?? "")).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            if let c = event.context, !c.isEmpty {
                Markdown(text: c, card: true).font(.subheadline).foregroundStyle(Palette.inkMuted)
            }
            if let fields = event.fields, !fields.isEmpty, let answer { CardForm(cardId: event.id, fields: fields, send: answer) }
            MediaList(paths: event.mediaPaths)
            if let page = event.browser, !page.isEmpty { LiveBrowserButton(url: page, taskId: taskId) }
            if let a = event.approval { ApprovalButton(approval: a, open: event.answered != true && event.closed == nil) }
            if paged, let answer {
                DockPages(event: event, send: answer)
            } else if !options.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    VStack(spacing: 0) {
                        ForEach(Array(options.enumerated()), id: \.element.id) { idx, item in
                            let i = item.id
                            let o = item.value
                            // An approval card's button is its main action; "Approved" is only the fallback.
                            let first = i == options.first?.id && event.approval == nil
                            let recommended = first && !o.label.localizedCaseInsensitiveContains("recommend")
                            if idx > 0 {
                                let prevFirst = idx == 1 && event.approval == nil
                                Rectangle().fill(prevFirst ? Color.clear : Palette.line).frame(height: 0.5)
                            }
                            HStack(spacing: 4) {
                                DockOption(label: o.label, description: o.description, primary: first, tag: recommended ? tr("Recommended") : nil,
                                           note: note && !multi) {
                                    if multi { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } else { pick(i) }
                                }
                                .contextMenu {
                                    if let explain { Button(tr("Explain"), systemImage: "questionmark.bubble") { explain(i, nil) } }
                                }
                                if multi {
                                    Button { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } label: {
                                        Checkbox(on: picked.contains(i), style: .title3, onInk: first)
                                            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                    }
                                    .buttonStyle(PressableStyle())
                                    .accessibilityLabel(picked.contains(i) ? tr("Picked") : tr("Pick"))
                                }
                                if explain != nil { ExplainButton(onDark: first, asked: !CardQA.questions(event.qa, option: i).isEmpty) { withAnimation(Motion.tap) { asking = asking == i ? nil : i } } }
                            }
                            .background(first ? Palette.ink : (picked.contains(i) ? Palette.surfaceHover : Color.clear))
                            if asking == i, let explain {
                                AskField(onSend: { text in explain(i, text) }, onClose: { asking = nil })
                            }
                            QuestionThread(qa: event.qa, option: i)
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
                    if multi && !picked.isEmpty {
                        Button {
                            let p = picked
                            picked = []
                            pickMany(p)
                        } label: {
                            Label(note ? tr("Send {n} + note", ["n": picked.count]) : tr("Send {n}", ["n": picked.count]), systemImage: "paperplane.fill")
                                .font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(Palette.ink, in: Capsule())
                                .foregroundStyle(Palette.onInk)
                        }
                        .buttonStyle(PressableStyle())
                    }
                }
            }
            BellChips(items: reminds, tap: remindOption)
            if let cmds = event.commands, !cmds.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(cmds.enumerated()), id: \.offset) { i, c in commandRow(i, c) }
                }
            }
            LinkChips(links: CardParts.extraLinks(event.plainLinks, in: [event.question, event.context]))
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .onAppear { if multi { Picks.demoSend { let p = picked; picked = []; if !p.isEmpty { pickMany(p) } } } }
    }

    /// A command: its label and line, and Run (`card-command`). Secret ones need the web's terminal.
    @ViewBuilder private func commandRow(_ i: Int, _ c: CommandItem) -> some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(c.where == "mac" ? tr("On your computer · {label}", ["label": c.label]) : c.label).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                Text(c.command).font(.caption.monospaced()).lineLimit(2).foregroundStyle(Palette.ink)
                if let r = ran[i] { Text(r).font(.caption).foregroundStyle(Palette.inkFaint) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button { UIPasteboard.general.string = c.command } label: {
                Image(systemName: "doc.on.doc").frame(width: 44, height: 44).contentShape(Rectangle())
            }.accessibilityLabel(tr("Copy the command"))
            if c.secret == true, c.where != "mac", let runSecret {
                Button(tr("Run")) { runSecret(i) }.buttonStyle(.bordered)
            } else if c.secret == true {
                Text(tr("Run it on the web")).font(.caption).foregroundStyle(Palette.inkFaint).multilineTextAlignment(.trailing).frame(width: 70)
            } else if let run {
                Button {
                    ran[i] = tr("Starting…")
                    Task {
                        do { ran[i] = try await run(i) } catch { ran[i] = error.localizedDescription }
                    }
                } label: {
                    Text(c.where == "mac" ? tr("Run on computer") : tr("Run")).font(.caption.weight(.semibold))
                        .padding(.horizontal, 12).frame(height: 30)
                        .background(Palette.ink, in: Capsule())
                        .foregroundStyle(Palette.onInk)
                        .fixedSize()
                }
                .buttonStyle(PressableStyle())
                .disabled(ran[i] != nil)
            }
        }
        .padding(8)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

/// The open done card in the dock: "✓ Done", the summary (3 lines, "more"), the to-dos as a checklist, the next steps as
/// one list (first one dark, boxes to send several together, "?" to explain), Archive below, remind chips, links.
struct DockDoneCard: View {
    let event: ChatEvent
    /// Archive is the owner's (and not there for an archived task).
    let canArchive: Bool
    var archiveLabel = "Archive"
    /// The reply box has text: the steps send it along.
    let note: Bool
    let archive: () -> Void
    let next: (Int) -> Void
    let nextMany: ([Int]) -> Void
    let tick: (Int, Bool) -> Void
    /// A question on a next step (its index; the text, nil or empty: "Explain this next step"): the answer shows in the card.
    var explain: ((Int, String?) -> Void)? = nil
    var remind: ((Int) -> Void)? = nil
    @State private var picked: [Int] = Picks.demo
    /// The next step whose question field is open ("?").
    @State private var asking: Int?

    private var steps: [Indexed<NextStep>] { (event.nextSteps ?? []).enumerated().filter { $0.element.kind != "remind" }.map { Indexed(id: $0.offset, value: $0.element) } }
    private var reminds: [RemindItem] { (event.nextSteps ?? []).enumerated().filter { $0.element.kind == "remind" }.map { RemindItem(id: $0.offset, label: $0.element.label, at: $0.element.at, atMs: $0.element.atMs) } }
    private var todos: [TodoItem] { event.todos ?? [] }
    private var openTodos: Int { todos.filter { $0.done != true }.count }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardHead(icon: "checkmark", title: tr("Done"), strong: false)
            Markdown(text: event.summary ?? "", card: true).font(.callout).foregroundStyle(Palette.ink)
            MediaList(paths: event.mediaPaths)
            if !todos.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(todos.enumerated()), id: \.offset) { i, t in
                        let done = t.done == true
                        Button { tick(i, !done) } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Checkbox(on: done, style: .callout)
                                Text(t.text).font(.callout).multilineTextAlignment(.leading)
                                    .strikethrough(done).foregroundStyle(done ? Palette.inkMuted : Palette.ink)
                                Spacer(minLength: 0)
                            }
                            .padding(.vertical, 4)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            // The next steps as one list, the first (recommended) one dark; several can be ticked and sent together.
            if !steps.isEmpty {
                Text(tr("Next steps")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                VStack(alignment: .leading, spacing: 8) {
                    VStack(spacing: 0) {
                        ForEach(Array(steps.enumerated()), id: \.element.id) { idx, item in
                            let i = item.id
                            let s = item.value
                            let first = i == steps.first?.id
                            if idx > 0 {
                                Rectangle().fill(idx == 1 ? Color.clear : Palette.line).frame(height: 0.5)
                            }
                            HStack(spacing: 4) {
                                DockOption(label: s.label, description: s.description, primary: first,
                                           tag: s.kind == "new" ? tr("New chat") : nil, tagIcon: s.kind == "new" ? "plus" : nil, note: note) { next(i) }
                                    .contextMenu { if let explain { Button(tr("Explain"), systemImage: "questionmark.bubble") { explain(i, nil) } } }
                                if steps.count > 1 {
                                    Button { withAnimation(.snappy) { Picks.toggle(i, in: &picked) } } label: {
                                        Checkbox(on: picked.contains(i), style: .title3, onInk: first)
                                            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                    }
                                    .buttonStyle(PressableStyle())
                                    .accessibilityLabel(picked.contains(i) ? tr("Picked") : tr("Pick"))
                                }
                                if explain != nil { ExplainButton(onDark: first, step: true, asked: !CardQA.questions(event.qa, option: i).isEmpty) { withAnimation(Motion.tap) { asking = asking == i ? nil : i } } }
                            }
                            .background(first ? Palette.ink : (picked.contains(i) ? Palette.surfaceHover : Color.clear))
                            if asking == i, let explain {
                                AskField(placeholder: tr("Your question on this next step. Empty asks for an explanation"), onSend: { text in explain(i, text) }, onClose: { asking = nil })
                            }
                            QuestionThread(qa: event.qa, option: i)
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
                    if !picked.isEmpty {
                        Button {
                            let p = picked
                            picked = []
                            nextMany(p)
                        } label: {
                            Label(note ? tr("Send {n} together + note", ["n": picked.count]) : tr("Send {n} together", ["n": picked.count]), systemImage: "paperplane.fill")
                                .font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(Palette.ink, in: Capsule())
                                .foregroundStyle(Palette.onInk)
                        }
                        .buttonStyle(PressableStyle())
                    }
                }
            }
            // With only reminders the first one is the main button, before Archive (an archived task gets no
            // reminder; web/dock.ts doneSteps `main`). Archive is dark only when the agent suggests nothing else.
            let remindMain = steps.isEmpty && !reminds.isEmpty
            let archiveMain = steps.isEmpty && reminds.isEmpty
            if remindMain || canArchive {
                // The buttons wrap onto a new line where the card is narrow (an iPhone, the iPad's split view).
                // Large text can wrap within a button too. The to-dos note gets its own line under them.
                VStack(alignment: .leading, spacing: 6) {
                    FlowLayout(spacing: 10) {
                        if remindMain, let first = reminds.first {
                            Button { remind?(first.id) } label: {
                                Label(RemindTime.when(first.at, atMs: first.atMs).map { tr("Remind me {when}", ["when": RemindTime.text($0)]) } ?? first.label, systemImage: "bell")
                                    .font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                                    .padding(.horizontal, 16).padding(.vertical, 6).frame(minHeight: 38)
                                    .background(Palette.ink, in: Capsule())
                                    .foregroundStyle(Palette.onInk)
                            }
                            .buttonStyle(PressableStyle())
                            .disabled(remind == nil)
                            .accessibilityLabel(tr("{label}, remind {when}", ["label": first.label, "when": RemindTime.tag(first.at, atMs: first.atMs)]))
                        }
                        if canArchive {
                            Button(action: archive) {
                                Label(ArchiveWord.shown(archiveLabel), systemImage: "archivebox").font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                                    .padding(.horizontal, 16).padding(.vertical, 6).frame(minHeight: 38)
                                    .background(archiveMain ? Palette.ink : Palette.surfaceHover, in: Capsule())
                                    .overlay(Capsule().strokeBorder(archiveMain ? .clear : Palette.line, lineWidth: 1))
                                    .foregroundStyle(archiveMain ? Palette.onInk : Palette.ink)
                            }
                            .buttonStyle(PressableStyle())
                        }
                    }
                    if canArchive && openTodos > 0 {
                        Text(tr("Open to-dos stay in Your to-dos.")).font(.caption).foregroundStyle(Palette.inkFaint)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            BellChips(items: remindMain ? Array(reminds.dropFirst()) : reminds, tap: remind)
            LinkChips(links: CardParts.extraLinks(event.plainLinks, in: [event.summary]))
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .onAppear {
            if !picked.isEmpty { Picks.demoSend { let p = picked; picked = []; nextMany(p) } }
        }
    }
}

/// A Bot takeover offer as a card in the Bot's chat (server handover.ts, proposal kind "takeover"): only the person it
/// is offered to sees it and answers it (Take it over / No); the owner and the rest of the team only see the activity
/// row. The same rule as web/takeover.ts `proposalShown`; both run web/takeover.cases.json (TakeoverTests).
enum Takeover {
    /// A handover offered to `me` that waits for their answer (web/takeover.ts offeredToMe; takeover.cases.json
    /// `offered`): it heads my list with its own mark.
    static func offered(_ o: TaskItem.OwnerOffer?, status: String?, me: String?) -> Bool {
        guard let me, let o else { return false }
        return o.to == me && o.taken != true && status != "archived"
    }

    /// The replies of the card's two buttons (server routes/tasks.ts answerProposal).
    static let yes = "takeover-yes"
    static let no = "takeover-no"

    /// Whether a card with this proposal shows to `me` (nil: single-user, no person).
    static func shown(_ p: ChatEvent.Proposal?, me: String?) -> Bool {
        guard p?.kind == "takeover" else { return true }
        guard let me, !me.isEmpty else { return false }
        return p?.to == me
    }
}

/// "Taskdesk suggests": a merge, split, move, Mac or Bot takeover card as one slim bar with small buttons.
struct SuggestBar: View {
    let event: ChatEvent
    let pick: (Int) -> Void
    /// The card's tickbox (Report to Taskdesk): the person's tap, sent at once.
    var setTick: ((Bool) -> Void)? = nil
    @State private var ticked: Bool? = nil

    private var warns: Bool { ["risky-login", "hard-site", "site-blocked"].contains(event.proposal?.kind ?? "") }

    private var icon: String {
        switch event.proposal?.kind {
        case "merge": return "arrow.triangle.merge"
        case "split": return "arrow.triangle.branch"
        case "move": return "arrow.right.square"
        case "bug": return "ladybug"
        case "takeover": return "person.crop.circle.badge.checkmark"
        case "risky-login", "hard-site", "site-blocked": return "exclamationmark.triangle"
        default: return "desktopcomputer"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: icon).font(.system(size: 11, weight: .semibold))
                    .frame(width: 22, height: 22).background(Palette.surfaceStrong, in: Circle()).foregroundStyle(Palette.inkMuted)
                VStack(alignment: .leading, spacing: 1) {
                    Text(tr(warns ? "Taskdesk warns" : "Taskdesk suggests")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    Text(event.question ?? "").font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                }
                Spacer(minLength: 4)
                DockFoldButton()
            }
            if let brief = event.proposal?.splitText {
                DisclosureGroup(tr("Show the whole brief and why")) {
                    ScrollView {
                        Markdown(text: brief).font(.callout)
                        if let context = event.context {
                            let why = context.components(separatedBy: "\n\nThe new chat's brief:").first ?? ""
                            Text(why.components(separatedBy: "\n\nThe new task's brief:").first ?? "").font(.caption)
                        }
                    }.frame(maxHeight: 160)
                    Button(tr("Copy the brief")) { UIPasteboard.general.string = brief }
                }.font(.callout)
            }
            // A Bot takeover changes whose Bot it is: what that means stays on the card.
            if event.proposal?.kind == "takeover" || warns, let c = event.context, !c.isEmpty {
                Text(event.proposal?.kind == "site-blocked" ? (c.components(separatedBy: "\n\n").first ?? c) : c).font(.caption).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            // Wraps onto a second row when the buttons do not fit (a bug report offer has four).
            FlowLayout(spacing: 6) {
                ForEach(Array((event.options ?? []).enumerated()), id: \.offset) { i, o in
                    Button { pick(i) } label: {
                        Text(o.label).font(.caption.weight(.semibold)).lineLimit(1)
                            .padding(.horizontal, 12).frame(height: 30)
                            .background(i == 0 ? Palette.ink : Palette.surfaceHover, in: Capsule())
                            .overlay(Capsule().strokeBorder(i == 0 ? .clear : Palette.line, lineWidth: 1))
                            .foregroundStyle(i == 0 ? Palette.onInk : Palette.ink)
                    }
                    .buttonStyle(PressableStyle())
                }
            }
            if let t = event.tick {
                Toggle(isOn: Binding(get: { ticked ?? t.on }, set: { on in ticked = on; setTick?(on) })) {
                    Text(t.label == "Report to Taskdesk" ? tr("Report to Taskdesk") : t.label).font(.caption).foregroundStyle(Palette.inkMuted)
                }
                .toggleStyle(.switch).controlSize(.mini).tint(Palette.ink)
                if let h = t.hint { Text(tr(h)).font(.caption2).foregroundStyle(Palette.inkFaint) }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
    }

    /// What happened after a choice, for the Up next bar.
    static func result(_ event: ChatEvent, _ i: Int) -> String {
        if event.proposal?.kind == "bug" {
            switch event.options?[safe: i]?.reply {
            case "bug-github": return BugReport.githubText
            case "bug-send": return BugReport.sentText("sent")
            case "bug-never": return tr("No more bug report offers")
            default: return tr("Not now")
            }
        }
        if event.proposal?.kind == "takeover" {
            return event.options?[safe: i]?.reply == Takeover.no ? tr("Said no") : tr("Taken over")
        }
        guard i == 0 else { return tr("Sent: {label}", ["label": event.options?[safe: i]?.label ?? ""]) }
        switch event.proposal?.kind {
        case "split": return tr("Split into its own chat")
        case "merge": return tr("Merged")
        case "move": return tr("Moved")
        default: return tr("Sent")
        }
    }
}

/// The Archive button's word in the app's language: `TaskItem.archiveLabel` and the cards keep the English
/// ("Archive", "Back to Scheduled"); only the button shows it translated.
enum ArchiveWord {
    static func shown(_ label: String) -> String {
        switch label {
        case "Archive": return tr("Archive##verb")
        // "Back to Workflows": the label before the page was named Scheduled (older servers' cards).
        case "Back to Scheduled", "Back to Workflows": return tr("Back to Scheduled")
        default: return label
        }
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}

/// Redraws only when what it shows changed (`.equatable()` in the chat; see EventView's `==`): `toggle` is a new
/// closure on every redraw of the chat but always does the same.
extension FoldedCard: Equatable {
    static func == (a: FoldedCard, b: FoldedCard) -> Bool {
        a.event == b.event && a.answer == b.answer && a.open == b.open && a.owner == b.owner && a.answeredBy == b.answeredBy
    }
}

/// An answered or closed card (or an older done card) in the chat: one quiet line; a tap unfolds it.
struct FoldedCard: View {
    let event: ChatEvent
    /// How the person answered it (the next message after the card).
    var answer: PastAnswer? = nil
    let open: Bool
    var owner: String? = nil
    var answeredBy: String? = nil
    let toggle: () -> Void

    var body: some View {
        if event.kind == "done" { doneLine } else { askCard }
    }

    /// A past done card: folded to the summary's first sentence and the picked step(s) with the note (as on the web);
    /// a tap shows the whole card.
    @ViewBuilder private var doneLine: some View {
        if open {
            VStack(alignment: .leading, spacing: 8) {
                Button(action: { withAnimation(.snappy) { toggle() } }) {
                    HStack {
                        Spacer()
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel(tr("Fold the card"))
                DoneCard(event: event)
                if let note = answer?.note, !note.isEmpty {
                    Text(note).font(.subheadline).foregroundStyle(Palette.inkMuted)
                        .padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
                }
            }
        } else {
            let steps = (event.chosenMany ?? event.chosen.map { [$0] } ?? []).compactMap { i -> String? in
                guard let s = event.nextSteps?[safe: i] else { return nil }
                return s.kind == "new" ? tr("{label} (new chat)", ["label": s.label]) : s.label
            }
            let note = answer?.note ?? ""
            Button(action: { withAnimation(.snappy) { toggle() } }) {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.inkFaint)
                        Text(DoneCard.headline(event.summary ?? "")).font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    if !steps.isEmpty {
                        (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" " + steps.joined(separator: " · ")).font(.footnote.weight(.semibold))
                            + Text(note.isEmpty ? "" : "  " + note).font(.footnote).foregroundStyle(Palette.inkMuted))
                            .foregroundStyle(Palette.ink).lineLimit(3).padding(.leading, 15)
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(tr("Shows the card"))
        }
    }

    /// A past question card: folded to the question and what was picked (with the note) or that the answer is the
    /// message below; a tap shows the whole card with its options (web: AskCard in Chat.tsx).
    @ViewBuilder private var askCard: some View {
        if open {
            AskCard(event: event, owner: owner, answeredBy: answeredBy, answer: answer, fold: { withAnimation(.snappy) { toggle() } })
        } else {
            Button(action: { withAnimation(.snappy) { toggle() } }) {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "questionmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Palette.inkFaint)
                        Text(event.question ?? "").font(.footnote.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    PastAnswerLine(event: event, answer: answer).padding(.leading, 15)
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(tr("Shows the card"))
        }
    }
}

/// An approval card's main action: the passkey page of another site in Safari's in-app view (SFSafariViewController:
/// Safari's own passkeys, iCloud Keychain, for that site's origin). The sheet closes by itself once the card is no
/// longer open (Taskdesk saw the approval, or the person tapped Approved on another device).
struct ApprovalButton: View {
    let approval: ApprovalInfo
    let open: Bool
    @State private var showing = false

    var body: some View {
        // Drawn again every 30 s, so a request that runs out shows as expired without a server round.
        TimelineView(.periodic(from: .now, by: 30)) { ctx in content(gone: approval.gone(now: ctx.date)) }
            .sheet(isPresented: $showing) {
                if let url = URL(string: approval.url) { SafariView(url: url).ignoresSafeArea() }
            }
            .onChange(of: open) { _, now in if !now { showing = false } }
            .onChange(of: approval.expired) { _, now in if now != nil { showing = false } }
    }

    private func clock(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(date: .omitted, time: .shortened)
    }

    @ViewBuilder private func content(gone: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(LocalizedStringKey(tr("{label} waits for your passkey", ["label": "**" + (approval.label ?? tr("This approval")) + "**"]))).font(.subheadline)
                .foregroundStyle(Palette.ink)
            Button { showing = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "lock.fill")
                    Text(tr("Approve with passkey")).font(.subheadline.weight(.semibold))
                    Spacer(minLength: 4)
                    Text(approval.host).font(.caption).opacity(0.7).lineLimit(1)
                }
                .padding(.horizontal, 14).frame(height: 44)
                .foregroundStyle(Palette.onInk)
                .background(Palette.ink, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .disabled(!open || gone || URL(string: approval.url) == nil)
            .opacity(gone ? 0.45 : 1)
            if gone {
                Text(tr("The request expired at {time}. Pick New request below for a fresh one.", ["time": clock(approval.expires ?? approval.expired ?? 0)]))
                    .font(.caption.weight(.medium)).foregroundStyle(Palette.warn)
            } else {
                Text((approval.expires.map { tr("Valid until {time}.", ["time": clock($0)]) + " " } ?? "") + (approval.check != nil ? tr("This card closes by itself once you approved.") : tr("Tap Approved below when you are done.")))
                    .font(.caption).foregroundStyle(Palette.inkMuted)
            }
        }
        .padding(12)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// How a past card was answered, in one or two lines: the picked option(s) and the note, the written answer below,
/// or why it closed.
struct PastAnswerLine: View {
    let event: ChatEvent
    let answer: PastAnswer?

    var body: some View {
        let opts = event.options ?? []
        if let why = event.closed {
            Text(tr("No longer needed") + (why.isEmpty ? "" : " · " + why)).font(.footnote).foregroundStyle(Palette.inkMuted).lineLimit(2)
        } else if event.approval?.done != nil {
            (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" " + tr("Approved with your passkey")).font(.footnote.weight(.semibold)))
                .foregroundStyle(Palette.ink)
        } else if event.byOrchestrator == true {
            Text(tr("Answered by Taskdesk")).font(.footnote).foregroundStyle(Palette.inkMuted)
        } else if let a = answer, !a.picked.isEmpty {
            let labels = a.picked.compactMap { opts[safe: $0]?.label }.joined(separator: " · ")
            (Text(Image(systemName: "checkmark")).font(.caption2.weight(.bold)) + Text(" " + labels).font(.footnote.weight(.semibold))
                + Text(a.note.isEmpty ? "" : "  " + a.note).font(.footnote).foregroundStyle(Palette.inkMuted))
                .foregroundStyle(Palette.ink).lineLimit(3)
        } else if answer != nil {
            Text(tr("You replied below")).font(.footnote).foregroundStyle(Palette.inkMuted)
        }
    }
}

/// What a person's message after a card means for it (web/dock.ts `readAnswer`): the option(s) it picked and the note
/// after them, or a written answer (no picks).
struct PastAnswer: Hashable {
    let eventId: String
    let text: String
    let picked: [Int]
    let note: String

    static func read(eventId: String, options: [Option], text: String) -> PastAnswer {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let replies = options.map { $0.isRemind ? "" : ($0.reply ?? $0.label).trimmingCharacters(in: .whitespacesAndNewlines) }
        let several = "I pick several of the options:\n"
        if t.hasPrefix(several) {
            let parts = t.dropFirst(several.count).components(separatedBy: "\n\n")
            let picked = (parts.first ?? "").split(separator: "\n").compactMap { l -> Int? in
                let r = l.hasPrefix("- ") ? String(l.dropFirst(2)) : String(l)
                return replies.firstIndex { !$0.isEmpty && $0 == r.trimmingCharacters(in: .whitespaces) }
            }
            if !picked.isEmpty {
                return PastAnswer(eventId: eventId, text: text, picked: picked, note: parts.dropFirst().joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
        // The longest reply first: "Send" must not win over "Send and archive".
        for i in replies.indices.filter({ !replies[$0].isEmpty }).sorted(by: { replies[$0].count > replies[$1].count }) {
            let r = replies[i]
            if t == r { return PastAnswer(eventId: eventId, text: text, picked: [i], note: "") }
            if t.hasPrefix(r + "\n\n") {
                return PastAnswer(eventId: eventId, text: text, picked: [i], note: String(t.dropFirst(r.count)).trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
        return PastAnswer(eventId: eventId, text: text, picked: [], note: "")
    }

    /// A question mark outside code and links: the text asks something (web/dock.ts `asksSomething`).
    static func asksSomething(_ text: String) -> Bool {
        text.replacingOccurrences(of: "```[\\s\\S]*?```|`[^`]*`|https?://\\S+", with: "", options: .regularExpression).contains("?")
    }

    /// A side question while a choice card is open (web/dock.ts `sideQuestion`): the message asks something (a "?"
    /// outside code and links), picks none of the card's options, and the card has options to click. It answers no
    /// card: the card stays open for the pick after it.
    static func sideQuestion(card: ChatEvent, text: String) -> Bool {
        let options = card.options ?? []
        let wantsText = card.input != nil || (options.allSatisfy(\.isRemind) && (card.commands ?? []).isEmpty && (card.browser ?? "").isEmpty)
        if card.proposal != nil || wantsText { return false }
        if !asksSomething(text) { return false }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // The answers of a card with several questions repeat the questions (and their "?"): an answer.
        if MultiAsk.isPagedAnswer(card, t) { return false }
        // A pick (also "option + note" with a "?" in the note) is an answer.
        let replies = options.filter { !$0.isRemind }.map { ($0.reply ?? $0.label).trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        if replies.contains(where: { t == $0 || t.hasPrefix($0 + "\n") }) { return false }
        return read(eventId: "", options: options, text: t).picked.isEmpty
    }
}

/// Above the reply box while the open card is scrolled out of sight: what waits; a tap scrolls to the card's top.
struct DockLine: View {
    let text: String
    /// "chevron.down": the line back to the card further down; "chevron.up": the folded open card, which opens here.
    var icon: String = "chevron.down"
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Dot(tone: .accent)
                Text(text).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                Spacer(minLength: 4)
                Image(systemName: icon).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            }
            .padding(.horizontal, 14).frame(height: 44)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.line))
        }
        .buttonStyle(PressableStyle())
    }
}

/// The "?" next to an option or a next step: opens the field for a question on it (CardQA.swift); the answer shows
/// under it in the card. A long-press on the option still asks for the plain explanation at once.
struct ExplainButton: View {
    var onDark = false
    /// Next to a done card's next step (else an option): the words of its label.
    var step = false
    /// It has questions already: the icon is filled.
    var asked = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: asked ? "questionmark.bubble.fill" : "questionmark").font(.system(size: 13, weight: .semibold))
                .foregroundStyle(onDark ? Palette.onInk.opacity(0.75) : Palette.inkFaint)
                .frame(minWidth: 40, minHeight: 40).contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(step ? tr("Ask about this next step") : tr("Ask about this option"))
    }
}

/// The open card folds to one line once the person sends something while it stays open (an Explain, a question): their
/// message and the agent's answer show right above it. The rules of web/dock.ts `sentAfterCard` and `cardFolded`, the
/// cases of web/cardfold.cases.json (CardFoldTests).
enum CardFold {
    /// The person's messages after the open card (not the agent's, Taskdesk's, or a voice message in which nothing was
    /// said; the phone's events leave out rewound ones).
    static func sentAfter(_ events: [ChatEvent], card: String) -> Int {
        guard let at = events.firstIndex(where: { $0.id == card }) else { return 0 }
        // A question on a card (`cardQ`, CardQA.swift) shows inside the card with its answer: it folds nothing.
        return events[(at + 1)...].filter { e in
            e.kind == "user" && (e.by == "person" || e.by == "coordinator") && e.voice?.state != "empty" && e.cardQ == nil
        }.count
    }

    /// `fold`: a card folded at once by a tap on this phone; `opened`: the card the person opened again and how many
    /// messages were after it then.
    static func folded(card: String, sent: Int, fold: String?, opened: (id: String, n: Int)?) -> Bool {
        if let o = opened, o.id == card, o.n == sent, fold != card { return false }
        return sent > 0 || fold == card
    }
}

/// The open done card (web/dock.ts `movesOn`): a person's message after it moves the work on, unless it is a question
/// only ("wait"), an Explain, one the agent only answered, or a voice message in which nothing was said (the service
/// gives it to nobody). The phone's events leave out rewound ones.
enum DockRules {
    static func movesOn(_ e: ChatEvent) -> Bool {
        e.kind == "user" && (e.handover == true || (e.by != "system" && e.by != "orchestrator")) && e.explain != true && e.asks != true && e.mode != "wait" && e.voice?.state != "empty"
    }
}

/// A card's small form (ask_user `fields`): one field per value, one Send for all. The message says "label: value"
/// per line (CardParts.fieldsReply), like the web's CardFields.
struct CardForm: View {
    let cardId: String
    let fields: [CardFieldItem]
    let send: (String) -> Void
    @State private var values: [String] = []
    @FocusState private var focus: Int?

    private var ready: Bool { values.contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(fields.enumerated()), id: \.offset) { i, f in
                VStack(alignment: .leading, spacing: 5) {
                    Text(f.label).font(.caption.weight(.medium)).foregroundStyle(Palette.ink)
                    let binding = Binding(get: { i < values.count ? values[i] : "" }, set: { v in if i < values.count { values[i] = v } })
                    Group {
                        if f.kind == "long" {
                            TextField(f.placeholder ?? "", text: binding, axis: .vertical).lineLimit(3...6)
                        } else if f.kind == "code" {
                            TextField(f.placeholder ?? "", text: binding)
                                .font(.title3.monospaced()).textContentType(.oneTimeCode)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                        } else {
                            TextField(f.placeholder ?? "", text: binding).autocorrectionDisabled()
                        }
                    }
                    .focused($focus, equals: i)
                    .padding(.horizontal, 11).padding(.vertical, 9)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(focus == i ? Palette.inkFaint : Palette.line, lineWidth: focus == i ? 1 : 0.5))
                }
            }
            HStack {
                Spacer()
                Button { send(CardParts.fieldsReply(fields.map(\.label), values)) } label: {
                    Label(tr("Send"), systemImage: "paperplane.fill")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(height: 34)
                        .background(ready ? Palette.ink : Palette.surfaceStrong, in: Capsule())
                        .foregroundStyle(ready ? Palette.onInk : Palette.inkFaint)
                }
                .buttonStyle(PressableStyle())
                .disabled(!ready)
            }
        }
        .onAppear {
            guard values.count != fields.count else { return }
            // What was typed stays as a draft of this card (CardDrafts): leaving the task never loses it.
            if let kept = CardDrafts.load(cardId, "fields", as: [String].self), kept.count == fields.count { values = kept } else { values = fields.map { $0.value ?? "" } }
        }
        .onChange(of: values) { _, v in
            guard v.count == fields.count else { return }
            CardDrafts.save(cardId, "fields", v.contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } ? v : nil)
        }
    }
}
