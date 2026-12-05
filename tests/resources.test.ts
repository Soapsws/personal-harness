import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { ResourceService, validateResourceAdvice } from '../src/resources.ts';

test('quota admission treats missing and stale telemetry as unknown, reserve as a stop, and reset as non-additive', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-resources-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data'), maxConcurrentTurns: 3, quotaReservePercent: 5,
    quotaStaleMs: 1000 })), service = new ResourceService(store);
  try {
    const run = store.createRun(store.registerProject(repo), 'quota', 'quota');
    assert.equal(service.admit(run.runId).telemetry, 'missing');
    const before = { observedAt: new Date().toISOString(), source: 'app-server',
      windows: [{ id: 'primary', usedPercent: 80, resetsAt: '2027-01-01T00:00:00.000Z', durationMins: 10080 }] };
    service.recordQuota(run.runId, before);
    assert.equal(service.admit(run.runId).maxConcurrency, 3);
    const after = { ...before, windows: [{ ...before.windows[0], usedPercent: 96 }] };
    assert.equal(service.usageChange(before, after).primary, 16);
    service.recordQuota(run.runId, after);
    for (let i = 0; i < 110; i++) store.recordResourceSample(run.runId, { kind: 'thread_token_usage', total: i });
    assert.equal(service.admit(run.runId).allow, false);
    const sibling = store.createRun(store.registerProject(repo), 'another quota task', 'another-quota');
    assert.equal(service.admit(sibling.runId).allow, false);
    const reset = { ...after, windows: [{ ...after.windows[0], usedPercent: 2,
      resetsAt: '2027-01-08T00:00:00.000Z' }] };
    assert.equal(service.usageChange(after, reset).primary, null);
    service.recordQuota(run.runId, { ...reset, observedAt: '2000-01-01T00:00:00.000Z' });
    assert.equal(service.admit(run.runId).telemetry, 'stale');
    assert.throws(() => service.recordQuota(run.runId, { ...before,
      windows: [{ ...before.windows[0], usedPercent: 101 }] }), /invalid/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('context resource advice cannot exceed the code-enforced concurrency cap', () => {
  assert.deepEqual(validateResourceAdvice({ action: 'adjust_concurrency', reason: 'reduce load', maxConcurrency: 1 }, 2),
    { action: 'adjust_concurrency', reason: 'reduce load', maxConcurrency: 1 });
  assert.throws(() => validateResourceAdvice({ action: 'adjust_concurrency', reason: 'more work', maxConcurrency: 3 }, 2), /malformed/);
  assert.throws(() => validateResourceAdvice({ action: 'continue', reason: 'fine', maxConcurrency: 1 }, 2), /malformed/);
  assert.throws(() => validateResourceAdvice({ action: 'request_user', reason: '', maxConcurrency: null }, 2), /malformed/);
});
