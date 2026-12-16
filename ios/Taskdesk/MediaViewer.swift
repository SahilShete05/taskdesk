import SwiftUI
import AVKit
import UIKit
import ImageIO

/// Loaded images and their loader, shared by the chat and the full-screen viewer.
/// The images live in an NSCache (safe from any thread, and it lets go of them when memory runs low). They are decoded
/// and made smaller (at most `maxPixels` on the long side) off the main thread, so a chat with pictures never stalls
/// while it scrolls. The aspect of each loaded image stays known, so its place in the chat keeps its height.
@MainActor
enum MediaCache {
    private nonisolated(unsafe) static let images: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 150 * 1024 * 1024
        return c
    }()
    private nonisolated(unsafe) static let aspects = NSCache<NSString, NSNumber>()
    /// The long side of a kept image: sharp full screen and zoomed in on a phone, far less memory than a raw screenshot.
    nonisolated static let maxPixels: CGFloat = 3072

    /// A loaded image, if it is still kept.
    nonisolated static func cached(_ path: String) -> UIImage? { images.object(forKey: path as NSString) }

    /// Width / height of an image loaded before (also after the image itself was let go).
    nonisolated static func aspect(_ path: String) -> CGFloat? {
        aspects.object(forKey: path as NSString).map { CGFloat($0.doubleValue) }
    }

    private nonisolated static func keep(_ img: UIImage, _ path: String) {
        let px = img.size.width * img.scale * img.size.height * img.scale
        images.setObject(img, forKey: path as NSString, cost: Int(px * 4))
        if img.size.height > 0 { aspects.setObject(NSNumber(value: Double(img.size.width / img.size.height)), forKey: path as NSString) }
    }

    /// Decodes and scales down off the main thread (ImageIO thumbnail, decoded at once).
    nonisolated static func decode(_ data: Data, maxPixels: CGFloat = MediaCache.maxPixels) -> UIImage? {
        let opts = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let src = CGImageSourceCreateWithData(data as CFData, opts) else { return UIImage(data: data)?.preparingForDisplay() }
        let thumb = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ] as CFDictionary
        if let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumb) { return UIImage(cgImage: cg) }
        return UIImage(data: data)?.preparingForDisplay()
    }

    static func image(_ path: String, api: API) async -> UIImage? {
        if let img = cached(path) { return img }
        guard let r = api.mediaRequest(path), let data = try? await api.data(r) else { return nil }
        let signpost = Perf.begin("image decode")
        let decoded = await Task.detached(priority: .userInitiated, operation: { decode(data) }).value
        Perf.end("image decode", signpost)
        guard let img = decoded else { return nil }
        keep(img, path)
        return img
    }

    /// A person's profile picture (`/avatar/<id>?v=…`, server/avatars.ts): the address changes with the picture, so a
    /// kept one never goes stale.
    static func avatar(_ path: String, api: API) async -> UIImage? {
        if let img = cached(path) { return img }
        guard path.hasPrefix("/avatar/"), let r = api.request(path), let data = try? await api.data(r) else { return nil }
        guard let img = await Task.detached(priority: .userInitiated, operation: { decode(data, maxPixels: 256) }).value else { return nil }
        keep(img, path)
        return img
    }

    /// A player for a video on the Mac or server (the auth headers go with every range request).
    static func asset(_ path: String, api: API) -> AVURLAsset? {
        guard let r = api.mediaRequest(path), let url = r.url else { return nil }
        return AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": r.allHTTPHeaderFields ?? [:]])
    }

    /// The file to share or save: an image as itself, a video downloaded to a temporary file.
    static func shareItem(_ path: String, api: API) async -> Any? {
        guard let r = api.mediaRequest(path), let data = try? await api.data(r) else { return nil }
        // An image goes out whole (the chat keeps a smaller copy).
        if !Media.isVideo(path) { return await Task.detached(priority: .userInitiated, operation: { UIImage(data: data) }).value }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent((path as NSString).lastPathComponent)
        do { try data.write(to: url, options: .atomic) } catch { return nil }
        return url
    }
}

/// Which ways the app turns. A wide window (the open iPhone Duo, an iPad: regular width) turns with the device; a narrow one
/// (an iPhone, the closed Duo) stays upright, and only the media viewer turns there, so a wide screenshot fills the screen.
/// Decided by the window's width, not the device type: the Duo is a phone, and it stayed upright when turned open.
@MainActor
enum Orientation {
    static var landscapeAllowed = false

    static func mask(for window: UIWindow?) -> UIInterfaceOrientationMask {
        if UIDevice.current.userInterfaceIdiom == .pad || window?.traitCollection.horizontalSizeClass == .regular { return .all }
        return landscapeAllowed ? .allButUpsideDown : .portrait
    }

    static func allowLandscape(_ on: Bool) {
        guard landscapeAllowed != on else { return }
        landscapeAllowed = on
        refresh()
    }

    /// Asks the system again (the viewer opened or closed, the Duo folded or unfolded); a narrow window that may not
    /// turn goes back upright.
    static func refresh() {
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for w in scene.windows { w.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations() }
            if mask(for: scene.windows.first) == .portrait { scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) }
        }
    }
}

