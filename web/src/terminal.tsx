import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent } from 'dockview-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { create } from 'zustand';
import logo from '../../assets/personal-harness-mark.png';
import type { ApiRun as Run, ApiConversation as Conversation, ApiConversationSummary as ConversationSummary, ApiEvent as Event,
  ApiInspection as Inspection } from '../../src/shared-api.ts';
import { isApiEvent } from '../../src/shared-api.ts';
import { isApiRun, isApiConversation, isApiConversationSummary, isApiInspection } from '../../src/read-validation.ts';
import { parseFilePointers, type FilePointer } from '../../src/file-pointers.ts';
const GraphCanvas=lazy(()=>import('./GraphCanvas.tsx'));
const UiDiagnostics=lazy(()=>import('./UiDiagnostics.tsx'));

type Project = { id: string; repoPath: string; createdAt: string;folderId:string|null;rootCount:number;
  displayName:string|null;instructions:string|null };
type Folder={id:string;name:string;parentId:string|null;kind:'projects'|'conversations';projectId:string|null};
type Attachment={id:string;name:string;mime:string;size:number};
type Capabilities={models:Array<{model:string;displayName?:string;isDefault?:boolean;
  supportedReasoningEfforts?:Array<{reasoningEffort:string}>}>;
  apps:Array<{id:string;name:string;callable:boolean}>;rateLimits:any;usage:any;
  localTools:Array<{id:'browser'|'studio'|'mac';name:string;installed:boolean;detail:string}>;
  errors:Record<string,string>};
type Approval={id:string;runId:string;method:string;params:Record<string,unknown>;createdAt:string};
type Artifact = {id:string;title:string;kind:string;version:number;status:string;summary:string;originKind:string;visibility:string;usageCount:number};
type Diff = {taskId:string;commit:string;diff:string;truncated:boolean};
type ApplyPreview = {status:'ready'|'blocked'|'unavailable'|'applied';reason?:string;head?:string;candidate?:string;files?:string};
type ScopeAmendment = {id:string;runId:string;content:string;createdAt:string;status:'proposed';followUpRunIds:string|null};
type TaskPlan={id:string;projectId:string;conversationId:string|null;request:string;revision:number;
  confirmed:boolean;proposal:{selectedMode:1|2|3|4;summary:string;rationale:string;steps:string[];
    questions:string[];uncertainties:string[];acceptanceCriteria:Array<{description:string;required:boolean}>}};
type RuntimeDefaults={model:string;effort:string;approvalPolicy:'never'|'on-request';appId:string;
  toolIds:Array<'browser'|'studio'|'mac'>};
type FileTarget=FilePointer & {id:number;projectId:string;runId:string|null};
type View = { projectId: string | null; runId: string | null; conversationId:string|null;
  selectedInvocationId:string|null;
  fileTarget:FileTarget|null;
  draft:string; draftSourceAmendmentId:string|null; executionMode:string; composerBusy:boolean;
  model:string;effort:string;approvalPolicy:'never'|'on-request';appId:string;runtimeReady:boolean;
  toolIds:Array<'browser'|'studio'|'mac'>;
  toolChecks:Record<string,{status:string;toolCount:number;
    permissions?:{accessibility:boolean|null;screenRecording:boolean|null}}>;
  attachments:Attachment[];capabilities:Capabilities|null;approvals:Approval[];
  projectFolders:Folder[];conversationFolders:Folder[];
  conversations:ConversationSummary[]; conversation:Conversation|null; projects: Project[]; runs: Run[]; run: Run | null;
  inspection: Inspection | null; artifacts: Artifact[]; diff: Diff | null; applyPreview: ApplyPreview | null;
  events: Event[]; connected: boolean; error: string | null; set: (patch: Partial<View>) => void;
  addEvents: (events: Event[]) => void };
const useView = create<View>((set) => ({ projectId: localStorage.getItem('harness-project'),
  runId: localStorage.getItem('harness-run'), conversationId:localStorage.getItem('harness-conversation'),
  selectedInvocationId:null,
  fileTarget:null,
  draft:'',draftSourceAmendmentId:null,executionMode:'mock',composerBusy:false,
  model:'',effort:'',approvalPolicy:'never',appId:'',runtimeReady:false,toolIds:[],toolChecks:{},attachments:[],capabilities:null,approvals:[],
  projectFolders:[],conversationFolders:[],
  conversations:[],conversation:null,projects: [], runs: [], run: null, inspection: null, artifacts: [], diff: null,
  applyPreview: null,
  events: [], connected: false, error: null, set: patch => {
    if ('projectId' in patch) patch.projectId ? localStorage.setItem('harness-project', patch.projectId) : localStorage.removeItem('harness-project');
    if ('runId' in patch) patch.runId ? localStorage.setItem('harness-run', patch.runId) : localStorage.removeItem('harness-run');
    if ('conversationId' in patch) patch.conversationId ? localStorage.setItem('harness-conversation',patch.conversationId):localStorage.removeItem('harness-conversation');
    set(patch);
  },
  addEvents: incoming => set(state => {
    const seen = new Set(state.events.map(event => event.id));
    const merged = state.events.concat(incoming.filter(event => !seen.has(event.id))).sort((a,b) => a.sequence-b.sequence);
    return { events: merged.slice(-1000) };
  }) }));
const request = async <T,>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(path, { credentials: 'same-origin', ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers } });
  if (!response.ok) throw new Error(`${response.status}: ${(await response.json().catch(() => ({}))).error ?? response.statusText}`);
  return response.json();
};
const short = (id: string | null | undefined) => id ? id.slice(0, 8) : '—';
const percentLeft=(used:unknown)=>typeof used==='number'&&Number.isFinite(used)?
  Math.max(0,Math.min(100,100-used)):null;
const resetLabel=(value:unknown)=>{
  if(value===null||value===undefined||value==='')return 'Reset unknown';
  const millis=typeof value==='number'?value<1e12?value*1000:value:
    typeof value==='string'&&/^\d+$/.test(value)?Number(value)*(Number(value)<1e12?1000:1):Date.parse(String(value));
  return Number.isFinite(millis)?`Resets ${new Date(millis).toLocaleString()}`:'Reset unknown';
};
function QuotaGauge({label,usedPercent,detail}:{label:string;usedPercent:unknown;detail?:string}){
  const left=percentLeft(usedPercent);
  return <div className="quota-gauge-row"><div className="quota-ring" role="img"
    aria-label={`${label}: ${left===null?'unknown':`${left.toFixed(0)}% left`}`}
    style={{background:left===null?'#252525':`conic-gradient(#76d76c ${left}%, #343434 ${left}% 100%)`}}>
    <div>{left===null?'—':`${left.toFixed(0)}%`}</div></div>
    <div><strong>{label}</strong><small>{left===null?'Quota unknown':`${left.toFixed(1)}% left`}</small>
      {detail&&<small>{detail}</small>}</div></div>;
}
const latestConversationRunId = (conversation:Conversation|null) =>
  conversation?.messages.slice().reverse().find(message=>message.runId)?.runId??null;
const time = (date: string) => new Date(date).toLocaleTimeString();
const modeName = (mode:number|null) => ({1:'DIRECT',2:'REVIEW',3:'ADVERSARIAL',4:'COMPOSITION'}[mode??0]??'MOCK');
const modeTone = (mode:number|null) => ({1:'tone-yellow',2:'tone-blue',3:'tone-orange',4:'tone-cyan'}[mode??0]??'tone-green');
const eventTone = (type:string) => {
  const category=type.split('.')[0];
  if(category==='run' && /error|interrupt/.test(type))return 'tone-danger';
  if(['run','task','routing','loop'].includes(category))return 'tone-yellow';
  if(['review','thread','mode2'].includes(category))return 'tone-blue';
  if(['adversarial','energy','mode3','human','context'].includes(category))return 'tone-orange';
  if(['resource','backend','mode4'].includes(category))return 'tone-cyan';
  if(['artifact','candidate','memory','mock','fixture'].includes(category))return 'tone-green';
  return 'tone-muted';
};
const sourceLabel=(source:string)=>source==='engine'?'supervisor':source;
function FilePointerText({content}:{content:string}){
  const projectId=useView(v=>v.projectId),runId=useView(v=>v.runId),set=useView(v=>v.set);
  return <>{parseFilePointers(content).map((part,index)=>part.pointer?
    <button key={index} type="button" className="file-pointer" title={`Open in Files · ${part.pointer.source}`}
      onClick={()=>{if(!projectId||part.pointer!.source==='candidate'&&!runId)return;
        set({fileTarget:{...part.pointer!,id:Date.now()+Math.random(),projectId,runId}});}}
      disabled={!projectId||part.pointer.source==='candidate'&&!runId}>▣ {part.pointer.label}</button>:
    <span key={index}>{part.text}</span>)}</>;
}
const loadProjects = async () => {const projects=await request<Project[]>('/api/projects');
  const state=useView.getState();
  if(!state.projectId || !projects.some(project=>project.id===state.projectId))
    state.set({projects,projectId:projects.length===1?projects[0].id:null,
      runId:null,conversationId:null,error:null});
  else state.set({projects});};
const loadFolders=async(projectId:string|null)=>{
  const projectFolders=await request<Folder[]>('/api/folders?kind=projects');
  if(projectId){const conversationFolders=await request<Folder[]>(
    `/api/folders?kind=conversations&projectId=${encodeURIComponent(projectId)}`);
    if(useView.getState().projectId===projectId)useView.getState().set({projectFolders,conversationFolders});
  }else useView.getState().set({projectFolders,conversationFolders:[]});
};
const loadCapabilities=async()=>{
  const capabilities=await request<Capabilities>('/api/codex/capabilities');
  useView.getState().set({capabilities});
};
const loadApprovals=async()=>{
  const approvals=await request<Approval[]>('/api/approvals');
  useView.getState().set({approvals});
};
const decideApproval=async(id:string,decision:'accept'|'decline')=>{
  try{await request(`/api/approvals/${encodeURIComponent(id)}`,{
    method:'POST',body:JSON.stringify({decision})});await loadApprovals();}
  catch(error){useView.getState().set({error:String(error)});}
};
let runtimeWrite=Promise.resolve();
const loadRuntimeDefaults=async(projectId:string)=>{
  const settings=await request<RuntimeDefaults>(`/api/projects/${encodeURIComponent(projectId)}/runtime`);
  if(useView.getState().projectId===projectId)useView.getState().set({...settings,runtimeReady:true});
};
const setRuntimeDefaults=(patch:Partial<RuntimeDefaults>)=>{
  const state=useView.getState(),projectId=state.projectId;
  if(!projectId||!state.runtimeReady)return;
  const settings:RuntimeDefaults={model:patch.model??state.model,effort:patch.effort??state.effort,
    approvalPolicy:patch.approvalPolicy??state.approvalPolicy,appId:patch.appId??state.appId,
    toolIds:patch.toolIds??state.toolIds};
  state.set(settings);
  runtimeWrite=runtimeWrite.catch(()=>{}).then(async()=>{
    await request(`/api/projects/${encodeURIComponent(projectId)}/runtime`,{
      method:'PATCH',body:JSON.stringify(settings)});
  }).catch(error=>useView.getState().set({error:String(error)}));
};
const loadRuns = async (projectId: string) => {const raw=await request<unknown>(`/api/runs?projectId=${encodeURIComponent(projectId)}`);
  if(!Array.isArray(raw) || !raw.every(isApiRun) || raw.some(run=>run.projectId!==projectId))
    throw new Error('invalid project run list');
  const runs:Run[]=raw;
  if(useView.getState().projectId===projectId){const state=useView.getState();
    state.set({runs,...(!state.runId && !state.conversationId && runs.length?{runId:runs[0].id}:{})});}};
