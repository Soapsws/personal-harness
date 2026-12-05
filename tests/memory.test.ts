import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { MemoryService } from '../src/memory.ts';
import { ContextRequests } from '../src/context-requests.ts';

function fixture(overrides: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'harness-memory-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data'), ...overrides }));
  const projectId = store.registerProject(repo), taskId = store.createRun(projectId, 'memory test', 'memory').taskId;
  return { root, repo, store, projectId, taskId, cleanup: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('text retrieval, immutable versions, pinning and optimistic publication', () => {
  const f = fixture(), memory = new MemoryService(f.store);
  try {
    const ref = memory.publish(f.projectId, { title: 'Authentication contract', kind: 'reference',
      content: 'The login endpoint accepts a bearer token.', summary: 'Login API contract', tags: ['auth'],
      origin: { kind: 'user', source: 'owner document' } });
    const found = memory.search(f.projectId, f.taskId, 'worker', 'authentication login');
    assert.deepEqual(found.map(hit => hit.ref), [ref]);
    assert.equal(memory.pin(f.projectId, f.taskId, 'worker', ref).content.includes('bearer token'), true);
    const next = memory.publishVersion(f.projectId, ref, 1, 'The login endpoint accepts an opaque token.', 'Updated login API');
    assert.deepEqual(next, { id: ref.id, version: 2 });
    assert.equal(f.store.artifact(ref).content.includes('bearer token'), true);
    assert.deepEqual(memory.pinned(f.taskId, 'worker'), [ref]);
    assert.throws(() => memory.publishVersion(f.projectId, ref, 1, 'conflict', 'stale writer'), /version conflict/);
    assert.deepEqual(memory.search(f.projectId, f.taskId, 'worker', 'opaque').map(hit => hit.ref), [next]);
  } finally { f.cleanup(); }
});

test('blind search filters candidate-derived artifacts before content reads and pins', () => {
  const f = fixture(), memory = new MemoryService(f.store);
  try {
    const candidate = memory.publish(f.projectId, { title: 'Candidate secret', kind: 'plan',
      content: 'private implementation clue', summary: 'candidate implementation',
      origin: { kind: 'agent', source: 'worker', taskId: f.taskId } });
    const baseline = memory.publish(f.projectId, { title: 'Baseline contract', kind: 'reference',
      content: 'login endpoint invariant', summary: 'baseline behavior', origin: { kind: 'user', source: 'owner' },
      visibility: 'blind_baseline', baselineCommit: 'abc123' });
    assert.deepEqual(memory.search(f.projectId, f.taskId, 'adversary', 'implementation login',
      { baselineCommit: 'abc123' }).map(hit => hit.ref), [baseline]);
    assert.deepEqual(memory.search(f.projectId, f.taskId, 'adversary', 'login',
      { baselineCommit: 'different' }), []);
    assert.throws(() => memory.pin(f.projectId, f.taskId, 'adversary', candidate, 'abc123'), /not available/);
    assert.throws(() => memory.publish(f.projectId, { title: 'unsafe', kind: 'plan', content: 'candidate',
      summary: 'derived', origin: { kind: 'agent', source: 'worker', taskId: f.taskId },
      visibility: 'blind_baseline', baselineCommit: 'abc123' }), /visibility/);
  } finally { f.cleanup(); }
});

test('context requests coalesce in-flight and unavailable results until evidence changes', () => {
  const f = fixture(), memory = new MemoryService(f.store), contexts = new ContextRequests(f.store);
  try {
    const ref = memory.publish(f.projectId, { title: 'API', kind: 'reference', content: 'version one',
      summary: 'API info', origin: { kind: 'user', source: 'owner' } });
    const scope = { artifactRefs: [ref], sourceAvailability: ['local'] };
    const first = contexts.request(f.taskId, 'Where is the API?', scope);
    assert.equal(contexts.request(f.taskId, 'Where is the API?', scope).id, first.id);
    const unavailable = contexts.complete(first.id, 'unavailable', 'source absent');
    assert.equal(unavailable.status, 'unavailable');
    assert.equal(contexts.request(f.taskId, 'Where is the API?', scope).id, first.id);
    assert.equal(contexts.complete(first.id, 'unavailable', 'source absent').attempts, 1);
    const next = memory.publishVersion(f.projectId, ref, 1, 'version two', 'API updated');
    const changed = contexts.request(f.taskId, 'Where is the API?', { artifactRefs: [next], sourceAvailability: ['local'] });
    assert.notEqual(changed.id, first.id);
    assert.equal(contexts.complete(changed.id, 'available', 'Endpoint is /v2').result, 'Endpoint is /v2');
    assert.throws(() => contexts.complete(changed.id, 'unavailable', 'no'), /finalized/);
  } finally { f.cleanup(); }
});

test('feedback and trails are independent, bounded and restricted to supplied versions', () => {
  const f = fixture(), memory = new MemoryService(f.store);
  try {
    const a = memory.publish(f.projectId, { title: 'Login guide', kind: 'reference', content: 'login endpoint',
      summary: 'login', origin: { kind: 'user', source: 'owner' } });
    const b = memory.publish(f.projectId, { title: 'Token format', kind: 'reference', content: 'opaque credential',
      summary: 'token', origin: { kind: 'user', source: 'owner' } });
    const before = memory.search(f.projectId, f.taskId, 'worker', 'login');
    assert.deepEqual(before.map(hit => hit.ref), [a]);
    memory.pin(f.projectId, f.taskId, 'worker', a); memory.pin(f.projectId, f.taskId, 'worker', b);
    assert.throws(() => memory.reinforceTrail(f.projectId, f.taskId, 'worker', a, b), /positive/);
    memory.recordFeedback(f.projectId, f.taskId, 'worker', 'login', a, 2, 'helpful');
    memory.recordFeedback(f.projectId, f.taskId, 'worker', 'login', b, 2, 'helpful');
    memory.reinforceTrail(f.projectId, f.taskId, 'worker', a, b);
    memory.reinforceTrail(f.projectId, f.taskId, 'worker', a, b);
    assert.equal((f.store.db.prepare('SELECT COUNT(*) AS n FROM artifact_trail_events').get() as any).n, 2);
    assert.deepEqual(memory.search(f.projectId, f.taskId, 'worker', 'login').map(hit => hit.ref), [a]);
    f.store.config.memoryTrailsEnabled = true;
    const trailed = memory.search(f.projectId, f.taskId, 'worker', 'login');
    assert.deepEqual(trailed.map(hit => hit.ref), [a, b]);
    assert.equal(trailed[1].textScore, 0);
    f.store.config.memoryTrailsEnabled = false; f.store.config.memoryFeedbackEnabled = true;
    const feedback = memory.search(f.projectId, f.taskId, 'worker', 'login');
    assert.deepEqual(feedback.map(hit => hit.ref), [a, b]);
    assert.equal(feedback[1].trailBonus, 0);
    const newB = memory.publishVersion(f.projectId, b, 1, 'different opaque credential', 'changed token');
    assert.deepEqual(memory.search(f.projectId, f.taskId, 'worker', 'login').map(hit => hit.ref), [a]);
    assert.throws(() => memory.recordFeedback(f.projectId, f.taskId, 'worker', 'login', newB, 2), /supplied/);
  } finally { f.cleanup(); }
});
