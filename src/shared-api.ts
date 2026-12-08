// Dependency-free read-model contracts shared by the local service and browser.
// Runtime command validation lives in api-contracts.ts; these types catch drift at build time.
export type ApiTask = { id:string; state:string; phase:string; selectedMode:number|null; parentId:string|null;
  candidateCommit:string|null; reasonCode:string|null };
export type ApiRun = { id:string; projectId:string; originalRequest:string; state:string; createdAt:string;
  tasks:ApiTask[] };
export type ApiConversationSummary = {id:string;projectId:string;title:string;createdAt:string;
  updatedAt:string;folderId?:string|null};
export type ApiConversation = ApiConversationSummary & {
  messages:Array<{id:string;role:'user'|'assistant';content:string;runId:string|null;runState:string|null;
    humanQuestion:string|null;createdAt:string}>};
export type ApiEvent = {id:string;sequence:number;at:string;projectId:string;runId:string|null;
  taskId:string|null;type:string;source:string;payload:Record<string,unknown>};
export const isApiEvent=(value:unknown):value is ApiEvent=>{
  if(!value || typeof value!=='object' || Array.isArray(value))return false;
  const row=value as Record<string,unknown>;
  const optionalId=(id:unknown)=>id===null || typeof id==='string';
  return typeof row.id==='string' && row.id.length>0 && Number.isSafeInteger(row.sequence) &&
    (row.sequence as number)>0 && typeof row.at==='string' && typeof row.projectId==='string' &&
    optionalId(row.runId) && optionalId(row.taskId) && typeof row.type==='string' &&
    typeof row.source==='string' && !!row.payload && typeof row.payload==='object' && !Array.isArray(row.payload);
};
export type ApiInspection = {
  tasks:Array<{id:string;parentId:string|null;phase:string;state:string;candidateCommit:string|null}>;
  parentGraphNode:{parentRunId:string;nodeKey:string}|null;
  sourceAmendment:{id:string;sourceRunId:string;content:string}|null;
  graph:Array<{nodeKey:string;request:string;scope:string;kind:string;state:string;required:number;
    dependenciesJson:string;selectedMode:number|null;childRunId:string|null;candidateCommit:string|null}>;
  invocations:Array<{id:string;taskId:string;role:string;backend:string;sessionId:string|null;status:string;
    startedAt:string;completedAt:string|null}>;
  checkpoints:Array<{id:string;taskId:string;phase:string;candidateCommit:string|null;createdAt:string}>;
  handoffs:Array<{id:string;taskId:string;role:string;fromSessionId:string|null;toSessionId:string|null;
    status:string;trigger:string;createdAt:string;activatedAt:string|null}>;
  findings:Array<{id:string;taskId:string;status:string;evidenceJson:string}>;
  tests:Array<{id:string;taskId:string;candidateCommit:string|null;outcome:string;evidenceJson:string}>;
  energy:Array<{id:string;taskId:string;delta:number;policyVersion:string;evidenceJson:string}>;
  resources:Array<{at:string;sampleJson:string}>;
  humanRequests:Array<{id:string;taskId:string;status:string;question:string;answer:string|null}>;
};
