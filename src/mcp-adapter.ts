import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

export type ApiCall = (method: 'GET'|'POST', path: string, body?: Record<string,unknown>) => Promise<unknown>;

export function loopbackApi(urlText: string, token: string): ApiCall {
  const url = new URL(urlText);
  if(url.protocol!=='http:' || url.hostname!=='127.0.0.1' || !url.port ||
    url.username || url.password || url.pathname!=='/' || url.search || url.hash || !token)
    throw new Error('HARNESS_URL must be an http://127.0.0.1:<port>/ origin and HARNESS_TOKEN must be set');
  const origin=url.origin;
  return async(method,path,body)=>{
    const response=await fetch(new URL(path,url),{
      method,redirect:'error',headers:{authorization:`Bearer ${token}`,...method==='POST'?{origin}: {},
        ...body?{'content-type':'application/json'}:{}},
      ...body?{body:JSON.stringify(body)}:{}
    });
    const value:unknown=await response.json().catch(()=>({error:response.statusText}));
    if(!response.ok)throw new Error(`Harness HTTP ${response.status}: ${
      typeof value==='object'&&value!==null&&'error' in value?String(value.error):response.statusText}`);
    return value;
  };
}

const result=(value:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(value)}],
  structuredContent:typeof value==='object'&&value!==null&&!Array.isArray(value)?value as Record<string,unknown>:undefined});
const failure=(error:unknown)=>({isError:true,content:[{type:'text' as const,text:String(error)}]});
const wrap=(call:()=>Promise<unknown>)=>async()=>{
  try{return result(await call());}catch(error){return failure(error);}
};
const id=z.string().min(1).max(200);

export function createHarnessMcpServer(call:ApiCall) {
  const server=new McpServer({name:'personal-harness',version:'0.1.0'},
    {instructions:'Use these tools only for explicit requests about the local Personal Harness. Plan a live task first. Revise it if the user disagrees. Start it only after the user explicitly confirms that proposal. Never expose harness_start to harness worker roles.'});
  server.registerTool('harness_projects',{title:'List harness projects',description:'List registered local harness projects.',
    inputSchema:{},annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false}},
    wrap(()=>call('GET','/api/projects')));
  server.registerTool('harness_plan',{title:'Propose a harness task',
    description:'Read the selected directory and propose a mode and steps without starting code changes.',
    inputSchema:{projectId:id,request:z.string().min(1).max(32000),conversationId:id.optional()},
    annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false}},
    async({projectId,request,conversationId})=>wrap(()=>call('POST','/api/plans',
      {projectId,request,...conversationId?{conversationId}:{}}))());
  server.registerTool('harness_revise_plan',{title:'Revise a harness proposal',
    description:'Send the user’s feedback to the planning context agent before coding.',
    inputSchema:{planId:id,revision:z.number().int().positive(),feedback:z.string().min(1).max(8000)},
    annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false}},
    async({planId,revision,feedback})=>wrap(()=>call('POST',`/api/plans/${encodeURIComponent(planId)}/revise`,
      {revision,feedback}))());
  server.registerTool('harness_start',{title:'Start a harness run',
    description:'Launch a mock demo or a live task whose proposal the user explicitly confirmed. Live starts require planId, planRevision and confirmation RUN. Do not call from a harness worker role.',
    inputSchema:{projectId:id,request:z.string().min(1).max(32000),key:id,mode:z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(4),z.literal('mock')]),
      conversationId:id.optional(),planId:id.optional(),planRevision:z.number().int().positive().optional(),
      confirmation:z.literal('RUN').optional()},annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false}},
    async({projectId,request,key,mode,conversationId,planId,planRevision,confirmation})=>wrap(()=>call('POST','/api/runs',
      {projectId,request,key,mode,...conversationId?{conversationId}:{},...planId?{planId}:{},
        ...planRevision?{planRevision}:{},...confirmation?{confirmation}:{}}))());
  server.registerTool('harness_status',{title:'Get run status',description:'Read a local run and its task states.',
    inputSchema:{runId:id},annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false}},
    async({runId})=>wrap(()=>call('GET',`/api/runs/${encodeURIComponent(runId)}`))());
  server.registerTool('harness_inspect',{title:'Inspect run evidence',description:'Read graph, agent, test, finding, energy, resource and human-request evidence for a run.',
    inputSchema:{runId:id},annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false}},
    async({runId})=>wrap(()=>call('GET',`/api/runs/${encodeURIComponent(runId)}/inspection`))());
  server.registerTool('harness_respond',{title:'Answer harness question',description:'Submit an answer to a pending human request by its request ID.',
    inputSchema:{requestId:id,answer:z.string().min(1).max(4000)},
    annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false}},
    async({requestId,answer})=>wrap(()=>call('POST',`/api/human-requests/${encodeURIComponent(requestId)}/answer`,{answer}))());
  server.registerTool('harness_resume',{title:'Resume paused run',description:'Resume a supported safe checkpoint after its question was answered.',
    inputSchema:{runId:id},annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false}},
    async({runId})=>wrap(()=>call('POST',`/api/runs/${encodeURIComponent(runId)}/resume`))());
  server.registerTool('harness_cancel',{title:'Cancel inactive run',description:'Cancel a paused or idle run; active and terminal runs are rejected.',
    inputSchema:{runId:id},annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:true}},
    async({runId})=>wrap(()=>call('POST',`/api/runs/${encodeURIComponent(runId)}/cancel`))());
  server.registerTool('harness_interrupt',{title:'Interrupt active run',description:'Request interruption of an active live run; isolated evidence remains.',
    inputSchema:{runId:id},annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:true}},
    async({runId})=>wrap(()=>call('POST',`/api/runs/${encodeURIComponent(runId)}/interrupt`))());
  return server;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const call=loopbackApi(process.env.HARNESS_URL??'',process.env.HARNESS_TOKEN??'');
  const server=createHarnessMcpServer(call);
  await server.connect(new StdioServerTransport());
}
