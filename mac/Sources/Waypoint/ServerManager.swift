import Foundation

/// Starts (or attaches to) the bundled Node server.
@MainActor
final class ServerManager {
    enum Outcome { case ready, failed(String) }

    private var process: Process?
    private(set) var attached = false
    private var exited = false

    // MARK: settings
    static var port: Int {
        let p = UserDefaults.standard.integer(forKey: "port")
        return p > 0 ? p : 4321
    }
    static var dataDir: String {
        if let d = UserDefaults.standard.string(forKey: "dataDir"), !d.isEmpty { return d }
        if let d = Bundle.main.object(forInfoDictionaryKey: "WaypointDefaultData") as? String, !d.isEmpty {
            let fm = FileManager.default
            let parent = (d as NSString).deletingLastPathComponent
            if fm.fileExists(atPath: d) || fm.fileExists(atPath: parent) { return d }
        }
        return NSString(string: "~/Documents/Waypoint").expandingTildeInPath
    }
    static var baseURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    static var logURL: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Waypoint/server.log")
    }
    static func logTail(_ n: Int = 20) -> String {
        guard let s = try? String(contentsOf: logURL, encoding: .utf8) else { return "(no log yet)" }
        let lines = s.split(separator: "\n", omittingEmptySubsequences: false)
        return lines.suffix(n).joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: health
    private func healthy() async -> Bool {
        var req = URLRequest(url: Self.baseURL.appendingPathComponent("api/state"))
        req.timeoutInterval = 1.5
        req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let text = String(data: data, encoding: .utf8) else { return false }
        return text.contains("\"dataDir\"")
    }

    // MARK: lifecycle
    func start() async -> Outcome {
        exited = false
        if await healthy() { attached = true; Log.write("server: attached to existing server"); return .ready }
        attached = false

        guard let serverJS = Bundle.main.resourceURL?.appendingPathComponent("server/server.js"),
              FileManager.default.fileExists(atPath: serverJS.path) else {
            return .failed("The bundled server (Resources/server/server.js) is missing. Rebuild the app with mac/build.sh.")
        }
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !fm.fileExists(atPath: Self.logURL.path) { fm.createFile(atPath: Self.logURL.path, contents: nil) }
        guard let log = try? FileHandle(forWritingTo: Self.logURL) else {
            return .failed("Couldn't open the log file at \(Self.logURL.path).")
        }
        log.seekToEndOfFile()
        log.write(Data("\n--- \(Date()) · launching server on port \(Self.port), data \(Self.dataDir) ---\n".utf8))

        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-l", "-c", "exec node \"$0\"", serverJS.path]
        p.currentDirectoryURL = serverJS.deletingLastPathComponent()
        var env = ProcessInfo.processInfo.environment
        let home = NSHomeDirectory()
        let extra = ["/opt/homebrew/bin", "/usr/local/bin", "\(home)/.local/bin", "\(home)/.claude/local"]
        env["PATH"] = (extra + [env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
        env["PORT"] = String(Self.port)
        env["WAYPOINT_DATA"] = Self.dataDir
        env["WAYPOINT_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        p.environment = env
        p.standardOutput = log
        p.standardError = log
        p.terminationHandler = { [weak self] proc in
            Log.write("server: exited status \(proc.terminationStatus)")
            Task { @MainActor in self?.exited = true }
        }
        do { try p.run() } catch {
            return .failed("Couldn't launch /bin/zsh: \(error.localizedDescription)")
        }
        process = p
        Log.write("server: launched pid \(p.processIdentifier)")

        Log.write("server: waiting for health (up to 30 s)")
        var waited = 0
        for i in 0..<150 { // 30 s
            try? await Task.sleep(nanoseconds: 200_000_000)
            if await healthy() { Log.write("server: healthy after \(String(format: "%.1f", Double(i + 1) * 0.2)) s"); return .ready }
            if exited { Log.write("server: process exited while waiting"); break }
            waited = i + 1
            if waited == 75 { Log.write("server: still not answering after 15 s") }
        }
        Log.write("server: giving up (waited \(Double(waited) * 0.2) s)")
        let tail = Self.logTail()
        let status: Int32 = p.isRunning ? 0 : p.terminationStatus
        let missingNode = status == 127 || tail.contains("command not found: node") || tail.contains("node: command not found")
        stop()
        if missingNode { return .failed("Node.js wasn't found. Install it with `brew install node`, then try again.") }
        return .failed(exited ? "The server exited (status \(status))." : "The server didn't answer within 30 seconds.")
    }

    /// Stops the child process (not an attached external server).
    func stop() {
        guard let p = process else { return }
        if p.isRunning { p.terminate() }
        process = nil
    }

    func stopAndWait() async {
        let p = process
        stop()
        if let p {
            for _ in 0..<20 where p.isRunning { try? await Task.sleep(nanoseconds: 100_000_000) }
        }
    }
}
