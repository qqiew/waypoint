import SwiftUI
import WebKit
import AppKit
import Carbon.HIToolbox

struct TimerState: Equatable {
    var mode = "work"
    var running = false
    var endsAt: Date?
    var remaining: Double = 0
    var total: Double = 0
    var task: String?

    var modeLabel: String { mode == "break" ? "Break" : mode == "long" ? "Long break" : "Focus" }

    func seconds(at now: Date) -> Int {
        if running, let e = endsAt { return max(0, Int((e.timeIntervalSince(now)).rounded())) }
        return max(0, Int(remaining.rounded()))
    }
    /// Running, or paused part-way (as opposed to idle / freshly reset).
    var isActive: Bool { running || (total > 0 && remaining < total - 0.5) }

    static func format(_ s: Int) -> String { String(format: "%02d:%02d", s / 60, s % 60) }
}

@MainActor
final class AppState: ObservableObject {
    static let shared = AppState()

    enum Phase: Equatable { case starting, ready, failed(String) }

    @Published var phase: Phase = .starting
    @Published var logTail = ""
    @Published var timer = TimerState()
    @Published var now = Date()
    @Published var theme: WebTheme = .light
    @Published var notifications: NotificationState = .unknown

    let server = ServerManager()
    let webView: WKWebView
    weak var mainWindow: NSWindow?
    var openWindow: (() -> Void)?

    private let bridge = BridgeHandler()
    private let webDelegate = WebDelegate()
    private var completedFor: Date?
    private var booted = false

    private init() {
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(bridge, name: "waypoint")
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.navigationDelegate = webDelegate
        w.uiDelegate = webDelegate
        w.allowsBackForwardNavigationGestures = false
        w.underPageBackgroundColor = WebTheme.light.paper
        if UserDefaults.standard.bool(forKey: "devtools") { w.isInspectable = true }
        webView = w

        let t = Timer(timeInterval: 1, repeats: true) { _ in
            MainActor.assumeIsolated { AppState.shared.secondTick() }
        }
        RunLoop.main.add(t, forMode: .common)
    }

