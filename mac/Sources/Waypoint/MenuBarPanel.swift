import SwiftUI

struct MenuBarLabel: View {
    @ObservedObject private var state = AppState.shared
    var body: some View {
        if state.timer.isActive {
            let s = TimerState.format(state.timer.seconds(at: state.now))
            Text(state.timer.running ? s : "❚❚ \(s)")
                .monospacedDigit()
        } else {
            Image(systemName: "timer")
        }
    }
}

private final class Hover: ObservableObject { @Published var on = false }

private struct RowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Row(configuration: configuration)
    }
    private struct Row: View {
        let configuration: ButtonStyle.Configuration
        @StateObject private var h = Hover()
        private var hover: Bool { h.on }
        var body: some View {
            configuration.label
                .padding(.horizontal, 8).padding(.vertical, 5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 5).fill(hover || configuration.isPressed ? Color.primary.opacity(0.08) : .clear))
                .contentShape(Rectangle())
                .onHover { h.on = $0 }
        }
    }
}

struct MenuBarPanel: View {
    @ObservedObject private var state = AppState.shared
    @ObservedObject private var login = LoginItem.shared
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let t = state.timer
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text(t.modeLabel.uppercased())
                    .font(.system(size: 11, weight: .medium)).tracking(1.2).foregroundStyle(.secondary)
                Text(TimerState.format(t.seconds(at: state.now)))
                    .font(.system(size: 34, design: .serif)).monospacedDigit()
                    .opacity(t.running || !t.isActive ? 1 : 0.55)
                Text(t.task ?? "No task attached")
                    .font(.callout).foregroundStyle(.secondary).lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 8) {
                    Button(t.running ? "Pause" : (t.isActive ? "Resume" : "Start")) { state.toggleTimer() }
                        .buttonStyle(.borderedProminent).tint(Palette.accent)
                    Button("Skip") { state.skipTimer() }
                        .buttonStyle(.bordered).tint(.primary).foregroundStyle(.primary)
                    Button("Reset") { state.resetTimer() }
                        .buttonStyle(.bordered).tint(.primary).foregroundStyle(.primary)
                }
                .controlSize(.regular).padding(.top, 6)
                if !t.running && !t.isActive {
                    Button("Start next task") { state.startNext() }
                        .buttonStyle(.bordered).tint(.primary).foregroundStyle(.primary).controlSize(.regular)
                }
                if state.notifications == .notDetermined || state.notifications == .denied {
                    HStack(spacing: 8) {
                        Text("Notifications are off").font(.caption).foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                        Button(state.notifications == .notDetermined ? "Allow…" : "Open Settings…") {
                            if state.notifications == .notDetermined { Notifier.shared.requestPermission() }
                            else { Notifier.shared.openSystemSettings() }
                        }
                        .buttonStyle(.link).font(.caption)
                    }
                    .padding(.top, 4)
                }
            }
            .padding(16)

            Divider()

            VStack(alignment: .leading, spacing: 0) {
                Button { state.showMainWindow() } label: { menuLabel("Open Waypoint", "⌥⌘W") }
                Toggle(isOn: Binding(get: { login.enabled }, set: { login.set($0) })) { Text("Launch at login") }
                    .toggleStyle(.switch).controlSize(.small).padding(.horizontal, 8).padding(.vertical, 4)
                if let e = login.error {
                    Text(e).font(.caption).foregroundStyle(.red).padding(.horizontal, 8).fixedSize(horizontal: false, vertical: true)
                }
                Button { state.chooseDataFolder() } label: { menuLabel("Data folder…", nil) }
                Button { state.revealDataFolder() } label: { menuLabel("Reveal data folder", nil) }
                Divider().padding(.vertical, 4)
                Button { NSApp.terminate(nil) } label: { menuLabel("Quit Waypoint", "⌘Q") }
                    .keyboardShortcut("q")
            }
            .buttonStyle(RowStyle())
            .padding(8)
        }
        .frame(width: 260)
        .onAppear { state.openWindow = { openWindow(id: "main") }; login.refresh() }
    }

    private func menuLabel(_ title: String, _ shortcut: String?) -> some View {
        HStack {
            Text(title)
            Spacer()
            if let shortcut { Text(shortcut).foregroundStyle(.secondary).font(.callout) }
        }
    }
}
