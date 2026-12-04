import { AppServer } from './spike.ts';
import type { ContextInput, ModeAgentBackend, WorkerInput, WorkerReport } from './mode1.ts';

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

function finalJson(messages: string[]) {
  const last = messages.at(-1);
  if (!last) throw new Error('Codex turn returned no final agent message');
  try { return JSON.parse(last); }
  catch { throw new Error(`Codex final message was not JSON: ${last.slice(0, 160)}`); }
}

export class CodexModeBackend implements ModeAgentBackend {
  private readonly server: AppServer;
  private lastThreadId: string | null = null;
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
}