const loadConversations = async (projectId:string) => {const raw=await request<unknown>(
  `/api/conversations?projectId=${encodeURIComponent(projectId)}`);
  if(!Array.isArray(raw) || !raw.every(isApiConversationSummary) ||
    raw.some(row=>row.projectId!==projectId))throw new Error('invalid project conversation list');
  const conversations:ConversationSummary[]=raw;
  if(useView.getState().projectId===projectId)useView.getState().set({conversations});};
const loadConversation = async (id:string, selectRun=false) => {let conversation:Conversation;
  try{const raw=await request<unknown>(`/api/conversations/${encodeURIComponent(id)}`);
    if(!isApiConversation(raw))throw new Error('invalid conversation response');conversation=raw;}
  catch(error){if(String(error).includes('404') && useView.getState().conversationId===id){
    useView.getState().set({conversationId:null,conversation:null});return;}throw error;}
  const state=useView.getState();if(state.conversationId===id){
    if(conversation.projectId!==state.projectId)state.set({conversationId:null,conversation:null});
    else state.set({conversation,...(selectRun?{
      runId:latestConversationRunId(conversation)
    }: {})});}};
const loadRun = async (runId: string) => {let run:Run;
  try{const raw=await request<unknown>(`/api/runs/${encodeURIComponent(runId)}`);
    if(!isApiRun(raw))throw new Error('invalid run response');run=raw;}
  catch(error){if(String(error).includes('404') && useView.getState().runId===runId){
    useView.getState().set({runId:null,run:null});return;}throw error;}
  const state=useView.getState();if(state.runId===runId){
    if(run.projectId!==state.projectId)state.set({runId:null,run:null});
    else state.set({run});}};
const loadInspection = async (runId: string) => {const raw=await request<unknown>(`/api/runs/${encodeURIComponent(runId)}/inspection`);
  if(!isApiInspection(raw))throw new Error('invalid run inspection response');
  const inspection:Inspection=raw;
  if(useView.getState().runId===runId)useView.getState().set({inspection});};
const loadArtifacts = async (projectId: string) => {const artifacts=await request<Artifact[]>(`/api/projects/${encodeURIComponent(projectId)}/artifacts`);
  if(useView.getState().projectId===projectId)useView.getState().set({artifacts});};
const loadDiff = async (runId: string) => { const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/diff`);
  const diff=response.ok ? await response.json() as Diff : null;
  if(useView.getState().runId===runId)useView.getState().set({diff}); };
const loadApplyPreview = async (runId:string) => {const applyPreview=await request<ApplyPreview>(
  `/api/runs/${encodeURIComponent(runId)}/apply-preview`);
  if(useView.getState().runId===runId)useView.getState().set({applyPreview});};

function useConnection() {
  const projectId = useView(v => v.projectId), runId = useView(v => v.runId), conversationId=useView(v=>v.conversationId);
  useEffect(() => { void loadProjects().catch(error => useView.getState().set({ error: String(error) }));
    void loadCapabilities().catch(()=>{});
    void loadApprovals().catch(()=>{});
    const timer=window.setInterval(()=>void loadApprovals().catch(()=>{}),1500);
    return()=>window.clearInterval(timer);
  }, []);
  useEffect(()=>{void loadFolders(projectId).catch(error=>useView.getState().set({error:String(error)}));
    useView.getState().set({attachments:[],runtimeReady:false,model:'',effort:'',appId:'',
      approvalPolicy:'never',toolIds:[]});
    if(projectId)void loadRuntimeDefaults(projectId).catch(error=>useView.getState().set({error:String(error)}));
  },[projectId]);
  useEffect(() => {
    if (!projectId) return;
    let closed = false, socket: WebSocket | undefined, refresh: number | undefined;
    useView.getState().set({ events: [], runs:[], conversations:[], artifacts:[], connected: false });
    const start = async () => {
      await loadRuns(projectId);
      await loadConversations(projectId);
      await loadArtifacts(projectId);
      const page = await request<{ events: unknown[] }>(`/api/events?projectId=${encodeURIComponent(projectId)}&before=${Number.MAX_SAFE_INTEGER}&limit=500`);
      if (closed) return;
      if(!Array.isArray(page.events) || !page.events.every(isApiEvent) ||
        page.events.some(event=>event.projectId!==projectId))throw new Error('invalid project event page');
      useView.getState().addEvents(page.events);
      const after = page.events.at(-1)?.sequence ?? 0;
      if (closed) return;
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${scheme}//${location.host}/api/events/stream?projectId=${encodeURIComponent(projectId)}&after=${after}`);
      socket.onopen = () => {if(!closed && useView.getState().projectId===projectId)
        useView.getState().set({ connected: true });};
      socket.onmessage = message => {
        if(closed || useView.getState().projectId!==projectId)return;
        let event:unknown;try{event=JSON.parse(message.data);}catch{useView.getState().set({error:'Invalid event stream message'});return;}
        if(!isApiEvent(event) || event.projectId!==projectId){useView.getState().set({error:'Invalid project event'});return;}
        useView.getState().addEvents([event]);
        if (refresh) clearTimeout(refresh);
        refresh = window.setTimeout(() => {
          if(closed || useView.getState().projectId!==projectId)return;
          void loadRuns(projectId);
          const selected = useView.getState().runId;
          if (selected) { void loadRun(selected); void loadInspection(selected); void loadDiff(selected); void loadApplyPreview(selected); }
          const chat=useView.getState().conversationId;
          if(chat) void loadConversation(chat);
          void loadConversations(projectId);
          void loadArtifacts(projectId);
        }, 250);
      };
      socket.onclose = () => { if(!closed && useView.getState().projectId===projectId){
        useView.getState().set({ connected: false });
        window.setTimeout(() => { if (!closed) void start(); }, 1000); } };
    };
    void start().catch(error => {if(!closed && useView.getState().projectId===projectId)
      useView.getState().set({ error: String(error) });});
    return () => { closed = true; socket?.close(); if (refresh) clearTimeout(refresh); };
  }, [projectId]);
  useEffect(() => { useView.getState().set({selectedInvocationId:null,run:null,inspection:null,
    diff:null,applyPreview:null}); if (runId) {
    void Promise.all([loadRun(runId),loadInspection(runId),loadDiff(runId),loadApplyPreview(runId)])
      .catch(error => {if(useView.getState().runId===runId)useView.getState().set({ error: String(error) });});
  } }, [runId]);
  useEffect(()=>{if(conversationId) void loadConversation(conversationId,true).catch(error=>{
    if(useView.getState().conversationId===conversationId)useView.getState().set({error:String(error)});});
    else useView.getState().set({conversation:null});},[conversationId]);
}

