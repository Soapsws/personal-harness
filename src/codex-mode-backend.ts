import { AppServer } from './spike.ts';
import type { ContextInput, ModeAgentBackend, WorkerInput, WorkerReport } from './mode1.ts';
import type { Mode2Backend, Mode2WorkerInput, ReviewInput, ReviewReport } from './mode2.ts';

const routeSchema = {
  type: 'object', additionalProperties: false,
  required: ['taskId', 'scores', 'proposedMode', 'mode4Suitable', 'rationale', 'artifactRefs', 'uncertainties', 'acceptanceCriteria', 'dependencies'],
  properties: {
    taskId: { type: 'string' },
    scores: { type: 'object', additionalProperties: false, required: ['1', '2', '3', '4'],
      properties: Object.fromEntries(['1', '2', '3', '4'].map(k => [k, { type: 'number' }])) },
    proposedMode: { type: 'integer', enum: [1, 2, 3, 4] }, mode4Suitable: { type: 'boolean' },
    rationale: { type: 'string' },
    artifactRefs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'version'],
      properties: { id: { type: 'string' }, version: { type: 'integer' } } } },
    uncertainties: { type: 'array', items: { type: 'string' } },
    acceptanceCriteria: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'description', 'required'],
      properties: { id: { type: 'string' }, description: { type: 'string' }, required: { type: 'boolean' } } } },
    dependencies: { type: 'array', items: { type: 'string' } }
  }
};

const workerSchema = {
  type: 'object', additionalProperties: false,
  required: ['complete', 'satisfactory', 'summary', 'checks', 'blocker'],
  properties: { complete: { type: 'boolean' }, satisfactory: { type: 'boolean' }, summary: { type: 'string' },
    checks: { type: 'array', items: { type: 'string' } }, blocker: { type: ['string', 'null'] } }
};
const mode2WorkerSchema = {
  ...workerSchema,
  required: [...workerSchema.required, 'approach'],
  properties: { ...workerSchema.properties, approach: { type: 'string' } }
};
const reviewSchema = {
  type: 'object', additionalProperties: false,
  required: ['candidateCommit', 'approved', 'findings', 'resolvedFindingIds', 'checks', 'summary'],
  properties: {
    candidateCommit: { type: 'string' }, approved: { type: 'boolean' }, summary: { type: 'string' },
    findings: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['id', 'description', 'evidence'],
      properties: { id: { type: 'string' }, description: { type: 'string' }, evidence: { type: 'string' } } } },
    resolvedFindingIds: { type: 'array', items: { type: 'string' } },
    checks: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['id', 'outcome'], properties: { id: { type: 'string' }, outcome: { type: 'string', enum: ['pass', 'fail'] } } } }
  }
};

function finalJson(messages: string[]) {
  const last = messages.at(-1);
  if (!last) throw new Error('Codex turn returned no final agent message');
  try { return JSON.parse(last); }
  catch { throw new Error(`Codex final message was not JSON: ${last.slice(0, 160)}`); }
}

export class CodexModeBackend implements Mode2Backend {
  private readonly server: AppServer;
  private lastThreadId: string | null = null;
  private mode2WorkerThreadId: string | null = null;
  private mode2ReviewerThreadId: string | null = null;
  private eventCursor = 0;
  private tokenCursor = 0;
  private constructor(server: AppServer) { this.server = server; }
  static async open() {
    const server = new AppServer();
    try {
      await server.initialize();
      const account = await server.request('account/read', { refreshToken: false });
      if (account?.account?.type !== 'chatgpt') throw new Error('ChatGPT account authentication required for this live smoke path');
      return new CodexModeBackend(server);
    } catch (error) { await server.close(); throw error; }
  }
  async close() { await this.server.close(); }
  drainTelemetry() {
    const events = this.server.events.slice(this.eventCursor);
    const tokenSamples = this.server.tokenSamples.slice(this.tokenCursor);
    this.eventCursor = this.server.events.length;
    this.tokenCursor = this.server.tokenSamples.length;
    return { sessionId: this.lastThreadId, events, tokenSamples };
  }

  async classify(input: ContextInput): Promise<unknown> {
    const thread = await this.server.request('thread/start', { cwd: input.projectPath, sandbox: 'read-only', approvalPolicy: 'never' });
    this.lastThreadId = thread.thread.id;
    const prompt = `You are the task-scoped context agent. Classify the ORIGINAL request before work.\nTask ID: ${input.taskId}\n` +
      `Original request: ${input.request}\nProject path: ${input.projectPath}\nArtifact catalog: ${JSON.stringify(input.artifactCatalog)}\n` +
      `Modes: 1 = trivial one worker with own checks; 2 = normal worker plus independent arbiter; ` +
      `3 = heavy worker-driven exploration, checkpoints and blind adversary; 4 = recursive composition with smaller dependent children. ` +
      `Mode 4 requires genuine compositional suitability. Return normalized nonnegative scores, explicit criteria, uncertainties, dependencies and relevant artifact refs. ` +
      `This is a root task with no task-node dependencies, so dependencies MUST be []. File prerequisites belong in uncertainties or criteria, not dependencies. ` +
      `Do not perform the implementation. For a straightforward single-file change, favor Mode 1 if justified.`;
    const turn = await this.server.turn(thread.thread.id, prompt, input.projectPath, 90000, 'never', { outputSchema: routeSchema });
    if (turn.status !== 'completed') throw new Error(`context turn ${turn.status}`);
    return finalJson(turn.messages);
  }

