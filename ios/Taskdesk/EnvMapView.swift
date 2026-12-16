import SwiftUI

struct EnvMapView: View {
    let devices: [EnvDevice]
    @Binding var selected: String?
    var full = false
    var onExpand: (() -> Void)?

    @State private var transform: EnvMap.Viewport?
    @GestureState private var pan = CGSize.zero
    @GestureState private var pinch: CGFloat = 1

    @State private var size = CGSize.zero

    var body: some View {
        let wide = size.width >= 600
        let layout = EnvMap.layoutMap(devices, wide: wide)
        let fit = EnvMap.fitView(view: (size.width, size.height), world: (layout.w, layout.h), full: full)
        let view = transform ?? fit.v
        let center = EnvMap.Pt(x: size.width / 2, y: fit.h / 2)
        let zoomed = EnvMap.zoomAt(view, factor: pinch, at: center)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Spacer()
                control("Zoom out", "minus") { transform = EnvMap.zoomAt(view, factor: 1 / 1.2, at: center) }
                control("Zoom in", "plus") { transform = EnvMap.zoomAt(view, factor: 1.2, at: center) }
                control("Fit", "viewfinder") { transform = nil }
                if let onExpand { control("Full size", "arrow.up.left.and.arrow.down.right", action: onExpand) }
            }
            .padding(.horizontal, 6)

            GeometryReader { geo in
                stage(layout, compact: !wide)
                    .scaleEffect(pinch == 1 ? view.s : zoomed.s, anchor: .topLeading)
                    .offset(x: (pinch == 1 ? view.x : zoomed.x) + pan.width, y: (pinch == 1 ? view.y : zoomed.y) + pan.height)
                    .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
                    .background { dotGrid }
                    .clipped()
                    .contentShape(Rectangle())
                    .gesture(drag(view), including: full ? .all : .none)
                    .simultaneousGesture(MagnifyGesture()
                        .updating($pinch) { value, state, _ in state = value.magnification }
                        .onEnded { value in transform = EnvMap.zoomAt(view, factor: value.magnification, at: center) })
            }
            .frame(height: full ? nil : fit.h)
            .onGeometryChange(for: CGSize.self, of: { $0.size }) { size = $0 }
        }
        .background(Palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.line).allowsHitTesting(false))
        .accessibilityLabel(tr("Map of the environments"))
    }

    private var dotGrid: some View {
        Canvas { context, size in
            var dots = Path()
            for y in stride(from: 8.0, to: size.height, by: 22) {
                for x in stride(from: 8.0, to: size.width, by: 22) {
                    dots.addEllipse(in: CGRect(x: x, y: y, width: 2, height: 2))
                }
            }
            context.fill(dots, with: .color(Palette.inkFaint.opacity(0.35)))
        }
    }

    private func drag(_ view: EnvMap.Viewport) -> some Gesture {
        DragGesture(minimumDistance: 8)
            .updating($pan) { value, state, _ in state = value.translation }
            .onEnded { value in
                transform = .init(s: view.s, x: view.x + value.translation.width, y: view.y + value.translation.height)
            }
    }

    private func control(_ label: String, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 13)).frame(width: 38, height: 38)
        }
        .buttonStyle(.borderless)
        .foregroundStyle(Palette.ink)
        .accessibilityLabel(tr(label))
    }

    private func stage(_ layout: EnvMap.Layout, compact: Bool) -> some View {
        ZStack(alignment: .topLeading) {
            let area = layout.area
            RoundedRectangle(cornerRadius: area.r).fill(Palette.infoSoft)
                .overlay(RoundedRectangle(cornerRadius: area.r).strokeBorder(Palette.info.opacity(0.25)))
                .frame(width: area.w, height: area.h).offset(x: area.x, y: area.y)
            ForEach(layout.lines, id: \.id) { line in
                Path { p in
                    p.move(to: CGPoint(x: line.x1, y: line.y1))
                    p.addLine(to: CGPoint(x: line.x2, y: line.y2))
                }
                .stroke(line.state == .working ? Palette.live : Palette.inkFaint,
                        style: StrokeStyle(lineWidth: 1.5, dash: line.state == .offline ? [5, 5] : []))
            }
            Label(tr("Taskdesk network"), systemImage: "shield")
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.info)
                .offset(x: layout.label.x, y: layout.label.y)
            ForEach(layout.pills, id: \.id) { pill in
                Text("SSH").font(.caption2.weight(.semibold))
                    .padding(.horizontal, 7).padding(.vertical, 2).background(Palette.surface, in: Capsule())
                    .position(x: pill.x, y: pill.y)
            }
            ForEach(devices) { device in
                if let point = layout.nodes[device.id] {
                    Button { selected = selected == device.id ? nil : device.id } label: {
                        EnvDeviceLabel(device: device, inMap: true, compact: compact)
                            .padding(8)
                            .frame(width: layout.cardW, height: layout.cardH, alignment: .leading)
                            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(
                                selected == device.id ? Palette.ink : Palette.line,
                                style: StrokeStyle(lineWidth: selected == device.id ? 2 : 1, dash: device.state == .offline ? [4, 3] : [])))
                            .overlay(alignment: .topTrailing) {
                                if device.isDefault {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 10, weight: .semibold))
                                        .frame(width: 18, height: 18)
                                        .foregroundStyle(Palette.onInk)
                                        .background(Palette.ink, in: Circle())
                                        .offset(x: -7, y: -7)
                                        .accessibilityLabel(tr("New chats run here"))
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected == device.id ? .isSelected : [])
                    .position(x: point.x, y: point.y)
                }
            }
        }
        .frame(width: layout.w, height: layout.h, alignment: .topLeading)
    }
}

struct EnvDeviceLabel: View {
    let device: EnvDevice
    var inMap = false
    var compact = false

    private var icon: String {
        switch device.kind {
        case .server: "server.rack"
        case .computer: "laptopcomputer"
        case .phone: "iphone"
        case .ssh: "terminal"
        }
    }

    private var state: String? {
        switch device.state {
        case .working:
            if compact { device.tasks == 1 ? tr("1 chat") : tr("{n} chats", ["n": device.tasks]) }
            else { device.tasks == 1 ? tr("Working · 1 chat") : tr("Working · {n} chats", ["n": device.tasks]) }
        case .online: tr("Online")
        case .offline: tr("Offline")
        case .unknown: nil
        }
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
                .frame(width: 30, height: 30)
                .foregroundStyle(device.me ? Palette.onInk : Palette.inkMuted)
                .background(device.me ? Palette.ink : Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 7))
            VStack(alignment: .leading, spacing: 2) {
                Text(device.me ? tr("This device") : device.name).font(.system(size: 14, weight: .medium)).lineLimit(1)
                if let detail = device.me ? (device.netName ?? device.name) : state {
                    HStack(spacing: 4) {
                        if inMap && !device.me && device.state == .working {
                            Dot(tone: .ok, size: .sm)
                        }
                        Text(detail).font(.system(size: inMap ? 11 : 12)).lineLimit(1)
                            .foregroundStyle(!device.me && device.state == .working ? Palette.live : Palette.inkFaint)
                    }
                }
                if !inMap, let host = device.ssh ?? device.host {
                    Text(host).font(.caption).lineLimit(1).foregroundStyle(Palette.inkFaint)
                }
            }
        }
    }
}
