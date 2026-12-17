import SwiftUI

struct TerminalRequest: Identifiable {
    let id = UUID()
    let body: [String: Any]
    var secret: Bool { body["kind"] as? String == "secret" }
    var preview: String { body["command"] as? String ?? body["block"] as? String ?? tr("Terminal in the chat folder") }
}

struct ShellButtons: View {
    let blocks: [String]
    let select: (String) -> Void

    var body: some View {
        ForEach(blocks.indices, id: \.self) { i in
            let first = blocks[i].prefix(while: { $0 != "\n" })
            Button { select(blocks[i]) } label: {
                Label(tr("Run") + " \(i + 1) · " + String(first.prefix(44)), systemImage: "terminal").lineLimit(1)
            }.buttonStyle(.bordered)
        }
    }
}

// Start only after an explicit tap. A view reload can read the existing terminal, never rerun its command.
struct PhoneTerminal: View {
    let api: API
    let taskId: String
    let request: TerminalRequest
    @Environment(\.dismiss) private var dismiss
    @State private var key: String?
    @State private var input = ""
    @State private var output = ""
    @State private var ended = false
    @State private var busy = false
    @State private var problem: String?
    @State private var attempt = 0

    private struct Started: Decodable { let token: String }
    private struct Snapshot: Decodable { let output: String; let exitCode: Int? }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                ScrollViewReader { proxy in
                    ScrollView {
                        Text(key == nil ? request.preview : output)
                            .font(.caption.monospaced()).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Color.clear.frame(height: 1).id("end")
                    }.onChange(of: output) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
                }
                if let problem {
                    Text(problem).foregroundStyle(.red)
                    if key != nil {
                        HStack {
                            Button(tr("Retry")) { self.problem = nil; attempt += 1 }
                            Button(tr("Close")) { dismiss() }
                        }
                    }
                }
                if let key {
                    if !ended { controls(key) }
                } else {
                    if request.body["kind"] as? String == "block" {
                        Text(tr("The agent receives the last lines of output.")).font(.footnote)
                    }
                    Button {
                        perform {
                            let data = try await api.send("/api/tasks/\(taskId)/phone-terminal", method: "POST", body: request.body)
                            key = try JSONDecoder().decode(Started.self, from: data).token
                        }
                    } label: { Text(tr("Run")).frame(maxWidth: .infinity) }
                        .buttonStyle(InkButtonStyle()).busy(busy)
                }
            }
            .padding()
            .navigationTitle(tr("Terminal"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if let key, !ended {
                        Button(tr("Stop")) {
                            perform {
                                try await api.action(taskId, "phone-terminal-input", body: ["token": key, "stop": true])
                                dismiss()
                            }
                        }.disabled(busy)
                    } else { Button(tr("Close")) { dismiss() }.disabled(busy) }
                }
            }
            .interactiveDismissDisabled(busy || (key != nil && !ended))
            .task(id: (key ?? "") + String(attempt)) { await poll() }
        }
    }


    @ViewBuilder private func controls(_ key: String) -> some View {
        Group {
            if request.secret {
                SecureField(tr("Secret"), text: $input).textContentType(.password)
            } else {
                TextField(tr("Input"), text: $input).font(.body.monospaced())
            }
        }
        .textFieldStyle(.roundedBorder)
        .autocorrectionDisabled().textInputAutocapitalization(.never).disabled(busy)
        .onSubmit { write(key, input + "\r") }
        HStack {
            Button("Ctrl+C") { write(key, "\u{3}") } // i18n-ignore: terminal control key
            Button("Ctrl+D") { write(key, "\u{4}") } // i18n-ignore: terminal control key
            Spacer()
            Button(tr("Send")) { write(key, input + "\r") }.buttonStyle(InkButtonStyle())
        }.disabled(busy)
    }

    private func write(_ key: String, _ data: String) {
        perform {
            try await api.action(taskId, "phone-terminal-input", body: ["token": key, "data": data])
            input = ""
        }
    }

    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        problem = nil
        Task {
            defer { busy = false }
            do { try await action() }
            catch { problem = error.localizedDescription }
        }
    }

    private func poll() async {
        guard let key else { return }
        do {
            while !Task.isCancelled && !ended {
                let data = try await api.send("/api/tasks/\(taskId)/phone-terminal-read", method: "POST", body: ["token": key])
                let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
                output = snapshot.output
                ended = snapshot.exitCode != nil
                try await Task.sleep(for: .milliseconds(800))
            }
        } catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }
}
