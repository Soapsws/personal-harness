# Milestone 8 working checkpoint: local API and terminal

Date: 2026-12-05. **Milestone 8 is not complete.** This is the first tested vertical slice.

## Implemented

- A loopback-only Fastify service owns the existing `Store`, starts mock or explicitly selected live Mode 1–4 runs asynchronously, serves paged event history and a WebSocket stream, and exposes run/project, inspection, artifact and human-answer reads. No browser connection is required for the worker to continue.
- A random per-process token starts a same-origin HttpOnly session cookie. HTTP and WebSocket requests enforce loopback Host and Origin checks; the service never binds a public interface. The initial token URL redirects to `/`, removing it from the address bar. There are no arbitrary file or shell endpoints.
- A React/Vite terminal uses Dockview for configurable panels, React Flow for the task graph, TanStack Virtual for the bounded recent event log, and Zustand for view state. It has project/run selection, an explicit task composer, graph, event stream, inspector, agent/resource/memory/testing views and pending human questions. Layout state is versioned and stored separately from engine state. Project/run selection survives refresh.
- The WebSocket stream replays events after a sequence cursor and then sends incremental records. One client context maintains the subscription regardless of panel visibility. The UI bounds its recent cache at 1,000 events and debounces read-model refreshes. The backend continues independently of panel closure.
- Browser validation on a disposable clean Git fixture showed a completed mock run, real event delivery, graph/inspector updates and restoration after refresh. A dirty primary checkout failed visibly without modifying it. The service process was stopped cleanly afterward. The fixture is ignored under `.local/m8-ui-fixture/`.

## Checks

`pnpm test`: 79/79. `pnpm typecheck`, `pnpm web:build`, `git diff --check`: passed. The API test covers unauthorized and hostile origins, project registration, nonblocking mock launch, WebSocket delivery, paged event replay and inspection. The built UI was checked in the local browser.

## Remaining for Milestone 8

- The browser composer currently requires explicit execution mode and offers no conversational intent routing. The service needs resumable run controls, scope amendments, pause/cancel, safe apply, and complete human response/resume paths. An HTTP 202 response can return before an individual run has finished; active work remains in process memory while durable state is in SQLite.
- Add detailed Mode 4 hierarchy and dependency views, agent transcript/checkpoint drill-down, codebase/diff, artifact search/version history, richer quota timelines, test/energy history, and read-model pagination. Current graph is a simple layout and event cache is deliberately bounded. The UI does not invent missing telemetry.
- Verify layout operations, toolbar open/close, multiple runs, reconnects, active-run browser closure, thousands of events, smaller screens, CPU/memory/event latency and security edges. The first production bundle is large (~934 kB JS before compression); code splitting and lazy panel loads are pending.
- The server shutdown path needs an explicit policy for in-flight model turns. Route schemas and response types should become shared, validated contracts; the present boundary performs manual field validation. Add safe route-level validation for all mutations before release.

Run with `pnpm web:build` and `pnpm serve --data-dir .local/service --port 8787`; open the one-time URL printed by the process. A live run incurs model usage; the UI marks mock mode explicitly.
