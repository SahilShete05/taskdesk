import Foundation

/// Only the wire fields the native Inbox reads. Text and links stay data, including untrusted message bodies.
enum Mailbox {
    struct InboxData: Decodable {
        var threads: [Thread]
        var sources: [Source]
        var auto: Automation
        var rules: String
    }
    struct Automation: Decodable {
        var on: Bool
        var provider: String?
        var model: String?
    }
    struct Source: Decodable, Identifiable {
        var id: String
        var account: String
        var channel: String
        var label: String?
        var level: Int
        var connector: String?
        var style: Style?
        var sync: Sync?
        var styleState: String?
        var styleError: String?
    }
    struct Style: Decodable {
        var text: String
    }
    struct Sync: Decodable {
        var error: String?
        var at: Double?
    }
    struct Thread: Decodable, Identifiable {
        var id: String
        var source: String
        var subject: String?
        var summary: String?
        var people: [String]
        var messages: [Message]
        var state: String
        var unread: Bool?
        var snoozeUntil: Double?
        var draft: Draft?
        var lastAt: Double?
        var task: String?
        var waits: String?
        var researching: Double?
        var url: String?
    }
    struct Message: Decodable, Identifiable {
        var id: String
        var from: String
        var at: Double
        var text: String
        var fromMe: Bool?
    }
    struct Draft: Decodable {
        var text: String
        var state: String
        var error: String?
    }
    struct Search: Decodable {
        var local: [String]
        var remote: [Hit]
        var errors: [Problem]
    }
    struct Problem: Decodable {
        var error: String
    }
    struct Hit: Decodable {
        var source: String
        var ext: String
        var from: String
        var subject: String
        var snippet: String
        var url: String?
        var known: String?
    }
    struct Agenda: Decodable {
        var accounts: [CalendarAccount]
        var events: [Meeting]
    }
    struct CalendarAccount: Decodable {
        var account: String
        var error: String?
    }
    struct Meeting: Decodable, Identifiable {
        var id: String
        var account: String
        var title: String
        var start: Double
        var end: Double
        var allDay: Bool
        var location: String?
        var url: String?
        var join: Join?
    }
    struct Join: Decodable {
        var url: String
    }
    struct Connectors: Decodable {
        var connectors: [Connector]
    }
    struct Connector: Decodable {
        var connector: String
        var channel: String
        var account: String
        var label: String
    }
    struct Outbox: Decodable {
        var undoSeconds: Int
        var items: [OutItem]
    }
    struct Sent: Decodable {
        var item: OutItem
    }
    struct OutItem: Decodable, Identifiable {
        var id: String
        var kind: String
        var thread: String?
        var source: String
        var body: MailBody
        var sendAt: Double
        var state: String
        var error: String?
    }
    struct MailBody: Decodable, Equatable {
        var text: String?
        var mode: String?
        var msg: String?
        var to: String?
        var cc: String?
        var bcc: String?
        var subject: String?
    }
    struct Session: Decodable {
        var task: String
    }
    struct Mail: Decodable {
        var labels: [String]?
        var error: String?
    }
    struct Labels: Decodable {
        var labels: [Label]?
        var error: String?
    }
    struct Label: Decodable, Identifiable {
        var id: String
        var name: String
    }
    struct Slack: Decodable {
        var messages: [SlackMessage]?
        var error: String?
    }
    struct SlackMessage: Decodable, Identifiable {
        var id: String
        var reactions: [Reaction]
    }
    struct Reaction: Decodable {
        var name: String
        var mine: Bool
        var count: Int
    }

    static let groups: [(id: String, label: String)] = [
        ("needs", "Needs you"), // i18n-ignore: tr() where shown
        ("draft", "Drafts ready"), // i18n-ignore: tr() where shown
        ("handled", "Handled by the agent"), // i18n-ignore: tr() where shown
        ("fyi", "FYI"), // i18n-ignore: tr() where shown
    ]
    static let levels: [String] = [
        "Read only", // i18n-ignore: tr() where shown
        "Drafts", // i18n-ignore: tr() where shown
        "Sends routine replies", // i18n-ignore: tr() where shown
        "Sends replies", // i18n-ignore: tr() where shown
    ]
}

extension Mailbox.Source {
    var title: String {
        if let l = label?.trimmingCharacters(in: .whitespacesAndNewlines), !l.isEmpty { return l }
        return account
    }
}

extension Mailbox.Thread {
    var title: String {
        if let s = subject?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty { return s }
        let p = people.joined(separator: ", ")
        return p.isEmpty ? (messages.last?.from ?? "") : p
    }
    var last: Double { lastAt ?? messages.last?.at ?? 0 }
    func group(now: Double) -> String { (snoozeUntil ?? 0) > now ? "later" : state }
}

/// Per attempt, not per network request. Retrying an unchanged send after a lost response reuses its key.
final class InboxSend {
    private var lastSig: String?
    private var key = ""
    func request(source: String, thread: String?, body: [String: String], whenMs: Double?, zone: String) -> [String: Any] {
        var fields: [String: Any] = ["body": body, "tz": zone]
        if let thread {
            fields["kind"] = "reply"
            fields["thread"] = thread
        } else {
            fields["kind"] = "compose"
            fields["source"] = source
        }
        if let whenMs { fields["sendAt"] = Int64(whenMs) }
        let bodySig = body.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "\u{1F}")
        let sig = "\(source)|\(thread ?? "")|\(whenMs.map { String(Int64($0)) } ?? "")|\(zone)|\(bodySig)"
        if sig != lastSig {
            key = UUID().uuidString
            lastSig = sig
        }
        fields["key"] = key
        return fields
    }
}
