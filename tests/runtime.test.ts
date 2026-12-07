import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { ConversationService } from '../src/conversations.ts';
import { Supervisor } from '../src/supervisor.ts';
import { MockBackend } from '../src/mock-backend.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'harness-m2-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'README.md'), '# fixture\n');
  git('add', 'README.md'); git('commit', '-qm', 'initial');
  return { root, repo, dataDir, git, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('transitions are validated, durable, and emit monotonic events', () => {
  const f = fixture();
  const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const { runId, taskId } = store.createRun(projectId, 'probe', 'key-a');
    assert.throws(() => store.transition(taskId, 'CREATED', 'SATISFIED'), /invalid transition/);
    store.transition(taskId, 'CREATED', 'READY');
    assert.throws(() => store.transition(taskId, 'CREATED', 'READY'), /state conflict/);
    assert.equal(store.task(taskId).state, 'READY');
    const events = store.eventsAfter(projectId);
    assert.deepEqual(events.map(e => e.type), ['run.created', 'task.transition']);
    assert.ok(events[1].sequence > events[0].sequence);
    assert.equal(store.run(runId).state, 'ACTIVE');
  } finally { store.close(); f.cleanup(); }
});

test('mock run uses isolated worktree, persists result, and does not replay on duplicate key', async () => {
  const f = fixture();
  const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const supervisor = new Supervisor(store, new MockBackend());
    const first = await supervisor.runMock(projectId, 'fixture probe', 'same-key');
    const second = await supervisor.runMock(projectId, 'fixture probe', 'same-key');
    assert.equal(first.id, second.id);
    assert.equal(first.state, 'SATISFIED');
    assert.equal(first.tasks[0].state, 'SATISFIED');
    assert.ok(first.tasks[0].workspacePath?.startsWith(f.dataDir));
    assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), '# fixture\n');
    assert.equal(store.eventsAfter(projectId).filter(e => e.type === 'mock.started').length, 1);
    assert.throws(() => store.createRun(projectId, 'different request', 'same-key'), /different request/);
  } finally { store.close(); f.cleanup(); }
});

test('reopening marks unfinished work interrupted and retains loop counters', () => {
  const f = fixture();
  let store = new Store(loadConfig({ dataDir: f.dataDir }));
  let taskId = '', projectId = '';
  try {
    projectId = store.registerProject(f.repo);
    taskId = store.createRun(projectId, 'probe', 'key').taskId;
    store.transition(taskId, 'CREATED', 'READY');
    store.transition(taskId, 'READY', 'RUNNING', 'started');
    store.incrementCounter(taskId, 'repair', false, 'no_progress');
  } finally { store.close(); }
  store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    assert.equal(store.task(taskId).state, 'INTERRUPTED');
    assert.equal(store.task(taskId).reasonCode, 'process_restart');
    assert.equal(store.counter(taskId, 'repair').noProgressCount, 1);
    assert.equal(store.eventsAfter(projectId).at(-1)?.payload.reasonCode, 'process_restart');
  } finally { store.close(); f.cleanup(); }
});

test('dirty primary checkout is preserved and mock operation fails visibly', async () => {
  const f = fixture();
  writeFileSync(join(f.repo, 'README.md'), '# owner edit\n');
  const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    await assert.rejects(new Supervisor(store, new MockBackend()).runMock(projectId, 'probe', 'key'), /dirty/);
    const runId = (store.db.prepare('SELECT id FROM runs').get() as any).id;
    assert.equal(store.run(runId).state, 'FAILED');
    assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), '# owner edit\n');
  } finally { store.close(); f.cleanup(); }
});

test('artifact reference points to immutable content and one supervisor owns data directory', () => {
  const f = fixture();
  const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const ref = store.publishArtifact(projectId, 'Sample', 'reference', 'original');
    assert.equal(store.artifact(ref).content, 'original');
    const version = store.db.prepare('SELECT content_path FROM artifact_versions WHERE artifact_id = ?').get(ref.id) as any;
    writeFileSync(version.content_path, 'tampered');
    assert.throws(() => store.artifact(ref), /hash mismatch/);
    assert.throws(() => new Store(loadConfig({ dataDir: f.dataDir })), /already running/);
  } finally { store.close(); f.cleanup(); }
});

test('unclean process exit leaves recoverable task and stale lock', () => {
  const f = fixture();
  try {
    execFileSync(process.execPath, ['--experimental-strip-types', join(process.cwd(), 'tests/crash-child.mjs'), f.repo, f.dataDir]);
    const taskId = readFileSync(join(f.dataDir, 'crash-task-id'), 'utf8');
    const store = new Store(loadConfig({ dataDir: f.dataDir }));
    try {
      assert.equal(store.task(taskId).state, 'INTERRUPTED');
      assert.equal(store.task(taskId).reasonCode, 'process_restart');
      const invocation = store.db.prepare('SELECT status FROM invocations WHERE task_id = ?').get(taskId) as any;
      assert.equal(invocation.status, 'interrupted');
    } finally { store.close(); }
  } finally { f.cleanup(); }
});

