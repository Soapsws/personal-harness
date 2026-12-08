import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import staticFiles from '@fastify/static';
import { Store } from './store.ts';
import { MockBackend } from './mock-backend.ts';
import { Supervisor } from './supervisor.ts';
import { CodexModeBackend, type CodexBackendOptions } from './codex-mode-backend.ts';
import { Mode1Controller } from './mode1-controller.ts';
import { Mode2Controller } from './mode2-controller.ts';
import { Mode3Controller } from './mode3-controller.ts';
import { Mode4Controller } from './mode4.ts';
import { Mode4CodexLeaves } from './mode4-codex-leaves.ts';
import { ApplyService } from './apply.ts';
import { CompositeService } from './composite.ts';
import { runJanitorTick } from './janitor-runner.ts';
import { ConversationService } from './conversations.ts';
import { commandSchemas } from './api-contracts.ts';
import { ResourceAdmissionError, ResourceService } from './resources.ts';
import { readCodexCapabilities } from './codex-capabilities.ts';
import { OrganizationService } from './organization.ts';
import { AttachmentService } from './attachments.ts';
import { macPermissionStatus, validateToolIds } from './tool-host.ts';
import { ApprovalBroker } from './approval-broker.ts';
import { implementationCommandOutsideCandidate } from './approval-policy.ts';
import { AppServer } from './spike.ts';
import { ExperienceService } from './learning.ts';
import type { AgentBackend } from './core.ts';
import { chooseMode, validateDecision } from './router.ts';
import { pickDirectory } from './directory-picker.ts';

type StartRun = { projectId: string; request: string; key: string; mode: 1 | 2 | 3 | 4 | 'mock';
  conversationId?: string; sourceAmendmentId?: string; options:CodexBackendOptions;
  optionRecord:Record<string,unknown> };
type PlanRow={id:string;projectId:string;conversationId:string|null;request:string;
  sourceAmendmentId:string|null;threadId:string;proposalJson:string;optionsJson:string;
  revision:number;runKey:string|null};
type PlanBackend=Pick<CodexModeBackend,'propose'|'close'>;
const safeEqual = (a: string, b: string) => {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};
const queryNumber = (value: unknown, fallback: number, max: number) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new Error('invalid query number');
  return n;
};
const stringField = (body: any, name: string, max: number) => {
  const value = body?.[name];
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`invalid ${name}`);
  return value;
};

type DiscussionBackend = Pick<CodexModeBackend, 'communicate' | 'readQuota' | 'close'> &
  Partial<Pick<CodexModeBackend, 'drainTelemetry' | 'interruptActiveTurns'>>;
