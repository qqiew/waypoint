import Foundation
import ServiceManagement

@MainActor
final class LoginItem: ObservableObject {
    static let shared = LoginItem()
    @Published private(set) var enabled = false
    @Published var error: String?

    init() { refresh() }

    func refresh() {
        let s = SMAppService.mainApp.status
        enabled = (s == .enabled)
    }

    func set(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        refresh()
        if on && SMAppService.mainApp.status == .requiresApproval {
            error = "Allow Waypoint in System Settings → General → Login Items."
        }
    }
}
