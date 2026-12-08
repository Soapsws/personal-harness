import AppKit
import Darwin

let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.finishLaunching()
app.activate(ignoringOtherApps: true)

let panel = NSOpenPanel()
panel.title = "Select project folder"
panel.prompt = "Choose"
panel.canChooseDirectories = true
panel.canChooseFiles = false
panel.allowsMultipleSelection = false
panel.canCreateDirectories = false

let response = panel.runModal()
if response == .OK {
    if let url = panel.url ?? panel.directoryURL {
        print(url.path)
        exit(0)
    }
    fputs("No folder URL returned\n", stderr)
    exit(3)
}
exit(2)
