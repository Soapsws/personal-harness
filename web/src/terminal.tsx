import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent } from 'dockview-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { create } from 'zustand';
import logo from '../../assets/personal-harness-mark.png';
import type { ApiRun as Run, ApiConversation as Conversation, ApiConversationSummary as ConversationSummary, ApiEvent as Event,
  ApiInspection as Inspection } from '../../src/shared-api.ts';
import { isApiEvent } from '../../src/shared-api.ts';
import { isApiRun, isApiConversation, isApiConversationSummary, isApiInspection } from '../../src/read-validation.ts';
const GraphCanvas=lazy(()=>import('./GraphCanvas.tsx'));
const QuotaPlot=lazy(()=>import('./QuotaPlot.tsx'));
const UiDiagnostics=lazy(()=>import('./UiDiagnostics.tsx'));

type Project = { id: string; repoPath: string; createdAt: string };
type Artifact = {id:string;title:string;kind:string;version:number;status:string;summary:string;originKind:string;visibility:string;usageCount:number};
type Diff = {taskId:string;commit:string;diff:string;truncated:boolean};
type ApplyPreview = {status:'ready'|'blocked'|'unavailable'|'applied';reason?:string;head?:string;candidate?:string;files?:string};
type ScopeAmendment = {id:string;runId:string;content:string;createdAt:string;status:'proposed';followUpRunIds:string|null};
type View = { projectId: string | null; runId: string | null; conversationId:string|null;
  selectedInvocationId:string|null;
  draft:string; draftSourceAmendmentId:string|null; executionMode:string; composerBusy:boolean;
  conversations:ConversationSummary[]; conversation:Conversation|null; projects: Project[]; runs: Run[]; run: Run | null;
  inspection: Inspection | null; artifacts: Artifact[]; diff: Diff | null; applyPreview: ApplyPreview | null;
  events: Event[]; connected: boolean; error: string | null; set: (patch: Partial<View>) => void;
  addEvents: (events: Event[]) => void };
