import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServer } from '../src/spike.ts';
import { validateToolIds } from '../src/tool-host.ts';

test('correlates concurrent turns and collects their own messages', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    const a = await server.request('thread/start');
    const b = await server.request('thread/start');
    const [first, second] = await Promise.all([
      server.turn(a.thread.id, 'first', process.cwd()),
      server.turn(b.thread.id, 'second', process.cwd())
    ]);
    assert.equal(first.status, 'completed');
    assert.deepEqual(first.messages, ['first']);
    assert.deepEqual(second.messages, ['second']);
  } finally { await server.close(); }
});

test('declines approval requests without accepting the attempted change', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    const a = await server.request('thread/start');
    const turn = await server.turn(a.thread.id, 'approval', process.cwd(), 10000, 'on-request');
    assert.deepEqual(turn.messages, ['decline']);
    assert.ok(server.events.some(event => event.method === 'request:item/fileChange/requestApproval'));
  } finally { await server.close(); }
});

test('passes settings and attachment once per thread while forwarding a user approval', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    server.configure({model:'fixture-model',effort:'high',approvalPolicy:'on-request',
      appId:'connector-fixture',appName:'Fixture app',
      input:[{type:'text',text:'User attached file: notes.txt\nfixture',text_elements:[]}]});
    server.onApproval(async request=>request.method.includes('requestApproval')?'accept':'decline');
    const thread=(await server.request('thread/start')).thread.id;
    const first=JSON.parse((await server.turn(thread,'options first',process.cwd(),10000,'never',
      {allowApp:true})).messages[0]);
    const second=JSON.parse((await server.turn(thread,'options second',process.cwd())).messages[0]);
    assert.equal(first.model,'fixture-model');
    assert.equal(first.effort,'high');
    assert.equal(first.approvalPolicy,'never');
    assert.deepEqual(first.inputTypes,['text','text','mention']);
    assert.deepEqual(second.inputTypes,['text']);
    assert.deepEqual((await server.turn(thread,'approval',process.cwd())).messages,['decline']);
    const writer=(await server.request('thread/start')).thread.id;
    const workspaceWrite={type:'workspaceWrite',writableRoots:[process.cwd()],networkAccess:false};
    assert.deepEqual((await server.turn(writer,'approval',process.cwd(),10000,'never',
      {sandboxPolicy:workspaceWrite})).messages,['accept']);
    const permissions=JSON.parse((await server.turn(writer,'permissions',process.cwd(),10000,'never',
      {sandboxPolicy:workspaceWrite})).messages[0]);
    assert.equal(permissions.scope,'turn');
    assert.deepEqual(permissions.permissions.network,{enabled:true});
  } finally { await server.close(); }
});

test('external tools reach only selected Ask and workspace-write threads', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    server.configure({toolIds:['browser']});
    const reviewer = await server.request('thread/start', {cwd:process.cwd(),sandbox:'read-only'});
    const ask = await server.request('thread/start', {cwd:process.cwd(),sandbox:'read-only',allowHarnessTools:true});
    const worker = await server.request('thread/start', {cwd:process.cwd(),sandbox:'workspace-write'});
    assert.equal(reviewer.thread.config,null);
    assert.equal(ask.thread.config.mcp_servers.harness_browser.args.includes('--isolated'),true);
    assert.equal(worker.thread.config.mcp_servers.harness_browser.args.includes('--headless'),true);
    assert.equal(ask.thread.receivedHarnessFlag,false);
    assert.equal(worker.thread.receivedHarnessFlag,false);
  } finally { await server.close(); }
});

test('resuming Ask keeps its thread while changing model, tools and permissions per turn', async()=>{
  const server=new AppServer(process.execPath,[resolve('tests/fake-server.mjs')]);
  try{
    await server.initialize();
    server.configure({model:'first-model',effort:'low',toolIds:['browser']});
    const started=await server.request('thread/start',{
      cwd:process.cwd(),sandbox:'read-only',allowHarnessTools:true});
    const threadId=started.thread.id;
    assert.equal(started.thread.config.mcp_servers.harness_browser.enabled,true);
    await server.turn(threadId,'first answer',process.cwd(),10000,'never',{allowHarnessTools:true});
    server.configure({model:'second-model',effort:'high',toolIds:[]});
    const resumed=await server.request('thread/resume',{
      threadId,excludeTurns:true,cwd:process.cwd(),allowHarnessTools:true});
    assert.equal(resumed.thread.id,threadId);
    assert.equal(resumed.thread.config.mcp_servers.harness_browser.enabled,false);
    assert.equal(resumed.thread.config.features.apps,false);
    assert.equal(resumed.thread.receivedHarnessFlag,false);
    const turn=JSON.parse((await server.turn(threadId,'options second',process.cwd(),10000,'never',
      {allowHarnessTools:true})).messages[0]);
    assert.equal(turn.model,'second-model');
    assert.equal(turn.effort,'high');
    assert.equal(turn.approvalPolicy,'never');
  }finally{await server.close();}
});

test('connected apps are enabled only on Ask and worker threads', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    server.configure({appId:'fixture-app'});
    const reviewer=await server.request('thread/start',{sandbox:'read-only'});
    const ask=await server.request('thread/start',{sandbox:'read-only',allowHarnessTools:true});
    const worker=await server.request('thread/start',{sandbox:'workspace-write'});
    assert.equal(reviewer.thread.config,null);
    assert.deepEqual(ask.thread.config.features,{apps:true,plugins:true});
    assert.deepEqual(worker.thread.config.features,{apps:true,plugins:true});
  } finally { await server.close(); }
});

test('external tool selection rejects unknown and duplicate IDs', () => {
  assert.deepEqual(validateToolIds([]),[]);
  assert.throws(()=>validateToolIds(['browser','browser']),/invalid external tools/);
  assert.throws(()=>validateToolIds(['unknown']),/invalid external tools/);
});

test('selected MCP calls request approval while unselected roles decline', async () => {
  const server=new AppServer(process.execPath,[resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    server.configure({toolIds:['browser']});
    const requests:string[]=[];
    server.onApproval(async request=>{requests.push(request.method);return 'accept';});
    const ask=(await server.request('thread/start',{
      sandbox:'read-only',allowHarnessTools:true})).thread.id;
    const accepted=JSON.parse((await server.turn(ask,'mcpApproval',process.cwd(),10000,'never',
      {allowHarnessTools:true})).messages[0]);
    assert.equal(accepted.action,'accept');
    assert.equal(accepted.approvalPolicy,'on-request');
    assert.deepEqual(requests,['mcpServer/elicitation/request']);
    const reviewer=(await server.request('thread/start',{sandbox:'read-only'})).thread.id;
    const declined=JSON.parse((await server.turn(reviewer,'mcpApproval',process.cwd())).messages[0]);
    assert.equal(declined.action,'decline');
    assert.equal(requests.length,1);
  } finally {await server.close();}
});
