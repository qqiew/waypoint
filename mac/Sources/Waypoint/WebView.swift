import SwiftUI
import WebKit

/// Receives `window.webkit.messageHandlers.waypoint.postMessage(...)` from the web app.
final class BridgeHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        Task { @MainActor in AppState.shared.handleBridge(type: type, body: body) }
    }
}

/// Navigation + UI policy: everything that isn't the local server opens in the default browser.
final class WebDelegate: NSObject, WKNavigationDelegate, WKUIDelegate {
    private func isLocal(_ url: URL?) -> Bool {
        guard let url else { return false }
        if url.scheme == "about" { return true }
        return url.host == "127.0.0.1" || url.host == "localhost"
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame == nil || !isLocal(url) {
            if let url, ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Server went away between launches; let AppState decide.
        Task { @MainActor in AppState.shared.webLoadFailed() }
    }

    // JS dialogs
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.runModal(); completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
}

/// Hosts the single, app-owned WKWebView.
struct WebViewHost: NSViewRepresentable {
    let webView: WKWebView
    func makeNSView(context: Context) -> NSView {
        let box = NSView()
        attach(webView, to: box)
        return box
    }
    func updateNSView(_ box: NSView, context: Context) {
        if webView.superview !== box { attach(webView, to: box) }
    }
    private func attach(_ w: WKWebView, to box: NSView) {
        w.removeFromSuperview()
        w.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(w)
        NSLayoutConstraint.activate([
            w.leadingAnchor.constraint(equalTo: box.leadingAnchor), w.trailingAnchor.constraint(equalTo: box.trailingAnchor),
            w.topAnchor.constraint(equalTo: box.topAnchor), w.bottomAnchor.constraint(equalTo: box.bottomAnchor),
        ])
    }
}

/// Configures the hosting NSWindow (transparent titlebar tinted like the page).
struct WindowAccessor: NSViewRepresentable {
    let theme: WebTheme
    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        DispatchQueue.main.async { configure(v.window) }
        return v
    }
    func updateNSView(_ v: NSView, context: Context) { DispatchQueue.main.async { configure(v.window) } }
    private func configure(_ w: NSWindow?) {
        guard let w else { return }
        AppState.shared.mainWindow = w
        w.styleMask.insert(.fullSizeContentView)
        w.titlebarAppearsTransparent = true
        w.titleVisibility = .hidden
        w.titlebarSeparatorStyle = .none
        w.toolbar = nil
        w.backgroundColor = theme.paper
        w.appearance = theme.appearance
        w.setFrameAutosaveName("WaypointMain")
    }
}
