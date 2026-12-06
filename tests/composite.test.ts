import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { buildServer } from '../src/server.ts';
import { Mode1Controller } from '../src/mode1-controller.ts';
import { MockModeBackend, defaultMode1Decision } from '../src/mode1.ts';
import { ApplyService } from '../src/apply.ts';

test('one candidate edits two repositories and Apply advances both originals', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-combined-'));
  const dataDir = join(root, 'data'), repoA = join(root, 'alpha'), repoB = join(root, 'beta');
  const init = (repo: string, file: string) => {
    mkdirSync(repo); writeFileSync(join(repo, file), 'old\n');
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    git('add', '.'); git('commit', '-qm', 'initial');
  };
  init(repoA, 'a.txt'); init(repoB, 'b.txt');
  const store = new Store(loadConfig({ dataDir }));
  const server = await buildServer(store, 'test-secret');
  try {
    const idA = store.registerProject(repoA), idB = store.registerProject(repoB);
    const response = await server.app.inject({ method: 'POST', url: '/api/projects/combine',
      headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787',
        authorization: 'Bearer test-secret' }, payload: { projectIds: [idA, idB] } });
    assert.equal(response.statusCode, 200);
    const combined = response.json() as { projectId: string; folders: Array<{ folderName: string }> };
    const [folderA, folderB] = combined.folders.map(row => row.folderName);
    class BothBackend extends MockModeBackend {
      override async implementMode1(input: Parameters<MockModeBackend['implementMode1']>[0]) {
        this.roles.push('worker');
        writeFileSync(join(input.workspacePath, folderA, 'a.txt'), 'new-a\n');
        writeFileSync(join(input.workspacePath, folderB, 'b.txt'), 'new-b\n');
        return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
          summary: 'both files updated', checks: ['checked both files'], blocker: null };
      }
    }
    const run = await new Mode1Controller(store, new BothBackend(defaultMode1Decision))
      .run(combined.projectId, 'Change a.txt and b.txt', 'two-roots');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(readFileSync(join(repoA, 'a.txt'), 'utf8'), 'old\n');
    assert.equal(readFileSync(join(repoB, 'b.txt'), 'utf8'), 'old\n');
    const apply = new ApplyService(store);
    writeFileSync(join(repoB, 'external.txt'), 'concurrent\n');
    assert.equal(apply.preview(run.id).status, 'blocked');
    unlinkSync(join(repoB, 'external.txt'));
    const preview = apply.preview(run.id);
    assert.equal(preview.status, 'ready');
    if (preview.status !== 'ready') throw new Error('combined preview unavailable');
    apply.apply(run.id, preview.head, preview.candidate, 'APPLY');
    assert.equal(readFileSync(join(repoA, 'a.txt'), 'utf8'), 'new-a\n');
    assert.equal(readFileSync(join(repoB, 'b.txt'), 'utf8'), 'new-b\n');
    assert.equal(apply.preview(run.id).status, 'applied');
    const stray = await new Mode1Controller(store,
      new MockModeBackend(defaultMode1Decision, { file: 'stray.txt', content: 'outside roots\n' }))
      .run(combined.projectId, 'Create stray file', 'stray');
    assert.equal(stray.state, 'SATISFIED');
    assert.equal(apply.preview(stray.id).status, 'blocked');

    class ReplaceFileWithDirectory extends MockModeBackend {
      override async implementMode1(input: Parameters<MockModeBackend['implementMode1']>[0]) {
        rmSync(join(input.workspacePath, folderA, 'a.txt'));
        mkdirSync(join(input.workspacePath, folderA, 'a.txt'));
        writeFileSync(join(input.workspacePath, folderA, 'a.txt', 'child'), 'nested\n');
        return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
          summary: 'replaced file with directory', checks: ['checked nested file'], blocker: null };
      }
    }
    const nested = await new Mode1Controller(store, new ReplaceFileWithDirectory(defaultMode1Decision))
      .run(combined.projectId, 'Replace a.txt with a directory', 'nested');
    const nestedPreview = apply.preview(nested.id);
    assert.equal(nestedPreview.status, 'ready');
    if (nestedPreview.status !== 'ready') throw new Error('nested preview unavailable');
    apply.apply(nested.id, nestedPreview.head, nestedPreview.candidate, 'APPLY');
    assert.equal(readFileSync(join(repoA, 'a.txt', 'child'), 'utf8'), 'nested\n');

    class ReplaceDirectoryWithFile extends MockModeBackend {
      override async implementMode1(input: Parameters<MockModeBackend['implementMode1']>[0]) {
        rmSync(join(input.workspacePath, folderA, 'a.txt'), { recursive: true });
        writeFileSync(join(input.workspacePath, folderA, 'a.txt'), 'flat\n');
        return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
          summary: 'replaced directory with file', checks: ['checked flat file'], blocker: null };
      }
    }
    const flat = await new Mode1Controller(store, new ReplaceDirectoryWithFile(defaultMode1Decision))
      .run(combined.projectId, 'Replace a.txt directory with file', 'flat');
    const flatPreview = apply.preview(flat.id);
    assert.equal(flatPreview.status, 'ready');
    if (flatPreview.status !== 'ready') throw new Error('flat preview unavailable');
    apply.apply(flat.id, flatPreview.head, flatPreview.candidate, 'APPLY');
    assert.equal(readFileSync(join(repoA, 'a.txt'), 'utf8'), 'flat\n');
  } finally { await server.shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
