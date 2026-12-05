import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHarnessMcpServer, loopbackApi, type ApiCall } from '../src/mcp-adapter.ts';

test('optional MCP tools delegate to one existing service and return durable run IDs',async()=>{
  const calls:Array<{method:string;path:string;body?:Record<string,unknown>}>=[];
  const call:ApiCall=async(method,path,body)=>{
    calls.push({method,path,body});
    if(path==='/api/projects')return [{id:'fixture-project'}];
    if(path==='/api/runs'&&method==='POST')return {runId:'fixture-run',active:true};
    if(path==='/api/runs/fixture-run')return {id:'fixture-run',state:'ACTIVE'};
    if(path==='/api/runs/fixture-run/inspection')return {tasks:[],graph:[],findings:[]};
    if(path==='/api/human-requests/question-one/answer')return {taskId:'fixture-task'};
    throw new Error('fixture command rejected');
  };
  const server=createHarnessMcpServer(call),client=new Client({name:'fixture-client',version:'1.0.0'});
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
  try{
    await Promise.all([server.connect(serverTransport),client.connect(clientTransport)]);
    const tools=await client.listTools();
    assert.ok(tools.tools.some(tool=>tool.name==='harness_start'));
    assert.ok(tools.tools.some(tool=>tool.name==='harness_respond'));
    const projects=await client.callTool({name:'harness_projects',arguments:{}});
    assert.deepEqual(projects.content,[{type:'text',text:'[{"id":"fixture-project"}]'}]);
    const started=await client.callTool({name:'harness_start',arguments:{projectId:'fixture-project',
      request:'Fixture task',key:'one',mode:'mock'}});
    assert.deepEqual(started.structuredContent,{runId:'fixture-run',active:true});
    assert.deepEqual(calls.at(-1),{method:'POST',path:'/api/runs',body:{projectId:'fixture-project',
      request:'Fixture task',key:'one',mode:'mock'}});
    const invalid=await client.callTool({name:'harness_start',arguments:{projectId:'fixture-project',
      request:'Fixture task',key:'two',mode:9}});
    assert.equal(invalid.isError,true);
    assert.equal(calls.filter(row=>row.path==='/api/runs').length,1);
    assert.deepEqual((await client.callTool({name:'harness_status',arguments:{runId:'fixture-run'}}))
      .structuredContent,{id:'fixture-run',state:'ACTIVE'});
    assert.deepEqual((await client.callTool({name:'harness_inspect',arguments:{runId:'fixture-run'}}))
      .structuredContent,{tasks:[],graph:[],findings:[]});
    assert.deepEqual((await client.callTool({name:'harness_respond',arguments:{requestId:'question-one',
      answer:'Continue'}})).structuredContent,{taskId:'fixture-task'});
    assert.equal((await client.callTool({name:'harness_cancel',arguments:{runId:'fixture-run'}})).isError,true);
    assert.equal(calls.at(-1)?.path,'/api/runs/fixture-run/cancel');
  }finally{await client.close();await server.close();}
  assert.throws(()=>loopbackApi('http://example.com:8787/','token'),/HARNESS_URL/);
  assert.throws(()=>loopbackApi('http://127.0.0.1:8787/api','token'),/HARNESS_URL/);
});
