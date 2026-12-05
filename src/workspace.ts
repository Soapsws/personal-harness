import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export class WorkspaceManager {
  private readonly dataDir: string;
  constructor(dataDir: string) { this.dataDir = dataDir; }

  create(repoPath: string, runId: string, requestedBase?: string): { path: string; baseCommit: string; branch: string } {
    const repo = resolve(repoPath);
    const root = git(repo, 'rev-parse', '--show-toplevel');
    if (root !== repo) throw new Error('repository path must be its top level');
    if (git(repo, 'status', '--porcelain')) throw new Error('primary repository is dirty; choose an authorized baseline');
    const baseCommit = requestedBase ? git(repo, 'rev-parse', '--verify', `${requestedBase}^{commit}`) : git(repo, 'rev-parse', 'HEAD');
    const branch = `codex/run-${runId.slice(0, 12)}`;
    const path = join(this.dataDir, 'workspaces', runId);
    if (existsSync(path)) {
      if (git(path, 'rev-parse', '--show-toplevel') !== path) throw new Error('existing workspace path is not the expected worktree');
      if (requestedBase) git(repo, 'merge-base', '--is-ancestor', baseCommit, git(path, 'rev-parse', 'HEAD'));
      return { path, baseCommit, branch };
    }
    mkdirSync(join(this.dataDir, 'workspaces'), { recursive: true });
    git(repo, 'worktree', 'add', '-b', branch, path, baseCommit);
    return { path, baseCommit, branch };
  }
}