  async implementMode1(input: WorkerInput): Promise<WorkerReport> {
    const thread = await this.server.request('thread/start', { cwd: input.workspacePath, sandbox: 'workspace-write', approvalPolicy: 'never' });
    this.lastThreadId = thread.thread.id;
    const prompt = `You are a Mode 1 implementation worker. Complete this ORIGINAL request in the assigned Git worktree, ` +
      `then check your own work. Do not use other workspaces or start a reviewer.\nTask ID: ${input.taskId}\n` +
      `Original request: ${input.request}\nAcceptance criteria: ${JSON.stringify(input.acceptanceCriteria)}\n` +
      `Artifact references: ${JSON.stringify(input.artifactRefs)}\n` +
      `Return complete=false or satisfactory=false and a blocker if work is incomplete. ` +
      `Report only checks you actually performed. The harness will inspect and commit your candidate.`;
    const turn = await this.server.turn(thread.thread.id, prompt, input.workspacePath, 120000, 'never', {
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: [input.workspacePath], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
      outputSchema: workerSchema
    });
    if (turn.status !== 'completed') return { turnStatus: turn.status as WorkerReport['turnStatus'], complete: false,
      satisfactory: false, summary: `Codex turn ${turn.status}`, checks: [], blocker: `Codex turn ${turn.status}` };
    return { ...finalJson(turn.messages), turnStatus: 'completed' };
  }

  async implementMode2(input: Mode2WorkerInput) {
    if (!this.mode2WorkerThreadId) {
      const thread = await this.server.request('thread/start', { cwd: input.workspacePath, sandbox: 'workspace-write', approvalPolicy: 'never' });
      this.mode2WorkerThreadId = thread.thread.id;
    }
    this.lastThreadId = this.mode2WorkerThreadId;
    const prompt = `You are the Mode 2 implementation worker. Work only in the assigned Git worktree.\n` +
      `ORIGINAL request: ${input.request}\nAcceptance criteria: ${JSON.stringify(input.acceptanceCriteria)}\n` +
      `Artifact refs: ${JSON.stringify(input.artifactRefs)}\nRound: ${input.round}\n` +
      `Open reviewer findings to repair: ${JSON.stringify(input.openFindings)}\n` +
      `Continuation guidance, if any: ${input.continuationGuidance ?? 'none'}\n` +
      `Implement or repair, check your work, and report only checks actually performed. ` +
      `Do not claim success if a finding remains or work is partial. Include a short approach description.`;
    const turn = await this.server.turn(this.mode2WorkerThreadId!, prompt, input.workspacePath, 120000, 'never', {
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: [input.workspacePath], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
      outputSchema: mode2WorkerSchema
    });
    if (turn.status !== 'completed') return { turnStatus: turn.status, complete: false, satisfactory: false,
      summary: `Codex turn ${turn.status}`, checks: [], blocker: `Codex turn ${turn.status}`, approach: 'interrupted' };
    return { ...finalJson(turn.messages), turnStatus: 'completed' };
  }

  async reviewMode2(input: ReviewInput): Promise<ReviewReport> {
    if (!this.mode2ReviewerThreadId) {
      const thread = await this.server.request('thread/start', { cwd: input.snapshotPath, sandbox: 'read-only', approvalPolicy: 'never' });
      this.mode2ReviewerThreadId = thread.thread.id;
    }
    this.lastThreadId = this.mode2ReviewerThreadId;
    const prompt = `You are an independent Mode 2 arbiter. Review the immutable candidate snapshot in your current directory. ` +
      `Do not rely on the worker's private reasoning or self-assessment; neither is supplied.\n` +
      `ORIGINAL request: ${input.request}\nAcceptance criteria: ${JSON.stringify(input.acceptanceCriteria)}\n` +
      `Relevant artifact refs: ${JSON.stringify(input.artifactRefs)}\n` +
      `Candidate commit (verify it): ${input.candidateCommit}\nReview round: ${input.round}\n` +
      `Previously open finding IDs and evidence: ${JSON.stringify(input.openFindings)}\n` +
      `Inspect the candidate, run appropriate read-only checks, report concrete defects with stable IDs and evidence, ` +
      `and explicitly list IDs independently verified as resolved. Approve only if the current candidate satisfies the request and no findings remain. ` +
      `Echo the exact candidate commit in the structured report.`;
    const turn = await this.server.turn(this.mode2ReviewerThreadId!, prompt, input.snapshotPath, 120000, 'never', {
      sandboxPolicy: { type: 'readOnly', networkAccess: false }, outputSchema: reviewSchema
    });
    if (turn.status !== 'completed') return { turnStatus: turn.status as ReviewReport['turnStatus'], candidateCommit: input.candidateCommit,
      approved: false, findings: [], resolvedFindingIds: [], checks: [], summary: `Codex review turn ${turn.status}` };
    return { ...finalJson(turn.messages), turnStatus: 'completed' };
  }
}
