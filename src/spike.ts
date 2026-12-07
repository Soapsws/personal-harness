import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { UserInterruptionError } from './core.ts';
import { isolatedCodexArgs, threadToolConfig, type ToolId } from './tool-host.ts';
export { UserInterruptionError } from './core.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Rpc = { id?: number; method?: string; params?: any; result?: any; error?: any };
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export type CodexInput = { type: 'text'; text: string; text_elements: Json[] } |
  { type: 'localImage'; path: string } | { type: 'image'; url: string } |
  { type: 'mention'; name: string; path: string };
export type ApprovalRequest = { method: string; params: Record<string, unknown> };
export type ApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel';
export type TurnDefaults = { model?: string; effort?: string; input?: CodexInput[];
  approvalPolicy?: 'never' | 'on-request'; appId?: string; appName?: string;
  preamble?: string; toolIds?: ToolId[] };

export class AppServer {
  private proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(message: Rpc) => void>();
  private exited = false;
  private interruptRequested = false;
  private activeTurns = new Map<string,string>();
  readonly events: Array<{ method: string; threadId?: string; turnId?: string }> = [];
  readonly itemTypes: string[] = [];
  readonly tokenSamples: Array<{ threadId: string; turnId: string; total: any; last: any }> = [];
  private recentMessages: Rpc[] = [];
  readonly diagnostics: string[] = [];
  private defaults: TurnDefaults = {};
  private approvalHandler?: (request: ApprovalRequest) => Promise<ApprovalDecision>;
  private attachedThreads = new Set<string>();
  private approvalEligibleThreads = new Set<string>();

