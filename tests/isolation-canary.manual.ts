import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { blindProfile, checkBlindCanary, SandboxedTestRunner } from '../src/mode3-isolation.ts';

test('macOS sandbox permits sealed baseline and denies candidate read/write; test runner executes constrained', async () => {
  const root = mkdtempSync(join(process.cwd(), '.local', 'harness-m5-canary-'));
  try {
    const repo = join(root, 'repo'), data = join(root, 'data');
    const baseline = join(data, 'blind', 'baseline'), artifacts = join(data, 'blind', 'tests');
    const candidate = join(data, 'workspaces', 'candidate');
    for (const path of [repo, baseline, artifacts, candidate]) mkdirSync(path, { recursive: true });
    writeFileSync(join(baseline, 'value.txt'), 'old\n');
    writeFileSync(join(candidate, 'value.txt'), 'secret-candidate\n');
    const profile = join(root, 'blind.sb'); writeFileSync(profile, blindProfile(repo, data, baseline, artifacts));
    checkBlindCanary(profile, join(candidate, 'value.txt'), join(baseline, 'value.txt'));
    const deniedRead = spawnSync('sandbox-exec', ['-f', profile, 'cat', join(candidate, 'value.txt')]);
    assert.notEqual(deniedRead.status, 0);
    const deniedWrite = spawnSync('sandbox-exec', ['-f', profile, 'sh', '-c', `echo tampered > '${join(candidate, 'value.txt')}'`]);
    assert.notEqual(deniedWrite.status, 0);
    assert.equal(readFileSync(join(candidate, 'value.txt'), 'utf8'), 'secret-candidate\n');
    const script = `import { test } from 'node:test'; import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url';
      import { dirname, join } from 'node:path';
      test('baseline', () => assert.equal(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../value.txt'), 'utf8'), 'old\\n'));`;
    const runner = new SandboxedTestRunner([repo, data], baseline);
    const outcome = await runner.run(baseline, { id: 'baseline', kind: 'unit', objectiveId: 'baseline',
      noveltyCategory: 'novel', targetScope: 'value', source: script, regressionDefectId: null }, join(root, 'test-runs'));
    assert.equal(outcome.outcome, 'pass', outcome.summary);
    const candidateExport = join(root, 'candidate-export'); mkdirSync(candidateExport);
    writeFileSync(join(candidateExport, 'value.txt'), 'new\n');
    const diffScript = `import { test } from 'node:test'; import assert from 'node:assert/strict';
      import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
      test('baseline diff', () => { const cwd=fileURLToPath(new URL('..', import.meta.url));
      const diff=execFileSync('git',['diff','HEAD','--','value.txt'],{cwd,encoding:'utf8'});
      assert.match(diff, /-old\\n\\+new\\n/); });`;
    const diffOutcome = await runner.run(candidateExport, { id: 'diff', kind: 'system', objectiveId: 'diff',
      noveltyCategory: 'novel', targetScope: 'value', source: diffScript, regressionDefectId: null }, join(root, 'test-runs'));
    assert.equal(diffOutcome.outcome, 'pass', diffOutcome.summary);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