    // MARK: boot / server
    func boot() {
        guard !booted else { return }
        booted = true
        Log.write("app boot, data \(ServerManager.dataDir), port \(ServerManager.port)")
        Notifier.shared.setup()
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { Notifier.shared.refresh(askIfNeeded: false) }
        }
        HotKeys.shared.register(keyCode: 13, modifiers: Int(optionKey | cmdKey), id: 1) { [weak self] in self?.toggleMainWindow() }
        HotKeys.shared.register(keyCode: 35, modifiers: Int(optionKey | cmdKey), id: 2) { [weak self] in self?.js("waypointNative.toggle()") }
        startServer()
    }

    func startServer() {
        phase = .starting
        Task {
            switch await server.start() {
            case .ready:
                Log.write("server ready (attached=\(server.attached))")
                phase = .ready
                loadUI()
            case .failed(let msg):
                Log.write("server failed: \(msg)")
                logTail = ServerManager.logTail()
                phase = .failed(msg)
            }
        }
    }

    func restartServer() {
        Task {
            phase = .starting
            await server.stopAndWait()
            startServer()
        }
    }

    func loadUI() { webView.load(URLRequest(url: ServerManager.baseURL)) }
    func reload() { if webView.url == nil { loadUI() } else { webView.reload() } }
    func webLoadFailed() { if phase == .ready, !server.attached { /* server crashed; let the user retry */ Log.write("server stopped responding"); phase = .failed("The server stopped responding."); logTail = ServerManager.logTail() } }

    func shutdown() { Log.write("shutdown"); NSApp.dockTile.badgeLabel = nil; server.stop() }

    func chooseDataFolder() {
        NSApp.activate(ignoringOtherApps: true)
        let p = NSOpenPanel()
        p.canChooseDirectories = true
        p.canChooseFiles = false
        p.canCreateDirectories = true
        p.prompt = "Use Folder"
        p.message = "Choose where Waypoint keeps your paths and progress."
        p.directoryURL = URL(fileURLWithPath: ServerManager.dataDir)
        guard p.runModal() == .OK, let url = p.url else { return }
        UserDefaults.standard.set(url.path, forKey: "dataDir")
        restartServer()
    }

    func revealDataFolder() {
        let url = URL(fileURLWithPath: ServerManager.dataDir)
        if FileManager.default.fileExists(atPath: url.path) { NSWorkspace.shared.activateFileViewerSelecting([url]) }
        else { NSWorkspace.shared.open(url.deletingLastPathComponent()) }
    }

    func openLog() { NSWorkspace.shared.open(ServerManager.logURL) }

    // MARK: windows
    func showMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        if let w = mainWindow {
            if w.isMiniaturized { w.deminiaturize(nil) }
            w.makeKeyAndOrderFront(nil)
        } else {
            openWindow?()
        }
    }

    func toggleMainWindow() {
        if let w = mainWindow, w.isVisible, NSApp.isActive { w.orderOut(nil) } else { showMainWindow() }
    }

    // MARK: JS bridge
    func js(_ code: String) { webView.evaluateJavaScript(code, completionHandler: nil) }

    func handleBridge(type: String, body: [String: Any]) {
        switch type {
        case "timer":
            var t = TimerState()
            t.mode = body["mode"] as? String ?? "work"
            t.running = body["running"] as? Bool ?? false
            if let ms = body["endsAt"] as? Double, t.running { t.endsAt = Date(timeIntervalSince1970: ms / 1000) }
            t.remaining = body["remaining"] as? Double ?? 0
            t.total = body["total"] as? Double ?? 0
            t.task = body["task"] as? String
            if t != timer { timer = t; updateBadge() }
        case "chooseDataFolder": chooseDataFolder()
        case "revealDataFolder": revealDataFolder()
        case "theme":
            let th = WebTheme(rawValue: body["theme"] as? String ?? "light") ?? .light
            theme = th
            NSApp.applicationIconImage = th.dockIcon
            webView.underPageBackgroundColor = th.paper
        default: break
        }
    }

    // MARK: countdown
    private func secondTick() {
        guard timer.running else { return }
        now = Date()
        if Calendar.current.component(.second, from: now) == 0 || NSApp.dockTile.badgeLabel == nil { updateBadge() }
        if let e = timer.endsAt, now >= e, completedFor != e {
            completedFor = e
            complete(mode: timer.mode)
        }
    }

    /// Fallback for a crowded menu bar: remaining minutes on the Dock icon.
    private func updateBadge() {
        let label: String? = timer.running ? String(Int((Double(timer.seconds(at: Date())) / 60).rounded(.up))) : nil
        if NSApp.dockTile.badgeLabel != label { NSApp.dockTile.badgeLabel = label }
    }

    private func complete(mode: String) {
        Log.write("timer complete: \(mode)")
        NSApp.dockTile.badgeLabel = nil
        NSSound(named: "Glass")?.play()
        Task {
            _ = try? await webView.callAsyncJavaScript("return await window.waypointNative.tick()", contentWorld: .page)
            let next = timer
            if mode == "work" {
                let body = (next.mode == "break" || next.mode == "long") && next.total > 0
                    ? "Time for a \(Int((next.total / 60).rounded()))-minute break" : "Time for a break"
                Notifier.shared.post(title: "Focus session done", body: body)
            } else {
                Notifier.shared.post(title: "Break's over", body: "Ready for the next focus session?")
            }
        }
    }

    // MARK: timer controls
    func toggleTimer() { js("waypointNative.toggle()") }
    func skipTimer() { js("waypointNative.skip()") }
    func startNext() { js("waypointNative.startNext()") }
    func resetTimer() { js("waypointNative.reset()") }
    func go(_ hash: String) { showMainWindow(); js("waypointNative.go('\(hash)')") }
    func newPath() { showMainWindow(); js("waypointNative.newPath()") }
    func toggleChat() { showMainWindow(); js("waypointNative.toggleChat()") }
}
