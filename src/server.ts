import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import staticFiles from '@fastify/static';
import { Store } from './store.ts';
import { MockBackend } from './mock-backend.ts';
import { Supervisor } from './supervisor.ts';
import { CodexModeBackend } from './codex-mode-backend.ts';
import { Mode1Controller } from './mode1-controller.ts';
import { Mode2Controller } from './mode2-controller.ts';
import { Mode3Controller } from './mode3-controller.ts';
import { Mode4Controller } from './mode4.ts';
import { Mode4CodexLeaves } from './mode4-codex-leaves.ts';

type StartRun = { projectId: string; request: string; key: string; mode: 1 | 2 | 3 | 4 | 'mock' };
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

export async function buildServer(store: Store, accessToken = randomBytes(32).toString('hex')) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  await app.register(websocket);
  const dist = join(dirname(fileURLToPath(import.meta.url)), '../web/dist');
  if (existsSync(join(dist, 'index.html')))
    await app.register(staticFiles, { root: join(dist, 'assets'), prefix: '/assets/' });
  const active = new Map<string, Promise<unknown>>();
  const sockets = new Set<{ socket: WebSocket; projectId: string; cursor: number }>();
  let timer: NodeJS.Timeout | undefined;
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
  app.get('/api/projects', async () => store.db.prepare('SELECT id,repo_path AS repoPath,created_at AS createdAt FROM projects ORDER BY created_at DESC').all());
  app.post('/api/projects', async (request, reply) => {
    try { return { projectId: store.registerProject(stringField(request.body, 'repoPath', 4096)) }; }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.get('/api/runs', async (request, reply) => {
    const projectId = (request.query as any)?.projectId;
    try {
      store.projectPath(projectId);
      const ids = store.db.prepare('SELECT id FROM runs WHERE project_id=? ORDER BY created_at DESC LIMIT 100')
        .all(projectId) as Array<{ id: string }>;
      return ids.map(row => store.run(row.id));
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.get('/api/runs/:id', async (request, reply) => {
    try { return store.run((request.params as any).id); }
    catch { return reply.code(404).send({ error: 'unknown run' }); }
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
      graph: store.db.prepare(`SELECT node_key AS nodeKey,request,scope,kind,required,dependencies_json AS dependenciesJson,
        state,selected_mode AS selectedMode,child_run_id AS childRunId,candidate_commit AS candidateCommit
        FROM mode4_nodes WHERE parent_run_id=? ORDER BY rowid`).all(runId),
      invocations: taskRows(`SELECT id,task_id AS taskId,role,backend,session_id AS sessionId,status,
        started_at AS startedAt,completed_at AS completedAt FROM invocations WHERE task_id=? ORDER BY started_at DESC LIMIT 100`),
      checkpoints: taskRows(`SELECT id,task_id AS taskId,phase,candidate_commit AS candidateCommit,
        created_at AS createdAt FROM checkpoints WHERE task_id=? ORDER BY created_at DESC LIMIT 100`),
      findings: taskRows(`SELECT id,task_id AS taskId,status,evidence_json AS evidenceJson
        FROM review_findings WHERE task_id=? LIMIT 100`),
      tests: taskRows(`SELECT id,task_id AS taskId,candidate_commit AS candidateCommit,outcome,
        evidence_json AS evidenceJson FROM test_evidence WHERE task_id=? ORDER BY rowid DESC LIMIT 100`),
      energy: taskRows(`SELECT id,task_id AS taskId,delta,policy_version AS policyVersion,
        evidence_json AS evidenceJson FROM energy_events WHERE task_id=? ORDER BY rowid LIMIT 200`),
      resources: store.db.prepare('SELECT at,sample_json AS sampleJson FROM resource_samples WHERE run_id=? ORDER BY rowid DESC LIMIT 100')
        .all(runId),
      humanRequests: taskRows(`SELECT id,task_id AS taskId,status,question,answer FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 100`)
    };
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
  app.get('/api/events', async (request, reply) => {
    const q = request.query as any;
    try {
      store.projectPath(q.projectId);
      return { events: store.eventsAfter(q.projectId, queryNumber(q.after, 0, Number.MAX_SAFE_INTEGER),
        queryNumber(q.limit, 500, 5000) || 500) };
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
  app.post('/api/human-requests/:id/answer', async (request, reply) => {
    try { return { taskId: store.answerUser((request.params as any).id,
      stringField(request.body, 'answer', 4000)) }; }
    catch (error) { return reply.code(400).send({ error: String(error) }); }
  });
  app.post('/api/runs', async (request, reply) => {
    let input: StartRun;
    try {
      input = { projectId: stringField(request.body, 'projectId', 200),
        request: stringField(request.body, 'request', 32000), key: stringField(request.body, 'key', 200),
        mode: (request.body as any)?.mode };
      if (![1, 2, 3, 4, 'mock'].includes(input.mode)) throw new Error('invalid mode');
      store.projectPath(input.projectId);
    } catch (error) { return reply.code(400).send({ error: String(error) }); }
    const operation = `${input.projectId}:${input.key}`;
    if (active.has(operation)) {
      const row = store.db.prepare('SELECT result_id AS id FROM operations WHERE project_id=? AND request_key=?')
        .get(input.projectId, input.key) as { id: string } | undefined;
      return reply.code(202).send({ runId: row?.id ?? null, active: true });
    }
    let backend: CodexModeBackend | undefined;
    try {
      if (input.mode !== 'mock') backend = await CodexModeBackend.open();
      const job = input.mode === 'mock' ? new Supervisor(store, new MockBackend()).runMock(input.projectId, input.request, input.key)
        : input.mode === 1 ? new Mode1Controller(store, backend!).run(input.projectId, input.request, input.key, 1)
        : input.mode === 2 ? new Mode2Controller(store, backend!).run(input.projectId, input.request, input.key, 2)
        : input.mode === 3 ? new Mode3Controller(store, backend!).run(input.projectId, input.request, input.key, 3)
        : new Mode4Controller(store, backend!, new Mode4CodexLeaves(store)).run(input.projectId, input.request, input.key, 4);
      active.set(operation, job);
      void job.catch(error => {
        app.log.error({ error: String(error), operation }, 'run failed');
      }).finally(async () => { active.delete(operation); await backend?.close(); });
      const row = store.db.prepare('SELECT result_id AS id FROM operations WHERE project_id=? AND request_key=?')
        .get(input.projectId, input.key) as { id: string } | undefined;
      return reply.code(202).send({ runId: row?.id ?? null, active: true });
    } catch (error) {
      await backend?.close();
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
  app.addHook('onClose', async () => { if (timer) clearInterval(timer); for (const client of sockets) client.socket.close(); });
  return { app, accessToken };
}
