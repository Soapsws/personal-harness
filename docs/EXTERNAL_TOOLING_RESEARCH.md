# External tools for Personal Harness

Research date: 2026-12-05. The candidate comparison below began as a source review. A later implementation installed pinned Playwright MCP 0.0.86 and Open Computer Use 1.3.0 as local dependencies and connected both, plus the already installed Roblox Studio MCP, through Personal Harness's separate App Server in **no-model** checks. Browser tab listing and Studio instance listing returned read-only responses; Mac control was handshake-only. No model-driven external action was run. Personal Harness remains the sole intended chat interface. Desktop registration is irrelevant to this design.

## Decision

Use a small, task-specific tool layer:

1. **Browser:** [Playwright MCP](https://github.com/microsoft/playwright-mcp) for controlled browser tasks. Start with its isolated profile; use the [browser extension](https://github.com/microsoft/playwright/blob/main/packages/extension/README.md) only when an existing signed-in tab is required and the owner approves that tab. The server is Apache-2.0, runs with Node 20+, and offers structured accessibility snapshots. The extension can reuse a signed-in Chrome/Edge session, but a client controls only approved/owned tabs. Pin a tested release rather than running `@latest` in a distributed app.
2. **Roblox Studio:** use [Studio's built-in MCP server](https://github.com/Roblox/creator-docs/blob/main/content/en-us/studio/mcp.md). Roblox documents a macOS stdio executable at `/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP`. It exposes Studio structure, script edits, Luau execution, and play-mode controls. Personal Harness's separate App Server already listed this server and completed a direct read-only instance-list tool call, but a model-driven Studio edit has not been tested.
3. **General macOS GUI:** [Open Computer Use](https://github.com/opensymph/open-computer-use) (OCU) 1.3.0 is pinned and connected through the separate App Server. Its tool inventory returned, but no GUI observation or action has been tested. [Microsoft Hybrid Computer Use](https://github.com/microsoft/Hybrid-Computer-Use) (HCU) remains an alternative for a later comparison. Both are MIT-licensed local MCP servers and require macOS Accessibility and Screen Recording consent for their intended control paths.
4. **Word/Excel:** prefer saved-file tools for ordinary document/workbook jobs, then a specialized live-app tool only when needed. [word-mcp-live](https://github.com/ykarapazar/word-mcp-live) claims macOS JXA editing of an open Word document and file-level `.docx` work (MIT). [Excel-MCP-Server](https://github.com/emilio-S03/Excel-MCP-Server) claims AppleScript edits of open Mac Excel workbooks and file-level fallback. These are community projects, not verified here. Live Office automation is a later, separately gated integration.

## Computer-use comparison

| Candidate | Mac implementation | Agent-facing interface | Practical advantage | Material limitation |
| --- | --- | --- | --- | --- |
| [HCU](https://github.com/microsoft/Hybrid-Computer-Use) | Swift provider using AXUIElement, CoreGraphics and ScreenCaptureKit; Go MCP core | Two tools: semantic `AX` and visual `GUI`; batched actions, stale-target checks | Published [MacAgentBench comparison](https://github.com/microsoft/Hybrid-Computer-Use#results); a compact two-tool surface; cross-platform contract | [Mac setup](https://github.com/microsoft/Hybrid-Computer-Use/blob/main/docs/PLATFORMS.md) requires Go/Swift build and local signing; its authors say it targets a desktop dedicated to the agent, and some macOS operations use private SkyLight SPI. CI checks packaging/MCP smoke, not real desktop input. |
| [OCU](https://github.com/opensymph/open-computer-use) | macOS local runtime with Accessibility and Screen Recording | App/window discovery, state, click, type, scroll, drag, keys, display capture | Pinned package and successful no-model MCP handshake; claims background-first interaction that may better fit a personal workstation | Smaller project; we have not independently verified background behavior, permission persistence, or multi-step reliability. The npm bundle's original macOS signature fails verification; the local app build re-signs its staged copy and verifies it. |

HCU's published benchmark values are **the authors' measurements**, not a Personal Harness comparison or evidence of Desktop parity. A comparable local test must hold model, task, and permission scope fixed.

## Integration boundary

These tools are configured for the **Personal Harness App Server**, not for Desktop. A tool's appearance in `mcpServerStatus/list` proves discovery only. The earlier separate-process Desktop computer-use probe failed at the native pipe, while a direct read-only Roblox tool call worked. For each candidate, require a real tool call, a returned observation, and a verified action on a disposable target.

Role isolation needs enforcement outside prompts. Do not expose a broad computer-use or browser server to a blind adversary/tester merely because instructions tell it not to use the tools. Configure distinct App Server processes/tool catalogs where necessary and keep the blind role's filesystem and MCP access bounded. Tool approval and OS consent are separate: the user must grant macOS permissions to the actual helper bundle that performs GUI work.

## Test order

1. Pin and inspect a candidate release; verify the license and packaged executable. Run its own doctor/stdio MCP smoke without a model turn.
2. Call read-only discovery and screenshot/state tools from the Personal Harness process. Confirm permission diagnostics and that results map to the intended app/window.
3. On a disposable app or page, run one bounded observe → act → verify loop. Check failure recovery and stale-target rejection.
4. Verify a worker can use the tool and the blind adversary/tester cannot discover or invoke it. Record the tool calls and permissions in harness events.
5. Compare latency, tokens, CPU/memory, action success, and user interruptions with the same task in Desktop.

The owner previously deferred broader live model runs; the earlier one-turn computer-use probe was a specific exception. Steps 3–5 need fresh authorization before another live model run. The pinned local packages are installed, and no-model handshakes were completed for all three tool choices. Mac OS control permissions and model-driven actions remain untested.
