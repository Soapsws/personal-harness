import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { HandoffService } from '../src/handoff.ts';

test('handoff threshold uses current turn input, preserves logical state and excludes candidate from adversary package', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-handoff-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data'), threadRecycleInputTokens: 1000,
    threadRecycleMinCheckpoints: 2, threadRecycleMaxPerRole: 2 }));
  try {
    const run = store.createRun(store.registerProject(repo), 'Verify login', 'handoff', 'mode3');
    store.transition(run.taskId, 'CREATED', 'READY');
    store.setWorkspace(run.taskId, '/private/candidate/workspace');
    store.setCandidateCommit(run.taskId, 'candidate-secret');
    const invocation = store.recordInvocation(run.taskId, 'adversary', 'mock', 'running');
    store.setInvocationSession(invocation, 'old-thread'); store.finishInvocation(invocation, 'completed');
    store.recordResourceSample(run.runId, { kind: 'thread_token_usage', threadId: 'old-thread',
      last: { inputTokens: 1500 }, total: { totalTokens: 9000 } });
    const handoff = new HandoffService(store);
    assert.equal(handoff.shouldRecycle(run.taskId, 'adversary'), false);
    store.checkpoint(run.taskId, 'one'); store.checkpoint(run.taskId, 'two');
    assert.equal(handoff.shouldRecycle(run.taskId, 'adversary'), true);
    const prepared = handoff.prepare(run.taskId, 'adversary', 'threshold');
    const serialized = JSON.stringify(prepared.snapshot);
    assert.equal(serialized.includes('candidate-secret'), false);
    assert.equal(serialized.includes('/private/candidate/workspace'), false);
    assert.equal(handoff.shouldRecycle(run.taskId, 'adversary'), false);
    handoff.activate(prepared.id, 'new-thread');
    assert.equal(store.task(run.taskId).state, 'READY');
    assert.equal((store.db.prepare('SELECT to_session_id FROM thread_handoffs WHERE id=?').get(prepared.id) as any).to_session_id,
      'new-thread');
    assert.throws(() => handoff.activate(prepared.id, 'third-thread'), /invalid/);
    const replacement = store.recordInvocation(run.taskId, 'adversary', 'mock', 'running');
    store.setInvocationSession(replacement, 'new-thread'); store.finishInvocation(replacement, 'completed');
    store.recordResourceSample(run.runId, { kind: 'thread_token_usage', threadId: 'new-thread',
      last: { inputTokens: 2000 }, total: { totalTokens: 12000 } });
    store.checkpoint(run.taskId, 'three'); store.checkpoint(run.taskId, 'four');
    assert.equal(handoff.shouldRecycle(run.taskId, 'adversary'), false);
    const second = handoff.prepare(run.taskId, 'adversary', 'owner');
    handoff.activate(second.id, 'third-thread');
    store.db.prepare("UPDATE thread_handoffs SET created_at='2000-01-01T00:00:00.000Z' WHERE task_id=?")
      .run(run.taskId);
    assert.equal(handoff.shouldRecycle(run.taskId, 'adversary'), false);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
