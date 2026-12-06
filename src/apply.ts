import { execFileSync } from 'node:child_process';
import { Store } from './store.ts';
import { CompositeService } from './composite.ts';

const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1_000_000 }).trim();
const sha = (value: string) => /^[0-9a-f]{40}$/.test(value);

export class ApplyService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  preview(runId: string) {
    const run = this.store.run(runId), projectPath = this.store.projectPath(run.projectId);
    if (new CompositeService(this.store).roots(run.projectId).length)
      return new CompositeService(this.store).preview(runId);
    const task = run.tasks.find(row => row.candidateCommit);
    if (run.state !== 'SATISFIED' || !task?.candidateCommit || !sha(task.candidateCommit))
      return { status: 'unavailable' as const, reason: 'run has no accepted candidate' };
    const head = git(projectPath, 'rev-parse', 'HEAD'), candidate = task.candidateCommit;
    if (git(projectPath, 'status', '--porcelain'))
      return { status: 'blocked' as const, reason: 'primary checkout is dirty', head, candidate };
    try { git(projectPath, 'cat-file', '-e', `${candidate}^{commit}`); }
    catch { return { status: 'blocked' as const, reason: 'candidate commit is unavailable', head, candidate }; }
    if (head === candidate) return { status: 'applied' as const, head, candidate, files: '' };
    try { git(projectPath, 'merge-base', '--is-ancestor', head, candidate); }
    catch { return { status: 'blocked' as const, reason: 'primary HEAD is not an ancestor of candidate', head, candidate }; }
    const files = git(projectPath, 'diff', '--stat', head, candidate).slice(0, 20_000);
    return { status: 'ready' as const, head, candidate, files };
  }
  apply(runId: string, expectedHead: string, expectedCandidate: string, confirmation: string) {
    if (confirmation !== 'APPLY' || !sha(expectedHead) || !sha(expectedCandidate))
      throw new Error('explicit apply confirmation and expected commits required');
    const run = this.store.run(runId), composite = new CompositeService(this.store);
    if (composite.roots(run.projectId).length)
      return composite.apply(runId, expectedHead, expectedCandidate);
    const preview = this.preview(runId);
    if (preview.status === 'applied' && preview.candidate === expectedCandidate)
      return { status: 'already_applied' as const, head: preview.head };
    if (preview.status !== 'ready' || preview.head !== expectedHead || preview.candidate !== expectedCandidate)
      throw new Error('candidate apply precondition changed; refresh preview');
    const path = this.store.projectPath(run.projectId);
    git(path, 'merge', '--ff-only', expectedCandidate);
    const head = git(path, 'rev-parse', 'HEAD');
    if (head !== expectedCandidate) throw new Error('candidate apply did not reach expected commit');
    this.store.appendEvent(run.projectId, runId, null, 'candidate.applied', 'engine',
      { from: expectedHead, to: head });
    return { status: 'applied' as const, head };
  }
}
