import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';
import { ConversationService } from '../src/conversations.ts';
import { MemoryService } from '../src/memory.ts';
import { UserInterruptionError } from '../src/spike.ts';
import type { CodexModeBackend } from '../src/codex-mode-backend.ts';
import { isApiRun, isApiConversation, isApiInspection } from '../src/read-validation.ts';
import { defaultMode1Decision } from '../src/mode1.ts';

test('loopback API authenticates, starts a mock run, and pages durable events', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-server-')), repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'fixture\n'); git('add', 'README.md'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') }));
  let discussionTurns = 0;
  const discussionThreadIds: Array<string|null> = [];
  let pauseDiscussion = false;
  let interruptBlocked:(()=>void)|null=null;
  let interruptImplementation:(()=>void)|null=null;
  let implementationOpens=0;
  const { app } = await buildServer(store, 'test-secret', async () => ({
    readQuota: async () => ({ observedAt: new Date().toISOString(), windows: [{ id:'short',
      usedPercent: pauseDiscussion ? 99 : 0, resetsAt: null, durationMins: 60 }], source: 'test' }), close: async () => {},
    communicate: async ({message,threadId,onThread}) => { discussionTurns++;
      discussionThreadIds.push(threadId);
      if (!threadId) onThread('fixture-persistent-thread');
      if(message==='Hold until stopped')return await new Promise<string>((_resolve,reject)=>{
        interruptBlocked=()=>reject(new Error('interrupted by fixture'));
      });
      return 'The fixture is ready.'; },
    interruptActiveTurns:async()=>{interruptBlocked?.();interruptBlocked=null;}
  }), () => ({ run: async (_prompt, emit) => {
    emit('mock.started', {});
    await new Promise(resolve => setTimeout(resolve, 700));
    emit('mock.completed', { status: 'completed' });
    return { status: 'completed', text: 'complete' };
  } }), async()=>{implementationOpens++;return ({
    readQuota:async()=>({observedAt:new Date().toISOString(),source:'fixture',windows:[{id:'short',
      usedPercent:0,resetsAt:null,durationMins:60}]}),
    classify:async()=>await new Promise<never>((_resolve,reject)=>{
      interruptImplementation=()=>reject(new UserInterruptionError());
    }),
    interruptActiveTurns:async()=>{interruptImplementation?.();interruptImplementation=null;},
    close:async()=>{}
  }) as unknown as CodexModeBackend;},async()=>({
    propose:async({planId,request,threadId,feedback}:any)=>{
      const mode4=request.startsWith('Compose');
      const decision=mode4?{...defaultMode1Decision(planId),scores:{1:0.02,2:0.03,3:0.05,4:0.9},
        proposedMode:4,mode4Suitable:true}:defaultMode1Decision(planId);
      return {threadId:threadId??'planning-thread',proposal:{...decision,summary:feedback??'Fixture plan',
        steps:['Inspect the repository'],questions:[]}};
    },close:async()=>{}
  }));
  const headers = { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787',
    authorization: 'Bearer test-secret' };
  try {
    assert.equal((await app.inject({ method: 'GET', url: '/api/projects',
      headers: { host: headers.host } })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/api/projects', headers: {
      ...headers, origin: 'http://evil.example' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/projects', headers: {
      ...headers, host: 'evil.example' } })).statusCode, 403);
    const auth = await app.inject({ method: 'GET', url: '/auth?token=test-secret', headers: { host: headers.host } });
    assert.equal(auth.statusCode, 302);
    assert.match(auth.headers['set-cookie'] as string, /HttpOnly; SameSite=Strict/);
    assert.equal((await app.inject({ method: 'POST', url: '/api/projects', headers,
      payload: { repoPath: 42 } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'POST', url: '/api/projects', headers,
      payload: { repoPath: repo, unexpected: 'field' } })).statusCode, 400);
    const project = await app.inject({ method: 'POST', url: '/api/projects', headers,
      payload: { repoPath: repo } });
    assert.equal(project.statusCode, 200);
    const projectId = project.json().projectId;
    assert.deepEqual((await app.inject({method:'GET',url:`/api/projects/${projectId}/runtime`,headers})).json(),
      {model:'',effort:'',approvalPolicy:'never',appId:'',toolIds:[]});
    const savedRuntime={model:'',effort:'',approvalPolicy:'on-request',appId:'',toolIds:[]};
    assert.deepEqual((await app.inject({method:'PATCH',url:`/api/projects/${projectId}/runtime`,headers,
      payload:savedRuntime})).json(),savedRuntime);
    assert.deepEqual((await app.inject({method:'GET',url:`/api/projects/${projectId}/runtime`,headers})).json(),savedRuntime);
    assert.equal((await app.inject({method:'PATCH',url:`/api/projects/${projectId}/runtime`,headers,
      payload:{...savedRuntime,toolIds:['invalid']}})).statusCode,400);
    await app.inject({method:'PATCH',url:`/api/projects/${projectId}/runtime`,headers,
      payload:{...savedRuntime,approvalPolicy:'never'}});
    writeFileSync(join(root,'outside.txt'),'private');
    symlinkSync(join(root,'outside.txt'),join(repo,'outside-link'));
    const files=(await app.inject({method:'GET',url:`/api/projects/${projectId}/files`,headers})).json();
    assert.equal(files.root,realpathSync(repo));
    assert.ok(files.entries.some((entry:any)=>entry.name==='README.md'));
    assert.ok(!files.entries.some((entry:any)=>entry.name==='outside-link'));
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/files/content?path=README.md`,headers})).body,'fixture\n');
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/files/content?path=outside-link`,headers})).statusCode,400);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/files/content?path=..%2Foutside.txt`,headers})).statusCode,400);
    rmSync(join(repo,'outside-link'));
    const projectFolder=(await app.inject({method:'POST',url:'/api/folders',headers,
      payload:{kind:'projects',name:'Research'}})).json();
    assert.equal((await app.inject({method:'PATCH',url:`/api/projects/${projectId}/organization`,headers,
      payload:{folderId:projectFolder.id,displayName:'Fixture project',instructions:'Use focused checks.'}})).statusCode,200);
    const listedProjects=(await app.inject({method:'GET',url:'/api/projects',headers})).json();
    assert.equal(listedProjects.find((row:any)=>row.id===projectId)?.folderId,projectFolder.id);
    const attachment=(await app.inject({method:'POST',url:'/api/attachments',headers,
      payload:{projectId,name:'notes.md',mime:'text/plain',
        dataBase64:Buffer.from('attached fixture').toString('base64')}})).json();
    assert.equal(attachment.name,'notes.md');
    assert.equal((await app.inject({method:'POST',url:'/api/attachments',headers,
      payload:{projectId,name:'fake.png',mime:'image/png',
        dataBase64:Buffer.from('not an image').toString('base64')}})).statusCode,400);
    const artifact=new MemoryService(store).publish(projectId,{title:'Fixture policy',kind:'reference',
      content:'owner policy <script>alert(1)</script>',summary:'Review the fixture',origin:{kind:'user',source:'owner'}});
    const memory=(await app.inject({method:'GET',url:`/api/projects/${projectId}/memory?query=Fixture`,headers})).json();
    assert.equal(memory.artifacts.length,1);
    assert.equal(memory.artifacts[0].id,artifact.id);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/memory?query=%25`,headers}))
      .json().artifacts.length,0);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/memory?query=_`,headers}))
      .json().artifacts.length,0);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/artifacts/${artifact.id}/versions`,headers}))
      .json().versions[0].version,1);
    const content=(await app.inject({method:'GET',url:`/api/projects/${projectId}/artifacts/${artifact.id}/versions/1`,headers})).json();
    assert.equal(content.content,'owner policy <script>alert(1)</script>');
    assert.equal(content.truncated,false);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/foreign/artifacts/${artifact.id}/versions/1`,headers})).statusCode,404);
    assert.equal((await app.inject({method:'GET',url:`/api/projects/${projectId}/artifacts/${artifact.id}/versions/999`,headers})).statusCode,404);
    await app.ready();
    await assert.rejects(app.injectWS(`/api/events/stream?projectId=${projectId}`, {
      headers: { host: headers.host, origin: 'http://evil.example', authorization: headers.authorization }
    }));
    await assert.rejects(app.injectWS(`/api/events/stream?projectId=${projectId}`, {
      headers: { host: headers.host, origin: headers.origin }
    }));
    const conversation = (await app.inject({method:'POST',url:'/api/conversations',headers,
      payload:{projectId,title:'Fixture discussion'}})).json();
    const chatFolder=(await app.inject({method:'POST',url:'/api/folders',headers,
      payload:{kind:'conversations',projectId,name:'Active'}})).json();
    assert.equal((await app.inject({method:'PATCH',url:`/api/conversations/${conversation.id}/organization`,headers,
      payload:{folderId:chatFolder.id}})).statusCode,200);
    assert.equal((await app.inject({method:'PATCH',url:`/api/conversations/${conversation.id}`,headers,
      payload:{title:'Renamed discussion'}})).statusCode,200);
    assert.equal((await app.inject({method:'GET',url:`/api/conversations?projectId=${projectId}`,headers}))
      .json().find((row:any)=>row.id===conversation.id)?.folderId,chatFolder.id);
    assert.equal((await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'invalid ID',messageId:'../bad'}})).statusCode,400);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Should not launch',key:'invalid-mode',mode:9}})).statusCode,400);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Should not launch',key:'invalid-tool',mode:'mock',toolIds:['unknown']}})).statusCode,400);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Should not launch',key:'duplicate-tool',mode:'mock',toolIds:['browser','browser']}})).statusCode,400);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM runs').get() as {n:number}).n,0);
    const message = await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'Is the fixture ready?',messageId:'message-one'}});
    assert.equal(message.statusCode, 202);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('discussion did not complete')),3000);
      const check=setInterval(()=>{if(store.run(message.json().runId).state==='SATISFIED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    const transcript=(await app.inject({method:'GET',url:`/api/conversations/${conversation.id}`,headers})).json();
    assert.ok(isApiConversation(transcript));
    assert.deepEqual(transcript.messages.map((row:any)=>row.content),['Is the fixture ready?','The fixture is ready.']);
    assert.equal((await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'Is the fixture ready?',messageId:'message-one'}})).json().runId,message.json().runId);
    assert.equal(discussionTurns,1);
    assert.equal(new ConversationService(store).threadId(conversation.id),'fixture-persistent-thread');
    pauseDiscussion=true;
    const paused=(await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'Can you answer after quota resets?',messageId:'message-two'}})).json();
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('discussion did not pause')),3000);
      const check=setInterval(()=>{if(store.run(paused.runId).tasks[0].state==='AWAITING_USER'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal(discussionTurns,1);
    const pausedMessage=(await app.inject({method:'GET',url:`/api/conversations/${conversation.id}`,headers})).json()
      .messages.find((row:any)=>row.id==='message-two');
    assert.equal(pausedMessage.runState,'AWAITING_USER');
    assert.match(pausedMessage.humanQuestion,/Communicative turn paused/);
    assert.equal((await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'Do not skip the paused turn',messageId:'out-of-order'}})).statusCode,409);
    pauseDiscussion=false;
    const resumed=await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages/message-two/resume`,
      headers,payload:{answer:'Retry after reset'}});
    assert.equal(resumed.statusCode,202);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('discussion did not resume')),3000);
      const check=setInterval(()=>{if(store.run(paused.runId).state==='SATISFIED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal(discussionTurns,2);
    assert.deepEqual(discussionThreadIds,[null,'fixture-persistent-thread']);
    const blocking=(await app.inject({method:'POST',url:`/api/conversations/${conversation.id}/messages`,headers,
      payload:{message:'Hold until stopped',messageId:'message-three'}})).json();
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('blocking discussion did not start')),3000);
      const check=setInterval(()=>{if(interruptBlocked){clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${blocking.runId}/interrupt`,headers})).statusCode,202);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('discussion did not interrupt')),3000);
      const check=setInterval(()=>{if(store.run(blocking.runId).state==='INTERRUPTED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal((await app.inject({method:'GET',url:`/api/conversations/${conversation.id}`,headers})).json()
      .messages.filter((row:any)=>row.runId===blocking.runId && row.role==='assistant').length,0);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Interrupt this fixture task',key:'unplanned',mode:1}})).statusCode,400);
    const planned=(await app.inject({method:'POST',url:'/api/plans',headers,
      payload:{projectId,request:'Interrupt this fixture task'}})).json();
    assert.equal(planned.proposal.selectedMode,1);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE original_request=?')
      .get('Interrupt this fixture task') as any).n,0);
    const revised=(await app.inject({method:'POST',url:`/api/plans/${planned.id}/revise`,headers,
      payload:{feedback:'Keep the plan concise',revision:1}})).json();
    assert.equal(revised.revision,2);
    assert.equal(revised.proposal.summary,'Keep the plan concise');
    assert.equal((await app.inject({method:'POST',url:`/api/plans/${planned.id}/revise`,headers,
      payload:{feedback:'Stale feedback',revision:1}})).statusCode,409);
    const livePayload={projectId,request:'Interrupt this fixture task',key:'interrupt-mode1',mode:1,
      planId:planned.id,planRevision:revised.revision,confirmation:'RUN'};
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{...livePayload,planRevision:1}})).statusCode,400);
    const [firstLive,secondLive]=await Promise.all([
      app.inject({method:'POST',url:'/api/runs',headers,payload:livePayload}),
      app.inject({method:'POST',url:'/api/runs',headers,payload:livePayload})]);
    assert.equal(firstLive.statusCode,202);assert.equal(secondLive.statusCode,202);
    const liveTask=firstLive.json();
    assert.equal(secondLive.json().runId,liveTask.runId);
    assert.equal(implementationOpens,1);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{...livePayload,request:'Different task'}})).statusCode,400);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('implementation classifier did not start')),3000);
      const check=setInterval(()=>{if(interruptImplementation){clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${liveTask.runId}/interrupt`,headers,
      payload:{unexpected:true}})).statusCode,400);
    assert.equal(store.run(liveTask.runId).tasks[0].state,'ROUTING');
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${liveTask.runId}/interrupt`,headers})).statusCode,202);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('implementation did not interrupt')),3000);
      const check=setInterval(()=>{if(store.run(liveTask.runId).state==='INTERRUPTED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal(store.run(liveTask.runId).tasks[0].reasonCode,'user_interrupted');
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,payload:livePayload}))
      .json().runId,liveTask.runId);
    const amendmentUrl=`/api/runs/${liveTask.runId}/amendments`;
    const amendment={id:'fixture-scope-one',content:'Add a second verification step.'};
    assert.equal((await app.inject({method:'POST',url:amendmentUrl,headers,
      payload:{...amendment,unexpected:true}})).statusCode,400);
    assert.equal((await app.inject({method:'POST',url:amendmentUrl,headers,payload:amendment})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:amendmentUrl,headers,payload:amendment})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:amendmentUrl,headers,
      payload:{id:amendment.id,content:'Different scope'}})).statusCode,409);
    assert.equal((await app.inject({method:'GET',url:amendmentUrl,headers})).json().length,1);
    assert.equal(store.run(liveTask.runId).originalRequest,'Interrupt this fixture task');
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,payload:{projectId,
      request:'Unknown origin',key:'bad-follow-up',mode:'mock',sourceAmendmentId:'missing'}})).statusCode,400);
    const followUp=(await app.inject({method:'POST',url:'/api/runs',headers,payload:{projectId,
      request:'Follow-up fixture task',key:'follow-up-one',mode:'mock',sourceAmendmentId:amendment.id}})).json();
    assert.equal((await app.inject({method:'GET',url:`/api/runs/${followUp.runId}/inspection`,headers}))
      .json().sourceAmendment.sourceRunId,liveTask.runId);
    assert.match((await app.inject({method:'GET',url:amendmentUrl,headers})).json()[0].followUpRunIds,
      new RegExp(followUp.runId));
    const composedPlan=(await app.inject({method:'POST',url:'/api/plans',headers,
      payload:{projectId,request:'Compose this fixture task'}})).json();
    const composed=(await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Compose this fixture task',key:'interrupt-mode4',mode:4,
        planId:composedPlan.id,planRevision:composedPlan.revision,confirmation:'RUN'}})).json();
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Mode 4 classifier did not start')),3000);
      const check=setInterval(()=>{if(interruptImplementation){clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${composed.runId}/interrupt`,headers})).statusCode,202);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Mode 4 did not interrupt')),3000);
      const check=setInterval(()=>{if(store.run(composed.runId).state==='INTERRUPTED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    const socket = await app.injectWS(`/api/events/stream?projectId=${projectId}`, { headers });
    const received = new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('no streamed event')), 3000);
      socket.on('message', (data: Buffer) => {
        const event = JSON.parse(data.toString());
        if (event.type === 'run.created') { clearTimeout(timeout); resolve(event); }
      });
    });
    const started = await app.inject({ method: 'POST', url: '/api/runs', headers,
      payload: { projectId, request: 'Say hello', key: 'one', mode: 'mock', conversationId: conversation.id } });
    assert.equal(started.statusCode, 202);
    const runId = started.json().runId;
    assert.ok(runId);
    const launchPolicy=(id:string)=>JSON.parse((store.db.prepare(
      'SELECT options_json AS optionsJson FROM run_launch_options WHERE run_id=?').get(id) as any).optionsJson).approvalPolicy;
    assert.equal(launchPolicy(runId),'never');
    await app.inject({method:'PATCH',url:`/api/projects/${projectId}/runtime`,headers,
      payload:{model:'',effort:'',approvalPolicy:'on-request',appId:'',toolIds:[]}});
    const workspaceFiles=(await app.inject({method:'GET',url:`/api/runs/${runId}/files`,headers})).json();
    assert.ok(workspaceFiles.entries.some((entry:any)=>entry.name==='README.md'));
    assert.equal((await app.inject({method:'GET',url:`/api/runs/${runId}/files/content?path=README.md`,headers})).body,'fixture\n');
    const concurrent=await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Second concurrent mock',key:'two',mode:'mock'}});
    assert.equal(concurrent.statusCode,202);
    const concurrentId=concurrent.json().runId;
    assert.equal(launchPolicy(runId),'never');
    assert.equal(launchPolicy(concurrentId),'on-request');
    assert.notEqual(concurrentId,runId);
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${runId}/interrupt`,headers})).statusCode,409);
    assert.equal((await app.inject({method:'POST',url:'/api/runs',headers,
      payload:{projectId,request:'Second concurrent mock',key:'two',mode:'mock'}})).json().runId,concurrentId);
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${runId}/cancel`,headers})).statusCode,409);
    assert.ok((await app.inject({method:'GET',url:`/api/conversations/${conversation.id}`,headers})).json()
      .messages.some((row:any)=>row.runId===runId && row.content==='Say hello'));
    assert.equal((await received).runId, runId);
    socket.terminate();
    assert.notEqual(store.run(runId).state, 'SATISFIED');
    const idle=store.createRun(projectId,'Idle task','idle-task');
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${idle.runId}/cancel`,headers,
      payload:{unexpected:true}})).statusCode,400);
    assert.equal(store.run(idle.runId).tasks[0].state,'CREATED');
    assert.equal((await app.inject({method:'POST',url:`/api/runs/${idle.runId}/cancel`,headers})).json().state,'CANCELLED');
    assert.equal(store.run(idle.runId).state,'CANCELLED');
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('mock run did not complete')), 3000);
      const check = setInterval(() => {
        if (store.run(runId).state === 'SATISFIED') { clearInterval(check); clearTimeout(timeout); resolve(); }
      }, 20);
    });
    const run = await app.inject({ method: 'GET', url: `/api/runs/${runId}`, headers });
    assert.ok(isApiRun(run.json()));
    assert.equal(run.json().state, 'SATISFIED');
    const runs=(await app.inject({method:'GET',url:`/api/runs?projectId=${projectId}`,headers})).json();
    assert.ok(Array.isArray(runs) && runs.every(isApiRun));
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('concurrent mock did not complete')),3000);
      const check=setInterval(()=>{if(store.run(concurrentId).state==='SATISFIED'){
        clearInterval(check);clearTimeout(timeout);resolve();}},20);
    });
    assert.equal((await app.inject({ method: 'POST', url: `/api/runs/${runId}/resume`, headers })).statusCode, 409);
    assert.equal((await app.inject({ method: 'POST', url: `/api/runs/${runId}/resume`, headers,
      payload:{unexpected:true} })).statusCode, 400);
    assert.equal((await app.inject({ method: 'POST', url: `/api/runs/${runId}/retry`, headers,
      payload:{key:'retry-one'} })).statusCode, 409);
    store.db.prepare(`INSERT INTO thread_handoffs
      (id,task_id,role,from_session_id,to_session_id,snapshot_json,status,trigger,created_at,activated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run('fixture-handoff',store.run(runId).tasks[0].id,'worker',
      'old-session','new-session','{}','activated','input_threshold',new Date().toISOString(),new Date().toISOString());
    const inspection = await app.inject({ method: 'GET', url: `/api/runs/${runId}/inspection`, headers });
    assert.ok(isApiInspection(inspection.json()));
    assert.equal(inspection.json().tasks.length, 1);
    assert.equal(inspection.json().invocations[0].status, 'completed');
    assert.equal(inspection.json().handoffs[0].toSessionId,'new-session');
    assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}/artifacts`, headers })).json().length,1);
    assert.equal((await app.inject({ method: 'GET', url: `/api/runs/${runId}/diff`, headers })).statusCode, 404);
    const candidate = store.createRun(projectId, 'Edit fixture', 'candidate');
    const workspace = join(root, 'data', 'candidate-worktree');
    git('worktree', 'add', '--detach', workspace, 'HEAD');
    writeFileSync(join(workspace, 'README.md'), 'changed fixture\n');
    execFileSync('git', ['-C', workspace, 'add', 'README.md']);
    execFileSync('git', ['-C', workspace, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'candidate']);
    const commit = execFileSync('git', ['-C', workspace, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    store.setWorkspace(candidate.taskId, workspace); store.setCandidateCommit(candidate.taskId, commit);
    const diff = await app.inject({ method: 'GET', url: `/api/runs/${candidate.runId}/diff`, headers });
    assert.equal(diff.statusCode, 200);
    assert.match(diff.json().diff, /changed fixture/);
    store.setWorkspace(candidate.taskId, repo);
    assert.equal((await app.inject({ method: 'GET', url: `/api/runs/${candidate.runId}/diff`, headers })).statusCode, 403);
    store.setWorkspace(candidate.taskId, workspace);
    store.transition(candidate.taskId, 'CREATED', 'READY');
    store.transition(candidate.taskId, 'READY', 'RUNNING');
    store.transition(candidate.taskId, 'RUNNING', 'VERIFYING');
    store.transition(candidate.taskId, 'VERIFYING', 'SATISFIED');
    const preview = (await app.inject({ method: 'GET', url: `/api/runs/${candidate.runId}/apply-preview`, headers })).json();
    assert.equal(preview.status, 'ready');
    assert.equal((await app.inject({ method: 'POST', url: `/api/runs/${candidate.runId}/apply`, headers,
      payload: { expectedHead: '0'.repeat(40), expectedCandidate: commit, confirmation: 'APPLY' } })).statusCode, 409);
    writeFileSync(join(repo, 'untracked.txt'), 'owner edit');
    assert.equal((await app.inject({ method: 'GET', url: `/api/runs/${candidate.runId}/apply-preview`, headers })).json().status, 'blocked');
    rmSync(join(repo, 'untracked.txt'));
    const applied = await app.inject({ method: 'POST', url: `/api/runs/${candidate.runId}/apply`, headers,
      payload: { expectedHead: preview.head, expectedCandidate: commit, confirmation: 'APPLY' } });
    assert.equal(applied.json().status, 'applied');
    assert.equal(git('rev-parse', 'HEAD'), commit);
    assert.equal((await app.inject({ method: 'POST', url: `/api/runs/${candidate.runId}/apply`, headers,
      payload: { expectedHead: preview.head, expectedCandidate: commit, confirmation: 'APPLY' } })).json().status, 'already_applied');
    const events = await app.inject({ method: 'GET', url: `/api/events?projectId=${projectId}&limit=2`, headers });
    assert.equal(events.json().events.length, 2);
    const next = await app.inject({ method: 'GET',
      url: `/api/events?projectId=${projectId}&after=${events.json().events[1].sequence}`, headers });
    assert.ok(next.json().events.length > 0);
    assert.ok(next.json().events.every((event: any) => event.sequence > events.json().events[1].sequence));
    const last = store.eventsAfter(projectId, 0, 5000).at(-1)!.sequence;
    const stream = await app.injectWS(`/api/events/stream?projectId=${projectId}&after=${last}`, { headers });
    const delivered = new Promise<number>((resolve, reject) => {
      const seen = new Set<number>();
      const timeout = setTimeout(() => reject(new Error(`stream stalled after ${seen.size} events`)), 10000);
      stream.on('message', (data: Buffer) => {
        seen.add(JSON.parse(data.toString()).sequence);
        if (seen.size === 2000) { clearTimeout(timeout); resolve(seen.size); }
      });
    });
    for (let i=0;i<2000;i++) store.appendEvent(projectId, runId, null, 'fixture.event', 'engine', { index:i });
    assert.equal(await delivered, 2000);
    const recent=(await app.inject({method:'GET',url:`/api/events?projectId=${projectId}&before=${Number.MAX_SAFE_INTEGER}&limit=500`,headers})).json().events;
    assert.equal(recent.length,500);
    assert.equal(recent.at(-1).payload.index,1999);
    const older=(await app.inject({method:'GET',url:`/api/events?projectId=${projectId}&before=${recent[0].sequence}&limit=500`,headers})).json().events;
    assert.equal(older.length,500);
    assert.equal(older.at(-1).sequence,recent[0].sequence-1);
    stream.terminate();
  } finally { await app.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
