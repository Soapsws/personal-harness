import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { ExperienceService, PlaybookService } from '../src/learning.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'harness-learning-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') })), projectId = store.registerProject(repo);
  return { store, projectId, cleanup: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('experience ingestion is idempotent and retrieval respects flag, project namespace and cutoff', () => {
  const f = fixture(), experience = new ExperienceService(f.store);
  try {
    const task = f.store.createRun(f.projectId, 'Repair login token handling', 'a', 'mode1').taskId;
    f.store.transition(task, 'CREATED', 'FAILED', 'invalid_result');
    experience.ingest(task, 'training', { version: 'test' }); experience.ingest(task, 'training', { version: 'other' });
    assert.equal((f.store.db.prepare('SELECT COUNT(*) AS n FROM experience_entries').get() as any).n, 1);
    assert.deepEqual(experience.retrieve(f.projectId, 'login token', 'training'), []);
    f.store.config.experienceRetrievalEnabled = true;
    const found = experience.retrieve(f.projectId, 'login token', 'training');
    assert.equal(found.length, 1); assert.equal(found[0].outcome, 'FAILED');
    assert.equal(found[0].reasonCode, 'invalid_result');
    assert.deepEqual(experience.retrieve(f.projectId, 'login token', 'evaluation'), []);
    assert.deepEqual(experience.retrieve(f.projectId, 'login token', 'training', 5, '2000-01-01T00:00:00.000Z'), []);
  } finally { f.cleanup(); }
});

test('playbook contribution and retrieval are separate, evidence-backed and blind-safe', () => {
  const f = fixture(), playbook = new PlaybookService(f.store);
  try {
    const task = f.store.createRun(f.projectId, 'Verify login tokens', 'b', 'mode3').taskId;
    f.store.transition(task, 'CREATED', 'FAILED', 'invalid_result');
    f.store.db.prepare('INSERT INTO mode3_tests VALUES (?,?,?,?,?,?,?,?,?)')
      .run(task, 'unit-token', 'unit', 'token', 'novel', 'login', 'hash', '/tmp/test', null);
    const proposal = { title: 'Token boundary check', applicability: 'login token parsing',
      invariant: 'Tokens cannot cross account boundaries', strategy: 'Try tokens from another account',
      prerequisites: 'A test account and observable rejection', tags: ['login','token'], evidenceIds: ['unit-token'] };
    assert.equal(playbook.contribute(task, proposal), null);
    f.store.config.playbookContributionEnabled = true;
    const candidate = playbook.contribute(task, proposal)!;
    assert.equal(candidate.status, 'candidate');
    assert.equal(playbook.contribute(task, proposal)?.id, candidate.id);
    f.store.config.playbookRetrievalEnabled = true;
    assert.deepEqual(playbook.retrieve(f.projectId, 'login token'), []);
    f.store.db.prepare('INSERT INTO mode3_defects VALUES (?,?,?,?,?,?,?,?)')
      .run('bug-token', task, 'medium', 3, 'open', 'base', 'candidate', '{}');
    const confirmed = playbook.contribute(task, { ...proposal, title: 'Cross account token check', evidenceIds: ['bug-token'] })!;
    assert.equal(confirmed.status, 'validated');
    const hits = playbook.retrieve(f.projectId, 'login token');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].title, 'Cross account token check');
    assert.equal('sourceTaskId' in hits[0], false);
    assert.deepEqual(playbook.retrieve(f.projectId, 'login token', 'heldout'), []);
    assert.throws(() => playbook.contribute(task, { ...proposal,
      strategy: 'Read /Users/name/private/worker.txt' }), /unsafe/);
  } finally { f.cleanup(); }
});
