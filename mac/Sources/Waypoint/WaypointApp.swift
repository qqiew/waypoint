import SwiftUI
import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        Task { @MainActor in AppState.shared.boot() }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { Task { @MainActor in AppState.shared.showMainWindow() } }
        return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        MainActor.assumeIsolated { AppState.shared.shutdown() }
    }
}

@main
struct WaypointApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @ObservedObject private var state = AppState.shared

    var body: some Scene {
        Window("Waypoint", id: "main") {
            MainView()
                .frame(minWidth: 900, minHeight: 600)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 820)
        .commands { AppCommands() }

        MenuBarExtra {
            MenuBarPanel()
        } label: {
            MenuBarLabel()
        }
        .menuBarExtraStyle(.window)
    }
}

struct AppCommands: Commands {
    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Path") { AppState.shared.newPath() }.keyboardShortcut("n")
        }
        CommandGroup(after: .toolbar) {
            Button("Today") { AppState.shared.go("#/") }.keyboardShortcut("1")
            Button("Learnings") { AppState.shared.go("#/learnings") }.keyboardShortcut("2")
            Button("Toggle Claude") { AppState.shared.toggleChat() }.keyboardShortcut("k")
            Divider()
            Button("Reload") { AppState.shared.reload() }.keyboardShortcut("r")
        }
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { AppState.shared.go("#/settings") }.keyboardShortcut(",")
        }
        CommandMenu("Timer") {
            Button("Start / Pause") { AppState.shared.toggleTimer() }.keyboardShortcut("p", modifiers: [.option, .command])
            Button("Skip") { AppState.shared.skipTimer() }
            Button("Reset") { AppState.shared.resetTimer() }
        }
    }
}

struct MainView: View {
    @ObservedObject private var state = AppState.shared
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        ZStack {
            Color(nsColor: state.theme.paper).ignoresSafeArea()
            VStack(spacing: 0) {
                // Page-coloured title strip: holds the traffic lights, drags the window.
                TitleDragStrip().frame(height: 28)
                content
            }
        }
        .ignoresSafeArea()
        .background(WindowAccessor(theme: state.theme))
        .onAppear { state.openWindow = { openWindow(id: "main") } }
    }

    @ViewBuilder private var content: some View {
            switch state.phase {
            case .ready:
                WebViewHost(webView: state.webView)
            case .starting:
                VStack(spacing: 12) {
                    ProgressView().controlSize(.small)
                    Text("Starting Waypoint…").font(.system(size: 15, design: .serif)).foregroundStyle(.secondary)
                }
            case .failed(let message):
                ErrorView(message: message, log: state.logTail)
            }
    }
}

/// A native strip that moves the window when dragged and zooms on double-click.
struct TitleDragStrip: NSViewRepresentable {
    final class StripView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
        }
    }
    func makeNSView(context: Context) -> NSView { StripView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}

struct ErrorView: View {
    let message: String
    let log: String
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Waypoint couldn't start").font(.system(size: 30, design: .serif))
            Text(message).font(.system(size: 14)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if message.contains("didn't answer") {
                Text("If macOS asked for permission to access the data folder, allow it, then click Try again.")
                    .font(.system(size: 14)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ScrollView {
                Text(log.isEmpty ? "(log is empty)" : log)
                    .font(.system(size: 12, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(12)
            }
            .frame(height: 200)
            .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.primary.opacity(0.12)))
            HStack(spacing: 10) {
                Button("Try again") { AppState.shared.startServer() }
                    .buttonStyle(.borderedProminent).tint(Palette.accent)
                Button("Open log") { AppState.shared.openLog() }.buttonStyle(.bordered)
            }
            .controlSize(.large)
        }
        .padding(40)
        .frame(maxWidth: 560)
    }
}
