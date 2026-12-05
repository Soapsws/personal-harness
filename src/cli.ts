import { readFileSync } from 'node:fs';
import { loadConfig } from './config.ts';
import { MockBackend } from './mock-backend.ts';
import { Store } from './store.ts';
import { Supervisor } from './supervisor.ts';
import { Mode1Controller } from './mode1-controller.ts';
import { MockModeBackend, defaultMode1Decision } from './mode1.ts';
import { CodexModeBackend } from './codex-mode-backend.ts';
import type { Mode } from './router.ts';
import { Mode2Controller } from './mode2-controller.ts';
import { MockMode2Backend, defaultMode2Decision } from './mode2.ts';
import { Mode3Controller } from './mode3-controller.ts';
import { Mode4Controller } from './mode4.ts';
import { Mode4CodexLeaves } from './mode4-codex-leaves.ts';
import { JanitorService } from './janitor.ts';

function option(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

async function runJanitorTick(store: Store) {
  const janitorSession: { backend?: CodexModeBackend } = {};
  try {
    return await new JanitorService(store).runDue(new Date(), async input => {
      if (!input.candidates.artifacts.length && !input.candidates.playbook.length &&
        !input.candidates.experience.length) return [];
      janitorSession.backend ??= await CodexModeBackend.open();
      const enriched = {
        artifacts: input.candidates.artifacts.map(row => {
          const content = store.artifact({ id: row.id, version: row.version }).content;
          return { ...row, content: content.slice(0, 4000), truncated: content.length > 4000 };
        }),
        playbook: input.candidates.playbook.map(row => ({ ...row,
          evidence: store.db.prepare('SELECT applicability,invariant,strategy,prerequisites FROM playbook_entries WHERE id=? AND version=?')
            .get(row.id, row.version) })),
        experience: input.candidates.experience.map(row => ({ ...row,
          request: store.run(store.task(row.task_id).runId).originalRequest.slice(0, 1000) }))
      };
      return janitorSession.backend.proposeMaintenance({ projectPath: store.projectPath(input.projectId),
        scope: input.scope, maxBatch: input.maxBatch, candidates: enriched });
    });
  } finally { await janitorSession.backend?.close(); }
}

async function runJanitorDaemon(store: Store, pollMs: number) {
  if (!Number.isSafeInteger(pollMs) || pollMs < 1000 || pollMs > 3_600_000)
    throw new Error('--poll-ms must be an integer from 1000 to 3600000');
  let stopping = false;
  let wake: (() => void) | undefined;
  const stop = () => { stopping = true; wake?.(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    let firstTick = true;
    while (!stopping) {
      const result = await runJanitorTick(store);
      if (firstTick) {
        console.log(JSON.stringify({ service: 'janitor', status: 'running', pollMs }));
        firstTick = false;
      }
      for (const row of result) if (row.status !== 'unchanged' && row.status !== 'empty')
        console.log(JSON.stringify(row));
      if (stopping) break;
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { wake = undefined; resolve(); }, pollMs);
        wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
      });
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

async function main() {
  const command = process.argv[2];
  if (!command) throw new Error('usage: harness <init|mock-run|mode1-demo|mode1-run|mode1-resume|mode2-demo|mode2-run|mode2-resume|mode3-run|mode3-resume|mode4-run|mode4-retry|janitor-schedule|janitor-disable|janitor-tick|janitor-daemon|janitor-schedules|status|events|human-requests|respond|artifact> [options]');
  const configOverrides: Record<string, unknown> = option('--data-dir') ? { dataDir: option('--data-dir') } : {};
  if (command === 'mode3-run') {
    if (option('--energy-initial') !== undefined) configOverrides.mode3Energy = {
      ...loadConfig().mode3Energy, initial: Number(option('--energy-initial')) };
    if (option('--max-rounds') !== undefined) configOverrides.mode3MaxRounds = Number(option('--max-rounds'));
  }
  const store = new Store(loadConfig(configOverrides));
  try {
    if (command === 'init') {
      const repo = option('--repo'); if (!repo) throw new Error('--repo required');
      console.log(JSON.stringify({ projectId: store.registerProject(repo) }));
    } else if (command === 'mock-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key) throw new Error('--repo, --prompt-file and --key required');
      const projectId = store.registerProject(repo);
      const request = readFileSync(promptFile, 'utf8');
      console.log(JSON.stringify(await new Supervisor(store, new MockBackend()).runMock(projectId, request, key), null, 2));
    } else if (command === 'mode1-demo' || command === 'mode1-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key) throw new Error('--repo, --prompt-file and --key required');
      if (command === 'mode1-run' && !process.argv.includes('--live')) throw new Error('mode1-run requires explicit --live');
      const overrideText = option('--mode');
      const override = overrideText === undefined ? undefined : Number(overrideText) as Mode;
      if (override !== undefined && ![1, 2, 3, 4].includes(override)) throw new Error('--mode must be 1-4');
      const projectId = store.registerProject(repo);
      const request = readFileSync(promptFile, 'utf8');
      const backend = command === 'mode1-demo' ? new MockModeBackend(defaultMode1Decision) : await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode1Controller(store, backend).run(projectId, request, key, override), null, 2)); }
      finally { if (backend instanceof CodexModeBackend) await backend.close(); }
    } else if (command === 'mode1-resume') {
      const runId = option('--run');
      if (!runId || !process.argv.includes('--live')) throw new Error('mode1-resume requires --live and --run');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode1Controller(store, backend).resume(runId), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'mode2-demo' || command === 'mode2-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key) throw new Error('--repo, --prompt-file and --key required');
      if (command === 'mode2-run' && !process.argv.includes('--live')) throw new Error('mode2-run requires explicit --live');
      const overrideText = option('--mode');
      const override = overrideText === undefined ? undefined : Number(overrideText) as Mode;
      if (override !== undefined && ![1, 2, 3, 4].includes(override)) throw new Error('--mode must be 1-4');
      const projectId = store.registerProject(repo);
      const request = readFileSync(promptFile, 'utf8');
      const backend = command === 'mode2-demo'
        ? new MockMode2Backend([{ content: 'wrong\n' }, { content: 'correct\n' }], [
          input => ({ turnStatus: 'completed', candidateCommit: input.candidateCommit, approved: false,
            findings: [{ id: 'value', description: 'wrong value', evidence: 'value.txt contains wrong' }],
            resolvedFindingIds: [], checks: [{ id: 'value', outcome: 'fail' }], summary: 'repair needed' }),
          input => ({ turnStatus: 'completed', candidateCommit: input.candidateCommit, approved: true,
            findings: [], resolvedFindingIds: ['value'], checks: [{ id: 'value', outcome: 'pass' }], summary: 'current candidate approved' })
        ], defaultMode2Decision) : await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode2Controller(store, backend).run(projectId, request, key, override), null, 2)); }
      finally { if (backend instanceof CodexModeBackend) await backend.close(); }
    } else if (command === 'mode2-resume') {
      const runId = option('--run');
      if (!runId || !process.argv.includes('--live')) throw new Error('mode2-resume requires --live and --run');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode2Controller(store, backend).resume(runId), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'mode3-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key || !process.argv.includes('--live'))
        throw new Error('mode3-run requires --live, --repo, --prompt-file and --key');
      const overrideText = option('--mode');
      const override = overrideText === undefined ? undefined : Number(overrideText) as Mode;
      if (override !== undefined && ![1, 2, 3, 4].includes(override)) throw new Error('--mode must be 1-4');
      const projectId = store.registerProject(repo), request = readFileSync(promptFile, 'utf8');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode3Controller(store, backend).run(projectId, request, key, override), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'mode3-resume') {
      const runId = option('--run');
      if (!runId || !process.argv.includes('--live')) throw new Error('mode3-resume requires --live and --run');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode3Controller(store, backend).resume(runId), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'mode4-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key || !process.argv.includes('--live'))
        throw new Error('mode4-run requires --live, --repo, --prompt-file and --key');
      const projectId = store.registerProject(repo), request = readFileSync(promptFile, 'utf8');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode4Controller(store, backend, new Mode4CodexLeaves(store))
        .run(projectId, request, key, option('--mode') === '4' ? 4 : undefined), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'mode4-retry') {
      const runId = option('--run'), key = option('--key');
      if (!runId || !key || !process.argv.includes('--live'))
        throw new Error('mode4-retry requires --live, --run and --key');
      const backend = await CodexModeBackend.open();
      try { console.log(JSON.stringify(await new Mode4Controller(store, backend, new Mode4CodexLeaves(store))
        .retryFrom(runId, key), null, 2)); }
      finally { await backend.close(); }
    } else if (command === 'janitor-schedule') {
      const project = option('--project'), scope = option('--scope') ?? 'development';
      const intervalMins = Number(option('--interval-mins')), maxBatch = Number(option('--max-batch') ?? '5');
      if (!project || !Number.isSafeInteger(intervalMins) || intervalMins < 1)
        throw new Error('janitor-schedule requires --project and --interval-mins >= 1');
      console.log(JSON.stringify({ scheduleId: new JanitorService(store).schedule(project, scope,
        intervalMins * 60_000, maxBatch) }));
    } else if (command === 'janitor-schedules') {
      console.log(JSON.stringify(store.db.prepare('SELECT * FROM maintenance_schedules ORDER BY next_at,id').all(), null, 2));
    } else if (command === 'janitor-disable') {
      const project = option('--project'), scope = option('--scope') ?? 'development';
      if (!project) throw new Error('janitor-disable requires --project');
      new JanitorService(store).disableSchedule(project, scope);
      console.log(JSON.stringify({ project, scope, enabled: false }));
    } else if (command === 'janitor-tick') {
      if (!process.argv.includes('--live')) throw new Error('janitor-tick requires --live');
      console.log(JSON.stringify(await runJanitorTick(store), null, 2));
    } else if (command === 'janitor-daemon') {
      if (!process.argv.includes('--live')) throw new Error('janitor-daemon requires --live');
      await runJanitorDaemon(store, Number(option('--poll-ms') ?? '60000'));
    } else if (command === 'status') {
      const id = option('--run'); if (!id) throw new Error('--run required');
      console.log(JSON.stringify(store.run(id), null, 2));
    } else if (command === 'events') {
      const projectId = option('--project'); if (!projectId) throw new Error('--project required');
      const after = Number(option('--after') ?? '0');
      if (!Number.isSafeInteger(after) || after < 0) throw new Error('--after must be a nonnegative integer');
      console.log(JSON.stringify(store.eventsAfter(projectId, after), null, 2));
    } else if (command === 'human-requests') {
      const runId = option('--run'); if (!runId) throw new Error('--run required');
      store.run(runId);
      console.log(JSON.stringify(store.db.prepare(`SELECT h.id,h.task_id,h.status,h.question,h.options_json,h.recommendation
        FROM human_requests h JOIN tasks t ON t.id=h.task_id WHERE t.run_id=? ORDER BY h.rowid`).all(runId), null, 2));
    } else if (command === 'respond') {
      const requestId = option('--request'), answer = option('--answer');
      if (!requestId || !answer) throw new Error('--request and --answer required');
      console.log(JSON.stringify({ taskId: store.answerUser(requestId, answer) }));
    } else if (command === 'artifact') {
      const projectId = option('--project'), file = option('--file'), title = option('--title');
      if (!projectId || !file || !title) throw new Error('--project, --file and --title required');
      console.log(JSON.stringify(store.publishArtifact(projectId, title, 'reference', readFileSync(file, 'utf8'))));
    } else throw new Error(`unknown command: ${command}`);
  } finally { store.close(); }
}

if (process.argv[1]?.endsWith('cli.ts')) main().catch(error => { console.error(error); process.exitCode = 1; });