export async function buildServer(store: Store, accessToken = randomBytes(32).toString('hex'),
  openDiscussion: (options?:CodexBackendOptions) => Promise<DiscussionBackend> = options => CodexModeBackend.open(options),
  mockFactory: () => AgentBackend = () => new MockBackend(),
  openImplementation: (options?:CodexBackendOptions) => Promise<CodexModeBackend> = options => CodexModeBackend.open(options),
  openPlanner:(options?:CodexBackendOptions)=>Promise<PlanBackend> = options=>CodexModeBackend.open(options)) {
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  await app.register(websocket);
  const dist = join(dirname(fileURLToPath(import.meta.url)), '../web/dist');
  if (existsSync(join(dist, 'index.html')))
    await app.register(staticFiles, { root: join(dist, 'assets'), prefix: '/assets/' });
  const active = new Map<string, Promise<unknown>>();
  const launching = new Map<string, Promise<void>>();
  const activeRuns = new Map<string, Promise<unknown>>();
  const activeDiscussions = new Map<string, DiscussionBackend>();
  const activeImplementations = new Map<string, CodexModeBackend>();
  const activeMode4Leaves = new Map<string, Mode4CodexLeaves>();
  const interruptRequests = new Set<string>();
  const approvals = new ApprovalBroker();
  const organization = new OrganizationService(store);
  const attachments = new AttachmentService(store);
  const launchingDiscussions = new Set<string>();
  const emptyRuntime={model:'',effort:'',approvalPolicy:'never' as const,appId:'',
    toolIds:[] as Array<'browser'|'studio'|'mac'>};
  const runtimeDefaults=(projectId:string)=>{
    store.projectPath(projectId);
    const row=store.db.prepare('SELECT settings_json AS settingsJson FROM project_runtime_defaults WHERE project_id=?')
      .get(projectId) as {settingsJson:string}|undefined;
    return row?JSON.parse(row.settingsJson) as typeof emptyRuntime:emptyRuntime;
  };
  const launchOptions=(body:any,projectId:string):{
    options:CodexBackendOptions;record:Record<string,unknown>
  }=>{
    const defaults=runtimeDefaults(projectId);
    const model=(body?.model??defaults.model)||undefined,effort=(body?.effort??defaults.effort)||undefined;
    const approvalPolicy=(body?.approvalPolicy??defaults.approvalPolicy) as 'never'|'on-request';
    const appId=(body?.appId??defaults.appId)||undefined;
    const toolIds=validateToolIds(body?.toolIds??defaults.toolIds);
    const attachmentIds=(body?.attachmentIds??[]) as string[];
    const input=attachments.inputs(projectId,attachmentIds);
    const instructions=(organization.projectDetails(projectId) as {instructions:string}).instructions;
    return {options:{model,effort,approvalPolicy,appId,toolIds,input,preamble:instructions},
      record:{model:model??null,effort:effort??null,approvalPolicy,appId:appId??null,
        toolIds,attachmentIds,instructions}};
  };
  const planRow=(id:string)=>store.db.prepare(`SELECT id,project_id AS projectId,
    conversation_id AS conversationId,request,source_amendment_id AS sourceAmendmentId,
    thread_id AS threadId,proposal_json AS proposalJson,options_json AS optionsJson,
    revision,run_key AS runKey FROM task_plans WHERE id=?`).get(id) as PlanRow|undefined;
  const publicPlan=(row:PlanRow)=>({id:row.id,projectId:row.projectId,
    conversationId:row.conversationId,request:row.request,revision:row.revision,
    proposal:JSON.parse(row.proposalJson),confirmed:!!row.runKey});
  const verifiedProposal=(raw:unknown,id:string,projectId:string)=>{
    const proposal=raw as Record<string,unknown>;
    const decision=validateDecision(proposal,id,ref=>store.validArtifact(projectId,ref));
    if(typeof proposal.summary!=='string'||!proposal.summary.trim()||
      !Array.isArray(proposal.steps)||!proposal.steps.every(x=>typeof x==='string'&&x.trim())||
      !Array.isArray(proposal.questions)||!proposal.questions.every(x=>typeof x==='string'&&x.trim()))
      throw new Error('invalid task proposal');
    return {...proposal,selectedMode:chooseMode(decision,
      {version:'pilot-v1',margin:store.config.routingMargin}).selectedMode};
  };
  const restoreOptions=(record:Record<string,any>,projectId:string):CodexBackendOptions=>({
    model:record.model??undefined,effort:record.effort??undefined,
    approvalPolicy:record.approvalPolicy??'never',appId:record.appId??undefined,
    toolIds:validateToolIds(record.toolIds),
    input:attachments.inputs(projectId,record.attachmentIds??[]),
    preamble:record.instructions??''
  });
  const approvalHandler=(runId:string)=>async(request:Parameters<NonNullable<CodexBackendOptions['onApproval']>>[0])=>{
    const run=store.run(runId),taskId=run.tasks[0]?.id??null;
    if (implementationCommandOutsideCandidate(run.tasks[0]?.phase ?? '', request)) {
      store.appendEvent(run.projectId,runId,taskId,'approval.denied_outside_candidate','engine',
        {method:request.method,reason:'implementation commands must stay inside the candidate worktree'});
      return 'decline';
    }
    store.appendEvent(run.projectId,runId,taskId,'approval.requested','codex',
      {method:request.method,params:request.params});
    const decision=await approvals.request(runId,request);
    store.appendEvent(run.projectId,runId,taskId,'approval.resolved','human',
      {method:request.method,decision});
    return decision;
  };
  let shuttingDown = false;
  const sockets = new Set<{ socket: WebSocket; projectId: string; cursor: number }>();
  let timer: NodeJS.Timeout | undefined;
  let janitorTimer: NodeJS.Timeout | undefined;
  let maintenance: Promise<void> | undefined;
  const tickMaintenance = () => {
    if (maintenance || shuttingDown) return;
    maintenance = runJanitorTick(store).then(rows => {
      for (const row of rows) if (row.status === 'failed')
        console.error(`janitor schedule ${row.scheduleId} batch ${row.batchId} failed`);
    }).catch(error => console.error('janitor tick failed:', error))
      .finally(() => { maintenance = undefined; });
  };
  const startDiscussion = (conversation: ReturnType<ConversationService['read']>, message: string,
    messageId: string, runId: string, taskId: string, backend: DiscussionBackend) => {
    const service = new ConversationService(store);
    const job = (async () => {
      let invocationId: string | null = null;
      try {
        const state = store.task(taskId).state;
        if (state === 'CREATED') {
          store.transition(taskId, 'CREATED', 'READY');
          store.transition(taskId, 'READY', 'RUNNING', 'started');
        } else if (state === 'AWAITING_USER') store.transition(taskId, 'AWAITING_USER', 'RUNNING');
        else throw new Error('discussion has no safe start point');
        await new ResourceService(store).admitTurn(runId, taskId, 'communicative', backend.readQuota.bind(backend));
        invocationId = store.recordInvocation(taskId, 'communicative', 'codex', 'running');
        const answer = await backend.communicate({ projectPath: store.projectPath(conversation.projectId), message,
          threadId: service.threadId(conversation.id), onThread: threadId => service.setThread(conversation.id,threadId) });
        if (interruptRequests.has(runId)) throw new Error('discussion interrupted by user');
        const telemetry = backend.drainTelemetry?.();
        if (telemetry?.sessionId) store.setInvocationSession(invocationId, telemetry.sessionId);
        if (telemetry) {
          const counts: Record<string,number> = {};
          for (const event of telemetry.events) {
            if (event.method === 'item/agentMessage/delta') counts[event.method] = (counts[event.method] ?? 0) + 1;
            else store.appendEvent(conversation.projectId, runId, taskId, 'backend.event', 'codex', event);
          }
          if (Object.keys(counts).length) store.appendEvent(conversation.projectId, runId, taskId,
            'backend.event_counts', 'codex', counts);
          for (const tokens of telemetry.tokenSamples)
            store.recordResourceSample(runId, { kind: 'thread_token_usage', ...tokens });
        }
        store.finishInvocation(invocationId, 'completed'); invocationId = null;
        store.transition(taskId, 'RUNNING', 'VERIFYING');
        service.append(conversation.id, `${messageId}_reply`, 'assistant', answer, runId);
        store.transition(taskId, 'VERIFYING', 'SATISFIED');
      } catch (error) {
        if (invocationId) store.finishInvocation(invocationId, interruptRequests.has(runId)?'interrupted':'failed');
        const state = store.task(taskId).state;
        if (interruptRequests.has(runId)) {
          store.appendEvent(conversation.projectId,runId,taskId,'conversation.interrupted','human',{});
          if (['CREATED','READY','RUNNING','VERIFYING'].includes(state))
            store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        } else if (error instanceof ResourceAdmissionError) {
          store.requestUser(taskId, `Communicative turn paused: ${error.message}`);
          store.transition(taskId, state, 'AWAITING_USER', 'budget_exhausted');
        } else {
          store.appendEvent(conversation.projectId, runId, taskId, 'conversation.error', 'engine', { message: String(error) });
          if (['CREATED','READY','RUNNING','VERIFYING'].includes(state))
            store.transition(taskId, state, 'FAILED', 'invalid_result');
        }
      }
    })();
    activeRuns.set(runId, job);
    activeDiscussions.set(runId,backend);
    void job.finally(async () => { activeRuns.delete(runId); activeDiscussions.delete(runId);
      interruptRequests.delete(runId); await backend.close(); });
  };
  const authenticated = (request: any) => {
    const cookie = /(?:^|;\s*)harness_session=([^;]+)/.exec(request.headers.cookie ?? '')?.[1];
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    return safeEqual(cookie ?? bearer ?? '', accessToken);
  };
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
    const host = request.headers.host;
    if (host && !/^127\.0\.0\.1:\d+$/.test(host)) return reply.code(403).send({ error: 'loopback host required' });
    const origin = request.headers.origin;
    if (origin && origin !== `http://${host}`) return reply.code(403).send({ error: 'invalid origin' });
    if (request.url.startsWith('/auth?')) return;
    if (!authenticated(request)) return reply.code(401).send({ error: 'unauthorized' });
    if (request.method !== 'GET' && !origin) return reply.code(403).send({ error: 'origin required' });
  });
  const requireEmptyBody = async (request: { body: unknown }, reply: { code: (status: number) => { send: (value: unknown) => unknown } }) => {
    if (request.body !== undefined) return reply.code(400).send({ error: 'request body is not supported' });
  };
  app.get('/auth', async (request, reply) => {
    const token = (request.query as any)?.token;
    if (typeof token !== 'string' || !safeEqual(token, accessToken))
      return reply.code(401).send({ error: 'unauthorized' });
    return reply.header('Set-Cookie', `harness_session=${accessToken}; HttpOnly; SameSite=Strict; Path=/`)
      .redirect('/');
  });
  app.get('/', async (_request, reply) => existsSync(join(dist, 'index.html')) ?
    reply.type('text/html').send(readFileSync(join(dist, 'index.html'))) :
    { service: 'personal-harness', status: 'ready', apiVersion: 1 });
  app.get('/api/codex/capabilities', async (_request,reply) => {
    try {return await readCodexCapabilities();}
    catch(error){return reply.code(503).send({error:String(error)});}
  });
  const fileRoot=(params:any)=>{
    if(params.runId){
      const run=store.run(params.runId);
      const path=run.tasks.find(task=>task.workspacePath)?.workspacePath;
      if(!path)throw new Error('run has no candidate workspace');
      return path;
    }
    return store.projectPath(params.id);
  };
  const projectFile=(rootPath:string,relativePath:string)=>{
    const root=realpathSync(rootPath);
    if(relativePath.includes('\0')||relativePath.split('/').includes('..'))throw new Error('invalid file path');
    const target=realpathSync(resolve(root,relativePath));
    const inside=relative(root,target);
    if(inside==='..'||inside.startsWith(`..${process.platform==='win32'?'\\':'/'}`)||
      resolve(root,inside)!==target)throw new Error('path outside project');
    return {root,target,path:inside};
  };
  const listFiles=async(request:any,reply:any)=>{
    try{const q=request.query as any;
      const rootPath=fileRoot(request.params);
      const found=projectFile(rootPath,typeof q.path==='string'?q.path:'');
      if(!statSync(found.target).isDirectory())throw new Error('not a directory');
      const entries=readdirSync(found.target,{withFileTypes:true}).slice(0,1000).map(entry=>{
        const path=relative(found.root,resolve(found.target,entry.name));
        try{const target=projectFile(rootPath,path);
          const stat=statSync(target.target);
          return {name:entry.name,path,kind:stat.isDirectory()?'directory':'file',size:stat.size};
        }catch{return null;}
      }).filter(Boolean).sort((a:any,b:any)=>
        (a.kind==='directory'?0:1)-(b.kind==='directory'?0:1)||a.name.localeCompare(b.name));
      return {root:found.root,path:found.path,entries};
    }catch(error){return reply.code(400).send({error:String(error)});}
  };
  const fileContent=async(request:any,reply:any)=>{
    try{const q=request.query as any;
      const path=stringField(q,'path',4096),found=projectFile(fileRoot(request.params),path);
      const stat=statSync(found.target);
      if(!stat.isFile()||stat.size>20_000_000)throw new Error('file unavailable or exceeds 20 MB');
      const mime=({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
        '.webp':'image/webp','.gif':'image/gif'} as Record<string,string>)[extname(found.target).toLowerCase()];
      const disposition=q.download==='1'?'attachment':'inline';
      reply.header('Content-Disposition',`${disposition}; filename*=UTF-8''${encodeURIComponent(found.path.split('/').at(-1)!)}`);
      return reply.type(mime??'application/octet-stream').send(readFileSync(found.target));
    }catch(error){return reply.code(400).send({error:String(error)});}
  };
  app.get('/api/projects/:id/files',listFiles);
  app.get('/api/projects/:id/files/content',fileContent);
  app.get('/api/runs/:runId/files',listFiles);
  app.get('/api/runs/:runId/files/content',fileContent);
  app.get('/api/tools/:id/check', async(request,reply)=>{
    const id=(request.params as any).id;
    try {
      const [toolId]=validateToolIds([id]);
      const names={browser:'harness_browser',studio:'harness_studio',mac:'harness_mac'};
      const toolServer=new AppServer();
      try {
        await toolServer.initialize();
        toolServer.configure({toolIds:[toolId]});
        const thread=await toolServer.request('thread/start',{
          cwd:process.cwd(),sandbox:'read-only',approvalPolicy:'never',allowHarnessTools:true
        });
        const status=await toolServer.request('mcpServerStatus/list',{
          serverName:names[toolId],threadId:thread.thread.id,detail:'toolsAndAuthOnly'
        },30000);
        const entry=status?.data?.find((row:any)=>row.name===names[toolId]);
        return {id:toolId,status:entry?.runtimeStatus??'missing',toolCount:Object.keys(entry?.tools??{}).length,
          ...(toolId==='mac'?{permissions:macPermissionStatus()}:{}),
          scope:'MCP handshake only; no model turn or GUI action'};
      } finally {await toolServer.close();}
    } catch(error){return reply.code(503).send({error:String(error)});}
  });
  app.get('/api/approvals', async (request,reply) => {
    const runId=(request.query as any)?.runId;
    if(runId!==undefined){
      try {store.run(stringField(request.query,'runId',200));}
      catch{return reply.code(404).send({error:'unknown run'});}
    }
    return approvals.list(runId);
  });
  app.post('/api/approvals/:id', {schema:{body:commandSchemas.answerApproval}}, async(request,reply)=>{
    const decision=(request.body as any).decision;
    return approvals.decide((request.params as any).id,decision) ? {status:'resolved'} :
      reply.code(404).send({error:'approval is no longer pending'});
  });
  app.get('/api/folders',async(request,reply)=>{
    try {const kind=(request.query as any)?.kind;
      if(kind!=='projects'&&kind!=='conversations')throw new Error('invalid folder kind');
      const projectId=kind==='conversations'?stringField(request.query,'projectId',200):null;
      return organization.list(kind,projectId);
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.post('/api/folders',{schema:{body:commandSchemas.createFolder}},async(request,reply)=>{
    try {const body=request.body as any,kind=body.kind as 'projects'|'conversations';
      if(kind==='projects'&&body.projectId!==undefined)throw new Error('project scope is invalid');
      return organization.create(kind,kind==='projects'?null:stringField(body,'projectId',200),
        stringField(body,'name',80),body.parentId??null);
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.patch('/api/folders/:id',{schema:{body:commandSchemas.updateFolder}},async(request,reply)=>{
    try {const body=request.body as any,id=(request.params as any).id;
      if(body.name!==undefined)organization.renameFolder(id,body.name);
      if(body.parentId!==undefined)organization.moveFolder(id,body.parentId);
      return {status:'updated'};
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.post('/api/attachments',{schema:{body:commandSchemas.uploadAttachment}},async(request,reply)=>{
    try {const body=request.body as any;
      return attachments.save(stringField(body,'projectId',200),stringField(body,'name',160),
        stringField(body,'mime',100),stringField(body,'dataBase64',4_000_000));
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.get('/api/projects', async () => store.db.prepare(`SELECT p.id,p.repo_path AS repoPath,p.created_at AS createdAt,
    o.folder_id AS folderId,o.display_name AS displayName,o.instructions,
    (SELECT COUNT(*) FROM composite_roots c WHERE c.project_id=p.id) AS rootCount
    FROM projects p LEFT JOIN project_organization o ON o.project_id=p.id
    ORDER BY p.created_at DESC`).all());
  app.post('/api/projects', { schema: { body: commandSchemas.registerProject } }, async (request, reply) => {
    try { return { projectId: store.registerProject(stringField(request.body, 'repoPath', 4096)) }; }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  let directoryPickerOpen=false;
  app.post('/api/projects/pick-directory',async(_request,reply)=>{
    if(process.platform!=='darwin')return reply.code(501).send({error:'macOS folder picker unavailable'});
    if(directoryPickerOpen)return reply.code(409).send({error:'folder picker already open'});
    directoryPickerOpen=true;
    try{return await pickDirectory();}
    catch(error){return reply.code(500).send({error:String(error)});}
    finally{directoryPickerOpen=false;}
  });
  app.get('/api/projects/:id/runtime',async(request,reply)=>{
    try{return runtimeDefaults((request.params as any).id);}
    catch(error){return reply.code(404).send({error:String(error)});}
  });
  app.patch('/api/projects/:id/runtime',{schema:{body:commandSchemas.projectRuntimeDefaults}},async(request,reply)=>{
    try{const projectId=(request.params as any).id,body=request.body as typeof emptyRuntime;
      store.projectPath(projectId);
      const settings={model:body.model,effort:body.effort,approvalPolicy:body.approvalPolicy,
        appId:body.appId,toolIds:validateToolIds(body.toolIds)};
      store.db.prepare(`INSERT INTO project_runtime_defaults VALUES (?,?,?) ON CONFLICT(project_id)
        DO UPDATE SET settings_json=excluded.settings_json,updated_at=excluded.updated_at`).run(
          projectId,JSON.stringify(settings),new Date().toISOString());
      return settings;
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.post('/api/projects/combine', { schema: { body: commandSchemas.combineProjects } }, async (request, reply) => {
    try { return new CompositeService(store).create((request.body as { projectIds: string[] }).projectIds); }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.patch('/api/projects/:id/organization',
    {schema:{body:commandSchemas.updateProjectOrganization}},async(request,reply)=>{
      try {const body=request.body as any;
        return organization.setProject((request.params as any).id,body.folderId,body.displayName,
          body.instructions);
      }catch(error){return reply.code(400).send({error:String(error)});}
    });
  app.get('/api/conversations', async (request, reply) => {
    try { return new ConversationService(store).list(stringField(request.query, 'projectId', 200)); }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.post('/api/conversations', { schema: { body: commandSchemas.createConversation } }, async (request, reply) => {
    try { return new ConversationService(store).create(stringField(request.body, 'projectId', 200),
      (request.body as any)?.title ?? 'New conversation'); }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.patch('/api/conversations/:id/organization',
    {schema:{body:commandSchemas.updateConversationOrganization}},async(request,reply)=>{
      try {return organization.setConversation((request.params as any).id,(request.body as any).folderId);}
      catch(error){return reply.code(400).send({error:String(error)});}
    });
  app.patch('/api/conversations/:id',
    {schema:{body:commandSchemas.renameConversation}},async(request,reply)=>{
      const title=stringField(request.body,'title',120),id=(request.params as any).id;
      const result=store.db.prepare('UPDATE conversations SET title=?,updated_at=? WHERE id=?')
        .run(title,new Date().toISOString(),id);
      return result.changes?{id,title}:reply.code(404).send({error:'unknown conversation'});
    });
  app.get('/api/conversations/:id', async (request, reply) => {
    try { return new ConversationService(store).read((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown conversation' }); }
  });
  app.delete('/api/conversations/:id', { preHandler: requireEmptyBody }, async (request, reply) => {
    try { return new ConversationService(store).delete((request.params as any).id); }
    catch (error) { return reply.code(String(error).includes('unknown conversation') ? 404 : 409)
      .send({ error: String(error) }); }
  });
  app.post('/api/conversations/:id/messages', { schema: { body: commandSchemas.discuss } }, async (request, reply) => {
    if (shuttingDown) return reply.code(503).send({ error: 'supervisor shutting down' });
    const service = new ConversationService(store);
    let conversation: ReturnType<ConversationService['read']>, message: string, messageId: string;
    let settings:ReturnType<typeof launchOptions>;
    try {
      conversation = service.read((request.params as any).id);
      message = stringField(request.body, 'message', 32_000);
      messageId = stringField(request.body, 'messageId', 100);
      settings=launchOptions(request.body,conversation.projectId);
      const prior = store.db.prepare('SELECT conversation_id,role,content,run_id FROM conversation_messages WHERE id=?')
        .get(messageId) as any;
      if (prior) {
        if (prior.conversation_id !== conversation.id || prior.role !== 'user' || prior.content !== message)
          throw new Error('message ID conflict');
        const recorded=store.db.prepare('SELECT options_json AS optionsJson FROM discussion_launch_options WHERE message_id=?')
          .get(messageId) as {optionsJson:string}|undefined;
        if(recorded && recorded.optionsJson!==JSON.stringify(settings.record))
          throw new Error('message ID reused with different options');
        return reply.code(202).send({ runId: prior.run_id, messageId, active: activeRuns.has(prior.run_id) });
      }
      if (launchingDiscussions.has(conversation.id) || store.db.prepare(`SELECT 1 FROM conversation_messages m
        JOIN runs r ON r.id=m.run_id JOIN tasks t ON t.run_id=r.id AND t.parent_id IS NULL
        WHERE m.conversation_id=? AND t.phase='conversation' AND r.state IN ('ACTIVE','AWAITING_USER') LIMIT 1`)
        .get(conversation.id)) return reply.code(409).send({error:'finish or resume the current discussion first'});
      launchingDiscussions.add(conversation.id);
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
    let backend: DiscussionBackend;
    let approvalRunId:string|null=null;
    try { backend = await openDiscussion({...settings.options,
      onApproval:async approval=>approvalRunId?approvalHandler(approvalRunId)(approval):'decline'}); }
    catch (error) { launchingDiscussions.delete(conversation.id);
      return reply.code(500).send({ error: String(error) }); }
    try {
      const created = store.createRun(conversation.projectId, message, `chat:${messageId}`, 'conversation');
      approvalRunId=created.runId;
      service.append(conversation.id, messageId, 'user', message, created.runId);
      store.db.prepare('INSERT OR REPLACE INTO discussion_launch_options VALUES (?,?)')
        .run(messageId,JSON.stringify(settings.record));
      startDiscussion(conversation, message, messageId, created.runId, created.taskId, backend);
      return reply.code(202).send({ runId: created.runId, messageId, active: true });
    } catch (error) {
      await backend.close();
      return reply.code(409).send({error:String(error)});
    } finally { launchingDiscussions.delete(conversation.id); }
  });
  app.post('/api/conversations/:id/messages/:messageId/resume',
    { schema: { body: commandSchemas.resumeDiscussion } }, async (request, reply) => {
    if (shuttingDown) return reply.code(503).send({ error: 'supervisor shutting down' });
    const service = new ConversationService(store);
    let conversation: ReturnType<ConversationService['read']>;
    try { conversation = service.read((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown conversation' }); }
    const messageId = (request.params as any).messageId;
    const message = conversation.messages.find((row:any) => row.id === messageId && row.role === 'user');
    if (!message?.runId) return reply.code(404).send({ error: 'unknown discussion message' });
    const run = store.run(message.runId), task = run.tasks[0];
    if (activeRuns.has(run.id) || task.phase !== 'conversation' || task.state !== 'AWAITING_USER' ||
      task.reasonCode !== 'budget_exhausted' ||
      store.db.prepare("SELECT 1 FROM invocations WHERE task_id=? AND status='running'").get(task.id))
      return reply.code(409).send({ error: 'discussion has no safe resource resume point' });
    const human = store.db.prepare('SELECT id,status FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(task.id) as { id:string; status:string } | undefined;
    if (!human) return reply.code(409).send({ error: 'resource pause has no question' });
    if (human.status === 'pending') {
      let answer: string;
      try { answer = stringField(request.body, 'answer', 4000); }
      catch (error) { return reply.code(400).send({ error: String(error) }); }
      store.answerUser(human.id, answer);
    } else if (human.status !== 'answered') return reply.code(409).send({ error: 'resource pause answer unavailable' });
    let backend: DiscussionBackend;
    const saved=store.db.prepare('SELECT options_json AS optionsJson FROM discussion_launch_options WHERE message_id=?')
      .get(messageId) as {optionsJson:string}|undefined;
    let options:CodexBackendOptions;
    try {options=saved?restoreOptions(JSON.parse(saved.optionsJson),conversation.projectId):{};}
    catch(error){return reply.code(409).send({error:String(error)});}
    try { backend = await openDiscussion({...options,
      onApproval:approval=>approvalHandler(run.id)(approval)}); }
    catch (error) { return reply.code(500).send({ error: String(error) }); }
    startDiscussion(conversation, message.content, messageId, run.id, task.id, backend);
    return reply.code(202).send({ runId: run.id, messageId, active: true });
  });
  app.get('/api/runs', async (request, reply) => {
    const projectId = (request.query as any)?.projectId;
    try {
      store.projectPath(projectId);
      const ids = store.db.prepare(`SELECT r.id FROM runs r JOIN tasks t ON t.run_id=r.id
        WHERE r.project_id=? AND t.parent_id IS NULL AND t.phase!='conversation'
        ORDER BY r.created_at DESC LIMIT 100`)
        .all(projectId) as Array<{ id: string }>;
      return ids.map(row => store.run(row.id));
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.get('/api/runs/:id', async (request, reply) => {
    try { return store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
  });
  app.get('/api/runs/:id/amendments', async (request, reply) => {
    let run: ReturnType<Store['run']>;
    try { run = store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
    return store.db.prepare(`SELECT a.id,a.run_id AS runId,a.content,a.created_at AS createdAt,
      'proposed' AS status, GROUP_CONCAT(o.run_id) AS followUpRunIds
      FROM scope_amendments a LEFT JOIN run_origins o ON o.amendment_id=a.id
      WHERE a.run_id=? GROUP BY a.id ORDER BY a.rowid DESC LIMIT 100`).all(run.id);
  });
  app.post('/api/runs/:id/amendments', { schema: { body: commandSchemas.proposeAmendment } },
    async (request, reply) => {
      let run: ReturnType<Store['run']>, id:string, content:string;
      try { run = store.run((request.params as any).id);
        id = stringField(request.body,'id',100); content = stringField(request.body,'content',4000); }
      catch (error) { return reply.code(400).send({ error: String(error) }); }
      const existing = store.db.prepare('SELECT run_id AS runId,content,created_at AS createdAt FROM scope_amendments WHERE id=?')
        .get(id) as {runId:string;content:string;createdAt:string}|undefined;
      if (existing) {
        if (existing.runId!==run.id || existing.content!==content)
          return reply.code(409).send({error:'scope amendment ID conflict'});
        return {id,...existing,status:'proposed'};
      }
      const createdAt=new Date().toISOString();
      store.transaction(()=>{
        store.db.prepare('INSERT INTO scope_amendments VALUES (?,?,?,?)').run(id,run.id,content,createdAt);
        store.appendEvent(run.projectId,run.id,run.tasks[0]?.id??null,'scope.amendment_proposed','human',
          {amendmentId:id});
      });
      return {id,runId:run.id,content,createdAt,status:'proposed'};
    });
  app.get('/api/runs/:id/inspection', async (request, reply) => {
    let runId: string;
    try { runId = store.run((request.params as any).id).id; }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
    const tasks = store.db.prepare('SELECT id,parent_id AS parentId,phase,state,candidate_commit AS candidateCommit FROM tasks WHERE run_id=? ORDER BY rowid')
      .all(runId) as any[];
    const ids = tasks.map(task => task.id);
    const taskRows = (query: string) => ids.flatMap(id => store.db.prepare(query).all(id));
    return {
      tasks,
      parentGraphNode: store.db.prepare(`SELECT parent_run_id AS parentRunId,node_key AS nodeKey
        FROM mode4_nodes WHERE child_run_id=? LIMIT 1`).get(runId) ?? null,
      sourceAmendment: store.db.prepare(`SELECT a.id,a.run_id AS sourceRunId,a.content
        FROM run_origins o JOIN scope_amendments a ON a.id=o.amendment_id WHERE o.run_id=?`)
        .get(runId) ?? null,
      graph: store.db.prepare(`SELECT node_key AS nodeKey,request,scope,kind,required,dependencies_json AS dependenciesJson,
        state,selected_mode AS selectedMode,child_run_id AS childRunId,candidate_commit AS candidateCommit
        FROM mode4_nodes WHERE parent_run_id=? ORDER BY rowid`).all(runId),
      invocations: taskRows(`SELECT id,task_id AS taskId,role,backend,session_id AS sessionId,status,
        started_at AS startedAt,completed_at AS completedAt FROM invocations WHERE task_id=? ORDER BY started_at DESC LIMIT 100`),
      checkpoints: taskRows(`SELECT id,task_id AS taskId,phase,candidate_commit AS candidateCommit,
        created_at AS createdAt FROM checkpoints WHERE task_id=? ORDER BY created_at DESC LIMIT 100`),
      handoffs: taskRows(`SELECT id,task_id AS taskId,role,from_session_id AS fromSessionId,
        to_session_id AS toSessionId,status,trigger,created_at AS createdAt,activated_at AS activatedAt
        FROM thread_handoffs WHERE task_id=? ORDER BY created_at DESC LIMIT 100`),
      findings: taskRows(`SELECT id,task_id AS taskId,status,evidence_json AS evidenceJson
        FROM review_findings WHERE task_id=? LIMIT 100`),
      tests: taskRows(`SELECT id,task_id AS taskId,candidate_commit AS candidateCommit,outcome,
        evidence_json AS evidenceJson FROM test_evidence WHERE task_id=? ORDER BY rowid DESC LIMIT 100`),
      energy: taskRows(`SELECT id,task_id AS taskId,delta,policy_version AS policyVersion,
        evidence_json AS evidenceJson FROM energy_events WHERE task_id=? ORDER BY rowid DESC LIMIT 200`),
      resources: store.db.prepare('SELECT at,sample_json AS sampleJson FROM resource_samples WHERE run_id=? ORDER BY rowid DESC LIMIT 100')
        .all(runId),
      humanRequests: taskRows(`SELECT id,task_id AS taskId,status,question,answer FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 100`)
    };
  });
  app.get('/api/runs/:id/diff', async (request, reply) => {
    let run: ReturnType<Store['run']>;
    try { run = store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
    const taskId = (request.query as any)?.taskId;
    const task = taskId ? run.tasks.find(row => row.id === taskId) : run.tasks.find(row => row.candidateCommit);
    if (!task?.candidateCommit || !task.workspacePath || !/^[0-9a-f]{40}$/.test(task.candidateCommit))
      return reply.code(404).send({ error: 'candidate diff unavailable' });
    let path: string, root: string;
    try { path = realpathSync(resolve(task.workspacePath)); root = realpathSync(resolve(store.config.dataDir)); }
    catch { return reply.code(404).send({ error: 'candidate workspace unavailable' }); }
    const rel = relative(root, path);
    if (rel.startsWith('..') || rel === '' || rel.startsWith('/'))
      return reply.code(403).send({ error: 'workspace outside supervisor data' });
    try {
      const diff = execFileSync('git', ['-C', path, 'diff', '--no-ext-diff', '--unified=3',
        `${task.candidateCommit}^`, task.candidateCommit], { encoding: 'utf8', maxBuffer: 2_000_000 });
      return { taskId: task.id, commit: task.candidateCommit, diff: diff.slice(0, 200_000),
        truncated: diff.length > 200_000 };
    } catch { return reply.code(409).send({ error: 'candidate diff could not be read' }); }
  });
  app.get('/api/runs/:id/apply-preview', async (request, reply) => {
    try { return new ApplyService(store).preview((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run or repository' }); }
  });
  app.post('/api/runs/:id/apply', { schema: { body: commandSchemas.applyRun } }, async (request, reply) => {
    try {
      const body = request.body;
      return new ApplyService(store).apply((request.params as any).id,
        stringField(body, 'expectedHead', 40), stringField(body, 'expectedCandidate', 40),
        stringField(body, 'confirmation', 10));
    } catch (error) { return reply.code(409).send({ error: String(error) }); }
  });
  app.get('/api/projects/:id/artifacts', async (request, reply) => {
    const projectId = (request.params as any).id;
    try { store.projectPath(projectId); }
    catch { return reply.code(404).send({ error: 'unknown project' }); }
    return store.db.prepare(`SELECT a.id,a.title,a.kind,v.version,v.status,v.summary,v.created_at AS createdAt,
      m.origin_kind AS originKind,m.visibility,m.usage_count AS usageCount
      FROM artifacts a JOIN artifact_versions v ON v.artifact_id=a.id
      JOIN artifact_metadata m ON m.artifact_id=v.artifact_id AND m.version=v.version
      WHERE a.project_id=? AND v.version=(SELECT MAX(version) FROM artifact_versions WHERE artifact_id=a.id)
      ORDER BY v.created_at DESC LIMIT 200`).all(projectId);
  });
  app.get('/api/projects/:id/memory', async (request, reply) => {
    const projectId = (request.params as any).id, raw = (request.query as any)?.query ?? '';
    try { store.projectPath(projectId); }
    catch { return reply.code(404).send({ error: 'unknown project' }); }
    if (typeof raw !== 'string' || raw.length > 200) return reply.code(400).send({ error: 'invalid query' });
    const pattern = `%${raw.replace(/[\\%_]/g, (char:string)=>`\\${char}`)}%`;
    return {
      artifacts: store.db.prepare(`SELECT a.id,a.title,a.kind,v.version,v.status,v.summary,
        m.origin_kind AS originKind,m.origin_source AS originSource,m.dependencies_json AS dependenciesJson,
        m.visibility,m.usage_count AS usageCount FROM artifacts a JOIN artifact_versions v ON v.artifact_id=a.id
        JOIN artifact_metadata m ON m.artifact_id=v.artifact_id AND m.version=v.version
        WHERE a.project_id=? AND v.version=(SELECT MAX(version) FROM artifact_versions WHERE artifact_id=a.id)
        AND (a.title LIKE ? ESCAPE '\\' OR v.summary LIKE ? ESCAPE '\\') ORDER BY v.created_at DESC LIMIT 50`)
        .all(projectId,pattern,pattern),
      experience: store.db.prepare(`SELECT e.id,e.version,e.namespace,e.summary,e.source_ids_json AS sourceIdsJson,
        e.status,e.created_at AS createdAt FROM experience_summaries e WHERE e.project_id=?
        AND e.version=(SELECT MAX(version) FROM experience_summaries WHERE id=e.id)
        AND e.summary LIKE ? ESCAPE '\\' ORDER BY e.created_at DESC LIMIT 50`).all(projectId,pattern),
      playbook: store.db.prepare(`SELECT p.id,p.version,p.namespace,p.title,p.applicability,p.invariant,p.strategy,
        p.prerequisites,p.status,p.uses,p.evidence_json AS evidenceJson FROM playbook_entries p
        WHERE p.project_id=? AND p.version=(SELECT MAX(version) FROM playbook_entries WHERE id=p.id)
        AND (p.title LIKE ? ESCAPE '\\' OR p.strategy LIKE ? ESCAPE '\\')
        ORDER BY p.created_at DESC LIMIT 50`).all(projectId,pattern,pattern),
      maintenance: store.db.prepare(`SELECT id,namespace,status,created_at AS createdAt,completed_at AS completedAt
        FROM maintenance_batches WHERE project_id=?
        AND (namespace LIKE ? ESCAPE '\\' OR status LIKE ? ESCAPE '\\')
        ORDER BY created_at DESC LIMIT 50`).all(projectId,pattern,pattern)
    };
  });
  app.get('/api/projects/:id/artifacts/:artifactId/versions', async (request, reply) => {
    const { id:projectId, artifactId } = request.params as any;
    const artifact = store.db.prepare('SELECT id,title,kind FROM artifacts WHERE id=? AND project_id=?')
      .get(artifactId,projectId) as any;
    if (!artifact) return reply.code(404).send({ error: 'unknown artifact' });
    const versions = store.db.prepare(`SELECT v.version,v.summary,v.status,v.created_at AS createdAt,
      m.origin_kind AS originKind,m.origin_source AS originSource,m.dependencies_json AS dependenciesJson,
      m.visibility FROM artifact_versions v JOIN artifact_metadata m
      ON m.artifact_id=v.artifact_id AND m.version=v.version WHERE v.artifact_id=? ORDER BY v.version DESC LIMIT 100`)
      .all(artifactId);
    return { ...artifact, versions };
  });
  app.get('/api/projects/:id/artifacts/:artifactId/versions/:version', async (request, reply) => {
    const { id:projectId, artifactId, version:rawVersion } = request.params as any;
    if (typeof rawVersion !== 'string' || !/^[1-9]\d{0,8}$/.test(rawVersion))
      return reply.code(400).send({ error: 'invalid artifact version' });
    const row = store.db.prepare('SELECT 1 FROM artifacts WHERE id=? AND project_id=?')
      .get(artifactId,projectId);
    if (!row) return reply.code(404).send({ error: 'unknown artifact' });
    try {
      const artifact=store.artifact({id:artifactId,version:Number(rawVersion)});
      return { id:artifactId,version:Number(rawVersion),title:artifact.title,kind:artifact.kind,
        contentHash:artifact.contentHash,content:artifact.content.slice(0,20000),truncated:artifact.content.length>20000 };
    } catch (error) {
      if (String(error).includes('unknown artifact version'))
        return reply.code(404).send({ error: 'artifact version unavailable' });
      app.log.error({ error:String(error),artifactId,version:rawVersion }, 'artifact content read failed');
      return reply.code(409).send({ error: 'artifact content failed integrity or availability check' });
    }
  });
  app.get('/api/events', async (request, reply) => {
    const q = request.query as any;
    try {
      store.projectPath(q.projectId);
      const limit = queryNumber(q.limit, 500, 5000) || 500;
      if (q.before !== undefined) {
        if (q.after !== undefined) throw new Error('choose before or after');
        return { events: store.eventsBefore(q.projectId, queryNumber(q.before, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),limit) };
      }
      return { events: store.eventsAfter(q.projectId, queryNumber(q.after, 0, Number.MAX_SAFE_INTEGER),limit) };
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.get('/api/human-requests', async (request, reply) => {
    try {
      const runId = stringField(request.query, 'runId', 200);
      store.run(runId);
      return store.db.prepare(`SELECT h.id,h.task_id AS taskId,h.status,h.question,h.options_json AS optionsJson,
        h.recommendation FROM human_requests h JOIN tasks t ON t.id=h.task_id
        WHERE t.run_id=? ORDER BY h.rowid`).all(runId);
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.post('/api/human-requests/:id/answer', { schema: { body: commandSchemas.answerHuman } }, async (request, reply) => {
    try { return { taskId: store.answerUser((request.params as any).id,
      stringField(request.body, 'answer', 4000)) }; }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.post('/api/runs/:id/resume', { preHandler: requireEmptyBody }, async (request, reply) => {
    if (shuttingDown) return reply.code(503).send({ error: 'supervisor shutting down' });
    let run: ReturnType<Store['run']>;
    try { run = store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
    const task = run.tasks[0];
    if (activeRuns.has(run.id)) return reply.code(409).send({ error: 'run already active' });
    if (task.state !== 'AWAITING_USER' || ![1, 2, 3].includes(task.selectedMode ?? 0))
      return reply.code(409).send({ error: 'run has no supported safe resume point' });
    const answer = store.db.prepare('SELECT status FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(task.id) as { status: string } | undefined;
    if (answer?.status !== 'answered') return reply.code(409).send({ error: 'current question must be answered' });
    let backend: CodexModeBackend;
    try { backend = await openImplementation(); }
    catch (error) { return reply.code(500).send({ error: String(error) }); }
    const job = task.selectedMode === 1 ? new Mode1Controller(store, backend).resume(run.id)
      : task.selectedMode === 2 ? new Mode2Controller(store, backend).resume(run.id)
      : new Mode3Controller(store, backend).resume(run.id);
    activeRuns.set(run.id, job);
    activeImplementations.set(run.id,backend);
    void job.catch(error => app.log.error({ error: String(error), runId: run.id }, 'resume failed'))
      .finally(async () => { activeRuns.delete(run.id); activeImplementations.delete(run.id); await backend.close(); });
    return reply.code(202).send({ runId: run.id, active: true });
  });
  app.post('/api/runs/:id/retry', { schema: { body: commandSchemas.retryRun } }, async (request, reply) => {
    if (shuttingDown) return reply.code(503).send({ error: 'supervisor shutting down' });
    let old: ReturnType<Store['run']>, key: string;
    try { old = store.run((request.params as any).id); key = stringField(request.body, 'key', 200); }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
    if (old.tasks[0]?.phase !== 'mode4' || activeRuns.has(old.id))
      return reply.code(409).send({ error: 'Mode 4 retry unavailable for this run' });
    const existing = store.db.prepare('SELECT result_id AS id FROM operations WHERE project_id=? AND request_key=?')
      .get(old.projectId, key) as { id:string } | undefined;
    if (existing) return reply.code(202).send({ runId: existing.id, active: activeRuns.has(existing.id) });
    let backend: CodexModeBackend;
    try { backend = await openImplementation(); }
    catch (error) { return reply.code(500).send({ error: String(error) }); }
    const leaves=new Mode4CodexLeaves(store);
    const job = new Mode4Controller(store, backend, leaves).retryFrom(old.id, key);
    void job.catch(()=>{});
    await Promise.resolve();
    const row = store.db.prepare('SELECT result_id AS id FROM operations WHERE project_id=? AND request_key=?')
      .get(old.projectId, key) as { id:string } | undefined;
    if (!row) {
      try { await job; } catch (error) { await backend.close(); return reply.code(409).send({ error: String(error) }); }
      await backend.close();
      return reply.code(500).send({ error: 'retry did not create a run' });
    }
    activeRuns.set(row.id, job);
    activeImplementations.set(row.id,backend);
    activeMode4Leaves.set(row.id,leaves);
    void job.catch(error => app.log.error({ error: String(error), runId: row.id }, 'Mode 4 retry failed'))
      .finally(async () => { activeRuns.delete(row.id); activeImplementations.delete(row.id);
        activeMode4Leaves.delete(row.id);interruptRequests.delete(row.id);await backend.close(); });
    return reply.code(202).send({ runId: row.id, active: true });
  });
  app.post('/api/runs/:id/cancel', { preHandler: requireEmptyBody }, async (request, reply) => {
    let run: ReturnType<Store['run']>;
    try { run = store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
    const task = run.tasks[0];
    if (activeRuns.has(run.id) || !['CREATED','ROUTING','READY','AWAITING_USER'].includes(task.state))
      return reply.code(409).send({ error: 'run cannot be cancelled at an active or terminal checkpoint' });
    store.transition(task.id, task.state, 'CANCELLED', 'user_cancelled');
    return { runId: run.id, state: 'CANCELLED' };
  });
  app.post('/api/runs/:id/interrupt', { preHandler: requireEmptyBody }, async (request, reply) => {
    let run: ReturnType<Store['run']>;
    try { run=store.run((request.params as any).id); }
    catch { return reply.code(404).send({error:'unknown run'}); }
    const backend=activeDiscussions.get(run.id) ?? activeImplementations.get(run.id);
    if (!backend?.interruptActiveTurns || !activeRuns.has(run.id) ||
      !['ROUTING','READY','RUNNING','VERIFYING'].includes(run.tasks[0]?.state))
      return reply.code(409).send({error:'active turn interruption unavailable for this run'});
    if (!interruptRequests.has(run.id)) {
      interruptRequests.add(run.id);
      store.appendEvent(run.projectId,run.id,run.tasks[0].id,'run.interrupt_requested','human',{});
      void backend.interruptActiveTurns().catch(error =>
        app.log.error({error:String(error),runId:run.id},'turn interruption request failed'));
      const leaves=activeMode4Leaves.get(run.id);
      if(leaves)void leaves.interruptActiveTurns().catch(error=>
        app.log.error({error:String(error),runId:run.id},'child interruption request failed'));
    }
    return reply.code(202).send({runId:run.id,interruptRequested:true});
  });
  app.get('/api/plans',async(request,reply)=>{
    try{const conversationId=stringField(request.query,'conversationId',200);
      const row=store.db.prepare(`SELECT id FROM task_plans WHERE conversation_id=?
        ORDER BY updated_at DESC LIMIT 1`).get(conversationId) as {id:string}|undefined;
      return row?publicPlan(planRow(row.id)!):reply.code(404).send({error:'no proposal'});
    }catch(error){return reply.code(400).send({error:String(error)});}
  });
  app.post('/api/plans',{schema:{body:commandSchemas.createPlan}},async(request,reply)=>{
    let backend:PlanBackend|undefined;
    try{const body=request.body as any,projectId=stringField(body,'projectId',200);
      const task=stringField(body,'request',32000),projectPath=store.projectPath(projectId);
      const conversationId=body.conversationId?stringField(body,'conversationId',200):null;
      if(conversationId&&new ConversationService(store).read(conversationId).projectId!==projectId)
        throw new Error('conversation belongs to another project');
      const sourceAmendmentId=body.sourceAmendmentId?stringField(body,'sourceAmendmentId',100):null;
      const settings=launchOptions(body,projectId),id=randomUUID();
      backend=await openPlanner({...settings.options,toolIds:[]});
      const result=await backend.propose({projectPath,request:task,planId:id,
        artifactCatalog:store.artifactCatalog(projectId),
        similarExperience:new ExperienceService(store).retrieve(projectId,task,'development',3)});
      const proposal=verifiedProposal(result.proposal,id,projectId),now=new Date().toISOString();
      store.db.prepare(`INSERT INTO task_plans VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id,projectId,conversationId,task,sourceAmendmentId,result.threadId,
        JSON.stringify(proposal),JSON.stringify(settings.record),1,null,now,now);
      return reply.code(201).send(publicPlan(planRow(id)!));
    }catch(error){return reply.code(400).send({error:String(error)});}
    finally{await backend?.close();}
  });
  app.post('/api/plans/:id/revise',{schema:{body:commandSchemas.revisePlan}},async(request,reply)=>{
    let backend:PlanBackend|undefined;
    try{const row=planRow((request.params as any).id),body=request.body as any;
      if(!row)return reply.code(404).send({error:'unknown proposal'});
      if(row.runKey)return reply.code(409).send({error:'proposal already confirmed'});
      if(row.revision!==body.revision)return reply.code(409).send({error:'proposal changed; reload it'});
      backend=await openPlanner({...restoreOptions(JSON.parse(row.optionsJson),row.projectId),toolIds:[]});
      const result=await backend.propose({projectPath:store.projectPath(row.projectId),request:row.request,
        planId:row.id,threadId:row.threadId,feedback:body.feedback,
        artifactCatalog:store.artifactCatalog(row.projectId),
        similarExperience:new ExperienceService(store).retrieve(row.projectId,row.request,'development',3)});
      const proposal=verifiedProposal(result.proposal,row.id,row.projectId);
      const update=store.db.prepare(`UPDATE task_plans SET proposal_json=?,thread_id=?,revision=revision+1,
        updated_at=? WHERE id=? AND revision=? AND run_key IS NULL`).run(JSON.stringify(proposal),
        result.threadId,new Date().toISOString(),row.id,row.revision);
      if(!update.changes)return reply.code(409).send({error:'proposal changed; reload it'});
      return publicPlan(planRow(row.id)!);
    }catch(error){return reply.code(400).send({error:String(error)});}
    finally{await backend?.close();}
  });
  app.post('/api/runs', { schema: { body: commandSchemas.startRun } }, async (request, reply) => {
    if (shuttingDown) return reply.code(503).send({ error: 'supervisor shutting down' });
    let input: StartRun;
    try {
      input = { projectId: stringField(request.body, 'projectId', 200),
        request: stringField(request.body, 'request', 32000), key: stringField(request.body, 'key', 200),
        mode: (request.body as any)?.mode, conversationId: (request.body as any)?.conversationId,
        sourceAmendmentId:(request.body as any)?.sourceAmendmentId,
        options:{},optionRecord:{} };
      if (![1, 2, 3, 4, 'mock'].includes(input.mode)) throw new Error('invalid mode');
      store.projectPath(input.projectId);
      const settings=launchOptions(request.body,input.projectId);
      input.options=settings.options;input.optionRecord=settings.record;
      if(input.mode!=='mock'){
        const body=request.body as any;
        if(body.confirmation!=='RUN'||!body.planId||!Number.isSafeInteger(body.planRevision))
          throw new Error('live run requires explicit confirmation of a current proposal');
        const plan=planRow(body.planId);
        if(!plan||plan.projectId!==input.projectId||plan.request!==input.request||
          plan.conversationId!==(input.conversationId??null)||
          plan.sourceAmendmentId!==(input.sourceAmendmentId??null)||
          plan.revision!==body.planRevision||plan.runKey&&plan.runKey!==input.key)
          throw new Error('proposal does not match this task or has changed');
        if(JSON.stringify(input.optionRecord)!==plan.optionsJson)
          throw new Error('run settings changed; make a new proposal');
        if(JSON.parse(plan.proposalJson).selectedMode!==input.mode)
          throw new Error('run mode differs from the context agent proposal');
      }
      if (input.conversationId !== undefined) {
        const conversation = new ConversationService(store).read(stringField(request.body, 'conversationId', 200));
        if (conversation.projectId !== input.projectId) throw new Error('conversation belongs to another project');
      }
      if (input.sourceAmendmentId !== undefined) {
        const amendment=store.db.prepare(`SELECT r.project_id AS projectId,r.state
          FROM scope_amendments a JOIN runs r ON r.id=a.run_id WHERE a.id=?`).get(
            stringField(request.body,'sourceAmendmentId',100)) as {projectId:string;state:string}|undefined;
        if (!amendment || amendment.projectId!==input.projectId) throw new Error('invalid source amendment');
        if (amendment.state==='ACTIVE') throw new Error('source run must finish or be interrupted before follow-up');
      }
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
    const linkOrigin=(runId:string)=>{
      if(!input.sourceAmendmentId)return;
      const existing=store.db.prepare('SELECT amendment_id AS amendmentId FROM run_origins WHERE run_id=?')
        .get(runId) as {amendmentId:string}|undefined;
      if(existing && existing.amendmentId!==input.sourceAmendmentId) throw new Error('run origin conflict');
      if(!existing)store.db.prepare('INSERT INTO run_origins VALUES (?,?,?)')
        .run(runId,input.sourceAmendmentId,new Date().toISOString());
    };
    const operation = `${input.projectId}:${input.key}`;
    const existingRow=()=>store.db.prepare('SELECT result_id AS id FROM operations WHERE project_id=? AND request_key=?')
      .get(input.projectId,input.key) as {id:string}|undefined;
    const validateExisting=(id:string)=>{
      const prior=store.run(id), phase=input.mode==='mock'?'infrastructure_probe':`mode${input.mode}`;
      if(prior.originalRequest!==input.request || prior.tasks[0]?.phase!==phase)
        throw new Error('idempotency key reused with different task or mode');
      const message=store.db.prepare('SELECT conversation_id AS conversationId FROM conversation_messages WHERE id=?')
        .get(`task_${id}`) as {conversationId:string}|undefined;
      if((message?.conversationId??undefined)!==input.conversationId)
        throw new Error('idempotency key reused with different conversation');
      const origin=store.db.prepare('SELECT amendment_id AS amendmentId FROM run_origins WHERE run_id=?')
        .get(id) as {amendmentId:string}|undefined;
      if((origin?.amendmentId??undefined)!==input.sourceAmendmentId)
        throw new Error('idempotency key reused with different scope origin');
      const optionsRow=store.db.prepare('SELECT options_json AS optionsJson FROM run_launch_options WHERE run_id=?')
        .get(id) as {optionsJson:string}|undefined;
      if(optionsRow && optionsRow.optionsJson!==JSON.stringify(input.optionRecord))
        throw new Error('idempotency key reused with different launch options');
    };
    const pending=launching.get(operation);
    if(pending)await pending;
    const prior=existingRow();
    if(prior) {
      try {validateExisting(prior.id);}
      catch(error){return reply.code(409).send({error:String(error)});}
      return reply.code(202).send({runId:prior.id,active:activeRuns.has(prior.id)});
    }
    if(pending)return reply.code(409).send({error:'prior launch did not create a run; retry with a new key'});
    if(input.mode!=='mock'){
      const planId=(request.body as any).planId as string;
      const reserved=store.db.prepare(`UPDATE task_plans SET run_key=? WHERE id=? AND revision=?
        AND (run_key IS NULL OR run_key=?)`).run(input.key,planId,
          (request.body as any).planRevision,input.key);
      if(!reserved.changes)return reply.code(409).send({error:'proposal already confirmed or revised'});
    }
    let releaseLaunch:()=>void=()=>{};
    const launchGate=new Promise<void>(resolve=>{releaseLaunch=resolve;});
    launching.set(operation,launchGate);
    let backend: CodexModeBackend | undefined;
    let approvalRunId:string|null=null;
    try {
      const backendOptions:CodexBackendOptions={...input.options,
        onApproval:async approval=>approvalRunId?approvalHandler(approvalRunId)(approval):'decline'};
      if (input.mode !== 'mock') {
        const planned=planRow((request.body as any).planId)!;
        backend=await openImplementation({...backendOptions,
          preflightDecision:validateDecision(JSON.parse(planned.proposalJson),planned.id,
            ref=>store.validArtifact(input.projectId,ref))});
      }
      const leaves=input.mode===4?new Mode4CodexLeaves(store,backendOptions):undefined;
      const job = input.mode === 'mock' ? new Supervisor(store, mockFactory()).runMock(input.projectId, input.request, input.key)
        : input.mode === 1 ? new Mode1Controller(store, backend!).run(input.projectId, input.request, input.key)
        : input.mode === 2 ? new Mode2Controller(store, backend!).run(input.projectId, input.request, input.key)
        : input.mode === 3 ? new Mode3Controller(store, backend!).run(input.projectId, input.request, input.key)
        : new Mode4Controller(store, backend!, leaves!).run(input.projectId, input.request, input.key);
      const row=existingRow();
      approvalRunId=row?.id??null;
      if (row && input.conversationId)
        new ConversationService(store).append(input.conversationId, `task_${row.id}`, 'user', input.request, row.id);
      if(row)store.db.prepare('INSERT OR REPLACE INTO run_launch_options VALUES (?,?)')
        .run(row.id,JSON.stringify(input.optionRecord));
      if (row) linkOrigin(row.id);
      active.set(operation, job);
      if (row) activeRuns.set(row.id, job);
      if (row && backend) activeImplementations.set(row.id,backend);
      if (row && leaves) activeMode4Leaves.set(row.id,leaves);
      void job.catch(error => {
        app.log.error({ error: String(error), operation }, 'run failed');
      }).finally(async () => { active.delete(operation); if (row) {activeRuns.delete(row.id);
        activeImplementations.delete(row.id);activeMode4Leaves.delete(row.id);
        interruptRequests.delete(row.id);approvals.declineRun(row.id);} await backend?.close(); });
      launching.delete(operation);releaseLaunch();
      return reply.code(202).send({ runId: row?.id ?? null, active: true });
    } catch (error) {
      try { await backend?.close(); }
      finally { launching.delete(operation);releaseLaunch(); }
      return reply.code(500).send({ error: String(error) });
    }
  });
  app.get('/api/events/stream', { websocket: true }, (socket, request) => {
    const q = request.query as any;
    try { store.projectPath(q.projectId); }
    catch { socket.close(1008, 'unknown project'); return; }
    let cursor: number;
    try { cursor = queryNumber(q.after, 0, Number.MAX_SAFE_INTEGER); }
    catch { socket.close(1008, 'invalid cursor'); return; }
    const client = { socket, projectId: q.projectId as string, cursor };
    sockets.add(client);
    socket.on('close', () => sockets.delete(client));
    const backlog = store.eventsAfter(client.projectId, client.cursor, 500);
    for (const event of backlog) { socket.send(JSON.stringify(event)); client.cursor = event.sequence; }
  });
  timer = setInterval(() => {
    for (const client of sockets) {
      if (client.socket.readyState !== 1 || client.socket.bufferedAmount > 1_000_000) continue;
      const events = store.eventsAfter(client.projectId, client.cursor, 200);
      for (const event of events) { client.socket.send(JSON.stringify(event)); client.cursor = event.sequence; }
    }
  }, 150);
  timer.unref();
  janitorTimer = setInterval(tickMaintenance, 60_000);
  janitorTimer.unref();
  tickMaintenance();
  app.addHook('onClose', async () => {
    approvals.close();
    if (timer) clearInterval(timer);
    if (janitorTimer) clearInterval(janitorTimer);
    for (const client of sockets) client.socket.close();
    await maintenance;
  });
  return { app, accessToken, async shutdown() {
    shuttingDown = true;
    await app.close();
    await Promise.allSettled([...activeRuns.values()]);
  } };
}
