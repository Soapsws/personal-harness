import { CodexModeBackend, type CodexBackendOptions } from './codex-mode-backend.ts';
import { Mode1Controller } from './mode1-controller.ts';
import { Mode2Controller } from './mode2-controller.ts';
import { Mode3Controller } from './mode3-controller.ts';
import type { Mode4LeafExecutor } from './mode4.ts';
import type { ContextInput } from './mode1.ts';
import { Store } from './store.ts';

export class Mode4CodexLeaves implements Mode4LeafExecutor {
  readonly store: Store;
  private stopping=false;
  private readonly active=new Set<CodexModeBackend>();
  private options:CodexBackendOptions;
  constructor(store: Store, options:CodexBackendOptions = {}) { this.store = store; this.options=options; }
  async interruptActiveTurns() {
    this.stopping=true;
    await Promise.allSettled([...this.active].map(backend=>backend.interruptActiveTurns()));
  }
  async execute(input: Parameters<Mode4LeafExecutor['execute']>[0]) {
    const live = await CodexModeBackend.open(this.options);
    this.active.add(live);
    try {
      if(this.stopping)await live.interruptActiveTurns();
      const request = input.integrationRequirement ?
        `${input.request}\n\nOriginal integrated requirement: ${input.integrationRequirement}\n` +
        `The accepted dependency edits are already present in this worktree. Verify the integrated result against ` +
        `the original requirement. If it is correct, report your actual checks; no further file edit is required.` :
        input.request;
      // The parent has already classified this scoped child. Reuse that immutable decision
      // under the actual child task ID while each leaf controller applies its own gates.
      const backend = new Proxy(live, { get(target, property) {
        if (property === 'classify') return async (context: ContextInput) => ({ ...input.decision, taskId: context.taskId });
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      const run = input.mode === 1
        ? await new Mode1Controller(this.store, backend).run(input.projectId, request, input.key,
          undefined, input.baseCommit, input.minimumMode)
        : input.mode === 2
          ? await new Mode2Controller(this.store, backend).run(input.projectId, request, input.key,
            undefined, undefined, input.baseCommit, input.minimumMode, input.verificationOnly)
          : await new Mode3Controller(this.store, backend).run(input.projectId, request, input.key,
            undefined, undefined, input.baseCommit, input.minimumMode);
      const task = run.tasks[0];
      const findings = input.mode === 2 ? this.store.openFindings(task.id).map(f => f.description) :
        input.mode === 3 ? (this.store.db.prepare("SELECT evidence_json FROM mode3_defects WHERE task_id=? AND status='open'")
          .all(task.id) as Array<{ evidence_json: string }>).map(f => f.evidence_json) : [];
      const repairRequest = task.state !== 'SATISFIED' && findings.length ? {
        reason: `Integration verification found ${findings.length} unresolved issue(s)`,
        request: `Repair these integration findings in the accepted upstream candidate: ${findings.join('; ')}`,
        scope: 'integration findings'
      } : undefined;
      const acceptedWorker = task.state === 'SATISFIED' && input.mode < 3 ?
        this.store.db.prepare(`SELECT metadata_json FROM checkpoints WHERE task_id=?
          AND phase IN ('mode1_accepted','candidate_pending') ORDER BY rowid DESC LIMIT 1`).get(task.id) as
          { metadata_json: string } | undefined : undefined;
      const report = acceptedWorker ? JSON.parse(acceptedWorker.metadata_json).report : undefined;
      return { runId: run.id, state: task.state as 'SATISFIED' | 'FAILED' | 'AWAITING_USER',
        commit: task.candidateCommit, repairRequest, sweepRequest: report?.backupSweep ?? undefined };
    } finally { this.active.delete(live); await live.close(); }
  }
}