/// The full-screen viewer: all images and videos of one message, swipe left and right between them.
/// Images zoom (pinch, double-tap) and pan; videos play in the native player. Swipe down or the close button dismisses.
struct MediaViewer: View {
    let paths: [String]
    @State var index: Int
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var zoomed = false
    /// A single tap on an image hides the buttons (and shows them again), as in Photos.
    @State private var chrome = true
    @State private var drag: CGFloat = 0
    @State private var share: ShareItem?
    @State private var preparing = false
    #if DEBUG
    /// Simulator walkthroughs: `-demoZoom 1` shows the image zoomed in.
    private let demoZoom = UserDefaults.standard.bool(forKey: "demoZoom")
    #else
    private let demoZoom = false
    #endif

    struct ShareItem: Identifiable { let id = UUID(); let item: Any }
    #if DEBUG
    /// Simulator walkthroughs: the viewer opened once (`-demoViewer`).
    @MainActor static var demoShown = false
    #endif

    var body: some View {
        ZStack {
            Color.black.opacity(1 - min(Double(abs(drag)) / 400, 0.6)).ignoresSafeArea()
            TabView(selection: $index) {
                ForEach(Array(paths.enumerated()), id: \.offset) { i, p in
                    Group {
                        if Media.isVideo(p) {
                            VideoPage(path: p, active: i == index)
                        } else {
                            ImagePage(path: p, zoomed: i == index ? $zoomed : .constant(false), startZoom: demoZoom && i == index ? 2.5 : 1) {
                                withAnimation(.easeOut(duration: 0.15)) { chrome.toggle() }
                            }
                        }
                    }
                    .tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .offset(y: drag)
            .simultaneousGesture(
                DragGesture(minimumDistance: 24)
                    .onChanged { v in
                        guard !zoomed, !Media.isVideo(paths[index]) || v.startLocation.y < 160,
                              abs(v.translation.height) > abs(v.translation.width) else { return }
                        drag = max(v.translation.height, 0)
                    }
                    .onEnded { v in
                        if drag > 120 || v.predictedEndTranslation.height > 320 && drag > 0 { dismiss() }
                        withAnimation(.snappy) { drag = 0 }
                    }
            )
            .ignoresSafeArea()
            .onChange(of: index) { _, _ in zoomed = false }

            VStack {
                HStack(spacing: 12) {
                    Button { dismiss() } label: { chrome("xmark") }
                        .accessibilityLabel(tr("Close"))
                    Spacer()
                    if paths.count > 1 {
                        Text("\(index + 1) / \(paths.count)").font(.footnote.weight(.semibold).monospacedDigit())
                            .foregroundStyle(.white).padding(.horizontal, 12).padding(.vertical, 7)
                            .background(.black.opacity(0.45), in: Capsule())
                    }
                    Spacer()
                    Button { Task { await prepareShare() } } label: {
                        if preparing { ShimmerMark(size: 16).frame(width: 40, height: 40).background(.black.opacity(0.45), in: Circle()) }
                        else { chrome("square.and.arrow.up") }
                    }
                    .disabled(preparing)
                    .accessibilityLabel(tr("Share or save"))
                }
                .padding(.horizontal, 16).padding(.top, 8)
                Spacer()
            }
            .opacity(drag > 0 || !chrome ? 0 : 1)
            .allowsHitTesting(chrome)
        }
        .statusBarHidden()
        .onAppear {
            Orientation.allowLandscape(true)
            #if DEBUG
            Self.demoShown = true
            #endif
        }
        .onDisappear { Orientation.allowLandscape(false) }
        .sheet(item: $share) { s in ActivityView(items: [s.item]).presentationDetents([.medium, .large]) }
    }

    private func chrome(_ icon: String) -> some View {
        Image(systemName: icon).iconSize(.regular, weight: .semibold).foregroundStyle(.white)
            .frame(width: 40, height: 40).background(.black.opacity(0.45), in: Circle())
    }

    private func prepareShare() async {
        guard let api = store.api else { return }
        preparing = true
        defer { preparing = false }
        if let item = await MediaCache.shareItem(paths[index], api: api) { share = ShareItem(item: item) }
    }
}

/// One image: pinch and double-tap to zoom, pan while zoomed.
private struct ImagePage: View {
    let path: String
    @Binding var zoomed: Bool
    var startZoom: CGFloat = 1
    var onTap: () -> Void = {}
    @EnvironmentObject var store: Store
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                ZoomableImage(image: image, zoomed: $zoomed, startZoom: startZoom, onTap: onTap)
            } else if failed {
                Image(systemName: "photo").font(.largeTitle).foregroundStyle(.white.opacity(0.5))
            } else {
                ShimmerMark(size: 28)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: path) {
            if let api = store.api, let img = await MediaCache.image(path, api: api) { image = img } else { failed = true }
        }
    }
}

/// A video in the native player (full-screen controls, AirPlay, picture in picture). Pauses when swiped away.
private struct VideoPage: View {
    let path: String
    let active: Bool
    @EnvironmentObject var store: Store
    @State private var player: AVPlayer?
    /// Plays the video's sound also with the silent switch on, while it plays (MediaAudio).
    @State private var sound: VideoSound?

