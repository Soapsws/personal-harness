import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { Mode1Controller } from '../src/mode1-controller.ts';
import { MockModeBackend, defaultMode1Decision } from '../src/mode1.ts';
import { ApplyService } from '../src/apply.ts';

test('plain folder gets local history and preserves files until candidate Apply', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-plain-'));
  const folder = join(root, 'notes'), dataDir = join(root, 'data');
  mkdirSync(folder); writeFileSync(join(folder, 'value.txt'), 'old\n');
  const store = new Store(loadConfig({ dataDir }));
  try {
    const project = store.registerProject(folder);
    assert.equal(store.registerProject(folder), project);
    assert.equal(readFileSync(join(folder, 'value.txt'), 'utf8'), 'old\n');
    const run = await new Mode1Controller(store,
      new MockModeBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n' }))
      .run(project, 'Change value to new', 'plain-edit');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(readFileSync(join(folder, 'value.txt'), 'utf8'), 'old\n');
    const apply = new ApplyService(store), preview = apply.preview(run.id);
    assert.equal(preview.status, 'ready');
    if (preview.status !== 'ready') throw new Error('candidate preview unavailable');
    apply.apply(run.id, preview.head, preview.candidate, 'APPLY');
    assert.equal(readFileSync(join(folder, 'value.txt'), 'utf8'), 'new\n');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
