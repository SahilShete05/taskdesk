import SwiftUI

/// One side product's own switch, on the page of its domain (as the web's, web/features.ts): Developer tools on
/// Settings › App, the Personal assistant on Messenger apps, Passwords on Passwords and keys, Computer use on Your computer
/// and Inbox in Settings › App › Advanced. Each is off until it is in use (the personal assistant: a
/// linked messenger; Passwords: a vault; Developer tools: a task ran in a git folder) and the person's own switch wins
/// either way. Computer use is on until the person says no. Saved through GET/POST /api/settings/personal. Rows only:
/// it sits in its page's first block. `changed` hears the new facts (a page that shows more while it is on).
struct FeatureSwitch: View {
    @EnvironmentObject var store: Store
    let id: String
    var changed: ((FeatureFacts) -> Void)? = nil
    @State private var facts: FeatureFacts?
    @State private var error: String?

    private var feature: FeatureFacts.Feature? { FeatureFacts.all.first { $0.id == id } }

    var body: some View {
        Group {
            if let f = feature, let facts {
                VStack(alignment: .leading, spacing: 4) {
                    Toggle(tr(f.label), isOn: Binding(get: { facts.on(f.id) }, set: { on in Task { await set(f.id, on) } }))
                        .tint(Palette.live)
                    Text(error ?? (tr(f.about) + ". " + state(f.id, facts))).font(.caption).foregroundStyle(error == nil ? Color.secondary : Color.red)
                }
            } else if let f = feature {
                HStack { Text(tr(f.label)); Spacer(); if error == nil { Skeleton(width: 51, height: 31, radius: 16) } }
            }
        }
        .task { await load() }
    }

    /// The line under a switch: who set it, or why it is on or off by itself (the web's tooltip).
    private func state(_ id: String, _ f: FeatureFacts) -> String {
        if f.set[id] != nil { return tr("Set by you") }
        if f.used(id) {
            switch id {
            case "developer": return tr("On by itself: a chat ran in a git folder")
            case "computerUse": return tr("On until you turn it off")
            default: return tr("On by itself: in use")
            }
        }
        return id == "developer" ? tr("Off until a chat runs in a git folder") : tr("Off until you use it")
    }

    private func load() async {
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        do {
            let f = try await FeatureFacts.load(api)
            facts = f
            error = nil
            changed?(f)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Instant: the switch moves at once; a failed call moves it back and shows the error.
    private func set(_ id: String, _ on: Bool) async {
        guard let api = store.api, let before = facts else { return }
        facts?.set[id] = on
        error = nil
        do {
            let p = try await api.setPersonal("features", [id: on])
            facts?.set = p.features ?? [:]
            // The rest of the app follows at once (Developer: New task's folder, model and place; ListSettings).
            store.personal = p
            if let f = facts { changed?(f) }
        } catch {
            facts = before
            self.error = error.localizedDescription
        }
    }
}

/// What the side products' switches (FeatureSwitch) and the Settings list need to know (web/features.ts featureOn): the person's own
/// switches and what each side product is in use by. The assistant's and the passwords' use come from the same calls the
/// web reads (/api/chat, /api/whatsapp, /api/passwords), Developer's and the Inbox's from /api/settings/personal.
struct FeatureFacts: Equatable {
    struct Feature { let id: String; let label: String; let about: String }
    /// The web's FEATURES, in its order (the labels are the spec's rows on their pages).
    static let all: [Feature] = [
        Feature(id: "developer", label: SettingsTree.App.developer, about: "Folders and branches on New chat, the terminal, code changes, places, the machine list and model details"), // i18n-ignore: tr() where shown
        // EXPERIMENTAL BETA — NOT READY TO USE: Inbox is hidden by default. Opt in only in Settings › App › Advanced.
        Feature(id: "inbox", label: SettingsTree.App.inbox, about: "Experimental beta. Not ready to use. Agents sort incoming mail and chats and draft replies."), // i18n-ignore: tr() where shown
        Feature(id: "assistant", label: SettingsTree.Chats.assistant, about: "Talk to your agent from WhatsApp, Telegram, Slack, Discord or email"), // i18n-ignore: tr() where shown
        Feature(id: "passwords", label: SettingsTree.Passwords.passwords, about: "Taskdesk's own vaults: logins, cards and passkeys for agents and your phone"), // i18n-ignore: tr() where shown
        Feature(id: "computerUse", label: SettingsTree.Mac.computerUse, about: "Agents use apps on your computer in the background (Cua Driver); the computer asks for its permissions once"), // i18n-ignore: tr() where shown
    ]

    var set: [String: Bool] = [:]
    var gitSeen = false
    var inboxUsed = false
    var assistantUsed = false
    var passwordsUsed = false
    /// The messengers this server offers, for Settings › Messenger apps (nil: not loaded).
    var chat: ChatSummary?
    var whatsapp: WhatsAppSummary?

    func used(_ id: String) -> Bool {
        switch id {
        case "developer": return gitSeen
        case "inbox": return inboxUsed
        case "assistant": return assistantUsed
        case "passwords": return passwordsUsed
        case "computerUse": return true
        default: return false
        }
    }

    /// Shown: the person's own switch, else on while it is in use.
    func on(_ id: String) -> Bool { set[id] ?? used(id) }

    static func load(_ api: API) async throws -> FeatureFacts {
        let p = try await api.personalSettings()
        var f = FeatureFacts(set: p.features ?? [:], gitSeen: p.gitSeen == true, inboxUsed: p.inboxUsed == true)
        f.chat = try? await api.chatSummary()
        f.whatsapp = try? await api.whatsappSummary()
        var overview: PwOverview?
        if Host.isServer { overview = try? await api.passwordsOverview() }
        f.assistantUsed = f.whatsapp?.linked == true || (f.chat?.channels.contains { $0.linked && $0.id != "whatsapp" } ?? false)
        if let o = overview, o.available { f.passwordsUsed = (o.vaults?.count ?? 0) + (o.connected?.count ?? 0) > 0 }
        return f
    }
}