const useView = create<View>((set) => ({ projectId: localStorage.getItem('harness-project'),
  runId: localStorage.getItem('harness-run'), conversationId:localStorage.getItem('harness-conversation'),
  selectedInvocationId:null,
  draft:'',draftSourceAmendmentId:null,executionMode:'mock',composerBusy:false,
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
const loadProjects = async () => {const projects=await request<Project[]>('/api/projects');
  const state=useView.getState();
  if(!state.projectId || !projects.some(project=>project.id===state.projectId))
    state.set({projects,projectId:projects.length===1?projects[0].id:null,
      runId:null,conversationId:null,error:null});
  else state.set({projects});};
const loadRuns = async (projectId: string) => {const raw=await request<unknown>(`/api/runs?projectId=${encodeURIComponent(projectId)}`);
  if(!Array.isArray(raw) || !raw.every(isApiRun) || raw.some(run=>run.projectId!==projectId))
    throw new Error('invalid project run list');
  const runs:Run[]=raw;
  if(useView.getState().projectId===projectId){const state=useView.getState();
    state.set({runs,...(!state.runId && runs.length?{runId:runs[0].id}:{})});}};
const loadConversations = async (projectId:string) => {const raw=await request<unknown>(
  `/api/conversations?projectId=${encodeURIComponent(projectId)}`);
  if(!Array.isArray(raw) || !raw.every(isApiConversationSummary) ||
    raw.some(row=>row.projectId!==projectId))throw new Error('invalid project conversation list');
  const conversations:ConversationSummary[]=raw;
  if(useView.getState().projectId===projectId)useView.getState().set({conversations});};
const loadConversation = async (id:string) => {let conversation:Conversation;
  try{const raw=await request<unknown>(`/api/conversations/${encodeURIComponent(id)}`);
    if(!isApiConversation(raw))throw new Error('invalid conversation response');conversation=raw;}
  catch(error){if(String(error).includes('404') && useView.getState().conversationId===id){
    useView.getState().set({conversationId:null,conversation:null});return;}throw error;}
  const state=useView.getState();if(state.conversationId===id){
    if(conversation.projectId!==state.projectId)state.set({conversationId:null,conversation:null});
    else state.set({conversation});}};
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
  useEffect(() => { void loadProjects().catch(error => useView.getState().set({ error: String(error) })); }, []);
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
  useEffect(() => { useView.getState().set({selectedInvocationId:null}); if (runId) {
    void Promise.all([loadRun(runId),loadInspection(runId),loadDiff(runId),loadApplyPreview(runId)])
      .catch(error => {if(useView.getState().runId===runId)useView.getState().set({ error: String(error) });});
  } else useView.getState().set({ run: null, inspection: null, diff: null, applyPreview: null }); }, [runId]);
  useEffect(()=>{if(conversationId) void loadConversation(conversationId).catch(error=>{
    if(useView.getState().conversationId===conversationId)useView.getState().set({error:String(error)});});
    else useView.getState().set({conversation:null});},[conversationId]);
}

function ProjectPanel() {
  const projects = useView(v => v.projects), projectId = useView(v => v.projectId), runs = useView(v => v.runs);
  const conversations=useView(v=>v.conversations),conversationId=useView(v=>v.conversationId);
  const runId = useView(v => v.runId), set = useView(v => v.set);
  const [path, setPath] = useState('');
  const register = async () => {
    try { const row = await request<{projectId:string}>('/api/projects', { method: 'POST', body: JSON.stringify({repoPath:path}) });
      await loadProjects(); set({ projectId: row.projectId, runId: null, conversationId:null }); setPath(''); }
    catch (error) { set({ error: String(error) }); }
  };
  const createConversation=async()=>{if(!projectId)return;try{const row=await request<Conversation>('/api/conversations',{
    method:'POST',body:JSON.stringify({projectId,title:'New conversation'})});
    await loadConversations(projectId);set({conversationId:row.id,runId:null});}catch(error){set({error:String(error)});}};
  return <div className="panel pad"><h2>Projects</h2><div className="inline"><input aria-label="Repository path" placeholder="/path/to/git/repo" value={path} onChange={e=>setPath(e.target.value)}/><button onClick={register}>Add</button></div>
    <div className="section-label">REGISTERED</div>{projects.map(project => <button key={project.id} className={`row ${projectId===project.id?'active':''}`}
      onClick={() => set({ projectId: project.id, runId: null, conversationId:null })}><strong>{project.repoPath.split('/').at(-1)}</strong><small>{project.repoPath}</small></button>)}
    <div className="section-label">CONVERSATIONS <button className="tiny" disabled={!projectId} onClick={()=>void createConversation()}>New</button></div>
    {conversations.map(item=><button key={item.id} className={`row ${conversationId===item.id?'active':''}`}
      onClick={()=>set({conversationId:item.id,runId:null})}><strong>{item.title}</strong><small>{time(item.updatedAt)}</small></button>)}
    <div className="section-label">RUNS</div>{runs.map(run => <button key={run.id} className={`row ${runId===run.id?'active':''}`}
      onClick={() => set({ runId: run.id })}><span><b className={`state ${run.state.toLowerCase()}`}>{run.state}</b> <code>{short(run.id)}</code>
      <em className={`protocol mode-label ${modeTone(run.tasks[0]?.selectedMode??null)}`}>{modeName(run.tasks[0]?.selectedMode??null)}</em></span>
      <small>{run.originalRequest}</small></button>)}
  </div>;
}

function ConversationPanel() {
  const projectId = useView(v => v.projectId), run = useView(v => v.run), set = useView(v => v.set);
  const conversationId=useView(v=>v.conversationId),conversation=useView(v=>v.conversation);
  const prompt=useView(v=>v.draft),sourceAmendmentId=useView(v=>v.draftSourceAmendmentId);
  const mode=useView(v=>v.executionMode),busy=useView(v=>v.composerBusy);
  const setPrompt=(draft:string)=>set({draft}),setMode=(executionMode:string)=>set({executionMode});
  const setBusy=(composerBusy:boolean)=>set({composerBusy});
  const [chatAnswers,setChatAnswers]=useState<Record<string,string>>({});
  const ensureConversation=async()=>{
    if(conversationId)return conversationId;
    const created=await request<Conversation>('/api/conversations',{method:'POST',body:JSON.stringify({
      projectId,title:prompt.trim().slice(0,80) || 'New conversation'})});
    if(projectId) await loadConversations(projectId);
    set({conversationId:created.id});return created.id;
  };
  const ask=async()=>{if(!projectId||!prompt.trim()||busy)return;setBusy(true);
    try{const id=await ensureConversation();await request(`/api/conversations/${encodeURIComponent(id)}/messages`,{
      method:'POST',body:JSON.stringify({message:prompt,messageId:crypto.randomUUID()})});
      set({draft:'',draftSourceAmendmentId:null});await loadConversation(id);}catch(error){set({error:String(error)});}finally{setBusy(false);}};
  const resumeDiscussion=async(messageId:string)=>{if(!conversationId)return;try{
    await request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/resume`,{
      method:'POST',body:JSON.stringify({answer:chatAnswers[messageId]})});
    await loadConversation(conversationId);
  }catch(error){set({error:String(error)});}};
  const interruptDiscussion=async(runId:string)=>{try{await request(`/api/runs/${encodeURIComponent(runId)}/interrupt`,{
    method:'POST'});if(conversationId)await loadConversation(conversationId);
  }catch(error){set({error:String(error)});}};
  const submit = async () => {
    if (!projectId || !prompt.trim() || busy) return;
    setBusy(true);
    try { const id=await ensureConversation();const started = await request<{runId:string}>('/api/runs', { method:'POST', body: JSON.stringify({ projectId,
      request: prompt, key: crypto.randomUUID(), mode: mode==='mock' ? 'mock' : Number(mode),conversationId:id,
      ...(sourceAmendmentId?{sourceAmendmentId}:{}) }) });
      set({ runId: started.runId,draft:'',draftSourceAmendmentId:null });
      await Promise.all([loadRuns(projectId),loadConversation(id)]); }
    catch (error) { set({ error: String(error) }); } finally { setBusy(false); }
  };
  return <div className="conversation"><div className="transcript">
    {conversation?.messages.map(message=><div className={`message ${message.role}`} key={message.id}>
      <div className="section-label">{message.role.toUpperCase()} · {time(message.createdAt)}{message.runId?` · RUN ${short(message.runId)}`:''}</div>
      {message.content}{message.runState && <p>{message.runState}</p>}
      {message.role==='user' && !message.id.startsWith('task_') && message.runState==='RUNNING' && message.runId &&
        <button onClick={()=>void interruptDiscussion(message.runId!)}>Interrupt discussion</button>}
      {message.role==='user' && message.runState==='AWAITING_USER' && <div className="chat-pause">
        <p>{message.humanQuestion ?? 'This discussion is waiting for a resource decision.'}</p>
        <div className="inline"><input aria-label="Resume answer" placeholder="Your answer" value={chatAnswers[message.id]??''}
          onChange={e=>setChatAnswers({...chatAnswers,[message.id]:e.target.value})}/>
          <button disabled={!chatAnswers[message.id]?.trim()} onClick={()=>void resumeDiscussion(message.id)}>Resume discussion</button></div></div>}
      </div>)}
    {run ? <>{!conversation?.messages.some(message=>message.runId===run.id && message.role==='user') &&
      <div className="message user"><div className="section-label">REQUEST · {time(run.createdAt)}</div>{run.originalRequest}</div>}
      <div className="message system"><div className="section-label">RUN {short(run.id)}</div><b className={`state ${run.state.toLowerCase()}`}>{run.state}</b>
      {run.tasks.map(task => <p key={task.id}>{task.phase} · {task.state}{task.reasonCode ? ` · ${task.reasonCode}` : ''}</p>)}
      {run.tasks.some(task=>task.candidateCommit) && <p>Candidate: <code>{run.tasks.find(task=>task.candidateCommit)?.candidateCommit}</code></p>}</div></>
      : !conversation?.messages.length && <div className="empty">Ask a question, or start a task in the selected repository.</div>}
    </div><div className="composer">{sourceAmendmentId && <div className="inline"><small>Follow-up linked to scope change {short(sourceAmendmentId)}. The source run must be terminal.</small>
      <button className="subtle" onClick={()=>set({draftSourceAmendmentId:null})}>Remove link</button></div>}
    <textarea aria-label="Task request" placeholder="Describe work to perform in the selected repository" value={prompt}
      onChange={e=>setPrompt(e.target.value)}/><div className="inline"><select className={`protocol ${modeTone(mode==='mock'?null:Number(mode))}`}
      aria-label="Execution mode" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="mock">Mock demonstration</option><option value="1">Mode 1 · direct</option><option value="2">Mode 2 · review</option>
      <option value="3">Mode 3 · adversarial</option><option value="4">Mode 4 · composition</option></select>
      <button disabled={!projectId || !prompt.trim() || busy} onClick={()=>void ask()}>Ask (live)</button>
      <button disabled={!projectId || !prompt.trim() || busy} onClick={()=>void submit()}>{busy?'Starting…':'Run task'}</button></div></div></div>;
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
  const all=useMemo(()=>{const byId=new Map(older.concat(events).map(event=>[event.id,event]));
    return [...byId.values()].sort((a,b)=>a.sequence-b.sequence);},[older,events]);
  const scoped=useMemo(()=>all.filter(event=>!runId || event.runId===runId),[all,runId]);
  const choices=useMemo(()=>({
    tasks:[...new Set(scoped.map(event=>event.taskId).filter((id):id is string=>!!id))].sort(),
    sources:[...new Set(scoped.map(event=>event.source))].sort(),
    types:[...new Set(scoped.map(event=>event.type))].sort()
  }),[scoped]);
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
      <option value="">All sources</option>{choices.sources.map(source=><option key={source} value={source}>{source}</option>)}</select>
    <select aria-label="Filter event type" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}>
      <option value="">All types</option>{choices.types.map(type=><option key={type} value={type}>{type}</option>)}</select>
    <button disabled={!all.length||loadingOlder||exhausted||older.length>=5000}
    onClick={()=>void loadOlder()}>{loadingOlder?'Loading…':'Older'}</button><span>{rows.length} shown</span></div>
    <div ref={parent} className="event-scroll"><div style={{height:virtual.getTotalSize(),position:'relative'}}>
      {virtual.getVirtualItems().map(item => { const event=rows[item.index]; return <button key={event.id}
        className={`event-row ${selectedId===event.id?'active':''}`} style={{position:'absolute',top:item.start,height:item.size,width:'100%'}}
        onClick={()=>setSelectedId(event.id)}><code>{event.sequence}</code><time>{time(event.at)}</time>
        <span className={`protocol ${eventTone(event.type)}`}>{event.type}</span>
        <small className={`protocol ${event.source==='mock'?'tone-green':event.source==='engine'?'tone-muted':'tone-cyan'}`}>{event.source}</small></button>; })}
    </div></div>{selected && <div className="event-detail"><div><strong>{selected.type}</strong><button className="subtle"
      aria-label="Close event detail" onClick={()=>setSelectedId(null)}>×</button></div>
      <small>#{selected.sequence} · {new Date(selected.at).toLocaleString()} · {selected.source}</small>
      <small>Run {short(selected.runId)} · Task {short(selected.taskId)}</small>
      <pre>{JSON.stringify(selected.payload,null,2)}</pre></div>}</div>;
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
  return <div className="panel pad"><h2>Run inspector</h2>{run ? <>
    <div className="inspector-run"><code title={run.id}>{short(run.id)}</code><span title={run.originalRequest}>{run.originalRequest}</span></div>
    <div className="overview-grid">
      <div><small>STATE</small><b className={`state ${run.state.toLowerCase()}`}>{run.state}</b></div>
      <div><small>PROTOCOL</small><b className={`protocol ${modeTone(primary?.selectedMode??null)}`}>{modeName(primary?.selectedMode??null)}</b></div>
      <div><small>TASKS</small><b>{completed}/{run.tasks.length} final</b></div>
      <div><small>AGENTS</small><b>{inspection?.invocations.length??0}</b></div>
      <div><small>TESTS</small><b className="tone-green">{inspection?.tests.length??0}</b></div>
      <div><small>FINDINGS</small><b className={openFindings?'tone-danger':''}>{openFindings} open</b></div>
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
      <div className="section-label">TASK CHECKPOINTS</div>{checkpoints.length?checkpoints.map(item=><div className="detail" key={item.id}>
        <span>{item.phase}</span><small>{time(item.createdAt)}{item.candidateCommit?` · ${short(item.candidateCommit)}`:''}</small></div>):
        <small>No recorded checkpoints for this task.</small>}
      <div className="section-label">THREAD HANDOFFS</div>{handoffs.length?handoffs.map(item=><div className="detail stack" key={item.id}>
        <div><b>{item.status}</b><small>{time(item.createdAt)}</small></div>
        <small>{short(item.fromSessionId)} → {short(item.toSessionId)} · {item.trigger}</small></div>):
        <small>No recorded handoff for this role.</small>}
      <div className="section-label">RECENT TASK EVENTS</div>{taskEvents.length?taskEvents.map(event=><div className="detail" key={event.id}>
        <code>#{event.sequence}</code><span>{event.type}</span><small>{time(event.at)}</small></div>):
        <small>No task events in the recent cache.</small>}
      <small>Public role transcript unavailable; showing recorded status and evidence.</small></div>}
    <div className="section-label">TASKS</div>{run.tasks.map(task=><div className="detail" key={task.id}><code>{short(task.id)}</code>
      <span className={`protocol ${modeTone(task.selectedMode)}`}>{task.phase}</span><b className={`state ${task.state.toLowerCase()}`}>{task.state}</b>
      {task.candidateCommit && <small>Commit {short(task.candidateCommit)}</small>}</div>)}
    {!!inspection?.invocations.length && <><div className="section-label">RECENT AGENTS</div>{inspection.invocations.slice(-3).map(item=><div className="detail" key={item.id}>
      <span className="tone-blue">{item.role}</span><small>{short(item.taskId)}</small><b className={`state ${item.status.toLowerCase()}`}>{item.status}</b></div>)}</>}
    {primary?.candidateCommit && <div className="metric"><span>CANDIDATE</span><code>{short(primary.candidateCommit)}</code></div>}</>:
    <div className="empty">Select a run to inspect its tasks and evidence.</div>}</div>;
}

function AgentPanel() {
  const inspection = useView(v=>v.inspection),selectedInvocationId=useView(v=>v.selectedInvocationId),set=useView(v=>v.set);
  return <div className="panel pad"><h2>Agents</h2>{inspection?.invocations.length ? inspection.invocations.map(item=><button
    className={`detail stack agent-row ${selectedInvocationId===item.id?'active':''}`} key={item.id}
    onClick={()=>set({selectedInvocationId:item.id})}>
    <div><strong>{item.role}</strong> <b className={`state ${item.status.toLowerCase()}`}>{item.status}</b></div>
    <small>Task {short(item.taskId)} · Session {short(item.sessionId)} · {time(item.startedAt)}</small></button>) :
    <div className="empty">No recorded agent invocations for this run.</div>}</div>;
}

function ResourcePanel() {
  const inspection=useView(v=>v.inspection);
  const quota=inspection?.resources.map(row=>({at:row.at,sample:JSON.parse(row.sampleJson)})).find(row=>row.sample.kind==='account_quota');
  const energy=inspection?.energy.reduce((sum,row)=>sum+row.delta,0);
  return <div className="panel pad"><h2>Resources & adversarial monitor</h2>
    <div className="metric"><span>ACCOUNT QUOTA</span><b>{quota ? `reported ${time(quota.at)}`:'unknown'}</b></div>
    <Suspense fallback={<p className="muted">Loading chart…</p>}><QuotaPlot samples={inspection?.resources ?? []}/></Suspense>
    {quota?.sample.windows?.map((window:{id:string;usedPercent:number;resetsAt:string|null})=><div className="metric" key={window.id}>
      <span>{window.id}</span><b>{window.usedPercent.toFixed(1)}% used</b><small>{window.resetsAt?`resets ${time(window.resetsAt)}`:'reset unknown'}</small></div>)}
    <div className="metric"><span>ENERGY DELTAS</span><b>{energy ?? 'unknown'}</b></div>
    <div className="section-label">RECENT ENERGY EVENTS</div>{inspection?.energy.slice(-20).map(row=><div className="detail" key={row.id}>
      <code>{short(row.taskId)}</code><b>{row.delta>0?'+':''}{row.delta}</b><small>{row.policyVersion}</small></div>)}
    {!inspection && <div className="empty">Select a run to inspect measured resources.</div>}</div>;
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
  return <div className="panel pad"><h2>Artifact memory</h2><input className="wide" aria-label="Search memory" placeholder="Search title, summary or strategy"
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

function TestingPanel() {
  const inspection=useView(v=>v.inspection);
  return <div className="panel pad"><h2>Tests & findings</h2><div className="metric"><span>RECORDED TEST EVIDENCE</span><b>{inspection?.tests.length ?? '—'}</b></div>
    <div className="metric"><span>OPEN FINDINGS</span><b>{inspection?.findings.filter(item=>item.status==='open').length ?? '—'}</b></div>
    <div className="section-label">TEST RESULTS</div>{inspection?.tests.map(item=><div className="detail" key={item.id}>
      <code>{short(item.taskId)}</code><span>{item.outcome}</span><small title={item.evidenceJson}>Evidence</small></div>)}
    <div className="section-label">FINDINGS</div>{inspection?.findings.map(item=><div className="detail" key={item.id}>
      <code>{short(item.id)}</code><span>{item.status}</span><small title={item.evidenceJson}>Evidence</small></div>)}
    {!inspection && <div className="empty">Select a run to inspect test evidence.</div>}</div>;
}

function ControlsPanel() {
  const inspection=useView(v=>v.inspection), runId=useView(v=>v.runId), run=useView(v=>v.run), set=useView(v=>v.set);
  const applyPreview=useView(v=>v.applyPreview);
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
  const apply = async () => { if(!runId || applyPreview?.status!=='ready' || !applyPreview.head || !applyPreview.candidate) return;
    if(!window.confirm(`Fast-forward the clean primary checkout from ${short(applyPreview.head)} to ${short(applyPreview.candidate)}?\n\n${applyPreview.files ?? ''}`)) return;
    try { await request(`/api/runs/${encodeURIComponent(runId)}/apply`,{method:'POST',body:JSON.stringify({
      expectedHead:applyPreview.head,expectedCandidate:applyPreview.candidate,confirmation:'APPLY'})});
      await loadApplyPreview(runId); } catch(error){set({error:String(error)});} };
  return <div className="panel pad"><h2>Human controls</h2><p className="muted">Answers are durable. Only safe paused checkpoints can resume automatically.</p>
    {canResume && <button onClick={()=>void resume()}>Resume run</button>}
    {canRetryMode4 && <button onClick={()=>void retryMode4()}>Start Mode 4 recovery attempt</button>}
    {canInterrupt && <button onClick={()=>void interrupt()}>Interrupt active run</button>}
    {canCancel && <button onClick={()=>void cancel()}>Cancel paused run</button>}
    <div className="section-label">SCOPE CHANGES</div>
    <p className="muted">A recorded change does not alter the current run. Interrupt it if needed, then review a new task in Conversation.</p>
    {run && <><textarea className="wide" aria-label="Proposed scope change" placeholder="Describe the requested change"
      value={amendment} onChange={event=>setAmendment(event.target.value)} maxLength={4000}/>
      <button disabled={!amendment.trim()} onClick={()=>void recordAmendment()}>Record proposed change</button></>}
    {amendments.map(item=><div className="detail stack" key={item.id}><small>{time(item.createdAt)} · Proposed for run {short(item.runId)}</small>
      <p>{item.content}</p>{item.followUpRunIds && <small>Follow-up runs: {item.followUpRunIds.split(',').map(short).join(', ')}</small>}
      <button onClick={()=>draftFollowUp(item)}>Draft new task from change</button></div>)}
    {drafted && <p className="muted">Draft copied to Conversation. Review it and select an execution mode before starting the new task.</p>}
    <div className="section-label">APPLY ACCEPTED CANDIDATE</div>
    {applyPreview?.status==='ready' ? <><p className="muted">Primary HEAD {short(applyPreview.head)} → candidate {short(applyPreview.candidate)}</p>
      <button onClick={()=>void apply()}>Review and apply</button></> : <p className="muted">{applyPreview?.reason ??
      (applyPreview?.status==='applied'?'Candidate already applied.':'No accepted candidate selected.')}</p>}
    {inspection?.humanRequests.length ? inspection.humanRequests.map(item=><div className="detail stack" key={item.id}>
      <div><b className={`state ${item.status}`}>{item.status}</b> <code>{short(item.taskId)}</code></div><p>{item.question}</p>
      {item.status==='pending' ? <div className="inline"><input aria-label={`Answer ${short(item.id)}`} value={answers[item.id]??''}
        onChange={e=>setAnswers({...answers,[item.id]:e.target.value})}/><button disabled={!answers[item.id]?.trim()} onClick={()=>void answer(item.id)}>Answer</button></div>
      : <small>Answer: {item.answer}</small>}</div>) : <div className="empty">No pending questions for this run.</div>}</div>;
}

function CodePanel() {
  const diff=useView(v=>v.diff), run=useView(v=>v.run);
  return <div className="panel pad"><h2>Codebase & candidate diff</h2>{diff ? <><div className="metric"><span>COMMIT</span><code>{diff.commit}</code></div>
    {diff.truncated && <p className="muted">Diff truncated at 200,000 characters.</p>}
    <pre className="diff">{diff.diff || 'Candidate commit has no textual diff.'}</pre></>:
    <div className="empty">{run?'No candidate diff is available for this run.':'Select a run to inspect candidate changes.'}</div>}</div>;
}

const panels = { projects: ProjectPanel, conversation: ConversationPanel, graph: GraphPanel,
  events: EventPanel, inspector: InspectorPanel, agents: AgentPanel, resources: ResourcePanel,
  memory: MemoryPanel, testing: TestingPanel, controls: ControlsPanel, code: CodePanel };
const labels: Record<keyof typeof panels,string> = { projects:'Projects & runs', conversation:'Conversation', graph:'Execution graph',
  events:'Event stream', inspector:'Inspector', agents:'Agents', resources:'Resources',
  memory:'Memory', testing:'Tests', controls:'Controls', code:'Codebase' };
const layoutKey = (compact:boolean,wide:boolean) => compact?'personal-harness-layout-compact-v6':
  wide?'personal-harness-layout-wide-v6':'personal-harness-layout-v6';
export function App() {
  useConnection();
  const [api, setApi] = useState<DockviewApi | null>(null);
  const [visible, setVisible] = useState<string[]>([]);
  const [activePanelId,setActivePanelId]=useState<string|null>(null),[maximized,setMaximized]=useState(false);
  const [compact,setCompact]=useState(()=>window.matchMedia('(max-width:800px)').matches);
  const compactRef=useRef(compact),wideRef=useRef(window.matchMedia('(min-width:1500px)').matches),rebuilding=useRef(false);
  const project = useView(v=>v.projects.find(p=>p.id===v.projectId)), connected=useView(v=>v.connected);
  const run=useView(v=>v.run),eventCount=useView(v=>v.events.length);
  const error=useView(v=>v.error), set=useView(v=>v.set);
  const restore=(dock:DockviewApi,nextCompact:boolean,reset=false)=>{
    rebuilding.current=true;
    try{
      if(!reset){const saved=JSON.parse(localStorage.getItem(layoutKey(nextCompact,wideRef.current))??'null');
        if(saved?.version===1){dock.fromJSON(saved.layout);setVisible(dock.panels.map(panel=>panel.id));return;}}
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
          dock.addPanel({id:'resources',component:'resources',title:labels.resources,initialHeight:300,
            position:{referencePanel:'agents',direction:'below'}});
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
  return <div className="app"><header className="topbar"><div className="brand"><img className="mark" src={logo} alt=""/><strong>PERSONAL HARNESS</strong><small>TERMINAL</small></div>
    <div className="topmeta"><span>{project?.repoPath ?? 'No project selected'}</span><b className={connected?'live':'offline'}>{connected?'● LIVE':'○ OFFLINE'}</b></div>
    <button className="subtle" disabled={!activePanelId} onClick={maximize}>{maximized?'Restore panel':'Maximize panel'}</button>
    <button className="subtle" onClick={switchLayout}>{compact?'Workstation':'Compact'}</button>
    <button className="subtle" onClick={reset}>Reset layout</button></header>
    {new URLSearchParams(location.search).get('bench')==='1' && <Suspense fallback={null}><UiDiagnostics/></Suspense>}
    <nav className="toolbar"><span className="section-label">PANELS</span>{(Object.keys(panels) as Array<keyof typeof panels>).map(id=><button key={id}
      className={visible.includes(id)?'selected':''} onClick={()=>toggle(id)}>{labels[id]}</button>)}</nav>
    {error && <div className="error" role="alert">{error}<button onClick={()=>set({error:null})}>Dismiss</button></div>}
    <main><DockviewReact className="dockview-theme-dark" components={panels} onReady={onReady}/></main>
    <footer><span>{run?`RUN ${short(run.id)} · ${run.state}`:'No run selected'}</span>
      <span>{eventCount} events in cache</span></footer></div>;
}
