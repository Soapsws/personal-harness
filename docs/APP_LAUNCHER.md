# macOS launcher

The local application is built at `dist/Personal Harness.app` and installed for this machine at `/Users/yichensun/Applications/Personal Harness.app`. Open it in Finder. It starts the bundled Node 24 runtime and the local supervisor on an available `127.0.0.1` port, then opens the authenticated terminal in the default browser. The native window has **Open Terminal** and **Stop and Quit** controls. Closing the browser or native window leaves the service running; **Stop and Quit** ends it. State lives in `~/Library/Application Support/Personal Harness`.

The application bundles the built web client, server source, Node runtime and dependencies. It does not invoke pnpm at runtime. The bundle was built and ad hoc signed locally on Apple Silicon macOS; it is **not Apple Developer notarized** for distribution to other machines. It does not install a background login item or open a public network listener.

The app icon is generated from the approved `assets/personal-harness-logo.png` during `pnpm app:build` and embedded in the signed bundle.

The native launcher and browser were checked with one `Mock` run: the run reached `SATISFIED`, the event stream and graph appeared, and the loopback listener stopped after **Stop and Quit**. No model call was made. Live Modes 1–4 and `Ask (live)` remain visible in the terminal but are deferred by the owner's current instruction. Their separate Codex CLI availability from a Finder-launched process has not been verified.

For developers, `pnpm app:build` rebuilds `dist/Personal Harness.app` from the current checkout. The build requires macOS, Swift Command Line Tools, Node 24, pnpm and installed dependencies; users opening the built app need none of those commands. The installed copy does not update itself when source changes. The launcher searches Homebrew and local Node version-manager paths for the signed-in `codex` executable used by live features. This machine's default Command Line Tools SDK did not match its Swift compiler patch version, so the build selects the installed macOS 15.4 SDK when present and puts compiler caches in the ignored `dist/` directory. Packaging preserves pnpm's relative symlinks inside the app before code signing.

If the service cannot start, the native window displays its exit information. A second supervisor cannot own the same data directory. On quit, the launcher asks the service to stop, waits up to ten seconds, then forces it down if necessary; an interrupted run is recoverable on the next start according to the normal supervisor rules.