function ProjectPanel() {
  const projects = useView(v => v.projects), projectId = useView(v => v.projectId), runs = useView(v => v.runs);
  const conversations=useView(v=>v.conversations),conversationId=useView(v=>v.conversationId);
  const projectFolders=useView(v=>v.projectFolders),conversationFolders=useView(v=>v.conversationFolders);
  const runId = useView(v => v.runId), set = useView(v => v.set);
  const [path, setPath] = useState('');
  const [picking,setPicking]=useState(false);
  const [combineId,setCombineId]=useState('');
  const [newProjectFolder,setNewProjectFolder]=useState(''),[newConversationFolder,setNewConversationFolder]=useState('');
  const [projectName,setProjectName]=useState(''),[projectInstructions,setProjectInstructions]=useState('');
  const [conversationTitle,setConversationTitle]=useState('');
  const selectedProject=projects.find(project=>project.id===projectId);
  useEffect(()=>{setProjectName(selectedProject?.displayName??'');
    setProjectInstructions(selectedProject?.instructions??'');},[projectId,selectedProject?.displayName,selectedProject?.instructions]);
  useEffect(()=>setConversationTitle(conversations.find(item=>item.id===conversationId)?.title??''),
    [conversationId,conversations]);
  const register = async () => {
    try { const row = await request<{projectId:string}>('/api/projects', { method: 'POST', body: JSON.stringify({repoPath:path}) });
      await loadProjects(); set({ projectId: row.projectId, runId: null, conversationId:null }); setPath(''); }
    catch (error) { set({ error: String(error) }); }
  };
  const pickDirectory=async()=>{if(picking)return;setPicking(true);
    try{const result=await request<{path?:string;cancelled?:boolean}>('/api/projects/pick-directory',{
      method:'POST',body:'{}'});
      if(result.path)setPath(result.path);
    }catch(error){set({error:String(error)});}finally{setPicking(false);}};
  const combine=async()=>{if(!projectId||!combineId||projectId===combineId)return;
    try{const row=await request<{projectId:string}>('/api/projects/combine',{
      method:'POST',body:JSON.stringify({projectIds:[projectId,combineId]})});
      await loadProjects();set({projectId:row.projectId,runId:null,conversationId:null});setCombineId('');
    }catch(error){set({error:String(error)});}};
  const createConversation=async()=>{if(!projectId)return;try{const row=await request<Conversation>('/api/conversations',{
    method:'POST',body:JSON.stringify({projectId,title:'New conversation'})});
    await loadConversations(projectId);set({conversationId:row.id,runId:null});}catch(error){set({error:String(error)});}};
  const deleteConversation=async(id:string)=>{if(!projectId)return;
    const title=conversations.find(item=>item.id===id)?.title??'this conversation';
    if(!window.confirm(`Delete ${title} and its messages from Personal Harness?\n\nLinked runs remain in Runs.`))return;
    try{await request(`/api/conversations/${encodeURIComponent(id)}`,{method:'DELETE'});
      if(useView.getState().conversationId===id)set({conversationId:null,conversation:null});
      await loadConversations(projectId);
    }catch(error){set({error:String(error)});}};
  const createFolder=async(kind:'projects'|'conversations',name:string)=>{
    try {await request('/api/folders',{method:'POST',body:JSON.stringify({kind,name,
      ...(kind==='conversations'?{projectId}:{})})});await loadFolders(projectId);
      if(kind==='projects')setNewProjectFolder('');else setNewConversationFolder('');
    }catch(error){set({error:String(error)});}
  };
  const saveProject=async(folderId:string|null=selectedProject?.folderId??null)=>{
    if(!projectId)return;
    try {await request(`/api/projects/${encodeURIComponent(projectId)}/organization`,{
      method:'PATCH',body:JSON.stringify({folderId,displayName:projectName.trim()||null,
        instructions:projectInstructions})});await loadProjects();}
    catch(error){set({error:String(error)});}
  };
  const moveConversation=async(id:string,folderId:string|null)=>{
    try{await request(`/api/conversations/${encodeURIComponent(id)}/organization`,{
      method:'PATCH',body:JSON.stringify({folderId})});if(projectId)await loadConversations(projectId);}
    catch(error){set({error:String(error)});}
  };
  const renameConversation=async()=>{if(!conversationId||!conversationTitle.trim())return;
    try{await request(`/api/conversations/${encodeURIComponent(conversationId)}`,{
      method:'PATCH',body:JSON.stringify({title:conversationTitle.trim()})});
      if(projectId)await loadConversations(projectId);
    }catch(error){set({error:String(error)});}
  };
  const projectRow=(project:Project)=><button key={project.id} className={`row ${projectId===project.id?'active':''}`}
    onClick={() => {if(projectId!==project.id)set({ projectId: project.id, runId: null, conversationId:null });}}>
    <strong>{project.displayName||project.repoPath.split('/').at(-1)}</strong><small>{project.rootCount?`${project.rootCount} folders`:project.repoPath}</small></button>;
  const conversationRow=(item:ConversationSummary)=><div className="folder-item" key={item.id}>
    <div className="conversation-entry"><button className={`row ${conversationId===item.id?'active':''}`}
      onClick={()=>{if(conversationId===item.id){const linked=latestConversationRunId(useView.getState().conversation);
        if(linked)set({runId:linked});}else set({conversationId:item.id,runId:null});}}>
      <strong>{item.title}</strong><small>{time(item.updatedAt)}</small></button>
      <button className="conversation-delete" aria-label={`Delete conversation ${item.title}`}
        title="Delete conversation" onClick={()=>void deleteConversation(item.id)}>Delete</button></div>
    {conversationId===item.id && <select aria-label="Conversation folder" value={item.folderId??''}
      onChange={e=>void moveConversation(item.id,e.target.value||null)}><option value="">No folder</option>
      {conversationFolders.map(folder=><option key={folder.id} value={folder.id}>{folder.name}</option>)}</select>}
  </div>;
  return <div className="panel pad"><div className="inline"><input aria-label="Folder path" placeholder="Directory path" value={path} onChange={e=>setPath(e.target.value)}/>
    <button aria-label="Choose folder" disabled={picking} onClick={()=>void pickDirectory()}>{picking?'Choosing…':'Browse…'}</button>
    <button disabled={!path.trim()||picking} onClick={register}>Add</button></div>
    <div className="section-label">Projects</div>
    {projects.filter(project=>!project.folderId).map(projectRow)}
    {projectFolders.map(folder=><div key={folder.id}><div className="section-label folder-heading">{folder.name}</div>
      {projects.filter(project=>project.folderId===folder.id).map(projectRow)}</div>)}
    {selectedProject?<div className="project-scope"><div className="section-label project-scope-heading">Inside selected project · {selectedProject.displayName||selectedProject.repoPath.split('/').at(-1)}</div>
    <details className="compact-settings"><summary>Project setup</summary>
      <p className="muted">Adding an ordinary folder creates local Git history so candidate changes can be reviewed and applied.</p>
      {selectedProject && !selectedProject.rootCount && <div className="inline"><select aria-label="Combine with project"
        value={combineId} onChange={e=>setCombineId(e.target.value)}><option value="">Combine with…</option>
        {projects.filter(project=>project.id!==projectId&&!project.rootCount).map(project=><option key={project.id}
          value={project.id}>{project.displayName||project.repoPath.split('/').at(-1)}</option>)}</select>
        <button disabled={!combineId} onClick={()=>void combine()}>Combine</button></div>}
      <div className="inline"><input aria-label="New project folder" placeholder="New folder" value={newProjectFolder}
        onChange={e=>setNewProjectFolder(e.target.value)}/><button disabled={!newProjectFolder.trim()}
        onClick={()=>void createFolder('projects',newProjectFolder)}>Add</button></div>
      {selectedProject && <><input aria-label="Project display name" placeholder="Display name" value={projectName}
        onChange={e=>setProjectName(e.target.value)}/>
        <select aria-label="Project folder" value={selectedProject.folderId??''}
          onChange={e=>void saveProject(e.target.value||null)}><option value="">No folder</option>
          {projectFolders.map(folder=><option key={folder.id} value={folder.id}>{folder.name}</option>)}</select>
        <textarea aria-label="Project instructions" placeholder="Project instructions" value={projectInstructions}
          onChange={e=>setProjectInstructions(e.target.value)}/>
        <button onClick={()=>void saveProject()}>Save project</button></>}
    </details>
    <div className="section-label">Conversations <button className="tiny" disabled={!projectId} onClick={()=>void createConversation()}>New</button></div>
    {conversations.filter(item=>!item.folderId).map(conversationRow)}
    {conversationFolders.map(folder=><div key={folder.id}><div className="section-label folder-heading">{folder.name}</div>
      {conversations.filter(item=>item.folderId===folder.id).map(conversationRow)}</div>)}
    <details className="compact-settings"><summary>Conversation folders</summary>
      <div className="inline"><input aria-label="New conversation folder" placeholder="New folder"
        value={newConversationFolder} onChange={e=>setNewConversationFolder(e.target.value)}/>
        <button disabled={!projectId||!newConversationFolder.trim()}
          onClick={()=>void createFolder('conversations',newConversationFolder)}>Add</button></div>
      {conversationId&&<div className="inline"><input aria-label="Conversation title" value={conversationTitle}
        onChange={e=>setConversationTitle(e.target.value)}/><button disabled={!conversationTitle.trim()}
          onClick={()=>void renameConversation()}>Rename</button></div>}</details>
    <div className="section-label">Runs {runs.length}</div>{runs.map(run => <button key={run.id} className={`row ${runId===run.id?'active':''}`}
      onClick={() => set({ runId: run.id })}><span><b className={`state ${run.state.toLowerCase()}`}>{run.state}</b> <code>{short(run.id)}</code>
      <em className={`protocol mode-label ${modeTone(run.tasks[0]?.selectedMode??null)}`}>{modeName(run.tasks[0]?.selectedMode??null)}</em></span>
      <small>{run.tasks.length} {run.tasks.length===1?'task':'tasks'} · {run.originalRequest}</small></button>)}
    </div>:<p className="muted">Select a project to see its conversations and runs.</p>}
  </div>;
}

