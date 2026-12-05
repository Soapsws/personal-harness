import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';

test('human response is durable, idempotent and only ready-stage resume is generic', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-human-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') }));
  try {
    const project = store.registerProject(repo), task = store.createRun(project, 'human control', 'human').taskId;
    store.transition(task, 'CREATED', 'READY');
    const requestId = store.requestUser(task, 'Choose a baseline',
      { choices: ['current commit', 'stop'], recommendation: 'current commit' });
    store.transition(task, 'READY', 'AWAITING_USER');
    assert.throws(() => store.resumeReadyTask(task), /workflow-specific/);
    assert.equal(store.answerUser(requestId, 'current commit'), task);
    assert.equal(store.answerUser(requestId, 'current commit'), task);
    assert.throws(() => store.answerUser(requestId, 'stop'), /differently/);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM human_answers').get() as any).n, 1);
    assert.equal(store.resumeReadyTask(task).state, 'READY');
    store.requestUser(task, 'Second decision');
    store.transition(task, 'READY', 'AWAITING_USER');
    assert.throws(() => store.resumeReadyTask(task), /workflow-specific/);
    assert.equal((store.db.prepare('SELECT options_json FROM human_requests WHERE id=?').get(requestId) as any).options_json,
      '["current commit","stop"]');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