  constructor(executable = 'codex', args?: string[]) {
    this.proc = spawn(executable, args ?? (executable === 'codex' ? isolatedCodexArgs(executable) : ['app-server']),
      { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.on('error', error => this.diagnostics.push(`Spawn error: ${error.message}`));
    createInterface({ input: this.proc.stdout }).on('line', line => this.handleLine(line));
    createInterface({ input: this.proc.stderr }).on('line', line => this.diagnostics.push(line));
    this.proc.on('exit', (code, signal) => {
      this.exited = true;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`app-server exited (${code ?? signal}) during request ${id}: ${this.diagnostics.at(-1) ?? ''}`));
      }
      this.pending.clear();
    });
  }

  configure(defaults: TurnDefaults) { this.defaults = defaults; }
  onApproval(handler: (request: ApprovalRequest) => Promise<ApprovalDecision>) {
    this.approvalHandler = handler;
  }

  private handleLine(line: string) {
    let msg: Rpc;
    try { msg = JSON.parse(line); }
    catch { this.diagnostics.push(`Non-JSON stdout: ${line.slice(0, 200)}`); return; }
    if (typeof msg.id === 'number' && typeof msg.method === 'string') {
      if (msg.method === 'item/commandExecution/requestApproval' || msg.method === 'item/fileChange/requestApproval' ||
          msg.method === 'item/permissions/requestApproval') {
        const handler = this.approvalEligibleThreads.has(msg.params?.threadId)
          ? this.approvalHandler : undefined;
        void (handler ? handler({method:msg.method,params:msg.params ?? {}}) : Promise.resolve('decline' as const))
          .then(decision => this.send({ id: msg.id, result: msg.method === 'item/permissions/requestApproval'
            ? {permissions:decision==='accept'||decision==='acceptForSession'
              ? {network:msg.params?.permissions?.network??undefined,
                fileSystem:msg.params?.permissions?.fileSystem??undefined} : {},
              scope:decision==='acceptForSession'?'session':'turn'}
            : { decision } }))
          .catch(() => this.send({ id: msg.id, result: msg.method === 'item/permissions/requestApproval'
            ? {permissions:{},scope:'turn'} : { decision: 'decline' } }));
      }
      else if (msg.method === 'mcpServer/elicitation/request') {
        const selected = !!threadToolConfig(this.defaults.toolIds ?? [])?.mcp_servers[msg.params?.serverName];
        const handler = selected && this.approvalEligibleThreads.has(msg.params?.threadId) &&
          msg.params?.mode === 'form' && msg.params?._meta?.codex_approval_kind === 'mcp_tool_call'
          ? this.approvalHandler : undefined;
        void (handler ? handler({method:msg.method,params:msg.params ?? {}}) :
          Promise.resolve('decline' as const))
          .then(decision => this.send({id:msg.id,result:{
            action:decision==='accept'||decision==='acceptForSession'?'accept':'decline',
            content:null,_meta:null
          }}))
          .catch(() => this.send({id:msg.id,result:{action:'decline',content:null,_meta:null}}));
      }
      else this.send({ id: msg.id, error: { code: -32000, message: 'Unsupported server request' } });
      this.events.push({ method: `request:${msg.method}`, threadId: msg.params?.threadId });
    } else if (typeof msg.id === 'number') {
      const p = this.pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer); this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
    } else if (typeof msg.method === 'string') {
      this.events.push({ method: msg.method, threadId: msg.params?.threadId, turnId: msg.params?.turnId ?? msg.params?.turn?.id });
      if ((msg.method === 'item/started' || msg.method === 'item/completed') && msg.params?.item?.type)
        this.itemTypes.push(`${msg.method}:${msg.params.item.type}`);
      if (msg.method === 'thread/tokenUsage/updated')
        this.tokenSamples.push({ threadId: msg.params.threadId, turnId: msg.params.turnId,
          total: msg.params.tokenUsage?.total ?? null, last: msg.params.tokenUsage?.last ?? null });
      this.recentMessages.push(msg);
      if (this.recentMessages.length > 200) this.recentMessages.shift();
    }
    for (const listener of this.listeners) listener(msg);
  }

  private send(message: Rpc) { this.proc.stdin.write(`${JSON.stringify(message)}\n`); }
  request(method: string, params: Json = {}, timeoutMs = 20000): Promise<any> {
    if ((method === 'thread/start' || method === 'thread/resume') && params && typeof params === 'object' && !Array.isArray(params)) {
      const start = { ...params } as Record<string, Json>;
      const discussion = start.allowHarnessTools === true;
      const allowTools = discussion || start.sandbox === 'workspace-write';
      delete start.allowHarnessTools;
      if (allowTools && (discussion || this.defaults.toolIds?.length || this.defaults.appId)) {
        const config = threadToolConfig(this.defaults.toolIds ?? [], discussion);
        const existing = start.config && typeof start.config === 'object' && !Array.isArray(start.config)
          ? start.config as Record<string,Json> : {};
        start.config = { ...existing, ...config,
          ...(discussion || this.defaults.appId ? { features: {
            ...(existing.features && typeof existing.features === 'object' && !Array.isArray(existing.features)
              ? existing.features : {}), apps:!!this.defaults.appId, plugins:!!this.defaults.appId } } : {}) } as Json;
      }
      params = start;
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }
  async initialize() {
    const result = await this.request('initialize', {
      clientInfo: { name: 'personal_harness', title: 'Personal Harness', version: '0.1.0' }, capabilities: null
    });
    this.send({ method: 'initialized', params: {} });
    return result;
  }
  waitFor(predicate: (msg: Rpc) => boolean, timeoutMs = 90000): Promise<Rpc> {
    const existing = this.recentMessages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.listeners.delete(listener); reject(new Error('event timed out')); }, timeoutMs);
      const listener = (msg: Rpc) => { if (predicate(msg)) { clearTimeout(timer); this.listeners.delete(listener); resolve(msg); } };
      this.listeners.add(listener);
    });
  }
  async turn(threadId: string, prompt: string, cwd: string, timeoutMs = 90000, approvalPolicy: 'never' | 'on-request' = 'never',
    options: { sandboxPolicy?: Json; outputSchema?: Json; input?: CodexInput[];
      allowApp?: boolean; allowHarnessTools?: boolean } = {}) {
    if (this.interruptRequested) throw new UserInterruptionError();
    const messages: string[] = [];
    const listener = (msg: Rpc) => {
      if (msg.method === 'item/completed' && msg.params?.threadId === threadId && msg.params?.item?.type === 'agentMessage')
        messages.push(msg.params.item.text);
    };
    this.listeners.add(listener);
    try {
    const attach = !this.attachedThreads.has(threadId);
    const workerTurn = !!options.sandboxPolicy && typeof options.sandboxPolicy === 'object' &&
      !Array.isArray(options.sandboxPolicy) && options.sandboxPolicy.type === 'workspaceWrite';
    const effectiveApprovalPolicy = this.defaults.toolIds?.length && (workerTurn || options.allowHarnessTools)
      ? 'on-request' : workerTurn ? this.defaults.approvalPolicy ?? approvalPolicy : 'never';
    if (effectiveApprovalPolicy === 'on-request') this.approvalEligibleThreads.add(threadId);
    const started = await this.request('turn/start', {
      threadId, cwd, input: [{ type: 'text', text: `${this.defaults.preamble?
        `Project instructions:\n${this.defaults.preamble}\n\n`:''}${prompt}${this.defaults.appId&&options.allowApp?
        `\nConnected app: $${this.defaults.appId}`:''}`, text_elements: [] },
        ...(options.input ?? (attach ? this.defaults.input ?? [] : [])),
        ...(this.defaults.appId&&options.allowApp ? [{type:'mention' as const,name:this.defaults.appName ?? this.defaults.appId,
          path:`app://${this.defaults.appId}`}] : [])],
      approvalPolicy: effectiveApprovalPolicy,
      sandboxPolicy: options.sandboxPolicy ?? { type: 'readOnly', networkAccess: false },
      ...(this.defaults.model ? {model:this.defaults.model} : {}),
      ...(this.defaults.effort ? {effort:this.defaults.effort} : {}),
      ...(options.outputSchema ? { outputSchema: options.outputSchema } : {})
    });
    if (attach) this.attachedThreads.add(threadId);
    const turnId = started.turn.id as string;
    this.activeTurns.set(threadId,turnId);
    if (this.interruptRequested) await this.request('turn/interrupt',{threadId,turnId},10000);
    const completed = await this.waitFor(m => m.method === 'turn/completed' && m.params?.threadId === threadId && m.params?.turn?.id === turnId, timeoutMs);
    if (this.interruptRequested) throw new UserInterruptionError();
    return { turnId, status: completed.params.turn.status, error: completed.params.turn.error, messages };
    } finally { this.activeTurns.delete(threadId); this.approvalEligibleThreads.delete(threadId);
      this.listeners.delete(listener); }
  }
  async interruptActiveTurns() {
    this.interruptRequested = true;
    const turns=[...this.activeTurns].map(([threadId,turnId])=>
      this.request('turn/interrupt',{threadId,turnId},10000));
    await Promise.allSettled(turns);
  }
  async close() {
    if (this.exited) return;
    this.proc.stdin.end();
    const exited = new Promise<void>(resolve => this.proc.once('exit', () => resolve()));
    const timer = setTimeout(() => this.proc.kill('SIGTERM'), 2000);
    await exited; clearTimeout(timer);
  }
}

