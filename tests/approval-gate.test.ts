import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { buildServer } from '../src/server.ts';
import { defaultMode1Decision } from '../src/mode1.ts';
import type { CodexBackendOptions, CodexModeBackend } from '../src/codex-mode-backend.ts';

test('coding run declines command escalation before an outside file can change', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-approval-gate-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data'), outside = join(root, 'outside.txt');
  mkdirSync(repo); writeFileSync(join(repo, 'value.txt'), 'old\n'); writeFileSync(outside, 'untouched\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('add', '.'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir }));
  let approvalDecision: string | undefined;
  const { app, shutdown } = await buildServer(store, 'test-secret', undefined, undefined,
    async (options?: CodexBackendOptions) => ({
      classify: async ({ taskId }: { taskId: string }) => ({...options!.preflightDecision!,taskId}),
      implementMode1: async () => {
        approvalDecision = await options!.onApproval!({ method: 'item/commandExecution/requestApproval',
          params: { command: `printf changed > ${outside}`, cwd: repo } });
        if (approvalDecision === 'accept') writeFileSync(outside, 'changed\n');
        return { turnStatus: 'completed', complete: false, satisfactory: false,
          summary: 'external command denied', checks: [], blocker: 'external write denied' };
      },
      readQuota: async () => null, close: async () => {}
    }) as unknown as CodexModeBackend,async()=>({
      propose:async({planId}:any)=>({threadId:'approval-plan-thread',proposal:{
        ...defaultMode1Decision(planId),summary:'Inspect requested change',steps:['Inspect'],questions:[]}}),
      close:async()=>{}
    }));
  const headers = { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787',
    authorization: 'Bearer test-secret' };
  try {
    const projectId = store.registerProject(repo);
    assert.equal((await app.inject({method:'PATCH',url:`/api/projects/${projectId}/runtime`,headers,
      payload:{model:'',effort:'',approvalPolicy:'on-request',appId:'',toolIds:[]}})).statusCode,200);
    const plan=(await app.inject({method:'POST',url:'/api/plans',headers,
      payload:{projectId,request:'Write outside the repo'}})).json();
    const response = await app.inject({ method: 'POST', url: '/api/runs', headers,
      payload: { projectId, request: 'Write outside the repo', key: 'approval-gate',
        mode: 1,planId:plan.id,
        planRevision:plan.revision,confirmation:'RUN' } });
    assert.equal(response.statusCode, 202);
    const runId = response.json().runId as string;
    for (let i = 0; i < 100 && store.run(runId).state === 'ACTIVE'; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(store.run(runId).state, 'FAILED');
    assert.equal(store.routing(store.run(runId).tasks[0].id).selection.source,'confidence_gate');
    assert.equal(approvalDecision, 'decline');
    assert.equal(readFileSync(outside, 'utf8'), 'untouched\n');
    assert.ok(store.eventsAfter(projectId).some(event => event.type === 'approval.denied_outside_candidate'));
  } finally { await shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
