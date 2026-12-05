import AppKit
import Darwin

final class Launcher: NSObject, NSApplicationDelegate {
    private var window: NSWindow!
    private var status: NSTextField!
    private var detail: NSTextField!
    private var openButton: NSButton!
    private var service: Process?
    private var accessURL: URL?
    private var outputBuffer = Data()
    private var errorText = ""
    private var stopping = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        makeWindow()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startService()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let service, service.isRunning else { return .terminateNow }
        stopping = true
        status.stringValue = "Stopping local service…"
        openButton.isEnabled = false
        service.terminate()
        DispatchQueue.global().async {
            let deadline = Date().addingTimeInterval(10)
            while service.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
            if service.isRunning { kill(service.processIdentifier, SIGKILL) }
            service.waitUntilExit()
            DispatchQueue.main.async { sender.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    private func makeWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 470, height: 235),
                          styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Personal Harness"
        window.center()

        let heading = NSTextField(labelWithString: "Personal Harness")
        heading.font = .boldSystemFont(ofSize: 20)
        status = NSTextField(labelWithString: "Starting local service…")
        status.font = .systemFont(ofSize: 14)
        detail = NSTextField(labelWithString: "Runs locally. Your browser is the terminal; closing it does not stop a run.")
        detail.font = .systemFont(ofSize: 12)
        detail.textColor = .secondaryLabelColor
        detail.lineBreakMode = .byWordWrapping
        detail.maximumNumberOfLines = 3

        openButton = NSButton(title: "Open Terminal", target: self, action: #selector(openTerminal))
        openButton.bezelStyle = .rounded
        openButton.isEnabled = false
        let quitButton = NSButton(title: "Stop and Quit", target: self, action: #selector(quit))
        quitButton.bezelStyle = .rounded
        let buttons = NSStackView(views: [openButton, quitButton])
        buttons.orientation = .horizontal
        buttons.spacing = 10

        let stack = NSStackView(views: [heading, status, detail, buttons])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        window.contentView?.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: window.contentView!.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: window.contentView!.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: window.contentView!.topAnchor, constant: 24),
            detail.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
    }

    private func startService() {
        guard let resources = Bundle.main.resourceURL else {
            showFailure("Application resources are missing.")
            return
        }
        let node = resources.appendingPathComponent("runtime/node")
        let root = resources.appendingPathComponent("service")
        let entry = root.appendingPathComponent("src/serve.ts")
        let data = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Personal Harness", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
            let process = Process()
            process.executableURL = node
            process.arguments = ["--experimental-strip-types", entry.path,
                                 "--data-dir", data.path, "--port", "0"]
            process.currentDirectoryURL = root
            var environment = ProcessInfo.processInfo.environment
            var searchPath = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
            let home = FileManager.default.homeDirectoryForCurrentUser
            let nvmVersions = home.appendingPathComponent(".nvm/versions/node", isDirectory: true)
            if let versions = try? FileManager.default.contentsOfDirectory(
                at: nvmVersions, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) {
                for version in versions {
                    let bin = version.appendingPathComponent("bin", isDirectory: true)
                    if FileManager.default.isExecutableFile(atPath: bin.appendingPathComponent("codex").path) {
                        searchPath.insert(bin.path, at: 0)
                    }
                }
            }
            searchPath.insert(home.appendingPathComponent(".local/bin").path, at: 0)
            environment["PATH"] = (searchPath + [environment["PATH"] ?? ""]).joined(separator: ":")
            process.environment = environment
            let stdout = Pipe(), stderr = Pipe()
            process.standardOutput = stdout
            process.standardError = stderr
            stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let chunk = handle.availableData
                DispatchQueue.main.async { self?.readOutput(chunk) }
            }
            stderr.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let chunk = handle.availableData
                DispatchQueue.main.async { self?.readError(chunk) }
            }
            process.terminationHandler = { [weak self] process in
                DispatchQueue.main.async {
                    guard let self, !self.stopping else { return }
                    self.showFailure("Local service stopped (exit \(process.terminationStatus)). \(self.errorText.suffix(300))")
                }
            }
            try process.run()
            service = process
        } catch {
            showFailure("Could not start local service: \(error.localizedDescription)")
        }
    }

    private func readOutput(_ chunk: Data) {
        guard !chunk.isEmpty else { return }
        outputBuffer.append(chunk)
        while let newline = outputBuffer.firstIndex(of: 10) {
            let line = String(data: outputBuffer.prefix(upTo: newline), encoding: .utf8) ?? ""
            outputBuffer.removeSubrange(...newline)
            if line.hasPrefix("Open "), let url = URL(string: String(line.dropFirst(5))) {
                accessURL = url
                status.stringValue = "Local service is running"
                detail.stringValue = "Open the terminal to choose a repository and start a mock run."
                openButton.isEnabled = true
                NSWorkspace.shared.open(url)
            }
        }
    }

    private func readError(_ chunk: Data) {
        guard !chunk.isEmpty else { return }
        errorText = String((errorText + (String(data: chunk, encoding: .utf8) ?? "")).suffix(2000))
    }

    private func showFailure(_ message: String) {
        status.stringValue = "Service unavailable"
        detail.stringValue = message
        openButton.isEnabled = false
    }

    @objc private func openTerminal() {
        guard let accessURL else { return }
        NSWorkspace.shared.open(accessURL)
    }

    @objc private func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let launcher = Launcher()
app.delegate = launcher
app.run()
