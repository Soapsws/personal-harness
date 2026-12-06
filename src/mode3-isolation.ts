import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { AdversarialTest, TestOutcome, TestRunner } from './mode3.ts';

function rejectLinks(path: string) {
  for (const name of readdirSync(path)) {
    const child = join(path, name), stat = lstatSync(child);
    if (stat.isSymbolicLink()) throw new Error('sealed snapshot cannot contain symlinks');
    if (stat.isDirectory()) rejectLinks(child);
    else if (!stat.isFile()) throw new Error('sealed snapshot contains unsupported file type');
  }
}
export function exportCommit(repo: string, commit: string, destination: string) {
  if (existsSync(destination)) throw new Error('sealed snapshot destination already exists');
  mkdirSync(destination, { recursive: true });
  const archive = execFileSync('git', ['-C', repo, 'archive', '--format=tar', commit], { maxBuffer: 100 * 1024 * 1024 });
  const untar = spawnSync('tar', ['-x', '-C', destination], { input: archive, encoding: 'utf8' });
  if (untar.status !== 0) throw new Error(`could not export sealed snapshot: ${untar.stderr}`);
  rejectLinks(destination);
  return destination;
}
const quoted = (path: string) => JSON.stringify(existsSync(path) ? realpathSync(path) : resolve(path));
function ancestorMetadata(path: string) {
  const items: string[] = [];
  let current = resolve(path);
  while (current !== dirname(current)) { items.push(current); current = dirname(current); }
  return items.map(item => `(allow file-read-metadata (literal ${quoted(item)}))`).join('');
}
export function blindProfile(repo: string, dataDir: string, baselinePath: string, artifactPath: string) {
  return `(version 1)(allow default)(deny file-read* (subpath ${quoted(repo)}))` +
    `(deny file-write* (subpath ${quoted(repo)}))` +
    `(deny file-read* (subpath ${quoted(dataDir)}))` +
    `(deny file-write* (subpath ${quoted(dataDir)}))` +
    `(allow file-read* (subpath ${quoted(baselinePath)}))` +
    `(allow file-read* (subpath ${quoted(artifactPath)}))` +
    `(deny file-read* (subpath ${quoted(join(process.env.HOME ?? '/', '.codex', 'sessions'))}))`;
}
export function checkBlindCanary(profilePath: string, forbiddenPath: string, allowedPath: string) {
  if (!existsSync(forbiddenPath) || !existsSync(allowedPath)) throw new Error('blind read canary file missing');
  const allowed = spawnSync('sandbox-exec', ['-f', profilePath, 'cat', allowedPath], { maxBuffer: 1024 });
  const denied = spawnSync('sandbox-exec', ['-f', profilePath, 'cat', forbiddenPath], { maxBuffer: 1024 });
  const denialMessage = denied.stderr?.toString() ?? '';
  if (allowed.status !== 0 || denied.status === null || denied.status === 0 || denied.error ||
      !/Operation not permitted|Permission denied/.test(denialMessage))
    throw new Error(`hard blind read isolation unavailable: baseline/candidate canary failed ` +
      `(allowed=${allowed.status}, denied=${denied.status}, spawnError=${denied.error?.message ?? 'none'})`);
}

export class SandboxedTestRunner implements TestRunner {
  readonly forbiddenRoots: string[];
  readonly baselinePath: string | null;
  constructor(forbiddenRoots: string[] = [], baselinePath: string | null = null) {
    this.forbiddenRoots = forbiddenRoots; this.baselinePath = baselinePath;
  }
  async run(snapshotPath: string, test: AdversarialTest, outputPath: string): Promise<TestOutcome> {
    const root = join(outputPath, test.id.replace(/[^a-zA-Z0-9_-]/g, '_'));
    mkdirSync(outputPath, { recursive: true });
    if (this.baselinePath) {
      mkdirSync(root);
      for (const name of readdirSync(this.baselinePath)) cpSync(join(this.baselinePath, name), join(root, name), { recursive: true });
      execFileSync('git', ['-C', root, 'init', '-q']);
      execFileSync('git', ['-C', root, 'add', '-A']);
      execFileSync('git', ['-C', root, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
        'commit', '--allow-empty', '-qm', 'sealed baseline']);
      for (const name of readdirSync(root)) if (name !== '.git') rmSync(join(root, name), { recursive: true, force: true });
      for (const name of readdirSync(snapshotPath)) cpSync(join(snapshotPath, name), join(root, name), { recursive: true });
    } else cpSync(snapshotPath, root, { recursive: true, errorOnExist: true, force: false });
    const testsDir = join(root, '__adversarial__'); mkdirSync(testsDir);
    const sourceHash = createHash('sha256').update(test.source).digest('hex');
    const script = join(testsDir, `${sourceHash}.test.mjs`); writeFileSync(script, test.source);
    const profile = join(outputPath, `${sourceHash}.sb`);
    const denied = [process.env.HOME ?? '/', ...this.forbiddenRoots]
      .map(path => `(deny file-read* (subpath ${quoted(path)}))`).join('');
    writeFileSync(profile, `(version 1)(allow default)(deny network*)${denied}` +
      `(allow file-read* (subpath ${quoted(dirname(dirname(process.execPath)))}))` +
      `(allow file-read* (subpath ${quoted(root)}))` +
      ancestorMetadata(root) +
      `(deny file-write*)(allow file-write* (subpath ${quoted(root)}))` +
      `(allow file-write* (literal "/dev/null"))`);
    const run = spawnSync('sandbox-exec', ['-f', profile, 'node', '--test', script], {
      cwd: root, env: { ...process.env, TMPDIR: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024
    });
    if (run.error || run.signal) return { testId: test.id, kind: test.kind, outcome: 'error', summary: 'test runner unavailable or timed out' };
    const output = run.stdout + run.stderr;
    const infrastructureError = run.status === 65 ||
      /Operation not permitted|\bEPERM\b|sandbox_apply|sandbox-exec:|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|ReferenceError: test is not defined/.test(output);
    return { testId: test.id, kind: test.kind, outcome: run.status === 0 ? 'pass' : infrastructureError ? 'error' : 'fail',
      summary: `exit ${run.status}; ${infrastructureError ? 'sandbox or execution error; ' : ''}output hash ` +
        createHash('sha256').update(output).digest('hex') };
  }
}