function ConversationPanel() {
  const projectId = useView(v => v.projectId), run = useView(v => v.run), set = useView(v => v.set);
  const runtimeReady=useView(v=>v.runtimeReady);
  const conversationId=useView(v=>v.conversationId),conversation=useView(v=>v.conversation);
  const prompt=useView(v=>v.draft),sourceAmendmentId=useView(v=>v.draftSourceAmendmentId);
  const busy=useView(v=>v.composerBusy);
  const model=useView(v=>v.model),effort=useView(v=>v.effort),approvalPolicy=useView(v=>v.approvalPolicy);
  const appId=useView(v=>v.appId),toolIds=useView(v=>v.toolIds),attachments=useView(v=>v.attachments);
  const setPrompt=(draft:string)=>set({draft});
  const setBusy=(composerBusy:boolean)=>set({composerBusy});
  const [chatAnswers,setChatAnswers]=useState<Record<string,string>>({});
  const [plan,setPlan]=useState<TaskPlan|null>(null),[feedback,setFeedback]=useState('');
  useEffect(()=>{setPlan(null);if(!conversationId)return;
    void request<TaskPlan>(`/api/plans?conversationId=${encodeURIComponent(conversationId)}`)
      .then(row=>{setPlan(row);if(!useView.getState().draft)useView.getState().set({draft:row.request});})
      .catch(()=>{});},[conversationId]);
  const options=()=>({model,effort,approvalPolicy,appId,toolIds,
    attachmentIds:attachments.map(item=>item.id)});
  const addFiles=async(files:FileList|null)=>{
    if(!files?.length||!projectId)return;
    try{
      if(files.length+attachments.length>4)throw new Error('Maximum four attachments per request');
      const added:Attachment[]=[];
      for(const file of Array.from(files)){
        const mime=['image/png','image/jpeg','image/webp','application/json'].includes(file.type)?file.type:'text/plain';
        const dataBase64=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();reader.onerror=()=>reject(new Error('Could not read attachment'));
          reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.readAsDataURL(file);
        });
        added.push(await request<Attachment>('/api/attachments',{method:'POST',body:JSON.stringify({
          projectId,name:file.name,mime,dataBase64})}));
      }
      set({attachments:attachments.concat(added)});
    }catch(error){set({error:String(error)});}
  };
  const ensureConversation=async()=>{
    if(conversationId)return conversationId;
    const created=await request<Conversation>('/api/conversations',{method:'POST',body:JSON.stringify({
      projectId,title:prompt.trim().slice(0,80) || 'New conversation'})});
    if(projectId) await loadConversations(projectId);
    set({conversationId:created.id});return created.id;
  };
  const ask=async()=>{if(!projectId||!prompt.trim()||busy)return;setBusy(true);
    try{const id=await ensureConversation();await request(`/api/conversations/${encodeURIComponent(id)}/messages`,{
      method:'POST',body:JSON.stringify({message:prompt,messageId:crypto.randomUUID(),...options()})});
      set({draft:'',draftSourceAmendmentId:null,attachments:[]});await loadConversation(id);}catch(error){set({error:String(error)});}finally{setBusy(false);}};
  const resumeDiscussion=async(messageId:string)=>{if(!conversationId)return;try{
    await request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/resume`,{
      method:'POST',body:JSON.stringify({answer:chatAnswers[messageId]})});
    await loadConversation(conversationId);
  }catch(error){set({error:String(error)});}};
  const interruptDiscussion=async(runId:string)=>{try{await request(`/api/runs/${encodeURIComponent(runId)}/interrupt`,{
    method:'POST'});if(conversationId)await loadConversation(conversationId);
  }catch(error){set({error:String(error)});}};
  const planTask=async()=>{if(!projectId||!prompt.trim()||busy)return;setBusy(true);
    try{const id=await ensureConversation();const result=await request<TaskPlan>('/api/plans',{
      method:'POST',body:JSON.stringify({projectId,request:prompt,conversationId:id,
        ...(sourceAmendmentId?{sourceAmendmentId}:{}),...options()})});setPlan(result);setFeedback('');
    }catch(error){set({error:String(error)});}finally{setBusy(false);}};
  const revise=async()=>{if(!plan||!feedback.trim()||busy)return;setBusy(true);
    try{const result=await request<TaskPlan>(`/api/plans/${encodeURIComponent(plan.id)}/revise`,{
      method:'POST',body:JSON.stringify({feedback,revision:plan.revision})});
      setPlan(result);setFeedback('');
    }catch(error){set({error:String(error)});}finally{setBusy(false);}};
  const submit = async (mock=false) => {
    if (!projectId || !prompt.trim() || busy) return;
    setBusy(true);
    try { const id=await ensureConversation();
      if(!mock&&(!plan||plan.confirmed||plan.request!==prompt||plan.conversationId!==id))
        throw new Error('Plan this exact task before confirming it');
      const started = await request<{runId:string}>('/api/runs', { method:'POST', body: JSON.stringify({ projectId,
        request: prompt, key: crypto.randomUUID(), mode: mock?'mock':plan!.proposal.selectedMode,
        conversationId:id,...(!mock?{planId:plan!.id,planRevision:plan!.revision,confirmation:'RUN'}:{}),
        ...(sourceAmendmentId?{sourceAmendmentId}:{}),...options() }) });
      set({ runId: started.runId,draft:'',draftSourceAmendmentId:null,attachments:[] });setPlan(null);
      await Promise.all([loadRuns(projectId),loadConversation(id)]); }
    catch (error) { set({ error: String(error) }); } finally { setBusy(false); }
  };
  return <div className="conversation"><div className="transcript">
    {conversation?.messages.map(message=><div className={`message ${message.role}`} key={message.id}>
      <div className="section-label">{message.role} · {time(message.createdAt)}{message.runId?` · run ${short(message.runId)}`:''}</div>
      <FilePointerText content={message.content}/>
      {message.role==='user' && !message.id.startsWith('task_') && message.runState==='RUNNING' && message.runId &&
        <button onClick={()=>void interruptDiscussion(message.runId!)}>Interrupt discussion</button>}
      {message.role==='user' && message.runState==='AWAITING_USER' && <div className="chat-pause">
        <p>{message.humanQuestion ?? 'This discussion is waiting for a resource decision.'}</p>
        <div className="inline"><input aria-label="Resume answer" placeholder="Your answer" value={chatAnswers[message.id]??''}
          onChange={e=>setChatAnswers({...chatAnswers,[message.id]:e.target.value})}/>
          <button disabled={!chatAnswers[message.id]?.trim()} onClick={()=>void resumeDiscussion(message.id)}>Resume discussion</button></div></div>}
      </div>)}
    {run ? <>{!conversation?.messages.some(message=>message.runId===run.id && message.role==='user') &&
      <div className="message user"><div className="section-label">Request · {time(run.createdAt)}</div><FilePointerText content={run.originalRequest}/></div>}
      <RunActions/>
      </>
      : !conversation?.messages.length && <div className="empty">{projectId?'Enter a request.':'Select a project.'}</div>}
    <ApprovalRequests/>
    </div><div className="composer">{plan&&!plan.confirmed&&<div className="task-proposal">
      <div className="section-label">Proposal · Mode {plan.proposal.selectedMode} · revision {plan.revision}</div>
      <div>{plan.proposal.summary}</div><small>{plan.proposal.rationale}</small>
      <ol>{plan.proposal.steps.map((step,index)=><li key={index}>{step}</li>)}</ol>
      {plan.proposal.questions.length>0&&<div>Questions: {plan.proposal.questions.join(' · ')}</div>}
      {plan.proposal.uncertainties.length>0&&<small>Uncertainties: {plan.proposal.uncertainties.join(' · ')}</small>}
      <div className="inline"><input aria-label="Feedback on proposal" placeholder="Challenge or revise the proposal"
        value={feedback} onChange={e=>setFeedback(e.target.value)}/>
        <button disabled={busy||!feedback.trim()} onClick={()=>void revise()}>Revise</button>
        <button disabled={busy||plan.request!==prompt} onClick={()=>void submit()}>Confirm task and run</button></div>
    </div>}{sourceAmendmentId && <div className="inline"><small>Scope change {short(sourceAmendmentId)} · source run must finish first</small>
      <button className="subtle" onClick={()=>set({draftSourceAmendmentId:null})}>Remove link</button></div>}
    <textarea aria-label="Task request" placeholder="Request" value={prompt}
      onChange={e=>setPrompt(e.target.value)}/>
    <div className="composer-attachments"><label className="file-picker">Attach image or text file
      <input aria-label="Attach image or text file" type="file" multiple
        accept="image/png,image/jpeg,image/webp,text/*,.md,.json,.csv,.ts,.tsx,.js,.py,.html,.css,.yaml,.yml,.toml,.xml,.sh"
        onChange={e=>{void addFiles(e.target.files);e.target.value='';}}/></label>
      {attachments.map(item=><button key={item.id} className="subtle" title={`${item.mime} · ${item.size} bytes`}
        onClick={()=>set({attachments:attachments.filter(row=>row.id!==item.id)})}>{item.name} ×</button>)}
      <span>{model||'Default model'} · {effort||'default effort'} · {approvalPolicy==='on-request'?'Ask for tool approval':'Decline tool approval'}
        {appId?` · ${appId}`:''}{toolIds.length?` · ${toolIds.join(', ')}`:''}</span></div>
    <div className="inline">
      <button disabled={!projectId || !runtimeReady || !prompt.trim() || busy} onClick={()=>void ask()}>Ask (live)</button>
      <button disabled={!projectId || !runtimeReady || !prompt.trim() || busy} onClick={()=>void planTask()}>{busy?'Working…':'Plan task'}</button>
      <button className="subtle" disabled={!projectId || !prompt.trim() || busy} onClick={()=>void submit(true)}>Mock demo</button></div></div></div>;
}

function RuntimePanel() {
  const capabilities=useView(v=>v.capabilities),model=useView(v=>v.model),effort=useView(v=>v.effort);
  const approvalPolicy=useView(v=>v.approvalPolicy),appId=useView(v=>v.appId);
  const projectId=useView(v=>v.projectId),runtimeReady=useView(v=>v.runtimeReady);
  const toolIds=useView(v=>v.toolIds);
  const toolChecks=useView(v=>v.toolChecks);
  const set=useView(v=>v.set);
  const [refreshing,setRefreshing]=useState(false);
  const [checking,setChecking]=useState<string|null>(null);
  const selected=capabilities?.models.find(item=>item.model===model)??
    capabilities?.models.find(item=>item.isDefault);
  const accountWindows=Object.entries(capabilities?.rateLimits??{})
    .filter((entry):entry is [string,{usedPercent:number;resetsAt?:string|number|null}]=>
      !!entry[1]&&typeof entry[1]==='object'&&typeof (entry[1] as any).usedPercent==='number');
  const checkTool=async(id:string)=>{setChecking(id);try{
    const result=await request<{status:string;toolCount:number;
      permissions?:{accessibility:boolean|null;screenRecording:boolean|null}}>(
        `/api/tools/${encodeURIComponent(id)}/check`);
    set({toolChecks:{...useView.getState().toolChecks,[id]:result}});
  }catch(error){set({error:String(error)});}finally{setChecking(null);}};
  return <div className="panel pad runtime-panel">
    <div className="section-label">Account quota <button className="tiny" disabled={refreshing}
      onClick={()=>{setRefreshing(true);void loadCapabilities().catch(error=>set({error:String(error)}))
        .finally(()=>setRefreshing(false));}}>Refresh</button></div>
    {capabilities ? <>{accountWindows.length?accountWindows.map(([name,window])=><QuotaGauge key={name} label={`${name} quota`}
      usedPercent={window.usedPercent} detail={resetLabel(window.resetsAt)}/> ):
      <QuotaGauge label="Account quota" usedPercent={null}/>}
      <p className="muted">Account rate limit, not tokens used by this run.</p>
      <details className="panel-help"><summary>Historical token totals</summary>
        <div className="metric"><span>Lifetime tokens</span><code>{typeof capabilities.usage?.summary?.lifetimeTokens==='number'?
          capabilities.usage.summary.lifetimeTokens.toLocaleString():'unknown'}</code></div>
        <div className="metric"><span>Peak daily tokens</span><code>{typeof capabilities.usage?.summary?.peakDailyTokens==='number'?
          capabilities.usage.summary.peakDailyTokens.toLocaleString():'unknown'}</code></div>
      </details>{Object.entries(capabilities.errors).map(([key,value])=><small key={key}>{key}: {value}</small>)}</>:
      <p className="muted">Account data unavailable. Refresh after signing in.</p>}
    <div className="section-label">Project settings · {projectId?'saved for this project':'select a project'}</div>
    <div className="runtime-controls"><label>Model<select aria-label="Model" value={model} disabled={!runtimeReady}
      onChange={e=>setRuntimeDefaults({model:e.target.value,effort:''})}><option value="">Account default</option>
      {capabilities?.models.map(item=><option key={item.model} value={item.model}>
        {item.displayName||item.model}</option>)}</select></label>
      <label>Reasoning<select aria-label="Reasoning effort" value={effort} disabled={!runtimeReady} onChange={e=>setRuntimeDefaults({effort:e.target.value})}>
        <option value="">Model default</option>{selected?.supportedReasoningEfforts?.map(item=><option
          key={item.reasoningEffort} value={item.reasoningEffort}>{item.reasoningEffort}</option>)}</select></label>
      <label>Worker approvals<select aria-label="Worker approval policy" value={approvalPolicy} disabled={!runtimeReady}
        onChange={e=>setRuntimeDefaults({approvalPolicy:e.target.value as 'never'|'on-request'})}>
        <option value="never">Decline requests</option><option value="on-request">Ask me</option></select></label>
      <label>App<select aria-label="Connected app" value={appId} disabled={!runtimeReady} onChange={e=>setRuntimeDefaults({appId:e.target.value})}>
        <option value="">None</option>{capabilities?.apps.filter(app=>app.callable).map(app=><option key={app.id}
          value={app.id}>{app.name}</option>)}</select></label></div>
    <div className="section-label">External tools · saved for this project</div>
    <div className="tool-list">{capabilities?.localTools?.map(tool=><label key={tool.id} className="tool-row">
      <input type="checkbox" aria-label={tool.name} checked={toolIds.includes(tool.id)} disabled={!runtimeReady||!tool.installed}
        onChange={e=>setRuntimeDefaults({toolIds:e.target.checked?[...toolIds,tool.id]:toolIds.filter(id=>id!==tool.id)})}/>
      <span>{tool.name}<small>{tool.installed?tool.detail:'Not installed'}</small></span>
      <button className="tiny" type="button" disabled={!tool.installed||checking!==null}
        onClick={e=>{e.preventDefault();void checkTool(tool.id);}}>{checking===tool.id?'Checking…':'Check'}</button>
      {toolChecks[tool.id]&&<small>{toolChecks[tool.id].status} · {toolChecks[tool.id].toolCount} tools
        {toolChecks[tool.id].permissions&&` · Accessibility ${toolChecks[tool.id].permissions?.accessibility===true?'on':'missing'} · Screen Recording ${toolChecks[tool.id].permissions?.screenRecording===true?'on':'missing'}`}</small>}
    </label>)}</div>
    <p className="muted">Tools start only for selected Ask or worker turns. They begin off to keep external access explicit, not because idle checkboxes consume substantial resources. Check verifies the MCP connection only. Browser uses a separate session; Mac apps need Accessibility and Screen Recording. Tool approvals appear in Conversation. Routing, review, and blind-test roles do not receive these tools.</p>
    <p className="muted">Saved per project. Changes affect new turns and tasks; active work keeps its launch settings. Coding commands outside the candidate are denied. Review each external tool or additional-access request before allowing it.</p>
  </div>;
}

function GraphPanel() {
  const run = useView(v => v.run), inspection = useView(v=>v.inspection),set=useView(v=>v.set);
  const [selectedKey,setSelectedKey]=useState<string|null>(null);
  useEffect(()=>setSelectedKey(null),[run?.id]);
  const node=inspection?.graph.find(item=>item.nodeKey===selectedKey);
  const task=run?.tasks.find(item=>item.id===selectedKey);
  const dependencies=node ? JSON.parse(node.dependenciesJson) as string[] : [];
  return <div className="panel graph-panel"><div className="graph"><Suspense fallback={<div className="empty">Loading graph…</div>}>
    <GraphCanvas tasks={(run?.tasks ?? []).map(item=>({...item,parentId:item.parentId??null}))}
      graph={inspection?.graph ?? []} runId={run?.id??null} runState={run?.state??null}
      selectedKey={selectedKey} onSelect={setSelectedKey}/>
  </Suspense></div>{inspection?.parentGraphNode && <button className="graph-parent"
    onClick={()=>set({runId:inspection.parentGraphNode!.parentRunId})}>← Parent {inspection.parentGraphNode.nodeKey}</button>}
  {(node||task) && <div className="graph-detail"><button className="subtle close" aria-label="Clear graph selection"
    onClick={()=>setSelectedKey(null)}>×</button><h2>{node?.nodeKey ?? task?.phase}</h2>
    <div><b className="state">{node?.state ?? task?.state}</b> · {node?.kind ?? task?.phase}</div>
    {node && <><p>{node.request}</p><small>Scope: {node.scope}</small><small>Dependencies: {dependencies.length?dependencies.join(', '):'none'}</small>
      <small>Mode: {node.selectedMode ?? 'not selected'} · {node.required?'required':'optional'}</small>
      {node.candidateCommit && <small>Candidate: {short(node.candidateCommit)}</small>}
      {node.childRunId && <button onClick={()=>set({runId:node.childRunId})}>Open child run →</button>}</>}
    {task?.candidateCommit && <small>Candidate: {short(task.candidateCommit)}</small>}
  </div>}</div>;
}

function EventPanel() {
  const events = useView(v => v.events), runId = useView(v => v.runId),projectId=useView(v=>v.projectId),set=useView(v=>v.set);
  const [filter, setFilter] = useState('');
  const [taskFilter,setTaskFilter]=useState(''),[sourceFilter,setSourceFilter]=useState(''),
    [typeFilter,setTypeFilter]=useState('');
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [older,setOlder]=useState<Event[]>([]),[loadingOlder,setLoadingOlder]=useState(false),[exhausted,setExhausted]=useState(false);
  useEffect(()=>{setOlder([]);setExhausted(false);setSelectedId(null);
    setTaskFilter('');setSourceFilter('');setTypeFilter('');},[projectId]);
  useEffect(()=>{setSelectedId(null);setTaskFilter('');setSourceFilter('');setTypeFilter('');},[runId]);
  const all=useMemo(()=>{const byId=new Map(older.concat(events).map(event=>[event.id,event]));
    return [...byId.values()].sort((a,b)=>a.sequence-b.sequence);},[older,events]);
  const scoped=useMemo(()=>all.filter(event=>!runId || event.runId===runId),[all,runId]);
  const choices=useMemo(()=>({
    tasks:[...new Set(scoped.map(event=>event.taskId).filter((id):id is string=>!!id))].sort(),
    sources:[...new Set(scoped.map(event=>event.source))].sort(),
    types:[...new Set(scoped.map(event=>event.type))].sort()
  }),[scoped]);
  const typeGroups=useMemo(()=>Object.entries(choices.types.reduce((groups,type)=>{
    const category=type.split('.')[0];(groups[category]??=[]).push(type);return groups;
  },{} as Record<string,string[]>)),[choices.types]);
  const rows = useMemo(() => scoped.filter(e => (!taskFilter || e.taskId===taskFilter) &&
    (!sourceFilter || e.source===sourceFilter) && (!typeFilter || e.type===typeFilter) &&
    (!filter || `${e.type} ${e.source} ${JSON.stringify(e.payload)}`.toLowerCase().includes(filter.toLowerCase()))),
    [scoped,taskFilter,sourceFilter,typeFilter,filter]);
  const selected=rows.find(event=>event.id===selectedId);
  const loadOlder=async()=>{if(!projectId||loadingOlder||exhausted||older.length>=5000)return;
    const before=all[0]?.sequence;if(!before)return;setLoadingOlder(true);
    try{const page=await request<{events:unknown[]}>(`/api/events?projectId=${encodeURIComponent(projectId)}&before=${before}&limit=500`);
      if(useView.getState().projectId!==projectId)return;
      if(!Array.isArray(page.events) || !page.events.every(isApiEvent) ||
        page.events.some(event=>event.projectId!==projectId))throw new Error('invalid project event page');
      const verified:Event[]=page.events;
      setOlder(previous=>{const byId=new Map([...verified,...previous,...events].map(event=>[event.id,event]));
        return [...byId.values()].sort((a,b)=>a.sequence-b.sequence);});
      if(page.events.length<500)setExhausted(true);
    }catch(error){set({error:String(error)});}finally{setLoadingOlder(false);}};
  const parent = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => 32,
    overscan: 10 });
  return <div className="panel events"><div className="filter"><input aria-label="Search event payloads" placeholder="Search events" value={filter}
    onChange={e=>setFilter(e.target.value)}/><select aria-label="Filter event task" value={taskFilter}
      onChange={e=>setTaskFilter(e.target.value)}><option value="">All tasks</option>{choices.tasks.map(id=><option key={id} value={id}>{short(id)}</option>)}</select>
    <select aria-label="Filter event source" value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)}>
      <option value="">Sources · {choices.sources.length} seen</option>{choices.sources.map(source=><option key={source} value={source}>{sourceLabel(source)}</option>)}</select>
    <select aria-label="Filter event type" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}>
      <option value="">Types · {choices.types.length} seen</option>{typeGroups.map(([category,types])=><optgroup key={category} label={category}>
        {types.map(type=><option key={type} value={type}>{type}</option>)}</optgroup>)}</select>
    <button disabled={!all.length||loadingOlder||exhausted||older.length>=5000}
    onClick={()=>void loadOlder()}>{loadingOlder?'Loading…':'Older'}</button><span>{rows.length} shown</span></div>
    <details className="event-help"><summary>What do source, type, and JSON mean?</summary>
      <p><b>Source</b> is who recorded the event: supervisor (stored as engine), Codex, human, or mock. <b>Type</b> names what happened.
        The menu lists types seen in loaded events for the selected run; longer runs show more. <b>JSON</b> is the event’s
        exact stored fields. Open it when checking a transition, ID, reason, or tool result.</p></details>
    <div ref={parent} className="event-scroll"><div style={{height:virtual.getTotalSize(),position:'relative'}}>
      {virtual.getVirtualItems().map(item => { const event=rows[item.index]; return <button key={event.id}
        className={`event-row ${selectedId===event.id?'active':''}`} style={{position:'absolute',top:item.start,height:item.size,width:'100%'}}
        onClick={()=>setSelectedId(event.id)}><code>{event.sequence}</code><time>{time(event.at)}</time>
        <span className={`protocol ${eventTone(event.type)}`}>{event.type}</span>
        <small className={`protocol ${event.source==='mock'?'tone-green':event.source==='engine'?'tone-muted':'tone-cyan'}`} title={event.source}>{sourceLabel(event.source)}</small></button>; })}
    </div></div>{selected && <div className="event-detail"><div><strong>{selected.type}</strong><button className="subtle"
      aria-label="Close event detail" onClick={()=>setSelectedId(null)}>×</button></div>
      <small>#{selected.sequence} · {new Date(selected.at).toLocaleString()} · {sourceLabel(selected.source)}{selected.source==='engine'?' (engine)':''}</small>
      <small>Run {short(selected.runId)} · Task {short(selected.taskId)}</small>
      <div className="section-label">Recorded fields · JSON</div><pre>{JSON.stringify(selected.payload,null,2)}</pre></div>}</div>;
}

function InspectorPanel() {
  const run = useView(v=>v.run), events=useView(v=>v.events),inspection=useView(v=>v.inspection);
  const selectedInvocationId=useView(v=>v.selectedInvocationId),set=useView(v=>v.set);
  const invocation=inspection?.invocations.find(item=>item.id===selectedInvocationId);
  const checkpoints=inspection?.checkpoints.filter(item=>item.taskId===invocation?.taskId)??[];
  const handoffs=inspection?.handoffs.filter(item=>item.taskId===invocation?.taskId && item.role===invocation?.role)??[];
  const taskEvents=events.filter(event=>event.taskId===invocation?.taskId).slice(-15);
  const selected = events.filter(e=>e.runId===run?.id);
  const primary=run?.tasks.find(task=>!task.parentId);
  const completed=run?.tasks.filter(task=>['SATISFIED','FAILED','INTERRUPTED'].includes(task.state)).length??0;
  const openFindings=inspection?.findings.filter(item=>item.status==='open').length??0;
  const pending=inspection?.humanRequests.filter(item=>item.status==='pending').length??0;
  const latest=selected.at(-1);
  return <div className="panel pad">{run ? <>
    <div className="inspector-run"><code title={run.id}>{short(run.id)}</code><span title={run.originalRequest}>{run.originalRequest}</span></div>
    <div className="overview-grid">
      <div><small>State</small><b className={`state ${run.state.toLowerCase()}`}>{run.state}</b></div>
      <div><small>Protocol</small><b className={`protocol ${modeTone(primary?.selectedMode??null)}`}>{modeName(primary?.selectedMode??null)}</b></div>
      <div><small>Tasks</small><b>{completed}/{run.tasks.length} final</b></div>
      <div><small>Agents</small><b>{inspection?.invocations.length??0}</b></div>
      <div><small>Tests</small><b className="tone-green">{inspection?.tests.length??0}</b></div>
      <div><small>Findings</small><b className={openFindings?'tone-danger':''}>{openFindings} open</b></div>
    </div>
    <div className="inspector-signals"><span>{selected.length} events</span><span>{pending} waiting</span>
      <span title={latest?.type??''}>Latest: <b className={`protocol ${eventTone(latest?.type??'')}`}>{latest?.type??'—'}</b></span></div>
    {inspection?.sourceAmendment && <div className="detail stack"><b>Follow-up to run {short(inspection.sourceAmendment.sourceRunId)}</b>
      <small>Scope change: {inspection.sourceAmendment.content}</small></div>}
    {invocation && <div className="inspector-focus"><button className="subtle close" aria-label="Clear agent selection"
      onClick={()=>set({selectedInvocationId:null})}>×</button><h2>{invocation.role} · {invocation.status}</h2>
      <small>Task {invocation.taskId}</small><small>Backend {invocation.backend} · Session {invocation.sessionId??'unavailable'}</small>
      <small>Started {new Date(invocation.startedAt).toLocaleString()}{invocation.completedAt?
        ` · Ended ${new Date(invocation.completedAt).toLocaleString()}`:' · still recorded as active'}</small>
      <div className="section-label">Task checkpoints</div>{checkpoints.length?checkpoints.map(item=><div className="detail" key={item.id}>
        <span>{item.phase}</span><small>{time(item.createdAt)}{item.candidateCommit?` · ${short(item.candidateCommit)}`:''}</small></div>):
        <small>No checkpoints.</small>}
      <div className="section-label">Thread handoffs</div>{handoffs.length?handoffs.map(item=><div className="detail stack" key={item.id}>
        <div><b>{item.status}</b><small>{time(item.createdAt)}</small></div>
        <small>{short(item.fromSessionId)} → {short(item.toSessionId)} · {item.trigger}</small></div>):
        <small>No handoffs.</small>}
      <div className="section-label">Recent task events</div>{taskEvents.length?taskEvents.map(event=><div className="detail" key={event.id}>
        <code>#{event.sequence}</code><span>{event.type}</span><small>{time(event.at)}</small></div>):
        <small>No recent events.</small>}</div>}
    <div className="section-label">Tasks and checks</div>{run.tasks.map(task=>{
      const tests=inspection?.tests.filter(item=>item.taskId===task.id)??[];
      const findings=inspection?.findings.filter(item=>item.taskId===task.id)??[];
      return <div className="task-evidence" key={task.id}><div className="detail"><code>{short(task.id)}</code>
        <span className={`protocol ${modeTone(task.selectedMode)}`}>{task.phase}</span><b className={`state ${task.state.toLowerCase()}`}>{task.state}</b>
        {task.candidateCommit && <small>Commit {short(task.candidateCommit)}</small>}</div>
        {!!(tests.length||findings.length)&&<div className="task-checks">
          {tests.map(item=><details key={item.id}><summary><span className="tone-blue">Test</span> · {item.outcome}
            {item.candidateCommit?` · candidate ${short(item.candidateCommit)}`:''}</summary>
            <pre>{item.evidenceJson}</pre></details>)}
          {findings.map(item=><details key={item.id}><summary><span className={item.status==='open'?'tone-danger':''}>Finding</span> · {item.status}</summary>
            <pre>{item.evidenceJson}</pre></details>)}
        </div>}</div>})}
    {!!inspection?.invocations.length && <><div className="section-label">Recent agents</div>{inspection.invocations.slice(-3).map(item=><div className="detail" key={item.id}>
      <span className="tone-blue">{item.role}</span><small>{short(item.taskId)}</small><b className={`state ${item.status.toLowerCase()}`}>{item.status}</b></div>)}</>}
    {!!inspection?.energy.length && <details className="panel-help energy-debug"><summary>Adversarial energy · debug · {inspection.energy.length} records</summary>
      <p>Showing up to 200 recent changes. Positive means new pressure; a verified resolution can subtract it. Read each record's evidence to interpret the change.</p>
      {inspection.energy.map(item=><div className="energy-record" key={item.id}>
        <div><code>Task {short(item.taskId)}</code><b className={item.delta>0?'tone-orange':'tone-green'}>{item.delta>0?'+':''}{item.delta}</b>
          <small>Policy {item.policyVersion}</small></div>
        <pre>{item.evidenceJson}</pre></div>)}
    </details>}
    {primary?.candidateCommit && <div className="metric"><span>Candidate</span><code>{short(primary.candidateCommit)}</code></div>}</>:
    <div className="empty">No run selected.</div>}</div>;
}

function AgentPanel() {
  const inspection = useView(v=>v.inspection),selectedInvocationId=useView(v=>v.selectedInvocationId),set=useView(v=>v.set);
  return <div className="panel pad"><details className="panel-help"><summary>How to read agents</summary>
    <p>Each row is one role invocation, not a separate chat. Role says what it did; status says whether it finished.
      Task links it to the run’s work unit. Session is the backend thread ID when reported. Click a row to inspect
      its checkpoints, handoffs, and events in Inspector.</p></details>
    {inspection?.invocations.length ? inspection.invocations.map(item=><button
    className={`detail stack agent-row ${selectedInvocationId===item.id?'active':''}`} key={item.id}
    onClick={()=>set({selectedInvocationId:item.id})}>
    <div><strong>{item.role}</strong> <b className={`state ${item.status.toLowerCase()}`}>{item.status}</b></div>
    <small>Task {short(item.taskId)} · Session {short(item.sessionId)} · {time(item.startedAt)}</small></button>) :
    <div className="empty">No agents recorded.</div>}</div>;
}

function MemoryPanel() {
  const projectId=useView(v=>v.projectId),set=useView(v=>v.set);
  const [query,setQuery]=useState(''),[tab,setTab]=useState<'artifacts'|'experience'|'playbook'|'maintenance'>('artifacts');
  const [data,setData]=useState<null|{artifacts:Array<Artifact&{originSource:string;dependenciesJson:string}>;
    experience:Array<{id:string;version:number;namespace:string;summary:string;status:string}>;
    playbook:Array<{id:string;version:number;namespace:string;title:string;strategy:string;status:string;uses:number}>;
    maintenance:Array<{id:string;namespace:string;status:string;createdAt:string}>}>(null);
  const [versions,setVersions]=useState<null|{title:string;versions:Array<{version:number;summary:string;status:string;
    originKind:string;originSource:string;dependenciesJson:string}>}>(null);
  const [artifactId,setArtifactId]=useState<string|null>(null);
  const artifactRef=useRef<string|null>(null);
  const versionRef=useRef<number|null>(null);
  const [content,setContent]=useState<null|{version:number;content:string;contentHash:string;truncated:boolean}>(null);
  useEffect(()=>{setData(null);setVersions(null);setArtifactId(null);artifactRef.current=null;versionRef.current=null;
    setContent(null);if(!projectId)return;
    let cancelled=false;const timer=window.setTimeout(()=>{
    void request<typeof data>(`/api/projects/${encodeURIComponent(projectId)}/memory?query=${encodeURIComponent(query)}`)
      .then(value=>{if(!cancelled)setData(value);}).catch(error=>{if(!cancelled)set({error:String(error)});});
  },200);return()=>{cancelled=true;clearTimeout(timer);};},[projectId,query,set]);
  const inspect=async(id:string)=>{if(!projectId)return;artifactRef.current=id;versionRef.current=null;
    try{const result=await request<typeof versions>(
    `/api/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(id)}/versions`);
    if(useView.getState().projectId===projectId&&artifactRef.current===id){setArtifactId(id);setVersions(result);setContent(null);}}
    catch(error){set({error:String(error)});}};
  const openVersion=async(version:number)=>{if(!projectId||!artifactId)return;versionRef.current=version;
    try{const result=await request<typeof content>(
    `/api/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${version}`);
    if(useView.getState().projectId===projectId&&artifactRef.current===artifactId&&versionRef.current===version)setContent(result);
  }catch(error){set({error:String(error)});}};
  return <div className="panel pad"><input className="wide" aria-label="Search memory" placeholder="Search memory"
    value={query} onChange={e=>setQuery(e.target.value)}/><div className="tabs">
    {(['artifacts','experience','playbook','maintenance'] as const).map(kind=><button key={kind} className={tab===kind?'selected':''}
      onClick={()=>{setTab(kind);artifactRef.current=null;versionRef.current=null;setVersions(null);setArtifactId(null);setContent(null);}}>{kind}</button>)}</div>
    {tab==='artifacts' && (data?.artifacts.length ? data.artifacts.map(item=><button className="row" key={item.id} onClick={()=>void inspect(item.id)}>
      <span><strong>{item.title}</strong> <b className="state">v{item.version} · {item.status}</b></span>
      <small>{item.kind} · {item.originKind}/{item.originSource} · {item.visibility} · {item.usageCount} uses</small>
      <small>{item.summary}</small></button>):<div className="empty">No matching artifacts.</div>)}
    {tab==='experience' && (data?.experience.length ? data.experience.map(item=><div className="detail stack" key={item.id}>
      <div><strong>Summary v{item.version}</strong><b className="state">{item.status}</b></div>
      <small>{item.namespace} · {item.summary}</small></div>):<div className="empty">No matching experience summaries.</div>)}
    {tab==='playbook' && (data?.playbook.length ? data.playbook.map(item=><div className="detail stack" key={item.id}>
      <div><strong>{item.title}</strong><b className="state">v{item.version} · {item.status}</b></div>
      <small>{item.namespace} · {item.uses} uses</small><small>{item.strategy}</small></div>):
      <div className="empty">No matching playbook entries.</div>)}
    {tab==='maintenance' && (data?.maintenance.length ? data.maintenance.map(item=><div className="detail stack" key={item.id}>
      <div><strong>{item.namespace}</strong><b className="state">{item.status}</b></div><small>{time(item.createdAt)} · {short(item.id)}</small></div>):
      <div className="empty">No maintenance batches.</div>)}
    {versions && <div className="versions"><h2>{versions.title} · versions</h2>{versions.versions.map(item=><button
      className="detail stack version-row" key={item.version} onClick={()=>void openVersion(item.version)}>
      <div><b>v{item.version}</b><span>{item.status}</span></div><small>{item.originKind}/{item.originSource} · {item.summary}</small>
      <small>Dependencies: {item.dependenciesJson}</small></button>)}</div>}
    {content && <div className="memory-content"><h2>v{content.version} content</h2><small>SHA-256 {content.contentHash}</small>
      <pre>{content.content}</pre>{content.truncated && <small>Content truncated at 20,000 characters.</small>}</div>}
  </div>;
}

function RunActions() {
  const inspection=useView(v=>v.inspection), runId=useView(v=>v.runId), run=useView(v=>v.run), set=useView(v=>v.set);
  const [answers,setAnswers]=useState<Record<string,string>>({});
  const [amendment,setAmendment]=useState(''),[amendments,setAmendments]=useState<ScopeAmendment[]>([]);
  const [drafted,setDrafted]=useState(false);
  useEffect(()=>{setAmendments([]);setAmendment('');setDrafted(false);if(!runId)return;
    let current=true;void request<ScopeAmendment[]>(`/api/runs/${encodeURIComponent(runId)}/amendments`)
      .then(rows=>{if(current)setAmendments(rows);}).catch(error=>{if(current)set({error:String(error)});});
    return()=>{current=false;};},[runId,set]);
  const recordAmendment=async()=>{if(!runId||!amendment.trim())return;try{
    await request(`/api/runs/${encodeURIComponent(runId)}/amendments`,{method:'POST',
      body:JSON.stringify({id:crypto.randomUUID(),content:amendment})});
    setAmendment('');setAmendments(await request<ScopeAmendment[]>(
      `/api/runs/${encodeURIComponent(runId)}/amendments`));
  }catch(error){set({error:String(error)});}};
  const draftFollowUp=(item:ScopeAmendment)=>{if(!run)return;
    set({draft:`Follow-up to run ${run.id}.\n\nOriginal request:\n${run.originalRequest}\n\nScope change:\n${item.content}`,
      draftSourceAmendmentId:item.id});
    setDrafted(true);};
  const answer=async (id:string) => { try { await request(`/api/human-requests/${encodeURIComponent(id)}/answer`,{
    method:'POST',body:JSON.stringify({answer:answers[id]})}); if(runId) await loadInspection(runId); }
    catch(error){set({error:String(error)});} };
  const latest = inspection?.humanRequests[0];
  const canResume = !!run && run.tasks[0]?.state==='AWAITING_USER' && [1,2,3].includes(run.tasks[0].selectedMode ?? 0)
    && latest?.status==='answered';
  const canRetryMode4=!!run && run.tasks[0]?.phase==='mode4' &&
    (['FAILED','INTERRUPTED'].includes(run.tasks[0].state) ||
      (run.tasks[0].state==='AWAITING_USER' && latest?.status==='answered'));
  const resume = async () => { if(!runId) return; try { await request(`/api/runs/${encodeURIComponent(runId)}/resume`,{
    method:'POST'}); await loadRun(runId); } catch(error){set({error:String(error)});} };
  const retryMode4=async()=>{if(!runId||!run)return;try{const result=await request<{runId:string}>(
    `/api/runs/${encodeURIComponent(runId)}/retry`,{method:'POST',body:JSON.stringify({key:crypto.randomUUID()})});
    set({runId:result.runId});await loadRuns(run.projectId);}catch(error){set({error:String(error)});}};
  const canCancel=!!run && ['CREATED','ROUTING','READY','AWAITING_USER'].includes(run.tasks[0]?.state);
  const canInterrupt=!!run && ['mode1','mode2','mode3','mode4'].includes(run.tasks[0]?.phase) &&
    ['ROUTING','READY','RUNNING','VERIFYING'].includes(run.tasks[0]?.state);
  const interrupt=async()=>{if(!runId||!window.confirm(`Interrupt active run ${short(runId)}? Its isolated workspace will be retained for inspection.`))return;
    try{await request(`/api/runs/${encodeURIComponent(runId)}/interrupt`,{method:'POST'});await loadRun(runId);}
    catch(error){set({error:String(error)});}};
  const cancel=async()=>{if(!runId||!run||!window.confirm(`Cancel run ${short(runId)}?`))return;
    try{await request(`/api/runs/${encodeURIComponent(runId)}/cancel`,{method:'POST'});
      await Promise.all([loadRun(runId),loadRuns(run.projectId)]);}catch(error){set({error:String(error)});}};
  return <div className="run-actions">
    <div className="section-label">Run {short(runId)} · {run?.state}</div>
    {canResume && <button onClick={()=>void resume()}>Resume run</button>}
    {canRetryMode4 && <button onClick={()=>void retryMode4()}>Start Mode 4 recovery attempt</button>}
    {canInterrupt && <button onClick={()=>void interrupt()}>Interrupt run</button>}
    {canCancel && <button onClick={()=>void cancel()}>Cancel run</button>}
    {inspection?.humanRequests.map(item=><div className="chat-pause" key={item.id}>
      <div><b className={`state ${item.status}`}>{item.status}</b> · Task {short(item.taskId)}</div><p>{item.question}</p>
      {item.status==='pending' ? <div className="inline"><input aria-label={`Answer ${short(item.id)}`} value={answers[item.id]??''}
        onChange={e=>setAnswers({...answers,[item.id]:e.target.value})}/><button disabled={!answers[item.id]?.trim()} onClick={()=>void answer(item.id)}>Answer</button></div>
      : <small>Answer: {item.answer}</small>}</div>)}
    <details className="run-scope"><summary>Follow-up scope changes</summary>
    <p className="muted">A change becomes a new task. It does not rewrite this run.</p>
    {run && <><textarea className="wide" aria-label="Proposed scope change" placeholder="Describe the requested change"
      value={amendment} onChange={event=>setAmendment(event.target.value)} maxLength={4000}/>
      <button disabled={!amendment.trim()} onClick={()=>void recordAmendment()}>Record proposed change</button></>}
    {amendments.map(item=><div className="detail stack" key={item.id}><small>{time(item.createdAt)} · Proposed for run {short(item.runId)}</small>
      <p>{item.content}</p>{item.followUpRunIds && <small>Follow-up runs: {item.followUpRunIds.split(',').map(short).join(', ')}</small>}
      <button onClick={()=>draftFollowUp(item)}>Draft new task from change</button></div>)}
    {drafted && <p className="muted">Draft ready below.</p>}</details></div>;
}

function ApprovalRequests(){
  const approvals=useView(v=>v.approvals);
  if(!approvals.length)return null;
  return <div className="run-actions"><div className="section-label">Approval requests</div>
    {approvals.map(item=>{const meta=(item.params._meta??{}) as Record<string,unknown>;
      return <div className="approval-row" key={item.id}>
        <div><code>{short(item.runId)}</code> · {item.method.includes('mcpServer')?'External tool':
          item.method.includes('fileChange')?'File change':
          item.method.includes('permissions')?'Additional access':'Command'}</div>
        <pre>{[item.params.serverName,meta.tool_name,meta.tool_params?JSON.stringify(meta.tool_params):null,
          item.params.message,item.params.command,item.params.cwd,item.params.grantRoot,item.params.reason,
          item.params.permissions?JSON.stringify(item.params.permissions):null]
          .filter(Boolean).map(String).join('\n')||'Review request'}</pre>
        <div className="inline"><button onClick={()=>void decideApproval(item.id,'accept')}>Allow once</button>
          <button onClick={()=>void decideApproval(item.id,'decline')}>Decline</button></div>
      </div>})}</div>;
}

function CodePanel() {
  const diff=useView(v=>v.diff), run=useView(v=>v.run),runId=useView(v=>v.runId);
  const applyPreview=useView(v=>v.applyPreview),set=useView(v=>v.set);
  const apply=async()=>{if(!runId||applyPreview?.status!=='ready'||!applyPreview.head||!applyPreview.candidate)return;
    if(!window.confirm(`Fast-forward the clean primary checkout from ${short(applyPreview.head)} to ${short(applyPreview.candidate)}?\n\n${applyPreview.files??''}`))return;
    try{await request(`/api/runs/${encodeURIComponent(runId)}/apply`,{method:'POST',body:JSON.stringify({
      expectedHead:applyPreview.head,expectedCandidate:applyPreview.candidate,confirmation:'APPLY'})});
      await loadApplyPreview(runId);}catch(error){set({error:String(error)});}};
  return <div className="panel pad">{diff ? <><div className="metric"><span>Commit</span><code>{diff.commit}</code></div>
    <div className="apply-review"><span>Apply to project checkout</span>
      {applyPreview?.status==='ready'?<><small>HEAD {short(applyPreview.head)} → candidate {short(applyPreview.candidate)}</small>
        <button onClick={()=>void apply()}>Apply candidate</button></>:<small>{applyPreview?.reason??
          (applyPreview?.status==='applied'?'Candidate applied.':'No accepted candidate.')}</small>}</div>
    {diff.truncated && <p className="muted">Diff truncated at 200,000 characters.</p>}
    <pre className="diff">{diff.diff || 'Candidate commit has no textual diff.'}</pre></>:
    <div className="empty">{run?'No candidate diff.':'No run selected.'}</div>}</div>;
}

type FileListing={root:string;path:string;entries:Array<{name:string;path:string;kind:'file'|'directory';size:number}>};
function FilesPanel(){
  const projectId=useView(v=>v.projectId),runId=useView(v=>v.runId),target=useView(v=>v.fileTarget),set=useView(v=>v.set);
  const activeTarget=target?.projectId===projectId&&(target.source==='project'||target.runId===runId)?target:null;
  const [path,setPath]=useState(''),[listing,setListing]=useState<FileListing|null>(null);
  const [filter,setFilter]=useState(''),[source,setSource]=useState<'project'|'candidate'>('project');
  const [selectedFile,setSelectedFile]=useState<string|null>(null);
  const [preview,setPreview]=useState<string|null>(null),[previewError,setPreviewError]=useState<string|null>(null);
  const base=source==='candidate'&&runId?`/api/runs/${encodeURIComponent(runId)}`:
    `/api/projects/${encodeURIComponent(projectId??'')}`;
  const load=async(next:string)=>{if(!projectId)return;
    try{const row=await request<FileListing>(`${base}/files?path=${encodeURIComponent(next)}`);
      setListing(row);setPath(row.path);
    }catch(error){set({error:String(error)});}};
  useEffect(()=>{if(activeTarget&&activeTarget.source!==source){setSource(activeTarget.source);return;}
    if(source==='candidate'&&!runId){setSource('project');return;}
    setPath('');setListing(null);setFilter('');
    const next=activeTarget?.path??null;
    setSelectedFile(next);
    void load(next?next.split('/').slice(0,-1).join('/'):'');
  },[projectId,runId,source,activeTarget?.id]);
  const fileUrl=(relativePath:string,download=false)=>`${base}/files/content?path=${encodeURIComponent(relativePath)}${download?'&download=1':''}`;
  const selectedEntry=listing?.entries.find(entry=>entry.path===selectedFile&&entry.kind==='file');
  const image=selectedFile&&/\.(png|jpe?g|webp|gif)$/i.test(selectedFile);
  const textFile=selectedFile&&/\.(txt|md|mdx|json|jsonl|ya?ml|toml|xml|csv|tsv|html?|css|scss|js|jsx|mjs|cjs|ts|tsx|py|rb|rs|go|java|swift|kt|c|h|cpp|hpp|sh|zsh|bash|sql|log|svg)$/i.test(selectedFile);
  useEffect(()=>{setPreview(null);setPreviewError(null);
    if(!selectedFile||!selectedEntry||!textFile||selectedEntry.size>1_000_000)return;
    const controller=new AbortController();
    fetch(fileUrl(selectedFile),{signal:controller.signal,credentials:'same-origin'})
      .then(async response=>{if(!response.ok)throw new Error(`Preview unavailable (${response.status})`);return response.text();})
      .then(setPreview).catch(error=>{if(!controller.signal.aborted)setPreviewError(String(error));});
    return()=>controller.abort();
  },[projectId,runId,source,selectedFile,listing]);
  return <div className="panel pad file-panel">
    <div className="section-label">Directory <select aria-label="File source" value={source}
      onChange={e=>{set({fileTarget:null});setSelectedFile(null);setSource(e.target.value as 'project'|'candidate');}}>
      <option value="project">Project</option><option value="candidate" disabled={!runId}>Selected run workspace</option>
    </select></div>
    <div className="file-root" title={listing?.root}>{listing?.root??'Select a project'}</div>
    <div className="inline"><button disabled={!path} onClick={()=>{setSelectedFile(null);void load(path.split('/').slice(0,-1).join('/'));}}>Up</button>
      <button disabled={!projectId} onClick={()=>void load(path)}>Refresh</button>
      <button disabled={!listing} onClick={()=>void navigator.clipboard.writeText(listing!.root)}>Copy root path</button></div>
    {path&&<div className="section-label">/{path}</div>}
    <input aria-label="Filter files" placeholder="Filter files" value={filter} onChange={e=>setFilter(e.target.value)}/>
    {selectedFile&&<div className="file-preview"><div className="file-preview-header"><code>{selectedFile}</code>
      <a href={fileUrl(selectedFile)} target="_blank" rel="noreferrer">Open</a>
      <a href={fileUrl(selectedFile,true)} download={selectedFile.split('/').at(-1)}>Download</a>
      <button className="subtle" onClick={()=>setSelectedFile(null)}>Close</button></div>
      {!selectedEntry?<small>File unavailable in this directory.</small>:
        image?<img src={fileUrl(selectedFile)} alt={selectedFile}/>:
        textFile&&selectedEntry.size<=1_000_000?<pre>{previewError??preview??'Loading…'}</pre>:
        <small>{selectedEntry.size>1_000_000?'Too large for inline preview. Use Open or Download.':'No inline preview for this file type. Use Open or Download.'}</small>}
    </div>}
    {listing?.entries.filter(entry=>entry.name.toLowerCase().includes(filter.toLowerCase())).map(entry=><div className="file-entry" key={entry.path}>
      {entry.kind==='directory'?<button className="row" onClick={()=>{setSelectedFile(null);void load(entry.path);}}>▸ {entry.name}/</button>:
        <><button className="subtle file-name" onClick={()=>setSelectedFile(entry.path)}>{entry.name}</button><small>{entry.size.toLocaleString()} B</small>
          <a href={fileUrl(entry.path)} target="_blank" rel="noreferrer">Open</a>
          <a href={fileUrl(entry.path,true)} download={entry.name}>Download</a>
          <button className="subtle" onClick={()=>void navigator.clipboard.writeText(`${listing.root}/${entry.path}`)}>Copy path</button></>}
    </div>)}
  </div>;
}

const panels = { projects: ProjectPanel, conversation: ConversationPanel, runtime: RuntimePanel, graph: GraphPanel,
  events: EventPanel, inspector: InspectorPanel, agents: AgentPanel,
  memory: MemoryPanel, code: CodePanel, files:FilesPanel };
const labels: Record<keyof typeof panels,string> = { projects:'Projects', conversation:'Conversation', runtime:'Settings', graph:'Graph',
  events:'Events', inspector:'Inspector', agents:'Agents',
  memory:'Memory', code:'Diff',files:'Files' };
const layoutKey = (compact:boolean,wide:boolean) => compact?'personal-harness-layout-compact-v8':
  wide?'personal-harness-layout-wide-v8':'personal-harness-layout-v8';
export function App() {
  useConnection();
  const [api, setApi] = useState<DockviewApi | null>(null);
  const [visible, setVisible] = useState<string[]>([]);
  const [activePanelId,setActivePanelId]=useState<string|null>(null),[maximized,setMaximized]=useState(false);
  const [compact,setCompact]=useState(()=>window.matchMedia('(max-width:800px)').matches);
  const compactRef=useRef(compact),wideRef=useRef(window.matchMedia('(min-width:1500px)').matches),rebuilding=useRef(false);
  const project = useView(v=>v.projects.find(p=>p.id===v.projectId)), connected=useView(v=>v.connected);
  const error=useView(v=>v.error), approvals=useView(v=>v.approvals), fileTarget=useView(v=>v.fileTarget),set=useView(v=>v.set);
  const restore=(dock:DockviewApi,nextCompact:boolean,reset=false)=>{
    rebuilding.current=true;
    try{
      if(!reset){const saved=JSON.parse(localStorage.getItem(layoutKey(nextCompact,wideRef.current))??'null');
        if(saved?.version===1){dock.fromJSON(saved.layout);
          for(const panel of dock.panels){const label=labels[panel.id as keyof typeof panels];if(label)panel.api.setTitle(label);}
          setVisible(dock.panels.map(panel=>panel.id));return;}}
      dock.clear();
      if(nextCompact){
        dock.addPanel({id:'conversation',component:'conversation',title:labels.conversation});
        for(const id of ['projects','events','inspector'] as const)
          dock.addPanel({id,component:id,title:labels[id],position:{referencePanel:'conversation',direction:'within'}});
        dock.getPanel('conversation')?.api.setActive();
      }else{
        dock.addPanel({id:'projects',component:'projects',title:labels.projects});
        dock.addPanel({id:'conversation',component:'conversation',title:labels.conversation,position:{referencePanel:'projects',direction:'right'}});
        dock.addPanel({id:'graph',component:'graph',title:labels.graph,position:{referencePanel:'conversation',direction:'right'}});
        dock.addPanel({id:'events',component:'events',title:labels.events,initialHeight:300,position:{referencePanel:'conversation',direction:'below'}});
        dock.addPanel({id:'inspector',component:'inspector',title:labels.inspector,initialHeight:300,position:{referencePanel:'graph',direction:'below'}});
        if(wideRef.current){
          dock.addPanel({id:'agents',component:'agents',title:labels.agents,position:{referencePanel:'graph',direction:'right'}});
        }
        requestAnimationFrame(()=>{
          dock.getPanel('projects')?.group.api.setSize({width:220});
          if(wideRef.current){
            dock.getPanel('agents')?.group.api.setSize({width:300});
            dock.getPanel('graph')?.group.api.setSize({width:420});
          }else dock.getPanel('graph')?.group.api.setSize({width:Math.min(620,Math.max(300,window.innerWidth*.38))});
        });
      }
      setVisible(dock.panels.map(panel=>panel.id));
    }catch(error){dock.clear();dock.addPanel({id:'conversation',component:'conversation',title:labels.conversation});
      dock.addPanel({id:'projects',component:'projects',title:labels.projects,
        position:{referencePanel:'conversation',direction:nextCompact?'within':'left'}});
      setVisible(dock.panels.map(panel=>panel.id));set({error:`Layout restored to a safe default: ${String(error)}`});
    }finally{rebuilding.current=false;}
  };
  const onReady = (event: DockviewReadyEvent) => {
    const dock = event.api; setApi(dock);
    restore(dock,compactRef.current);
    setActivePanelId(dock.activePanel?.id??null);
    dock.onDidActivePanelChange(()=>setActivePanelId(dock.activePanel?.id??null));
    dock.onDidMaximizedGroupChange(()=>setMaximized(dock.hasMaximizedGroup()));
    dock.onDidLayoutChange(() => { if(rebuilding.current)return;
      localStorage.setItem(layoutKey(compactRef.current,wideRef.current),JSON.stringify({version:1,layout:dock.toJSON()}));
      setVisible(dock.panels.map(p=>p.id)); });
  };
  useEffect(()=>{if(!api||!fileTarget)return;
    const existing=api.getPanel('files');
    if(existing)existing.api.setActive();
    else api.addPanel({id:'files',component:'files',title:labels.files,
      position:api.activePanel?{referencePanel:api.activePanel.id,direction:'within'}:undefined});
  },[api,fileTarget?.id]);
  useEffect(()=>{const media=window.matchMedia('(max-width:800px)'),wideMedia=window.matchMedia('(min-width:1500px)');
    const change=(event:MediaQueryListEvent)=>{
    compactRef.current=event.matches;setCompact(event.matches);if(api)restore(api,event.matches);
    };const changeWide=(event:MediaQueryListEvent)=>{wideRef.current=event.matches;
      if(api&&!compactRef.current)restore(api,false);};
    media.addEventListener('change',change);wideMedia.addEventListener('change',changeWide);
    return()=>{media.removeEventListener('change',change);wideMedia.removeEventListener('change',changeWide);};},[api]);
  const toggle = (id: keyof typeof panels) => { if (!api) return;
    const panel=api.getPanel(id); if (panel) {
      if(api.activePanel?.id===id)panel.api.close();else panel.api.setActive();
    } else api.addPanel({id,component:id,title:labels[id]}); };
  const maximize=()=>{if(!api)return;if(api.hasMaximizedGroup())api.exitMaximizedGroup();
    else if(api.activePanel)api.maximizeGroup(api.activePanel);};
  const switchLayout=()=>{const next=!compact;compactRef.current=next;setCompact(next);if(api)restore(api,next);};
  const reset = () => { localStorage.removeItem(layoutKey(compact,wideRef.current));if(api)restore(api,compact,true); };
  return <div className="app"><header className="topbar"><div className="brand"><img className="mark" src={logo} alt="Personal Harness"/></div>
    <div className="topmeta"><span title={project?.repoPath}>{project?`PROJECT · ${project.displayName||project.repoPath.split('/').at(-1)} · ${project.repoPath}`:'NO PROJECT SELECTED'}</span>
      <b className={connected?'live':'offline'} title="Event stream connection">{connected?'● Connected':'○ Offline'}</b></div>
    <button className="subtle" aria-label={maximized?'Restore panel':'Maximize panel'} disabled={!activePanelId} onClick={maximize}>{maximized?'Restore':'Maximize'}</button>
    <button className="subtle" aria-label={compact?'Show grid layout':'Show compact layout'} onClick={switchLayout}>{compact?'Grid':'Compact'}</button>
    <button className="subtle" aria-label="Reset panel layout" onClick={reset}>Reset</button></header>
    {new URLSearchParams(location.search).get('bench')==='1' && <Suspense fallback={null}><UiDiagnostics/></Suspense>}
    <nav className="toolbar" aria-label="Panels">{(Object.keys(panels) as Array<keyof typeof panels>).map(id=><button key={id}
      className={activePanelId===id?'active':visible.includes(id)?'open':''} aria-label={`${activePanelId===id?'Close':visible.includes(id)?'Focus':'Open'} ${labels[id]} panel`}
      title={`${activePanelId===id?'Close':visible.includes(id)?'Focus':'Open'} ${labels[id]} panel`} onClick={()=>toggle(id)}>
      {labels[id]}{id==='conversation'&&approvals.length>0&&<span className="approval-count"> {approvals.length}</span>}
    </button>)}</nav>
    {error && <div className="error" role="alert">{error}<button onClick={()=>set({error:null})}>Dismiss</button></div>}
    <main><DockviewReact className="dockview-theme-dark" components={panels} onReady={onReady}/></main></div>;
}