    var body: some View {
        Group {
            if let player { PlayerController(player: player) } else { ShimmerMark(size: 28) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: path) {
            guard player == nil, let api = store.api, let asset = MediaCache.asset(path, api: api) else { return }
            let p = AVPlayer(playerItem: AVPlayerItem(asset: asset))
            sound = VideoSound(p)
            player = p
            if active { p.play() }
        }
        .onChange(of: active) { _, on in if !on { player?.pause() } }
        .onDisappear { player?.pause() }
    }
}

private struct PlayerController: UIViewControllerRepresentable {
    let player: AVPlayer
    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.view.backgroundColor = .clear
        return vc
    }
    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) { vc.player = player }
}

/// A UIScrollView around the image: pinch to zoom (1x to 5x), double-tap to zoom in at the finger or back out,
/// pan while zoomed. At 1x it lets the page swipe and the swipe down through.
struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    @Binding var zoomed: Bool
    var startZoom: CGFloat = 1
    var onTap: () -> Void = {}

    func makeCoordinator() -> Coordinator { Coordinator(zoomed: $zoomed, startZoom: startZoom, onTap: onTap) }

    /// Calls back on every layout pass, so the image fits again after the phone turns.
    final class Scroll: UIScrollView {
        var onLayout: () -> Void = {}
        override func layoutSubviews() { super.layoutSubviews(); onLayout() }
    }

    func makeUIView(context: Context) -> UIScrollView {
        let scroll = Scroll()
        scroll.onLayout = { [weak coordinator = context.coordinator] in coordinator?.layout() }
        scroll.delegate = context.coordinator
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 5
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.backgroundColor = .clear
        let view = UIImageView(image: image)
        view.contentMode = .scaleAspectFit
        view.isUserInteractionEnabled = true
        scroll.addSubview(view)
        context.coordinator.imageView = view
        context.coordinator.scroll = scroll
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
        tap.numberOfTapsRequired = 2
        scroll.addGestureRecognizer(tap)
        let single = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.singleTap))
        single.require(toFail: tap)
        scroll.addGestureRecognizer(single)
        return scroll
    }

    func updateUIView(_ scroll: UIScrollView, context: Context) {
        context.coordinator.imageView?.image = image
        context.coordinator.layout()
    }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        var zoomed: Binding<Bool>
        weak var imageView: UIImageView?
        weak var scroll: UIScrollView?
        private var lastSize: CGSize = .zero

        private var startZoom: CGFloat
        let onTap: () -> Void

        init(zoomed: Binding<Bool>, startZoom: CGFloat, onTap: @escaping () -> Void) {
            self.zoomed = zoomed
            self.startZoom = startZoom
            self.onTap = onTap
        }

        @objc func singleTap() { onTap() }

        func layout() {
            guard let scroll, let imageView else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, scroll.bounds.size != .zero, scroll.bounds.size != self.lastSize || imageView.frame == .zero else { return }
                self.lastSize = scroll.bounds.size
                scroll.zoomScale = 1
                imageView.frame = CGRect(origin: .zero, size: scroll.bounds.size)
                scroll.contentSize = scroll.bounds.size
                if self.startZoom > 1 {
                    scroll.setZoomScale(self.startZoom, animated: false)
                    scroll.contentOffset = CGPoint(x: (scroll.contentSize.width - scroll.bounds.width) / 2, y: (scroll.contentSize.height - scroll.bounds.height) / 2)
                    self.startZoom = 1
                }
            }
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            let on = scrollView.zoomScale > 1.01
            if zoomed.wrappedValue != on { zoomed.wrappedValue = on }
            // Keep the image centred while it is smaller than the screen in one direction.
            guard let imageView, let image = imageView.image, image.size.width > 0, image.size.height > 0 else { return }
            let fit = min(scrollView.bounds.width / image.size.width, scrollView.bounds.height / image.size.height)
            let shown = CGSize(width: image.size.width * fit * scrollView.zoomScale, height: image.size.height * fit * scrollView.zoomScale)
            let dx = max(0, (scrollView.contentSize.width - shown.width) / 2)
            let dy = max(0, (scrollView.contentSize.height - shown.height) / 2)
            let ix = max(0, (scrollView.bounds.width - shown.width) / 2)
            let iy = max(0, (scrollView.bounds.height - shown.height) / 2)
            scrollView.contentInset = UIEdgeInsets(top: iy - dy, left: ix - dx, bottom: iy - dy, right: ix - dx)
        }

        @objc func doubleTap(_ g: UITapGestureRecognizer) {
            guard let scroll, let imageView else { return }
            if scroll.zoomScale > 1.01 {
                scroll.setZoomScale(1, animated: true)
            } else {
                let p = g.location(in: imageView)
                let scale: CGFloat = 2.5
                let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
                scroll.zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height), animated: true)
            }
        }
    }
}

/// The system share sheet: AirDrop, Messages, "Save Image" / "Save Video", Files.
struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
