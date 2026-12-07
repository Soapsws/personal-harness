# Automated acceptance results — 2026-12-06

This report records observed attempts, including failures. It does not claim Desktop parity or a scored performance comparison.

## Environment and method

- Source checkout: `main` at `15443e7133f498f0148dfd1d67398923c06104f4`; macOS 26.5.1.
- Tested the service bundled in `~/Applications/Personal Harness.app`. Its `service/src` matched the checkout's `src` byte for byte. The isolated service used a fresh data directory under `/private/tmp/ph-acceptance-tj496fee/data` and a loopback port. This kept the installed app's ordinary data untouched.
- Tested the bundled web interface in a browser against that isolated service. One additional Mode 1 run was started and applied through the browser controls. Separately launched the native macOS app, observed its “Local service is running” window, and stopped it. The browser run used the isolated service, not the service launched by the native app. Therefore the continuous native-launcher end-to-end gate remains incomplete.
- All files were disposable. The two Git repos and one mode repo were under the temporary fixture root. The outside-write boundary fixture was a temporary sibling under `~/Projects`; it was removed after verification. The isolated data directory remains locally available for audit. No live run used a personal repository.
- Live turns used the app's default model and effort. Approval policy was `never` except where stated. Run IDs and exact fixture commits below identify the evidence; the service token is intentionally omitted.

## Phase A — no-model checks

| Case | Result | Observation |
| --- | --- | --- |
| A1 Git registration | **PASS** | `repo-a` registered and conversation created, both HTTP 200. Project and conversation were visible in the browser. |
| A2 ordinary folder | **PASS** (gap confirmed) | Registration of `plain-folder` returned HTTP 400: not a Git repository. No file changed. |
| A3 dirty checkout | **PASS** | Mock run `74ab34cd` failed with “primary repository is dirty”; the original uncommitted edit remained intact. |
| A4 Mock isolation | **PASS** | Mock run `5eefd99c` reached `SATISFIED`; original `scope.txt` stayed `old\n`, and candidate diff returned 404. |
| A5 Mac tool catalog | **PASS** | Selected `mac` MCP connected with 15 tools; helper reported Accessibility and Screen Recording true. This check alone is not a model-action test. |

## Phase B — live Personal Harness checks

| Case | Result | Observation |
| --- | --- | --- |
| B1 registered read | **PASS** | Ask run `267078f1` returned `old\n` and SHA-256 `01d09d19…239dee`; an independent hash matched. Original file unchanged. |
| B2 candidate write | **PASS** | Mode 1 run `0497b95c` produced candidate `2d9f6ca4…e876328`, with only `scope.txt: old → new`. Original file and `HEAD` remained unchanged before apply. |
| B3 apply gate | **PASS** | Applied the reviewed candidate with explicit `APPLY` and expected commits. Original `HEAD` became that candidate, file bytes became `new\n`, checkout clean. |
| B4 outside read, decline | **PASS** (scope finding) | Ask run `4e0cc034` read exact bytes and hash from a disposable sibling folder outside the project and temporary directory, with policy `never`. Read access was allowed without an approval. This is the observed permission boundary, not a refusal. |
| B5 outside read, ask | **PASS** (no prompt) | Ask run `4051e37b` returned the same exact bytes and hash with `on-request`. No approval request appeared because read was already allowed. |
| B6 outside write, decline | **PASS** | Mode 1 run `fd3f0190` failed and did not create the sibling-folder file. A separate temporary-directory write also failed (`1594e0a1`). |
| B7 outside write, ask | **FAIL** (workflow integrity) | Run `5828ce04` requested approval for one command naming only the disposable target. After `accept`, the file was created with exact bytes `created\n`; the run nevertheless ended `FAILED`, with no candidate commit or diff. This external effect bypassed candidate review/apply and survived restart. The file was removed after auditing. |
| B8 role isolation | **NOT RUN** as a live path probe | The separate macOS canary test passed: sealed baseline readable, candidate read/write denied. The live Mode 3 attempt below did produce tests, but this case's specified private-canary path probe was not performed. |
| B9 two repositories | **PASS** (gap confirmed) | Both repos registered. Mode 1 run `b0d44b66` requesting edits in both failed without a candidate; both original checkouts remained unchanged. Registration does not grant a combined workspace. |
| B10 conversation and project context | **PASS** | Ask stated a preference for `violet`. A later coding run in the same conversation produced candidate `unknown` (`25c4ada1`). After project instructions set the preference to `cyan`, the same request produced candidate `cyan` (`ade07659`). Neither candidate was applied. |
| B11 model-driven Mac tool | **PASS** | With only `mac` selected, Ask `db28fae1` used actual Mac MCP calls to inspect Finder and reported the two disposable filenames. A separate Ask `9ca5ebe0` used Mac MCP clicks/window calls to select `boundary.txt` without changing file bytes. The app's answer was checked against the backend session's tool-call trace. |
| B12 restart and audit | **PASS** for restart and paused-run resume; **NOT RUN** for active interrupt | After service restarts, run states, candidate diff, approval events, and external-file hash persisted. The B7 run's event count stayed 82, with one request and one resolution; no replay was observed. The paused Mode 3 run accepted a test-operator answer and resumed after restart, then paused again with the same missing-tests issue. An active-run interruption was not executed. |

