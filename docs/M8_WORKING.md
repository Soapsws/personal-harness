# Milestone 8 working checkpoint: local API and terminal

Date: 2026-12-05. **Milestone 8 is not complete.** This is the first tested vertical slice.

## Implemented

- A loopback-only Fastify service owns the existing `Store`, starts mock or explicitly selected live Mode 1–4 runs asynchronously, serves paged event history and a WebSocket stream, and exposes run/project, inspection, artifact and human-answer reads. No browser connection is required for the worker to continue.
- A random per-process token starts a same-origin HttpOnly session cookie. HTTP and WebSocket requests enforce loopback Host and Origin checks; the service never binds a public interface. The initial token URL redirects to `/`, removing it from the address bar. There are no arbitrary file or shell endpoints.
- A React/Vite terminal uses Dockview for configurable panels, React Flow for the task graph, TanStack Virtual for the bounded recent event log, and Zustand for view state. It has project/run selection, an explicit task composer, graph, event stream, inspector, agent/resource/memory/testing views and pending human questions. Layout state is versioned and stored separately from engine state. Project/run selection survives refresh.
- Run inspection now includes Mode 4 graph nodes, role invocations, checkpoints, review findings, tests, energy events, quota samples and artifact summaries. The resource panel plots reported quota use for one stable window ID with uPlot when at least two samples exist; otherwise it marks the trend unavailable. The codebase panel reads a bounded candidate diff only from a real supervisor workspace.
- An answered safe Mode 1–3 pause can be resumed from the terminal. An accepted candidate has a separate preview and confirmed apply action: it requires a clean primary checkout, verifies fast-forward ancestry and expected HEAD/candidate commits, and records application. A disposable Git test covered stale HEAD, dirty checkout, success and repeat application.
- Scheduled janitor work now runs inside the terminal service's single Store owner, with no concurrent daemon lock. The service stops accepting new runs during shutdown and waits for in-flight model tasks and maintenance before closing SQLite.
- The WebSocket stream replays events after a sequence cursor and then sends incremental records. One client context maintains the subscription regardless of panel visibility. The UI bounds its recent cache at 1,000 events and debounces read-model refreshes. The backend continues independently of panel closure.
- Browser validation on a disposable clean Git fixture showed a completed mock run, real event delivery, graph/inspector updates and restoration after refresh. A dirty primary checkout failed visibly without modifying it. The service process was stopped cleanly afterward. The fixture is ignored under `.local/m8-ui-fixture/`.

## Checks

`pnpm test`: 80/80. `pnpm typecheck`, `pnpm web:build`, `git diff --check`: passed. The API test covers unauthorized and hostile origins, project registration, nonblocking mock launch, WebSocket delivery, paged event replay, 2,000 synthetic streamed events, inspection, bounded workspace diff and confirmed apply. The built UI was checked in the local browser. The terminal janitor lock integration has a separate test.

## Remaining for Milestone 8

- The browser composer currently requires explicit execution mode and offers no conversational intent routing. Scope amendments, active pause/cancel, Mode 4 retry from the UI, broader recovery, and richer approval controls remain. An HTTP 202 response can return before an individual run has finished; active work remains in process memory while durable state is in SQLite.
- Add detailed Mode 4 hierarchy and dependency views, agent transcript/checkpoint drill-down, artifact search/version history, richer quota/energy timelines, and historical read-model pagination. Current graph is a simple layout and event cache is deliberately bounded. The UI does not invent missing telemetry.
- Verify layout operations, toolbar open/close, multiple runs, reconnects, active-run browser closure, thousands of events, smaller screens, CPU/memory/event latency and security edges. The first production bundle is large (~934 kB JS before compression); code splitting and lazy panel loads are pending.
- Shutdown waits for in-flight turns, so a hung model turn can delay graceful exit; forced termination still relies on restart recovery. Route schemas and response types should become shared, validated contracts; the present boundary performs manual field validation. Add safe route-level validation for all mutations before release.

Run with `pnpm web:build` and `pnpm serve --data-dir .local/service --port 8787`; open the one-time URL printed by the process. A live run incurs model usage; the UI marks mock mode explicitly.
