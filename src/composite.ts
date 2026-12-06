import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { exportCommit } from './mode3-isolation.ts';
import { Store } from './store.ts';

const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 100 * 1024 * 1024 }).trim();
type Root = { sourceProjectId: string; folderName: string; sourceCommit: string };

function rejectLinks(path: string) {
  for (const name of readdirSync(path)) {
    if (name === '.git') continue;
    const child = join(path, name), stat = lstatSync(child);
    if (stat.isSymbolicLink()) throw new Error('linked repositories cannot contain symlinks');
    if (stat.isDirectory()) rejectLinks(child);
    else if (!stat.isFile()) throw new Error('linked repository contains unsupported file type');
  }
}

export class CompositeService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  roots(projectId: string): Root[] {
    return this.store.db.prepare(`SELECT source_project_id AS sourceProjectId,folder_name AS folderName,
      source_commit AS sourceCommit FROM composite_roots WHERE project_id=? ORDER BY rowid`).all(projectId) as Root[];
  }
  create(sourceIds: string[]) {
    if (sourceIds.length < 2 || sourceIds.length > 8 || new Set(sourceIds).size !== sourceIds.length)
      throw new Error('choose two to eight distinct projects');
    const id = randomUUID(), path = join(this.store.config.dataDir, 'composites', id);
    const roots: Root[] = [];
    mkdirSync(path, { recursive: true });
    try {
      for (const sourceProjectId of sourceIds) {
        if (this.roots(sourceProjectId).length) throw new Error('nested combined projects are not supported');
        const source = this.store.projectPath(sourceProjectId);
        if (git(source, 'status', '--porcelain')) throw new Error(`source repository is dirty: ${source}`);
        const sourceCommit = git(source, 'rev-parse', 'HEAD');
        const folderName = `${basename(source).replace(/[^a-zA-Z0-9_-]/g, '_')}-${sourceProjectId.slice(0, 8)}`;
        const target = join(path, folderName); mkdirSync(target);
        const archive = execFileSync('git', ['-C', source, 'archive', '--format=tar', sourceCommit],
          { maxBuffer: 100 * 1024 * 1024 });
        const extracted = spawnSync('tar', ['-x', '-C', target], { input: archive, encoding: 'utf8' });
        if (extracted.status !== 0) throw new Error(`could not snapshot ${source}: ${extracted.stderr}`);
        rejectLinks(target);
        roots.push({ sourceProjectId, folderName, sourceCommit });
      }
      git(path, 'init', '-q');
      git(path, 'add', '-A');
      git(path, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
        'commit', '--allow-empty', '-qm', 'Combined project baseline');
      const projectId = this.store.registerProject(path);
      this.store.transaction(() => {
        for (const root of roots) this.store.db.prepare('INSERT INTO composite_roots VALUES (?,?,?,?)')
          .run(projectId, root.sourceProjectId, root.folderName, root.sourceCommit);
        this.store.db.prepare(`INSERT INTO project_organization(project_id,folder_id,display_name,instructions)
          VALUES (?,NULL,?,'')`).run(projectId, `Combined: ${roots.map(root =>
            basename(this.store.projectPath(root.sourceProjectId))).join(' + ')}`);
      });
      return { projectId, folders: roots.map(root => ({ projectId: root.sourceProjectId, folderName: root.folderName })) };
    } catch (error) { rmSync(path, { recursive: true, force: true }); throw error; }
  }
  preview(runId: string) {
    const run = this.store.run(runId), task = run.tasks.find(row => row.candidateCommit);
    if (run.state !== 'SATISFIED' || !task?.candidateCommit)
      return { status: 'unavailable' as const, reason: 'run has no accepted candidate' };
    const project = this.store.projectPath(run.projectId), roots = this.roots(run.projectId);
    if (!roots.length) throw new Error('project is not combined');
    const head = git(project, 'rev-parse', 'HEAD'), candidate = task.candidateCommit;
    if (git(project, 'status', '--porcelain'))
      return { status: 'blocked' as const, reason: 'combined checkout is dirty', head, candidate };
    for (const root of roots) {
      const source = this.store.projectPath(root.sourceProjectId);
      if (git(source, 'rev-parse', 'HEAD') !== root.sourceCommit || git(source, 'status', '--porcelain'))
        return { status: 'blocked' as const, reason: `source changed: ${source}`, head, candidate };
      rejectLinks(source);
    }
    if (head === candidate) return { status: 'applied' as const, head, candidate, files: '' };
    try { git(project, 'merge-base', '--is-ancestor', head, candidate); }
    catch { return { status: 'blocked' as const, reason: 'combined HEAD is not an ancestor of candidate', head, candidate }; }
    const changed = git(project, 'diff', '--name-only', '--no-renames', '-z', head, candidate)
      .split('\0').filter(Boolean);
    if (changed.some(path => !roots.some(root => path.startsWith(`${root.folderName}/`))))
      return { status: 'blocked' as const, reason: 'candidate changes files outside linked repositories', head, candidate };
    return { status: 'ready' as const, head, candidate,
      files: git(project, 'diff', '--stat', head, candidate).slice(0, 20_000) };
  }
  apply(runId: string, expectedHead: string, expectedCandidate: string) {
    const preview = this.preview(runId);
    if (preview.status === 'applied' && preview.candidate === expectedCandidate)
      return { status: 'already_applied' as const, head: preview.head };
    if (preview.status !== 'ready' || preview.head !== expectedHead || preview.candidate !== expectedCandidate)
      throw new Error('combined candidate apply precondition changed; refresh preview');
    const run = this.store.run(runId), project = this.store.projectPath(run.projectId);
    const roots = this.roots(run.projectId), temporary = join(this.store.config.dataDir, 'composite-apply', randomUUID());
    const snapshot = join(temporary, 'candidate');
    const prepared: Array<{ root: Root; source: string; worktree: string; commit: string }> = [];
    const applied: typeof prepared = [];
    let compositeMerged = false;
    mkdirSync(temporary, { recursive: true });
    try {
      exportCommit(project, expectedCandidate, snapshot);
      const changed = git(project, 'diff', '--name-only', '--no-renames', '-z', expectedHead, expectedCandidate)
        .split('\0').filter(Boolean);
      for (const root of roots) {
        const source = this.store.projectPath(root.sourceProjectId), worktree = join(temporary, root.folderName);
        git(source, 'worktree', 'add', '--detach', worktree, root.sourceCommit);
        const item = { root, source, worktree, commit: root.sourceCommit };
        prepared.push(item);
        const prefix = `${root.folderName}/`;
        const replacements: Array<{ target: string; replacement: string }> = [];
        for (const changedPath of changed.filter(path => path.startsWith(prefix))) {
          const subpath = changedPath.slice(prefix.length);
          if (!subpath || subpath === '..' || subpath.startsWith(`..${sep}`) ||
              relative(root.folderName, changedPath).startsWith('..')) throw new Error('invalid combined path');
          const target = join(worktree, subpath), replacement = join(snapshot, changedPath);
          replacements.push({ target, replacement });
        }
        // Remove old shapes first: a file may become a directory, or the reverse.
        for (const { target } of replacements) rmSync(target, { recursive: true, force: true });
        for (const { target, replacement } of replacements.sort((a, b) => a.target.length - b.target.length)) {
          if (!existsSync(replacement)) continue;
          mkdirSync(dirname(target), { recursive: true });
          cpSync(replacement, target, { recursive: true, force: true });
        }
        git(worktree, 'add', '-A');
        if (git(worktree, 'status', '--porcelain')) git(worktree, '-c', 'user.name=Personal Harness',
          '-c', 'user.email=personal-harness@local.invalid', 'commit', '-qm', `Apply combined run ${runId}`);
        item.commit = git(worktree, 'rev-parse', 'HEAD');
      }
      if (this.preview(runId).status !== 'ready') throw new Error('source changed during combined preparation');
      for (const item of prepared) if (item.commit !== item.root.sourceCommit) {
        git(item.source, 'merge', '--ff-only', item.commit);
        applied.push(item);
      }
      git(project, 'merge', '--ff-only', expectedCandidate);
      compositeMerged = true;
      this.store.transaction(() => {
        for (const item of prepared) this.store.db.prepare(`UPDATE composite_roots SET source_commit=?
          WHERE project_id=? AND source_project_id=?`).run(item.commit, run.projectId, item.root.sourceProjectId);
        this.store.appendEvent(run.projectId, runId, null, 'candidate.applied', 'engine',
          { from: expectedHead, to: expectedCandidate, roots: prepared.map(item => item.root.sourceProjectId) });
      });
      return { status: 'applied' as const, head: expectedCandidate };
    } catch (error) {
      const unrestored: string[] = [];
      if (compositeMerged) {
        try {
          if (git(project, 'rev-parse', 'HEAD') !== expectedCandidate || git(project, 'status', '--porcelain'))
            throw new Error('combined checkout changed after merge');
          git(project, 'reset', '--hard', expectedHead);
        } catch { unrestored.push(project); }
      }
      for (const item of [...applied].reverse()) {
        try {
          if (git(item.source, 'rev-parse', 'HEAD') !== item.commit || git(item.source, 'status', '--porcelain'))
            throw new Error('source changed after merge');
          git(item.source, 'reset', '--hard', item.root.sourceCommit);
        } catch { unrestored.push(item.source); }
      }
      if (unrestored.length) {
        this.store.appendEvent(run.projectId, runId, null, 'candidate.apply_partial_failure', 'engine',
          { unrestored, message: String(error) });
        throw new Error(`combined apply needs manual recovery for: ${unrestored.join(', ')}`);
      }
      throw error;
    } finally {
      let cleanupFailed = false;
      for (const item of prepared) {
        try { git(item.source, 'worktree', 'remove', '--force', item.worktree); }
        catch { cleanupFailed = true; }
      }
      if (!cleanupFailed) rmSync(temporary, { recursive: true, force: true });
    }
  }
}
