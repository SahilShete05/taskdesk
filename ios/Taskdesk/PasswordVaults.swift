import CryptoKit
import LocalAuthentication
import SwiftUI

/// Taskdesk's own vaults on the phone (server/pwstore.ts, docs/passwords.md): Settings › Passwords and keys › Your vaults
/// (OwnVaultsSection in PasswordSettings.swift). One Face ID
/// opens this phone's keep copy of every vault's key; then the vaults read and change here, and the secrets never pass
/// the server in the clear (the phone seals every changed field itself). A lower level needs the vault's key, so only
/// this phone can make a vault less protected. Opening also hands the logins to iOS AutoFill (TaskdeskAutoFill).
@MainActor final class PwSession: ObservableObject {
    @Published var page: PwPage?
    @Published var error: String?
    @Published var busy = false
    /// Opened vaults: slug → (token, key). Only in memory, gone when the screen goes.
    @Published private(set) var opened: [String: (token: String, key: P256.KeyAgreement.PrivateKey)] = [:]
    /// Opened fields: "<slug>/<item>/<field>" → value.
    private var plain: [String: String] = [:]

    var unlocked: Bool { !opened.isEmpty }

    /// Pages of these vaults on screen (the list and a vault pushed from it). Pushing a vault hides the list, so the
    /// list's onDisappear alone must not lock: only leaving all of them (or the app going to the background) does.
    private var shown = 0
    func appeared() { shown += 1 }
    func disappeared() {
        shown -= 1
        // A push shows the new page before or after the old one leaves; look again once the move is done.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(600))
            if shown <= 0 { lock() }
        }
    }

    func load(_ api: API?) async {
        guard let api else { return }
        await PwShared.sendSaves(api)
        do {
            page = try JSONDecoder().decode(PwPage.self, from: await api.send("/api/vault/passwords", timeout: 15))
            error = nil
            // Only the current server's vaults go to AutoFill (the app may have switched while this loaded).
            if let page, api.pairing.id == Servers.currentId { PwShared.save(page, keyBlob: LoginsKey.secureEnclaveBlob(), sid: api.pairing.id) }
        } catch { self.error = error.localizedDescription }
    }

    /// One Face ID, every vault this phone holds a keep copy for.
    func unlock() async {
        guard let page, let blob = LoginsKey.secureEnclaveBlob() else { error = PwCrypto.Failure.noKey.localizedDescription; return }
        let ctx = LAContext()
        ctx.touchIDAuthenticationAllowableReuseDuration = 10
        do {
            try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("Open your Taskdesk vaults"))
        } catch {
            // Cancelled by the person: nothing to say. Anything else (no passcode, biometry locked) must show, or the
            // button looks dead.
            let code = (error as? LAError)?.code
            if code != .userCancel && code != .systemCancel && code != .appCancel { self.error = error.localizedDescription }
            return
        }
        var out: [String: (String, P256.KeyAgreement.PrivateKey)] = [:]
        var problems: [String] = []
        for v in page.vaults {
            do {
                let token = try PwCrypto.openKeep(v, person: page.person, blob: blob, context: ctx)
                out[v.slug] = (token, try PwCrypto.key(fromToken: token, person: page.person, vault: v))
            } catch { problems.append("\(v.name): \(error.localizedDescription)") }
        }
        opened = out.mapValues { (token: $0.0, key: $0.1) }
        plain = [:]
        error = problems.isEmpty ? nil : problems.joined(separator: "\n")
        publishAutoFill()
    }

    func lock() {
        opened = [:]
        plain = [:]
    }

    func value(_ v: PwVault, _ it: PwItem, _ field: String) -> String? {
        let k = "\(v.slug)/\(it.id)/\(field)"
        if let s = plain[k] { return s }
        guard let page, let key = opened[v.slug]?.key, let s = it.fields[field] else { return nil }
        let got = try? PwCrypto.open(s, key: key, person: page.person, vault: v.slug, item: it.id, field: field)
        plain[k] = got
        return got
    }

    /// The username of a login: from the opened vault, else the one this phone kept at the last unlock
    /// (PwShared.users), so a list tells accounts of one site apart (several Google logins) while the vaults are shut.
    func user(_ v: PwVault, _ it: PwItem) -> String? {
        if let u = value(v, it, "username"), !u.isEmpty { return u }
        return cachedUsers["\(v.slug)/\(it.id)"].flatMap { $0.isEmpty ? nil : $0 }
    }
    private lazy var cachedUsers = PwShared.users()

    /// The usernames for the logins iOS offers above the keyboard (only after an unlock: they are sealed).
    private func publishAutoFill() {
        guard let page else { return }
        var entries: [PwShared.Entry] = []
        for v in page.vaults where opened[v.slug] != nil {
            for it in v.items where !it.archived && it.kind == "login" && (it.fields["password"] != nil || it.fields["otp"] != nil) {
                let user = value(v, it, "username") ?? ""
                for h in it.hosts { entries.append(.init(host: h, user: user, record: "\(v.slug)/\(it.id)", title: it.title, password: it.fields["password"] != nil, code: it.fields["otp"] != nil)) }
            }
            for it in v.items where !it.archived && it.kind == "passkey" {
                guard let pk = value(v, it, "passkey").flatMap({ try? PwPasskey.parse($0) }) else { continue }
                entries.append(.init(host: pk.rpId, user: pk.userName, record: "\(v.slug)/\(it.id)", title: it.title, password: false, code: false, passkey: pk))
            }
        }
        PwShared.publish(entries)
        // Every login's username, also those iOS does not offer (no password or code yet), for the lists.
        var u = PwShared.users()
        for v in page.vaults where opened[v.slug] != nil {
            for it in v.items where !it.archived { if let n = value(v, it, "username"), !n.isEmpty { u["\(v.slug)/\(it.id)"] = n } }
        }
        PwShared.setUsers(u)
        cachedUsers = u
    }

    /// Saves a new item (login, card or note) or a change (a passkey's title, notes and folder only, never its key or
    /// site): only the changed fields go, each sealed here to the vault's key. Shut, only the title, website and folder
    /// change (`values` empty, `card` nil). `card`: the card fields as typed.
    func save(_ api: API?, vault v: PwVault, item: PwItem?, kind: String = "login", title: String, url: String, folder: String? = nil, values: [String: String], card: PwCardValue? = nil) async -> Bool {
        guard let api, let page else { return false }
        let id = item?.id ?? PwCrypto.newId()
        let k = item?.kind ?? kind
        var fields: [String: Any] = [:]
        error = nil
        do {
            for (f, val) in values {
                let was = item.flatMap { value(v, $0, f) } ?? ""
                if val == was { continue }
                if val.isEmpty { fields[f] = NSNull() } else {
                    let s = try PwCrypto.seal(val, vault: v, person: page.person, item: id, field: f)
                    fields[f] = ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
                }
                plain["\(v.slug)/\(id)/\(f)"] = val
            }
            let wasCard = item.flatMap { value(v, $0, "card") }.flatMap { PwCardValue.parse($0) }
            var body: [String: Any] = ["vault": v.slug, "id": id, "fields": fields]
            if let card, card != wasCard {
                let json = card.json()
                let s = try PwCrypto.seal(json, vault: v, person: page.person, item: id, field: "card")
                fields["card"] = ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
                body["fields"] = fields
                body["last4"] = String(card.number.suffix(4))
                if let e = card.listExp { body["exp"] = e }
                plain["\(v.slug)/\(id)/card"] = json
            }
            body["title"] = PwCardValue.title(kind: k, title: title, url: url, username: values["username"] ?? "", card: card, notes: values["notes"] ?? "")
            // A passkey keeps its site (the relying party).
            if k != "passkey", item?.urls.first ?? "" != url { body["urls"] = url.isEmpty ? [] : [url] }
            if item == nil { body["kind"] = kind }
            if let f = folder?.trimmingCharacters(in: .whitespaces), f != (item?.folder ?? "") { body["folder"] = f }
            busy = true
            defer { busy = false }
            _ = try await api.send("/api/vault/passwords/item", method: "POST", body: body)
            await load(api)
            publishAutoFill()
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Move to another vault, on this phone (the item's vault is open): every field sealed again to the target vault for
    /// a new item id (the id and the vault are in each field's AAD); the item then goes to its old vault's archive, as
    /// the web's move. Into a protected vault, or out of one, it asks for {biometry} first.
    func move(_ api: API?, vault v: PwVault, item: PwItem, to t: PwVault) async -> Bool {
        guard let api, let page else { return false }
        error = nil
        guard opened[v.slug] != nil else { error = tr("Open the vault first."); return false }
        if t.level != "free" || v.level != "free" {
            guard await confirmOwner(tr("Move {name} to {vault}", ["name": item.title, "vault": t.name])) else { return false }
        }
        let id = PwCrypto.newId()
        do {
            var fields: [String: Any] = [:]
            for f in item.fields.keys {
                guard let val = value(v, item, f), !val.isEmpty else { continue }
                let s = try PwCrypto.seal(val, vault: t, person: page.person, item: id, field: f)
                fields[f] = ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
            }
            var body: [String: Any] = ["vault": t.slug, "id": id, "kind": item.kind, "title": item.title, "urls": item.urls, "fields": fields]
            if let f = item.folder { body["folder"] = f }
            if let l = item.last4 { body["last4"] = l }
            if let e = item.exp { body["exp"] = e }
            busy = true
            defer { busy = false }
            _ = try await api.send("/api/vault/passwords/item", method: "POST", body: body)
            _ = try await api.send("/api/vault/passwords/delete", method: "POST", body: ["vault": v.slug, "id": item.id])
            await load(api)
            publishAutoFill()
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// A free vault's items that look like banking, shopping or cards (GET /api/passwords/<slug>/suggestions).
    func suggestions(_ api: API?, vault slug: String) async -> [PwSplit] {
        guard let api, let data = try? await api.send("/api/passwords/\(slug.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? slug)/suggestions", timeout: 15) else { return [] }
        return (try? JSONDecoder().decode(PwSplits.self, from: data))?.suggestions ?? []
    }

    func delete(_ api: API?, vault v: PwVault, item: PwItem) async {
        guard let api else { return }
        do {
            _ = try await api.send("/api/vault/passwords/delete", method: "POST", body: ["vault": v.slug, "id": item.id])
            await load(api)
            publishAutoFill()
        } catch { self.error = error.localizedDescription }
    }

    /// A change that cannot be undone (Delete vault, Delete for good) asks for {biometry} or the passcode first, like
    /// the other protected actions of this app. The person's own Cancel stays silent.
    func confirmOwner(_ reason: String) async -> Bool {
        let ctx = LAContext()
        do {
            try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
            return true
        } catch {
            let code = (error as? LAError)?.code
            if code != .userCancel && code != .systemCancel && code != .appCancel { self.error = error.localizedDescription }
            return false
        }
    }

    /// A vault's new name (POST /api/passwords/rename, as the web's Rename): its slug stays, so agents, login_fill and
    /// AutoFill keep using it. True once it is saved (or nothing changed).
    func renameVault(_ api: API?, vault v: PwVault, name: String) async -> Bool {
        guard let api else { return false }
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty, n != v.name else { return true }
        error = nil
        do {
            _ = try await api.send("/api/passwords/rename", method: "POST", body: ["slug": v.slug, "name": n], timeout: 20)
            await load(api)
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Deletes a vault with every item in it (POST /api/passwords/delete-vault), after {biometry}. True once it is gone.
    func deleteVault(_ api: API?, vault v: PwVault) async -> Bool {
        guard let api else { return false }
        error = nil
        guard await confirmOwner(tr("Delete {name} and every item in it", ["name": v.name])) else { return false }
        do {
            _ = try await api.send("/api/passwords/delete-vault", method: "POST", body: ["slug": v.slug], timeout: 20)
            opened[v.slug] = nil
            await load(api)
            publishAutoFill()
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Archive: brings an item back into the vault (the server's restore of the phone's own vault calls).
    func restore(_ api: API?, vault v: PwVault, item: PwItem) async {
        guard let api else { return }
        error = nil
        do {
            _ = try await api.send("/api/vault/passwords/restore", method: "POST", body: ["vault": v.slug, "id": item.id])
            await load(api)
            publishAutoFill()
        } catch { self.error = error.localizedDescription }
    }

    /// Archive: deletes an item for good (`archive: false`), after {biometry}.
    func deleteForGood(_ api: API?, vault v: PwVault, item: PwItem) async {
        guard let api else { return }
        error = nil
        guard await confirmOwner(tr("Delete {name} for good", ["name": item.title.isEmpty ? tr("this item") : item.title])) else { return }
        do {
            _ = try await api.send("/api/vault/passwords/delete", method: "POST", body: ["vault": v.slug, "id": item.id, "archive": false])
            await load(api)
        } catch { self.error = error.localizedDescription }
    }

    /// A new level. Up works without the key; down hands the key this phone opened over for this one change.
    func setLevel(_ api: API?, vault v: PwVault, level: String) async {
        guard let api else { return }
        var body: [String: Any] = ["vault": v.slug, "level": level]
        if PwLevel.rank(level) < PwLevel.rank(v.level) {
            // Less protected needs the vault's key: open the vaults first instead of failing quietly.
            if opened[v.slug] == nil { await unlock() }
            guard let token = opened[v.slug]?.token else { error = tr("Open the vaults with {biometry} first: only this phone can make a vault less protected.", ["biometry": Biometry.name]); return }
            body["token"] = token
        }
        do {
            _ = try await api.send("/api/vault/passwords/level", method: "POST", body: body)
            await load(api)
        } catch { self.error = error.localizedDescription }
    }
}

/// A card's sealed `card` field (pwstore.ts cleanCard): the number's digits, month MM, year YYYY.
struct PwCardValue: Codable, Equatable {
    var number: String
    var name: String?
    var expMonth: String?
    var expYear: String?
    var cvc: String?
    var zip: String?

    static func parse(_ json: String) -> PwCardValue? { try? JSONDecoder().decode(PwCardValue.self, from: Data(json.utf8)) }

    /// From the editor's fields; nil without a number, an error for a number of the wrong length.
    static func of(number: String, name: String, exp: String, cvc: String, zip: String) throws -> PwCardValue? {
        let n = number.filter(\.isNumber)
        if n.isEmpty { return nil }
        guard (12 ... 19).contains(n.count) else { throw NSError(domain: "pw", code: 1, userInfo: [NSLocalizedDescriptionKey: tr("A card number has 12 to 19 digits.")]) }
        let parts = exp.split(whereSeparator: { $0 == "/" || $0 == "-" || $0 == " " }).map { String($0.filter(\.isNumber)) }.filter { !$0.isEmpty }
        var m = parts.first.map { $0.count == 1 ? "0" + $0 : $0 }
        if let mm = m, mm.count != 2 || !(1 ... 12).contains(Int(mm) ?? 0) { m = nil }
        var y = parts.count > 1 ? parts[1] : nil
        if let yy = y, yy.count == 2 { y = "20" + yy }
        if let yy = y, yy.count != 4 { y = nil }
        let code = String(cvc.filter(\.isNumber).prefix(4))
        let nm = String(name.trimmingCharacters(in: .whitespaces).prefix(100))
        let z = String(zip.trimmingCharacters(in: .whitespaces).prefix(20))
        return PwCardValue(number: n, name: nm.isEmpty ? nil : nm, expMonth: m, expYear: y, cvc: code.isEmpty ? nil : code, zip: z.isEmpty ? nil : z)
    }

    func json() -> String {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys]
        return (try? e.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    /// The list's expiry "MM/YYYY"; the editor's "MM/YY".
    var listExp: String? { if let m = expMonth, let y = expYear { return "\(m)/\(y)" }; return nil }
    var editExp: String { if let m = expMonth, let y = expYear { return "\(m)/\(y.suffix(2))" }; return "" }

    /// A title when the person left it empty: a card's last four digits, a note's first line, a login's site or username.
    static func title(kind: String, title: String, url: String, username: String, card: PwCardValue?, notes: String) -> String {
        let t = title.trimmingCharacters(in: .whitespaces)
        if !t.isEmpty { return t }
        switch kind {
        case "card": return card.map { "•••• " + String($0.number.suffix(4)) } ?? ""
        case "note": return String((notes.split(separator: "\n").first ?? "").prefix(60))
        case "passkey": return t
        default:
            let host = url.components(separatedBy: "://").last?.components(separatedBy: "/").first ?? ""
            let h = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
            return h.isEmpty ? username.trimmingCharacters(in: .whitespaces) : h
        }
    }
}

/// A free vault's item that looks like banking, shopping or cards (server/pwsplit.ts SplitSuggestion).
struct PwSplit: Decodable, Identifiable { var id: String; var title: String; var host: String?; var category: String }
struct PwSplits: Decodable { var suggestions: [PwSplit] }

enum PwLevel {
    static let all = ["free", "approval", "never"]
    static func rank(_ l: String) -> Int { all.firstIndex(of: l) ?? 0 }
    static func name(_ l: String) -> String { l == "free" ? tr("Free for agents") : l == "approval" ? tr("Agents ask first") : tr("Never for agents") }
    static func icon(_ l: String) -> String { l == "free" ? "lock.open" : l == "approval" ? "faceid" : "hand.raised" }
    static func detail(_ l: String) -> String {
        l == "free" ? tr("Agents fill its logins at once.") : l == "approval" ? tr("Agents ask, you approve here with {biometry}.", ["biometry": Biometry.name]) : tr("Only you, here and in Taskdesk; agents never get them.")
    }
}

struct PwVaultView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var s: PwSession
    let slug: String
    @State private var query = ""
    @State private var editing: PwItem?
    @State private var adding = false
    /// The vault's archive instead of its items (the web's "Archive (n)" / "Back to the items").
    @State private var archive = false
    @State private var renaming = false
    @State private var newName = ""
    @State private var confirmDelete = false
    /// An archived item tapped: Restore or Delete for good.
    @State private var archived: PwItem?
    @State private var confirmForGood: PwItem?
    /// Move to a protected vault… (a free vault's banking, shopping and card items, the web's guided split).
    @State private var suggestions: [PwSplit] = []
    @State private var splitting = false

    private var vault: PwVault? { s.page?.vaults.first { $0.slug == slug } }

    /// A row's second line: what the item is (site, card, note, passkey) and its folder.
    static func subtitle(_ it: PwItem) -> String {
        var parts: [String] = []
        switch it.kind {
        case "card":
            parts.append("•••• " + (it.last4 ?? "")) // i18n-ignore
            if let e = it.exp { parts.append(e) }
        case "note": parts.append(tr("Note"))
        case "passkey":
            parts.append("Passkey") // i18n-ignore: the word passkeys use everywhere
            if let h = it.hosts.first { parts.append(h) }
        default: parts.append(it.hosts.first ?? tr("Login"))
        }
        if let f = it.folder, !f.isEmpty { parts.append(f) }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        List {
            // Errors of this page (level, delete, Face ID) show here: the list page's error line is out of sight.
            if let e = s.error { Section { Text(e).foregroundStyle(.red).font(.subheadline) } }
            if let v = vault {
                Section {
                    Picker(selection: Binding(get: { v.level }, set: { l in Task { await s.setLevel(store.api, vault: v, level: l) } })) {
                        ForEach(PwLevel.all, id: \.self) { l in Label(PwLevel.name(l), systemImage: PwLevel.icon(l)).tag(l) }
                    } label: { Text(tr("Agents")) }
                } footer: { Text(PwLevel.detail(v.level) + (s.unlocked ? "" : " " + tr("Making it less protected needs the vault open."))) }
                if v.level == "free" && !suggestions.isEmpty {
                    Section {
                        Button(tr("Move to a protected vault…")) { splitting = true }
                    } footer: { Text(tr("{n} items look like banking, shopping or cards.", ["n": suggestions.count])) }
                }
                let inArchive = v.items.filter(\.archived).count
                if inArchive > 0 || archive {
                    Section {
                        Button(archive ? tr("Back to the items") : tr("Archive ({n})", ["n": inArchive])) { archive.toggle() }
                    }
                }
                let items = SearchMatch.filter(v.items.filter { $0.archived == archive }, query) { item in
                    [item.title, s.user(v, item), item.folder] + item.hosts.map(Optional.some)
                }.sorted {
                    let t = $0.title.localizedCaseInsensitiveCompare($1.title)
                    return t != .orderedSame ? t == .orderedAscending : (s.user(v, $0) ?? "").localizedCaseInsensitiveCompare(s.user(v, $1) ?? "") == .orderedAscending
                }
                Section {
                    if items.isEmpty {
                        if !SearchMatch.terms(query).isEmpty {
                            SearchEmptyView(query: query, things: tr("items")) { query = "" }
                        } else if archive {
                            Text(tr("The archive is empty.")).foregroundStyle(.secondary)
                        }
                    }
                    ForEach(items) { it in
                        Button { if archive { archived = it } else { editing = it } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(it.title, highlighting: query).font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                                    if let u = s.user(v, it) { Text(u, highlighting: query).font(.subheadline).foregroundStyle(.primary).lineLimit(1).truncationMode(.middle) }
                                    Text(PwVaultView.subtitle(it), highlighting: query).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if it.fields["otp"] != nil { PwCodeChip(s: s, vault: v, item: it) }
                            }
                        }
                        .swipeActions {
                            if archive {
                                Button(tr("Delete for good"), role: .destructive) { confirmForGood = it }
                                Button(tr("Restore")) { Task { await s.restore(store.api, vault: v, item: it) } }.tint(Palette.swipeQuiet)
                            } else {
                                Button(tr("Delete"), role: .destructive) { Task { await s.delete(store.api, vault: v, item: it) } }
                            }
                        }
                    }
                }
                // The vault itself, as on the web's vault page: Rename and Delete vault.
                Section {
                    Button(tr("Rename")) { newName = v.name; renaming = true }
                    Button(tr("Delete vault"), role: .destructive) { confirmDelete = true }
                } footer: { Text(tr("Agents and your phone keep using it under its id {id}.", ["id": v.slug])) }
            }
        }
        .pinnedSearch($query, prompt: tr("Search passwords"))
        .navigationTitle(vault?.name ?? "")
        .onAppear { s.appeared() }
        .onDisappear { s.disappeared() }
        .toolbar {
            // Shut: a Face ID button instead of nothing, so opening (and then adding) is one tap here.
            if s.unlocked {
                Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel(tr("Add item"))
            } else {
                Button { Task { await s.unlock() } } label: { Image(systemName: Biometry.name == "Touch ID" ? "touchid" : "faceid") }
                    .accessibilityLabel(tr("Open with {biometry}", ["biometry": Biometry.name]))
            }
        }
        .task(id: "\(vault?.level ?? "")/\(vault?.items.count ?? 0)") {
            suggestions = vault?.level == "free" ? await s.suggestions(store.api, vault: slug) : []
        }
        .sheet(isPresented: $splitting) {
            if let v = vault {
                PwSplitView(from: v.slug, fromName: v.name, suggestions: suggestions, vaults: s.page?.vaults ?? []) {
                    await s.load(store.api)
                    suggestions = await s.suggestions(store.api, vault: slug)
                }
                .environmentObject(store)
            }
        }
        .alert(tr("Rename"), isPresented: $renaming) {
            TextField(tr("New vault name"), text: $newName)
            Button(tr("Cancel"), role: .cancel) {}
            Button(tr("Rename")) { if let v = vault { Task { _ = await s.renameVault(store.api, vault: v, name: newName) } } }
        }
        .confirmationDialog(tr("Delete {name} and every item in it? This cannot be undone.", ["name": vault?.name ?? ""]), isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(tr("Delete vault"), role: .destructive) {
                if let v = vault { Task { if await s.deleteVault(store.api, vault: v) { dismiss() } } }
            }
            Button(tr("Cancel"), role: .cancel) {}
        }
        .confirmationDialog(archived?.title ?? "", isPresented: Binding(get: { archived != nil }, set: { if !$0 { archived = nil } }), titleVisibility: .visible, presenting: archived) { it in
            Button(tr("Restore")) { if let v = vault { Task { await s.restore(store.api, vault: v, item: it) } } }
            // This dialog is the confirmation; {biometry} follows.
            Button(tr("Delete for good"), role: .destructive) { if let v = vault { Task { await s.deleteForGood(store.api, vault: v, item: it) } } }
            Button(tr("Cancel"), role: .cancel) {}
        }
        .confirmationDialog(tr("Delete {name} for good? This cannot be undone.", ["name": confirmForGood?.title ?? ""]), isPresented: Binding(get: { confirmForGood != nil }, set: { if !$0 { confirmForGood = nil } }), titleVisibility: .visible, presenting: confirmForGood) { it in
            Button(tr("Delete for good"), role: .destructive) { if let v = vault { Task { await s.deleteForGood(store.api, vault: v, item: it) } } }
            Button(tr("Cancel"), role: .cancel) {}
        }
        .sheet(item: $editing) { it in if let v = vault { PwItemEditor(s: s, vault: v, item: it).environmentObject(store) } }
        .sheet(isPresented: $adding) { if let v = vault { PwItemEditor(s: s, vault: v, item: nil).environmentObject(store) } }
    }
}

/// Add item and Edit (the web's item form): a new item is a Login, a Card or a Note. A login has its website, username,
/// password, one-time code; a card its number, name, expiry, security code and billing ZIP; every kind its notes and
/// folder. A passkey changes only its title, notes and folder, never its key or site. Shut, what is saved shows as dots
/// and only the title, website and folder change. Move to… puts the item into another vault (sealed again here).
struct PwItemEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var s: PwSession
    let vault: PwVault
    let item: PwItem?
    @State private var kind = "login"
    @State private var title = ""
    @State private var url = ""
    @State private var folder = ""
    @State private var username = ""
    @State private var password = ""
    @State private var otp = ""
    @State private var notes = ""
    @State private var number = ""
    @State private var cardName = ""
    @State private var exp = ""
    @State private var cvc = ""
    @State private var zip = ""
    @State private var show = false
    @State private var loaded = false
    @State private var copied = false

    private var canRead: Bool { s.unlocked }
    /// Secrets are typed and changed only with the vault open (a new item: sealed to the vault's public key, no key needed).
    private var secrets: Bool { canRead || item == nil }
    private var others: [PwVault] { (s.page?.vaults ?? []).filter { $0.slug != vault.slug } }

    var body: some View {
        NavigationStack {
            Form {
                // Save and Face ID errors show here too: the vault page's error line is under this sheet.
                if let e = s.error { Section { Text(e).foregroundStyle(.red).font(.subheadline) } }
                if item == nil {
                    Section {
                        Picker(tr("Kind"), selection: $kind) {
                            Text(tr("Login")).tag("login")
                            Text(tr("Card")).tag("card")
                            Text(tr("Note")).tag("note")
                        }
                        .pickerStyle(.segmented)
                    }
                }
                Section {
                    TextField(tr("Title"), text: $title)
                    if kind == "passkey" { LabeledContent(tr("Website"), value: url) } else if kind == "login" {
                        TextField(tr("Website"), text: $url).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                }
                if kind == "passkey" {
                    Section {
                        LabeledContent(tr("Account"), value: canRead ? (s.value(vault, item!, "username") ?? "") : "••••")
                    } footer: { Text(tr("A passkey for {site}. Taskdesk signs in with it when the site asks (Settings › General › AutoFill & Passwords › Taskdesk). Agents never use it.", ["site": item?.hosts.first ?? tr("this site")])) }
                } else if kind == "card" && secrets {
                    Section {
                        HStack {
                            if show { TextField(tr("Card number"), text: $number).keyboardType(.numberPad).font(.body.monospaced()) } else { SecureField(tr("Card number"), text: $number).keyboardType(.numberPad) }
                            Button { show.toggle() } label: { Image(systemName: show ? "eye.slash" : "eye") }.buttonStyle(.borderless)
                            Button { PwCopy.copy(number.filter(\.isNumber)) { copied = $0 } } label: { Image(systemName: copied ? "checkmark" : "doc.on.doc") }
                                .buttonStyle(.borderless).accessibilityLabel(copied ? tr("Copied") : tr("Copy"))
                        }
                        TextField(tr("Name on card"), text: $cardName).textContentType(.creditCardName)
                        TextField(tr("Expiry MM/YY"), text: $exp).keyboardType(.numbersAndPunctuation)
                        if show { TextField(tr("Security code"), text: $cvc).keyboardType(.numberPad) } else { SecureField(tr("Security code"), text: $cvc).keyboardType(.numberPad) }
                        TextField(tr("Billing ZIP"), text: $zip)
                    }
                } else if kind == "login" && secrets {
                    Section {
                        TextField(tr("Username"), text: $username).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.username)
                        HStack {
                            if show { TextField(tr("Password"), text: $password).textInputAutocapitalization(.never).autocorrectionDisabled().font(.body.monospaced()) } else { SecureField(tr("Password"), text: $password) }
                            Button { show.toggle() } label: { Image(systemName: show ? "eye.slash" : "eye") }.buttonStyle(.borderless)
                            Button { PwCopy.copy(password) { copied = $0 } } label: { Image(systemName: copied ? "checkmark" : "doc.on.doc") }
                                .buttonStyle(.borderless).accessibilityLabel(copied ? tr("Copied") : tr("Copy password"))
                        }
                        Button(tr("Generate a strong password")) { password = PwCrypto.generate(); show = true }
                        if let sp = try? PwTotp.spec(otp) { PwLiveCode(spec: sp) }
                        TextField(tr("One-time code secret"), text: $otp).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                }
                if secrets {
                    Section(tr("Notes")) { TextField(tr("Notes"), text: $notes, axis: .vertical).lineLimit(kind == "note" ? 6 ... 20 : 3 ... 10) }
                } else if let item {
                    // Shut: what is saved shows as dots, so nothing looks empty; Face ID opens it.
                    Section {
                        if let u = s.user(vault, item) { LabeledContent(tr("Username"), value: u) } else if item.fields["username"] != nil { LabeledContent(tr("Username"), value: "••••••••") }
                        if item.fields["password"] != nil { LabeledContent(tr("Password"), value: "••••••••••") }
                        if item.fields["otp"] != nil { LabeledContent(tr("One-time code"), value: "••• •••").font(.body.monospaced()) }
                        if item.fields["card"] != nil { LabeledContent(tr("Card number"), value: "•••• " + (item.last4 ?? "")).font(.body.monospaced()) }
                        if item.fields["notes"] != nil { LabeledContent(tr("Notes"), value: "••••••") }
                        Button { Task { await s.unlock() } } label: { Label(tr("Show with {biometry}", ["biometry": Biometry.name]), systemImage: Biometry.name == "Touch ID" ? "touchid" : "faceid") }
                    } footer: { Text(tr("Saved and sealed. Open the vaults to see and change them.")) }
                }
                Section { TextField(tr("Folder (optional)"), text: $folder) }
                if let item, canRead, !others.isEmpty {
                    Section {
                        Menu {
                            ForEach(others) { t in
                                Button("\(t.name) · \(PwLevel.name(t.level))") { Task { if await s.move(store.api, vault: vault, item: item, to: t) { dismiss() } } } // i18n-ignore: names
                            }
                        } label: { Label(tr("Move to…"), systemImage: "folder") }
                    }
                }
                if let n = item?.versions, n > 0 { Section { Text(n == 1 ? tr("1 earlier version kept in Taskdesk.") : tr("{n} earlier versions kept in Taskdesk.", ["n": n])).font(.caption).foregroundStyle(.secondary) } }
            }
            .navigationTitle(item == nil ? tr("Add item") : item!.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) { Task { await save() } }
                        .disabled(s.busy || !canSave)
                }
            }
            .onAppear {
                guard !loaded else { return }
                loaded = true
                s.error = nil
                kind = item?.kind ?? "login"
                title = item?.title ?? ""
                url = item?.urls.first ?? ""
                folder = item?.folder ?? ""
                fill()
            }
            .onChange(of: s.unlocked) { _, open in if open { fill() } }
        }
    }

    private var canSave: Bool {
        let t = !title.trimmingCharacters(in: .whitespaces).isEmpty
        switch kind {
        case "card": return t || !number.isEmpty
        case "note": return t || !notes.isEmpty
        case "passkey": return true
        default: return t || !url.isEmpty || !username.isEmpty
        }
    }

    private func save() async {
        var values: [String: String] = [:]
        var card: PwCardValue?
        if secrets {
            switch kind {
            case "login": values = ["username": username, "password": password, "otp": otp, "notes": notes]
            case "card":
                values = ["notes": notes]
                do { card = try PwCardValue.of(number: number, name: cardName, exp: exp, cvc: cvc, zip: zip) } catch { s.error = error.localizedDescription; return }
            default: values = ["notes": notes]
            }
        }
        if await s.save(store.api, vault: vault, item: item, kind: kind, title: title, url: kind == "login" ? url : (item?.urls.first ?? ""), folder: folder, values: values, card: card) { dismiss() }
    }
}

extension PwItemEditor {
    fileprivate func fill() {
        guard let item, s.unlocked else { return }
        username = s.value(vault, item, "username") ?? ""
        password = s.value(vault, item, "password") ?? ""
        otp = s.value(vault, item, "otp") ?? ""
        notes = s.value(vault, item, "notes") ?? ""
        if let c = s.value(vault, item, "card").flatMap({ PwCardValue.parse($0) }) {
            number = c.number
            cardName = c.name ?? ""
            exp = c.editExp
            cvc = c.cvc ?? ""
            zip = c.zip ?? ""
        }
    }
}

/// Move to a protected vault… (the web's guided split): a free vault's items that look like banking, shopping or
/// cards, all picked at first, into one of the protected vaults or a new one (POST /api/passwords/move-many). Also
/// right after an import into a free vault.
struct PwSplitView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let from: String
    let fromName: String
    let suggestions: [PwSplit]
    /// The person's vaults (the protected ones are the targets).
    let vaults: [PwVault]
    let done: () async -> Void
    @State private var picked: Set<String> = []
    @State private var dest = "__new__"
    @State private var newName = ""
    @State private var newLevel = "approval"
    @State private var busy = false
    @State private var error: String?
    @State private var started = false

    private var targets: [PwVault] { vaults.filter { $0.level != "free" && $0.slug != from } }

    var body: some View {
        NavigationStack {
            Form {
                if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
                Section {
                    ForEach(suggestions) { sg in
                        Button {
                            if picked.contains(sg.id) { picked.remove(sg.id) } else { picked.insert(sg.id) }
                        } label: {
                            HStack {
                                Checkbox(on: picked.contains(sg.id))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(sg.title).font(.subheadline).foregroundStyle(.primary)
                                    Text([sg.host ?? "", PwSplitView.category(sg.category)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) // i18n-ignore
                                }
                            }
                        }
                    }
                } header: {
                    HStack {
                        Spacer()
                        // One switch, as Mail's Select All / Deselect All (the same in Settings › To-dos › Import).
                        let all = !suggestions.isEmpty && suggestions.allSatisfy { picked.contains($0.id) }
                        Button(all ? tr("Select none") : tr("Select all")) { picked = all ? [] : Set(suggestions.map(\.id)) }
                    }
                    .font(.caption.weight(.semibold))
                } footer: { Text(tr("These {n} items are in {vault} (agents fill without asking). Uncheck any you want to keep there, then move the rest in one step.", ["n": suggestions.count, "vault": fromName])) }
                Section {
                    Picker(tr("Move into"), selection: $dest) {
                        ForEach(targets) { t in Text("\(t.name) (\(PwLevel.name(t.level)))").tag(t.slug) } // i18n-ignore: names
                        Text(tr("New protected vault…")).tag("__new__")
                    }
                    if dest == "__new__" {
                        TextField(tr("Vault name"), text: $newName)
                        Picker(tr("Agents"), selection: $newLevel) {
                            ForEach(["approval", "never"], id: \.self) { l in Label(PwLevel.name(l), systemImage: PwLevel.icon(l)).tag(l) }
                        }
                    }
                }
            }
            .navigationTitle(tr("Protect banking, shopping and cards?"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Not now")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await move() } } label: { Text(tr("Move {n} items", ["n": picked.count])).shimmer(busy) }
                        .disabled(busy || picked.isEmpty || (dest == "__new__" && newName.trimmingCharacters(in: .whitespaces).isEmpty))
                }
            }
            .onAppear {
                guard !started else { return }
                started = true
                picked = Set(suggestions.map(\.id))
                dest = targets.first?.slug ?? "__new__"
                newName = tr("Protected")
            }
        }
    }

    static func category(_ c: String) -> String { c == "card" ? tr("Card") : c == "banking" ? tr("Banking") : c == "shopping" ? tr("Shopping") : "" }

    private func move() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        error = nil
        var body: [String: Any] = ["slug": from, "ids": suggestions.map(\.id).filter { picked.contains($0) }]
        if dest == "__new__" { body["newVault"] = ["name": newName.trimmingCharacters(in: .whitespaces), "level": newLevel] } else { body["to"] = dest }
        do {
            _ = try await api.send("/api/passwords/move-many", method: "POST", body: body, timeout: 120)
            await done()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// The current one-time code with the seconds left; a tap copies it (expires from the clipboard in 90 s).
struct PwLiveCode: View {
    let spec: PwTotp.Spec
    @State private var copied = false
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in
            let code = PwTotp.code(spec, at: t.date)
            let left = spec.period - Int(t.date.timeIntervalSince1970) % spec.period
            Button {
                PwCopy.copy(code) { copied = $0 }
            } label: {
                LabeledContent(copied ? tr("Copied") : tr("Code now")) {
                    HStack(spacing: 8) {
                        Text(PwLiveCode.spaced(code)).font(.title3.monospaced().weight(.semibold)).foregroundStyle(.primary)
                        Text("\(left)s").font(.caption.monospacedDigit()).foregroundStyle(left <= 5 ? .red : .secondary)
                    }
                }
            }
            .accessibilityLabel(tr("One-time code {code}, {n} seconds left. Tap to copy.", ["code": code, "n": left]))
        }
    }
    static func spaced(_ c: String) -> String { let h = (c.count + 1) / 2; return "\(c.prefix(h)) \(c.dropFirst(h))" }
}

/// Copies a secret for 90 s, this phone only, with a tap the person feels and a short "Copied": a silent copy button
/// looks like a dead tap.
enum PwCopy {
    @MainActor static func copy(_ text: String, shown: @escaping @MainActor (Bool) -> Void) {
        guard !text.isEmpty else { return }
        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: text]], options: [.expirationDate: Date().addingTimeInterval(90), .localOnly: true])
        Haptics.success()
        shown(true)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1.5))
            shown(false)
        }
    }
}