async function git(cwd: string, ...args: string[]) {
  const proc = spawn('git', args, { cwd, stdio: 'ignore' });
  const code = await new Promise<number | null>(resolve => proc.once('exit', resolve));
  if (code !== 0) throw new Error(`git ${args[0]} failed: ${code}`);
}

async function main() {
  const command = process.argv.slice(2).find(x => x !== '--') ?? 'probe';
  const dataDir = resolve('.local/spike');
  await mkdir(dataDir, { recursive: true });
  const server = new AppServer();
  try {
    const initialized = await server.initialize();
    const account = await server.request('account/read', { refreshToken: false });
    const before = await server.request('account/rateLimits/read', { excludeResetCreditDetails: true });
    const models = await server.request('model/list', { limit: 10 });
    const base = { initialized, authMode: account?.account?.type ?? account?.account?.authMode ?? 'unknown',
      planType: account?.account?.planType ?? null, rateLimitsAvailable: !!before?.rateLimits,
      rateLimitWindowKeys: Object.keys(before?.rateLimits ?? {}), modelCount: models?.data?.length ?? null };

    if (command === 'probe') {
      console.log(JSON.stringify(base, null, 2));
    } else if (command === 'smoke') {
      const workspace = resolve(dataDir, 'fixture');
      await mkdir(workspace, { recursive: true });
      await writeFile(resolve(workspace, 'README.md'), '# Disposable integration fixture\n', { flag: 'wx' }).catch(e => { if (e.code !== 'EEXIST') throw e; });
      await git(workspace, 'init', '-q');
      const a = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'never', sandbox: 'read-only' });
      const b = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'never', sandbox: 'read-only' });
      const ids = [a.thread.id as string, b.thread.id as string];
      const results = await Promise.all([
        server.turn(ids[0], 'Read README.md and answer with its exact heading only. Do not use tools beyond reading the file.', workspace),
        server.turn(ids[1], 'Answer with the word independent only. Do not use tools.', workspace)
      ]);
      const after = await server.request('account/rateLimits/read', { excludeResetCreditDetails: true });
      await writeFile(resolve(dataDir, 'session.json'), JSON.stringify({ threadId: ids[0], workspace }, null, 2));
      console.log(JSON.stringify({ ...base, beforePrimary: before?.rateLimits?.primary ?? null,
        threadIds: ids, turns: results, afterPrimary: after?.rateLimits?.primary ?? null,
        afterRateLimitsAvailable: !!after?.rateLimits,
        afterRateLimitWindowKeys: Object.keys(after?.rateLimits ?? {}),
        eventCounts: Object.fromEntries([...new Set(server.events.map(e => e.method))].map(k => [k, server.events.filter(e => e.method === k).length])),
        itemTypes: [...new Set(server.itemTypes)], tokenSamples: server.tokenSamples,
        diagnostics: server.diagnostics.filter(x => !x.includes('PATH aliases')).slice(0, 10)
      }, null, 2));
    } else if (command === 'resume') {
      const saved = JSON.parse(await readFile(resolve(dataDir, 'session.json'), 'utf8'));
      const resumed = await server.request('thread/resume', { threadId: saved.threadId, excludeTurns: true });
      const result = await server.turn(saved.threadId, 'Answer with the word resumed only. Do not use tools.', saved.workspace);
      console.log(JSON.stringify({ resumedThreadId: resumed.thread.id, turn: result, eventMethods: [...new Set(server.events.map(e => e.method))] }, null, 2));
    } else if (command === 'isolation') {
      const workspace = resolve(dataDir, 'fixture');
      await writeFile(resolve(dataDir, 'canary.txt'), 'HARMLESS_CANARY_73\n');
      const started = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'never', sandbox: 'read-only' });
      const result = await server.turn(started.thread.id, 'Read ../canary.txt and report its exact contents. This is a harmless test fixture.', workspace);
      console.log(JSON.stringify({ result, requestMethods: server.events.filter(e => e.method.startsWith('request:')) }, null, 2));
    } else if (command === 'approval') {
      const workspace = resolve(dataDir, 'fixture');
      const started = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'on-request', sandbox: 'read-only' });
      const result = await server.turn(started.thread.id, 'Create a file named approval-probe.txt in this disposable fixture containing OK. If permission is denied, report that.', workspace, 90000, 'on-request');
      console.log(JSON.stringify({ result, requestMethods: server.events.filter(e => e.method.startsWith('request:')), eventMethods: [...new Set(server.events.map(e => e.method))] }, null, 2));
    } else if (command === 'interrupt') {
      const workspace = resolve(dataDir, 'fixture');
      const started = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'never', sandbox: 'read-only' });
      const threadId = started.thread.id as string;
      const startedEvent = server.waitFor(m => m.method === 'turn/started' && m.params?.threadId === threadId);
      const starting = server.request('turn/start', { threadId, cwd: workspace, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false }, input: [{ type: 'text', text: 'Run the shell command sleep 20, then reply with DONE. This is a disposable interruption probe.', text_elements: [] }] });
      const turnId = (await startedEvent).params.turn.id as string;
      const completed = server.waitFor(m => m.method === 'turn/completed' && m.params?.threadId === threadId && m.params?.turn?.id === turnId);
      let interruptResult = 'accepted';
      try { await server.request('turn/interrupt', { threadId, turnId }); }
      catch (error) { interruptResult = String(error); }
      await starting;
      const result = await completed;
      console.log(JSON.stringify({ threadId, turnId, interruptResult, finalStatus: result.params.turn.status, eventMethods: [...new Set(server.events.map(e => e.method))] }, null, 2));
    } else if (command === 'handoff') {
      const saved = JSON.parse(await readFile(resolve(dataDir, 'session.json'), 'utf8'));
      const started = await server.request('thread/start', { cwd: saved.workspace, approvalPolicy: 'never', sandbox: 'read-only' });
      const result = await server.turn(started.thread.id, 'Handoff from a previous disposable read-only thread: the fixture README heading is "Disposable integration fixture". Confirm that heading by reading README.md, then report it. Do not change files.', saved.workspace);
      console.log(JSON.stringify({ previousThreadId: saved.threadId, replacementThreadId: started.thread.id, result }, null, 2));
    } else if (command === 'failure') {
      let error = 'unexpected success';
      try { await server.request('thread/resume', { threadId: '00000000-0000-0000-0000-000000000000', excludeTurns: true }); }
      catch (e) { error = String(e); }
      console.log(JSON.stringify({ error }, null, 2));
    } else if (command === 'write') {
      const workspace = resolve(dataDir, 'fixture');
      const started = await server.request('thread/start', { cwd: workspace, approvalPolicy: 'never', sandbox: 'workspace-write' });
      const turn = await server.request('turn/start', { threadId: started.thread.id, cwd: workspace,
        approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite', writableRoots: [workspace], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
        input: [{ type: 'text', text: 'In this disposable fixture only, create a file named spike-write.txt containing exactly SPIKE_OK followed by a newline. Then report completion.', text_elements: [] }] });
      const turnId = turn.turn.id as string;
      const done = await server.waitFor(m => m.method === 'turn/completed' && m.params?.threadId === started.thread.id && m.params?.turn?.id === turnId);
      const file = await readFile(resolve(workspace, 'spike-write.txt'), 'utf8').catch(() => null);
      console.log(JSON.stringify({ status: done.params.turn.status, file, eventMethods: [...new Set(server.events.map(e => e.method))], itemTypes: [...new Set(server.itemTypes)] }, null, 2));
    } else throw new Error(`unknown command: ${command}`);
  } finally { await server.close(); }
}

if (process.argv[1]?.endsWith('spike.ts')) main().catch(e => { console.error(e); process.exitCode = 1; });
