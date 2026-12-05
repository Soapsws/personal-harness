import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { EnergyLedger } from '../src/mode3-energy.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'harness-m5-energy-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'value.txt'), 'old\n'); git('add', 'value.txt'); git('commit', '-qm', 'initial');
  return { repo, dataDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('energy rewards distinct defects, verified fixes, reopenings and novel passes exactly once across restart', () => {
  const f = fixture(); let store = new Store(loadConfig({ dataDir: f.dataDir, mode3Energy: {
    version: 'test-v1', initial: 10, exhaustedBelow: 1, highWarningAt: 12,
    severityRewards: { low: 1, medium: 3, high: 5 }, novelPassDeduction: 1, maxNovelPassesPerRound: 4
  } }));
  try {
    const project = store.registerProject(f.repo), taskId = store.createRun(project, 'Change value', 'energy', 'mode3').taskId;
    let ledger = new EnergyLedger(store, taskId); ledger.initialize(store.config.mode3Energy);
    assert.equal(ledger.current(), 10);
    const reviewer = store.recordInvocation(taskId, 'reviewer', 'mock', 'running'); store.finishInvocation(reviewer, 'completed');
    const candidate1 = 'c1', candidate2 = 'c2', candidate3 = 'c3';
    const addTest = (id: string, objective: string, category = 'novel') => store.db.prepare('INSERT INTO mode3_tests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, id, 'unit', objective, category, 'value', 'hash', '/tmp/mock', null);
    const outcome = (id: string, commit: string, result: string) => store.db.prepare('INSERT INTO mode3_test_runs VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), taskId, id, commit, result, '{}', new Date().toISOString());
    addTest('regression', 'value'); outcome('regression', candidate1, 'fail');
    assert.equal(ledger.confirmDefect({ id: 'bug', severity: 'medium', evidence: 'wrong value', testId: 'regression', candidateCommit: candidate1, reviewerInvocationId: reviewer }), 3);
    assert.equal(ledger.current(), 13);
    assert.equal((store.eventsAfter(project).filter(e => e.type === 'energy.high_warning')).length, 1);
    assert.equal(ledger.confirmDefect({ id: 'bug', severity: 'medium', evidence: 'same bug', testId: 'regression', candidateCommit: candidate1, reviewerInvocationId: reviewer }), 0);
    assert.throws(() => ledger.verifyResolution({ id: 'bug', candidateCommit: candidate2, testId: 'regression', reviewerInvocationId: reviewer }), /passing linked regression/);
    assert.equal(ledger.current(), 13);
    outcome('regression', candidate2, 'pass');
    assert.equal(ledger.creditNovelPass({ testId: 'regression', candidateCommit: candidate2 }), 0);
    assert.equal(ledger.verifyResolution({ id: 'bug', candidateCommit: candidate2, testId: 'regression', reviewerInvocationId: reviewer }), -3);
    assert.equal(ledger.verifyResolution({ id: 'bug', candidateCommit: candidate2, testId: 'regression', reviewerInvocationId: reviewer }), 0);
    addTest('novel', 'another-behavior'); outcome('novel', candidate2, 'pass');
    assert.equal(ledger.creditNovelPass({ testId: 'novel', candidateCommit: candidate2 }), -1);
    assert.equal(ledger.creditNovelPass({ testId: 'novel', candidateCommit: candidate2 }), 0);
    addTest('duplicate', 'another-behavior'); outcome('duplicate', candidate2, 'pass');
    assert.equal(ledger.creditNovelPass({ testId: 'duplicate', candidateCommit: candidate2 }), 0);
    addTest('redundant', 'unhelpful', 'redundant'); outcome('redundant', candidate2, 'pass');
    assert.equal(ledger.creditNovelPass({ testId: 'redundant', candidateCommit: candidate2 }), 0);
    assert.equal(ledger.current(), 9);
    outcome('regression', candidate3, 'fail');
    assert.equal(ledger.reopen({ id: 'bug', candidateCommit: candidate3, testId: 'regression', reviewerInvocationId: reviewer }), 3);
    assert.equal(ledger.reopen({ id: 'bug', candidateCommit: candidate3, testId: 'regression', reviewerInvocationId: reviewer }), 0);
    assert.equal(ledger.current(), 12);
    assert.equal(ledger.openDefects().length, 1);
    store.close(); store = new Store(loadConfig({ dataDir: f.dataDir })); ledger = new EnergyLedger(store, taskId);
    assert.equal(ledger.current(), 12); assert.equal(ledger.openDefects().length, 1);
    assert.equal(ledger.policy().version, 'test-v1');
  } finally { store.close(); f.cleanup(); }
});