test('CLI initializes, runs, and reads status and events across processes', () => {
  const f = fixture();
  const promptFile = join(f.root, 'prompt.txt'); writeFileSync(promptFile, 'mock CLI probe\n');
  const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath,
    ['--experimental-strip-types', join(process.cwd(), 'src/cli.ts'), ...args, '--data-dir', f.dataDir],
    { encoding: 'utf8' }));
  try {
    const { projectId } = cli('init', '--repo', f.repo);
    const run = cli('mock-run', '--repo', f.repo, '--prompt-file', promptFile, '--key', 'cli-key');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(cli('status', '--run', run.id).id, run.id);
    assert.ok(cli('events', '--project', projectId).some((e: any) => e.type === 'task.transition'));
    const repeated = cli('mock-run', '--repo', f.repo, '--prompt-file', promptFile, '--key', 'cli-key');
    assert.equal(repeated.id, run.id);
  } finally { f.cleanup(); }
});

test('schema version 1 state upgrades without losing runs', () => {
  const f = fixture();
  let store = new Store(loadConfig({ dataDir: f.dataDir }));
  const projectId = store.registerProject(f.repo);
  const runId = store.createRun(projectId, 'probe', 'upgrade-key').runId;
  store.db.exec('DROP TABLE routing_decisions; PRAGMA user_version = 1;');
  store.close();
  store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    assert.equal(store.run(runId).originalRequest, 'probe');
    assert.equal((store.db.prepare('PRAGMA user_version').get() as any).user_version, 22);
    assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE name='routing_decisions'").get());
  } finally { store.close(); f.cleanup(); }
});

test('schema version 2 adds review rounds and continuation counter', () => {
  const f = fixture();
  let store = new Store(loadConfig({ dataDir: f.dataDir }));
  const projectId = store.registerProject(f.repo);
  const runId = store.createRun(projectId, 'probe', 'v2-upgrade').runId;
  store.db.exec('DROP TABLE review_rounds; ALTER TABLE loop_counters DROP COLUMN continuation_count; PRAGMA user_version = 2;');
  store.close();
  store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    assert.equal(store.run(runId).originalRequest, 'probe');
    assert.equal((store.db.prepare('PRAGMA user_version').get() as any).user_version, 22);
    assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE name='review_rounds'").get());
    assert.equal((store.db.prepare('PRAGMA table_info(loop_counters)').all() as any[]).some(c => c.name === 'continuation_count'), true);
  } finally { store.close(); f.cleanup(); }
});

test('schema version 4 adds independent invalid-test adjudication', () => {
  const f = fixture();
  let store = new Store(loadConfig({ dataDir: f.dataDir }));
  const projectId = store.registerProject(f.repo);
  const runId = store.createRun(projectId, 'probe', 'v4-upgrade').runId;
  store.db.exec('DROP TABLE mode3_invalid_tests; PRAGMA user_version = 4;');
  store.close();
  store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    assert.equal(store.run(runId).originalRequest, 'probe');
    assert.equal((store.db.prepare('PRAGMA user_version').get() as any).user_version, 22);
    assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE name='mode3_invalid_tests'").get());
  } finally { store.close(); f.cleanup(); }
});

test('schema version 18 adds combined-project roots without losing projects', () => {
  const f = fixture();
  let store = new Store(loadConfig({ dataDir: f.dataDir }));
  const projectId = store.registerProject(f.repo);
  store.db.exec('DROP TABLE composite_roots; PRAGMA user_version = 18;');
  store.close();
  store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    assert.equal(store.projectPath(projectId), realpathSync(f.repo));
    assert.equal((store.db.prepare('PRAGMA user_version').get() as any).user_version, 22);
    assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE name='composite_roots'").get());
  } finally { store.close(); f.cleanup(); }
});

test('schema version 19 resumes the latest completed Ask thread for an existing chat', () => {
  const f=fixture();
  let store=new Store(loadConfig({dataDir:f.dataDir}));
  const projectId=store.registerProject(f.repo);
  const conversation=new ConversationService(store).create(projectId);
  for(const [index,threadId] of ['old-thread','latest-thread'].entries()){
    const messageId=`legacy-${index}`;
    const {runId,taskId}=store.createRun(projectId,`Ask ${index}`,`chat:${messageId}`,'conversation');
    new ConversationService(store).append(conversation.id,messageId,'user',`Ask ${index}`,runId);
    const invocation=store.recordInvocation(taskId,'communicative','codex','running');
    store.setInvocationSession(invocation,threadId);
    store.finishInvocation(invocation,'completed');
  }
  store.db.exec('DROP TABLE conversation_threads; PRAGMA user_version = 19;');
  store.close();
  store=new Store(loadConfig({dataDir:f.dataDir}));
  try{
    assert.equal(new ConversationService(store).threadId(conversation.id),'latest-thread');
    assert.equal((store.db.prepare('PRAGMA user_version').get() as any).user_version,22);
  }finally{store.close();f.cleanup();}
});