/// A list row's code: dots while the vaults are shut, the live code once open.
struct PwCodeChip: View {
    @ObservedObject var s: PwSession
    let vault: PwVault
    let item: PwItem
    var body: some View {
        if let otp = s.value(vault, item, "otp"), let sp = try? PwTotp.spec(otp) {
            TimelineView(.periodic(from: .now, by: 1)) { t in
                Text(PwLiveCode.spaced(PwTotp.code(sp, at: t.date))).font(.subheadline.monospaced()).foregroundStyle(.primary)
            }
        } else {
            Text("••• •••").font(.subheadline.monospaced()).foregroundStyle(.secondary)
        }
    }
}

extension PwShared {
    /// The app's half of saving from other apps: tells the extension where to send a save itself (a Tailscale pairing
    /// only; the Taskdesk network needs the app's node) and sends the saves that waited. Each time the app opens.
    @MainActor static func sendSaves(_ api: API) async {
        let p = api.pairing
        setServer(p.mesh == nil && !p.isDemo ? p.baseURL.map { Server(base: $0.absoluteString, token: p.token, sid: p.id) } : nil)
        guard !pending().isEmpty, !p.isDemo else { return }
        // Only the saves made for this server; the others wait until the app is on theirs again.
        let sent = await flush(for: p.id) { body in
            do { _ = try await api.send("/api/vault/passwords/item", method: "POST", body: body, timeout: 15) }
            catch APIError.offline(_), APIError.viewOnly, APIError.mesh(_) { throw PwSave.Offline() }
        }
        if sent > 0, let page = try? JSONDecoder().decode(PwPage.self, from: await api.send("/api/vault/passwords", timeout: 15)), p.id == Servers.currentId {
            save(page, keyBlob: LoginsKey.secureEnclaveBlob(), sid: p.id)
        }
    }
}
