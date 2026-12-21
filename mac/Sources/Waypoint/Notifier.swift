import Foundation
import UserNotifications
import AppKit

enum NotificationState: Equatable { case unknown, allowed, denied, notDetermined }

@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    private var center: UNUserNotificationCenter { .current() }

    func setup() {
        center.delegate = self
        refresh()
    }

    /// Reads the current authorization status; if never asked, asks now.
    func refresh(askIfNeeded: Bool = true) {
        center.getNotificationSettings { s in
            let state: NotificationState
            switch s.authorizationStatus {
            case .authorized, .provisional, .ephemeral: state = .allowed
            case .denied: state = .denied
            case .notDetermined: state = .notDetermined
            @unknown default: state = .unknown
            }
            Log.write("notifications: status=\(s.authorizationStatus.rawValue) -> \(state)")
            Task { @MainActor in
                AppState.shared.notifications = state
                if state == .notDetermined && askIfNeeded { self.requestPermission() }
            }
        }
    }

    func requestPermission() {
        center.requestAuthorization(options: [.alert, .sound]) { granted, error in
            Log.write("notifications: requestAuthorization granted=\(granted) error=\(error?.localizedDescription ?? "none")")
            Task { @MainActor in self.refresh(askIfNeeded: false) }
        }
    }

    func openSystemSettings() {
        let primary = "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=local.waypoint.Waypoint"
        let fallback = "x-apple.systempreferences:com.apple.Notifications-Settings.extension"
        if let u = URL(string: primary), NSWorkspace.shared.open(u) { return }
        if let u = URL(string: fallback) { NSWorkspace.shared.open(u) }
    }

    func post(title: String, body: String) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        center.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil)) { error in
            if let error { Log.write("notifications: add failed: \(error.localizedDescription)") }
            else { Log.write("notifications: posted \"\(title)\"") }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        Task { @MainActor in AppState.shared.showMainWindow() }
        completionHandler()
    }
}