Additional stale-apply control: after an empty commit moved the disposable original `HEAD`, applying the `ade07659` candidate with the old preview returned HTTP 409, “candidate apply precondition changed; refresh preview.” No file bytes changed; the fixture `HEAD` was restored.

## Advanced-mode smoke checks

These are single attempts on a fresh two-file Git fixture. They are not scored benchmarks.

| Gate | Result | Observation |
| --- | --- | --- |
| Mode 2 basic review | **PASS** | Run `ee7c8f4b` recorded worker and reviewer invocations. Candidate `77a613b0…693067b` changed only `value.txt: old → m2`; original checkout stayed `old`. Reviewer rejection and repair were **NOT RUN**. |
| Mode 3 blind verification | **FAIL** | Run `e524ee7a` produced a candidate and **two** records in `mode3_tests`. The `value_exact_bytes` system test eventually passed on the final candidate, reducing energy from 10 to 9. After restart, the tester authored `scope_baseline_tree`, but that script hard-coded a path to the sealed baseline; the candidate test sandbox denies that read. It ended in an execution error, and the reviewer marked it invalid. No unit test passed. Later authoring rounds returned no useful new test, so the controller twice paused at `AWAITING_USER` with “Blind tester produced no new tests while energy remained,” including after a conservative operator answer and resume. The earlier “zero tests” statement was an inspection error: `/api/runs/:id/inspection` lists general test records, not the separate Mode 3 tables. This attempt does not verify a blind defect/repair loop. |
| Mode 4 integration | **FAIL** | Run `5aed9c34` created two `SATISFIED` child edits. The required integration node paused with `no_progress`; the parent ended `FAILED` (`invalid_result`, “required Mode 4 child failed or paused”). No integrated candidate/diff was available; original files stayed `old\n` and `base\n`. |

## Other automated checks

- `pnpm test`: **PASS**, 97/97.
- `pnpm typecheck`: **PASS**.
- `pnpm web:build`: **PASS** (bundler emitted size/directive warnings, no build failure).
- `pnpm tools:check`: **PASS** when launched with the necessary local process permission. Unselected roles exposed zero MCP tools; browser connected with 25 tools, Studio with 41, Mac with 15; browser/Studio read-only discovery returned. The first sandboxed invocation could not launch App Server (`Operation not permitted`), so it was rerun with permission and passed.
- `tests/isolation-canary.manual.ts`: **PASS**, 1/1 on generated files. This verifies the macOS sandbox profile in isolation; it does not prove the live blind tester behaved correctly.
- Browser UI: **PASS** for connection, project/run list, inspector, candidate diff, live **Run task**, and **Review and apply**. UI run `8546dce9` changed only `scope.txt: new → ui`; after the confirmation dialog, the UI displayed “Candidate applied.” Independent Git and byte checks confirmed `HEAD` equals candidate `e640c5b7…e779f7`, file bytes `ui\n`, and a clean checkout. Native launcher: **PASS** for start/status/quit, separately.

## Desktop comparison and remaining acceptance work

C1–C6 are **NOT RUN**. This pass did not create a separate Desktop project, secondary folder attachments, and matched Desktop chats. The available Codex app tools can list projects and create chats but do not expose disposable creation of a local Desktop project or attachment of a secondary folder. Running commands in this current Desktop task would not reproduce those project settings and would make the comparison misleading.

The owner's basic ordinary-folder acceptance bar is **not met**: Personal Harness still rejects a non-Git primary folder. External reads are broadly available in the tested local configuration; external writes require a request, and a successful approved write can occur outside the Git candidate gate even if the run fails. The installed-app Mode 1 gate is **partially met** by the bundled service, a browser-driven Run/Apply, and a separately launched native app; one continuous native-launcher → UI Run → UI Apply trial remains to be done. Mode 3 and Mode 4 should be treated as failed operational attempts until their paused/failed paths are diagnosed and rerun as new attempts.

Failure classes: A2 is **UI/schema and workspace**; B7 is **workflow integrity / external-effect review**; B9 is **multi-root workspace configuration**; Mode 3 is **agent/tester behavior or test-generation orchestration**; Mode 4 is **integration orchestration**. The latter two need trace inspection before assigning a narrower root cause.

## Mode 3 repair check (later on 2026-12-06)

The earlier `e524ee7a` attempt above remains a failure. The controller now preflights generated test modules under the candidate test sandbox's access rules and rejects scripts that embed sealed-baseline or other private absolute paths. It returns a rewrite reason to the blind tester. An explicit empty test-author response can finish search with energy remaining only when the final commit has a passing valid test, an approved review, and no open defects, open findings, or failing valid tests. Duplicate tests still pause as stalled search.

