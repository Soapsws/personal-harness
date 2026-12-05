import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { MemoryService } from '../src/memory.ts';
import { ExperienceService, PlaybookService } from '../src/learning.ts';
import { JanitorService, type MaintenanceProposal } from '../src/janitor.ts';
import { buildServer } from '../src/server.ts';

test('stateless janitor maintains derived artifacts, experience summaries and playbook versions without rewriting sources', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-janitor-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') })), project = store.registerProject(repo);
  try {
    const memory = new MemoryService(store), janitor = new JanitorService(store);
    const task = store.createRun(project, 'Review login', 'task', 'mode3').taskId;
    store.transition(task, 'CREATED', 'FAILED', 'invalid_result');
    const user = memory.publish(project, { title: 'User original', kind: 'reference', content: 'original source',
      summary: 'original', origin: { kind: 'user', source: 'owner' } });
    const derived = memory.publish(project, { title: 'Derived summary', kind: 'summary', content: 'first summary',
      summary: 'summary', origin: { kind: 'agent', source: 'worker', taskId: task } });
    new ExperienceService(store).ingest(task);
    store.config.playbookContributionEnabled = true;
    store.db.prepare('INSERT INTO mode3_tests VALUES (?,?,?,?,?,?,?,?,?)')
      .run(task, 'test-login', 'unit', 'login', 'novel', 'login', 'hash', '/tmp/test', null);
    const lesson = new PlaybookService(store).contribute(task, { title: 'Login boundary',
      applicability: 'login', invariant: 'account separation', strategy: 'try cross account credential',
      prerequisites: 'two accounts', tags: ['login'], evidenceIds: ['test-login'] })!;
    const artifactProposal = { kind: 'artifact' as const, action: 'refresh' as const, id: derived.id,
      expectedVersion: 1, content: 'updated derived summary', summary: 'new summary' };
    const proposals: MaintenanceProposal[] = [
      artifactProposal,
      { kind: 'experience' as const, action: 'summarize' as const, sourceTaskIds: [task],
        expectedVersion: 0, summary: 'One failed login review' },
      { kind: 'playbook' as const, action: 'archive' as const, id: lesson.id, expectedVersion: 1,
        reason: 'candidate not corroborated' }
    ];
    const batch = janitor.runBatch(project, 'development', proposals);
    assert.equal(batch.status, 'completed');
    assert.equal(janitor.runBatch(project, 'development', proposals).status, 'completed');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM artifact_versions WHERE artifact_id=?').get(derived.id) as any).n, 2);
    assert.equal(store.artifact(derived).content, 'first summary');
    assert.equal(store.artifact(user).content, 'original source');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM experience_entries').get() as any).n, 1);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM experience_summaries').get() as any).n, 1);
    assert.equal((store.db.prepare('SELECT status FROM playbook_entries WHERE id=? AND version=2').get(lesson.id) as any).status, 'archived');
    const stale = janitor.runBatch(project, 'development', [{ ...artifactProposal, content: 'conflicting summary' }]);
    assert.equal(stale.status, 'failed');
    const invalid = janitor.runBatch(project, 'development', [{ ...artifactProposal, id: user.id }]);
    assert.equal(invalid.status, 'failed');
    assert.equal(store.artifact({ id: derived.id, version: 2 }).content, 'updated derived summary');
    const scheduleId = janitor.schedule(project, 'development', 60_000, 1, '2000-01-01T00:00:00.000Z');
    let proposed = 0;
    const due = await janitor.runDue(new Date(), async input => {
      proposed++;
      assert.equal(input.maxBatch, 1);
      assert.equal(input.candidates.experience.length, 1);
      return [{ kind: 'experience', action: 'summarize', sourceTaskIds: [task], expectedVersion: 1,
        summary: 'Updated failed login review' }];
    });
    assert.equal(due[0].scheduleId, scheduleId);
    assert.equal(due[0].status, 'completed');
    assert.deepEqual(await janitor.runDue(new Date(), async () => { proposed++; return []; }), []);
    assert.equal(proposed, 1);
    assert.equal((store.db.prepare('SELECT MAX(version) AS n FROM experience_summaries').get() as any).n, 2);
    store.db.prepare("UPDATE maintenance_batches SET status='running' WHERE id=?").run(due[0].batchId);
    store.db.prepare("UPDATE maintenance_actions SET status='pending' WHERE batch_id=?").run(due[0].batchId);
    janitor.schedule(project, 'development', 60_000, 1, '2000-01-01T00:00:00.000Z');
    const recovered = await janitor.runDue(new Date(), async () => {
      throw new Error('recovery must reuse the unfinished proposal');
    });
    assert.equal(recovered[0].status, 'completed');
    assert.equal((store.db.prepare('SELECT MAX(version) AS n FROM experience_summaries').get() as any).n, 2);
    janitor.schedule(project, 'development', 60_000, 1, '2000-01-01T00:00:00.000Z');
    const unchanged = await janitor.runDue(new Date(), async () => {
      throw new Error('unchanged evidence must not invoke janitor');
    });
    assert.equal(unchanged[0].status, 'unchanged');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('janitor CLI schedules and ticks an empty project without opening a model session', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-janitor-cli-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const dataDir = join(root, 'data');
  const cli = (...args: string[]) => JSON.parse(execFileSync('node',
    ['--experimental-strip-types', 'src/cli.ts', ...args, '--data-dir', dataDir],
    { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' }));
  try {
    const project = cli('init', '--repo', repo).projectId;
    const scheduled = cli('janitor-schedule', '--project', project, '--interval-mins', '1', '--max-batch', '2');
    assert.ok(scheduled.scheduleId);
    const result = cli('janitor-tick', '--live');
    assert.equal(result[0].status, 'empty');
    assert.equal(cli('janitor-schedules').length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('janitor daemon performs a due tick and shuts down on SIGTERM', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-janitor-daemon-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const dataDir = join(root, 'data');
  const cli = (...args: string[]) => JSON.parse(execFileSync('node',
    ['--experimental-strip-types', 'src/cli.ts', ...args, '--data-dir', dataDir],
    { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' }));
  try {
    const project = cli('init', '--repo', repo).projectId;
    cli('janitor-schedule', '--project', project, '--interval-mins', '1');
    const child = spawn('node', ['--experimental-strip-types', 'src/cli.ts', 'janitor-daemon', '--live',
      '--poll-ms', '1000', '--data-dir', dataDir], { cwd: new URL('..', import.meta.url).pathname,
      stdio: ['ignore', 'pipe', 'pipe'] });
    let error = '';
    child.stderr.on('data', chunk => { error += chunk.toString(); });
    let output = '';
    const exited = new Promise<number | null>(resolve => child.once('exit', resolve));
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('daemon did not start')), 5000);
        child.stdout.on('data', chunk => {
          output += chunk.toString();
          if (output.includes('"status":"running"')) { clearTimeout(timeout); resolve(); }
        });
        child.once('exit', code => { clearTimeout(timeout);
          reject(new Error(`daemon exited early: ${code} ${error}`)); });
      });
    } finally { child.kill('SIGTERM'); }
    const exit = await exited;
    assert.equal(exit, 0, error);
    assert.ok(cli('janitor-schedules')[0].last_input_hash);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('terminal service advances due maintenance under its own supervisor lock', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-janitor-service-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') }));
  const project = store.registerProject(repo), janitor = new JanitorService(store);
  janitor.schedule(project, 'development', 60_000, 1, '2000-01-01T00:00:00.000Z');
  const { app, shutdown } = await buildServer(store, 'test-secret');
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('terminal did not tick due maintenance')), 3000);
      const check = setInterval(() => {
        const row = store.db.prepare('SELECT last_input_hash FROM maintenance_schedules WHERE project_id=?').get(project) as any;
        if (row.last_input_hash) { clearInterval(check); clearTimeout(timeout); resolve(); }
      }, 20);
    });
  } finally { await shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
