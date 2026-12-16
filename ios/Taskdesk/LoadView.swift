import Charts
import SwiftUI

/// Settings › Environments › Load, as the web's Settings › Load (web/Load.tsx; Android's LoadScreen): is this server (or
/// computer) big enough? The service keeps one sample a minute for 35 days (server/loadhistory.ts, GET
/// /api/system/history); this page shows the last 1, 7 or 30 days: the verdict (big enough, watch it, or upgrade, with a
/// size that covers the busy hours), the numbers behind it and a chart of CPU and memory. On a server with a paired
/// computer, a switch shows that computer's history too. Read only; it loads again every minute while it is open.
struct LoadView: View {
    @EnvironmentObject var store: Store
    @State private var days = 7
    @State private var onComputer = false
    @State private var history: LoadHistory?
    @State private var error: String?

    private static let dayChoices = [1, 7, 30]

    var body: some View {
        List {
            Section {
                Picker(tr("Days"), selection: $days) {
                    ForEach(Self.dayChoices, id: \.self) { d in Text(d == 1 ? tr("1 day") : tr("{n} days", ["n": d])).tag(d) }
                }
                .pickerStyle(.segmented)
                if let name = history?.computer?.name {
                    Picker(tr("Machine"), selection: $onComputer) {
                        Text(tr("This server")).tag(false)
                        Text(name).tag(true)
                    }
                    .pickerStyle(.segmented)
                }
            } footer: {
                Text(onComputer ? tr("Is your computer big enough for the chats that move there?") : Host.isServer ? tr("Is this server big enough for its agents?") : tr("Is this computer big enough for its agents?"))
            }
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            if let h = history {
                Section { verdict(h) }
                Section {
                    stat(pct(h.stats.cpuBusyShare), tr("CPU at its limit · {n} cores", ["n": Int(h.stats.cores)]))
                    stat(pct(h.stats.memTightShare), tr("memory nearly full · {n} GB", ["n": number(h.stats.memGb)]))
                    if onComputer {
                        stat("\(Int(h.stats.cpuP95.rounded())) %", tr("CPU at busy times"))
                    } else {
                        stat(number(h.stats.loadP95), tr("load at busy times"))
                    }
                    stat("\(Int(h.stats.tasksMax))", onComputer ? tr("chats working there at once (most)") : tr("chats working at once (most)"))
                    stat("\(Int(h.stats.disk.rounded())) %", tr("disk used"))
                }
                Section { chart(h) } header: { Text(tr("CPU and memory")) }
            } else if error == nil {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Skeleton(width: 124, height: 14)
                        Skeleton(height: 12)
                        Skeleton(width: 210, height: 12)
                    }
                    .padding(.vertical, 4)
                }
                Section {
                    SkeletonRows(count: 5, meta: false, trailing: .value)
                }
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Skeleton(height: 132, radius: 8)
                        HStack {
                            Skeleton(width: 36, height: 10)
                            Spacer()
                            Skeleton(width: 36, height: 10)
                            Spacer()
                            Skeleton(width: 36, height: 10)
                        }
                    }
                    .padding(.vertical, 4)
                } header: {
                    Text(tr("CPU and memory"))
                }
            }
        }
        .navigationTitle(tr("Load"))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(days)-\(onComputer)") {
            history = nil
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .refreshable { await load() }
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            let h = try await api.loadHistory(days: days, computer: onComputer)
            history = h
            error = nil
            if h.computer == nil, onComputer { onComputer = false }
        } catch {
            // The computer was unpaired meanwhile: back to the server.
            if onComputer { onComputer = false } else { self.error = error.localizedDescription }
        }
    }

    private func pct(_ x: Double) -> String { "\(Int((x * 100).rounded())) %" }
    private func number(_ x: Double) -> String { x.formatted(.number.precision(.fractionLength(0 ... 1)).locale(L10n.shared.locale)) }

    private func stat(_ value: String, _ label: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).monospacedDigit().fontWeight(.semibold) // i18n-ignore: a number
        }
    }

    /// The verdict with its reasons and the next size, in the web's words (Load.tsx `Verdict`).
    @ViewBuilder private func verdict(_ h: LoadHistory) -> some View {
        let a = h.advice, s = h.stats
        let machine = onComputer ? tr("your computer") : Host.isServer ? tr("this server") : tr("this computer")
        if a.verdict == "collecting" {
            VStack(alignment: .leading, spacing: 4) {
                Text(tr("Collecting")).font(.subheadline.weight(.semibold))
                Text(tr("Taskdesk needs 6 hours of samples before it judges {machine} ({n} min so far).", ["machine": machine, "n": Int(s.minutes)])).font(.subheadline)
            }
        } else {
            let head = a.verdict == "upgrade" ? tr("Upgrade recommended") : a.verdict == "watch" ? tr("Watch it") : tr("Big enough")
            let tone: Color = a.verdict == "upgrade" ? .red : a.verdict == "watch" ? .orange : .green
            let lines = a.reasons.map { r in
                r.kind == "cpu" ? tr("The CPU was at its limit {share} of the time: agents wait for each other and get slow.", ["share": pct(r.share ?? 0)])
                    : r.kind == "memory" ? tr("Memory was nearly full {share} of the time: agents and builds can fail.", ["share": pct(r.share ?? 0)])
                    : tr("The disk is {n} % full.", ["n": Int(r.pct ?? 0)])
            }
            let sizes = [
                a.suggest.cores.map { tr("about {n} cores (now {now})", ["n": Int($0), "now": Int(s.cores)]) },
                a.suggest.memGb.map { tr("about {n} GB of memory (now {now} GB)", ["n": number($0), "now": number(s.memGb)]) },
                a.suggest.disk == true ? tr("a bigger disk") : nil,
            ].compactMap { $0 }
            VStack(alignment: .leading, spacing: 6) {
                Text(head).font(.subheadline.weight(.semibold)).foregroundStyle(tone)
                if lines.isEmpty {
                    Text(tr("In the last {n} days {machine} kept up: CPU and memory were rarely at their limit.", ["n": h.days, "machine": machine])).font(.subheadline)
                } else {
                    ForEach(lines, id: \.self) { Text($0).font(.subheadline) }
                }
                if !sizes.isEmpty {
                    Text(tr("Next step for {machine}: {sizes}. Measure again after the upgrade.", ["machine": machine, "sizes": sizes.joined(separator: ", ")]))
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
    }

    /// CPU busy (average) and memory used (peak) per bucket, the minutes at the CPU's limit shaded behind them.
    @ViewBuilder private func chart(_ h: LoadHistory) -> some View {
        if h.buckets.count < 2 {
            Text(tr("Not enough samples yet: one comes every minute.")).foregroundStyle(.secondary).font(.subheadline)
        } else {
            let cpu = tr("CPU busy (average)"), mem = tr("Memory used (peak)")
            Chart {
                ForEach(Array(h.buckets.enumerated()), id: \.offset) { _, b in
                    if b.busy > 0 {
                        RectangleMark(x: .value("t", Date(timeIntervalSince1970: b.at / 1000)), yStart: .value("y", 0), yEnd: .value("y", 100))
                            .foregroundStyle(Color.red.opacity(0.15 * min(1, b.busy)))
                    }
                    AreaMark(x: .value("t", Date(timeIntervalSince1970: b.at / 1000)), y: .value(cpu, min(100, max(0, b.cpu))), series: .value("s", cpu))
                        .foregroundStyle(Palette.live.opacity(0.15))
                    LineMark(x: .value("t", Date(timeIntervalSince1970: b.at / 1000)), y: .value(cpu, min(100, max(0, b.cpu))), series: .value("s", cpu))
                        .foregroundStyle(Palette.live)
                    LineMark(x: .value("t", Date(timeIntervalSince1970: b.at / 1000)), y: .value(mem, min(100, max(0, b.mem))), series: .value("s", mem))
                        .foregroundStyle(Color.purple)
                }
                RuleMark(y: .value("limit", 90)).foregroundStyle(Color.red.opacity(0.5)).lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
            }
            .chartYScale(domain: 0 ... 100)
            .chartLegend(.hidden)
            .frame(height: 160)
            .accessibilityLabel(tr("CPU and memory over time"))
            HStack(spacing: 12) {
                legend(Palette.live, cpu)
                legend(.purple, mem)
                legend(Color.red.opacity(0.4), tr("CPU at its limit"))
            }
            .font(.caption)
        }
    }

    private func legend(_ color: Color, _ text: String) -> some View {
        DotLabel(text: text, color: color, style: .caption).foregroundStyle(.secondary)
    }
}