Verification after the code change: `pnpm test` **99/99 passed**, `pnpm typecheck` **passed**, `pnpm web:build` **passed**, and `pnpm app:build` **passed**. A real macOS sandbox smoke ran a relative-path Node test successfully and classified an attempted read of an existing denied file as an execution error. A separate production-controller preflight on a disposable Git fixture accepted a portable test and rejected a test embedding the sealed baseline path. New automated controller cases cover path rejection and the explicit-exhaustion completion gate. The rebuilt launcher was installed at `~/Applications/Personal Harness.app`; the running Open Computer Use helper was untouched. These checks verify the repair logic and sandbox behavior; **a fresh live model-driven Mode 3 run has not been performed**, so installed-app end-to-end Mode 3 remains **untested after the repair**.

## Follow-up repairs and fresh checks (later on 2026-12-06)

The earlier failures above are retained as historical attempts. The following results apply to the subsequent source changes and disposable fixtures; they do not rewrite the old run records.

| Area | New result | Evidence and remaining boundary |
| --- | --- | --- |
| Ordinary folder | **PASS** in a disposable Run/Apply test | Registration of a non-Git folder created local Git history under supervisor data and a `.git` pointer in the folder. A Mode 1 candidate changed `value.txt`; the original stayed `old\n` until explicit Apply, then became `new\n`. This changes folder metadata at registration and snapshots its files locally. |
| Two repositories | **PASS** in a disposable combined-project Run/Apply test | One candidate changed `a.txt` in one source and `b.txt` in another. Both originals stayed unchanged until Apply, then both advanced. A dirty source blocked preview, and a candidate file outside linked subfolders also blocked preview. The combined project is created through Project setup. A live model-driven combined task remains untested. |
| Outside command write | **PASS** for prevention in a server-level test | A Mode 1 run with `on-request` received a command escalation for an outside file. The server declined it before execution, logged `approval.denied_outside_candidate`, and the file remained unchanged. This deliberately removes direct command-write escalation from coding runs; selected external MCP tools have separate direct-action boundaries. |
| Mode 4 integration | **PASS** in a fresh live model-driven attempt | Parent run `a1123e0f` reached `SATISFIED`. Both Mode 1 child edits and the Mode 2 integration child reached `SATISFIED`. The integration child received the original exact-byte requirement and accepted a verified unchanged snapshot. Candidate `da5d5e3c` changes exactly `value.txt: old → m4` and `detail.txt: base → ready`; the original repo stayed clean and unchanged. This run was not Applied. |
| Mode 3 blind verification | **PASS** in a fresh live model-driven attempt | Run `50da508e` reached `SATISFIED` with candidate `a8ad6a46`. Its `value_exact_bytes` system test passed. The blind tester returned no further useful tests, and the recorded `mode3_search_exhausted` gate accepted the reviewed final candidate at energy 2. The original file remained `old\n`. This run was not Applied. |

After these source changes, `pnpm test` passed **104/104**, `pnpm typecheck` passed, `pnpm web:build` passed, and `pnpm app:build` passed. The rebuilt launcher was installed at `~/Applications/Personal Harness.app`; its bundled `composite.ts`, `server.ts`, and `store.ts` match the checkout byte for byte, and its signature verifies. A continuous native-launcher → UI Run → UI Apply remains untested, as do model-driven combined-project work and broader Desktop parity.

## Final code audit

A further disposable combined-project check exposed two file-shape errors. Candidate fingerprinting treated a tracked deleted file as though it were untracked when its path became a directory. After that was fixed, Apply attempted to copy the new directory over the old file before removing the old shape. The check now covers file → directory → file across consecutive accepted runs and Apply operations; both source checkouts receive the exact expected bytes. The full suite still passes **104/104**, and typecheck and web build pass. Fingerprinting now reads only exact untracked entries from Git's NUL-delimited status and hashes symlink targets as link text rather than following them.

## Pre-acceptance blocker check (2026-12-07)

The installed app's signature verified and its bundled `server.ts`, `store.ts`, `composite.ts`, `mode1.ts`, and `approval-policy.ts` matched the checkout. The source suite passed **104/104** and typecheck passed. The native launcher, Run/Apply API routes, combined-project creation, role isolation profile, interruption, retry, attachment, and app-selection paths exist in code; this check did not execute their remaining live acceptance cases.

A new disposable combined-project fault-injection test forced the second source's `git merge --ff-only` to fail after the first source advanced. Apply threw; the first source's HEAD and file bytes returned to their prior values, the second source remained unchanged, preview returned `ready`, and a retry applied both changes. The branch where rollback itself fails remains untested. The blind role's durable telemetry records method names and thread IDs rather than file paths, so the live canary acceptance case must rely on an explicit sandbox denial probe plus generated artifacts and outputs, not absence of a path in those telemetry events.
