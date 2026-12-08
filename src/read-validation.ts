import type { ApiConversation, ApiConversationSummary, ApiInspection, ApiRun } from './shared-api.ts';

const object=(value:unknown):value is Record<string,unknown>=>
  !!value && typeof value==='object' && !Array.isArray(value);
const string=(value:unknown):value is string=>typeof value==='string';
const nullableString=(value:unknown)=>value===null || string(value);
const nullableNumber=(value:unknown)=>value===null || typeof value==='number';
const rows=(value:unknown,check:(row:unknown)=>boolean)=>Array.isArray(value)&&value.every(check);

const task=(value:unknown)=>object(value)&&string(value.id)&&string(value.state)&&
  string(value.phase)&&nullableNumber(value.selectedMode)&&nullableString(value.parentId)&&
  nullableString(value.candidateCommit)&&nullableString(value.reasonCode);
export const isApiRun=(value:unknown):value is ApiRun=>object(value)&&string(value.id)&&
  string(value.projectId)&&string(value.originalRequest)&&string(value.state)&&
  string(value.createdAt)&&rows(value.tasks,task);

const message=(value:unknown)=>object(value)&&string(value.id)&&
  (value.role==='user'||value.role==='assistant')&&string(value.content)&&
  nullableString(value.runId)&&nullableString(value.runState)&&
  nullableString(value.humanQuestion)&&string(value.createdAt);
export const isApiConversationSummary=(value:unknown):value is ApiConversationSummary=>object(value)&&
  string(value.id)&&string(value.projectId)&&string(value.title)&&
  string(value.createdAt)&&string(value.updatedAt);
export const isApiConversation=(value:unknown):value is ApiConversation=>
  isApiConversationSummary(value)&&rows((value as unknown as Record<string,unknown>).messages,message);

const inspectionTask=(value:unknown)=>object(value)&&string(value.id)&&
  nullableString(value.parentId)&&string(value.phase)&&string(value.state)&&
  nullableString(value.candidateCommit);
const graphNode=(value:unknown)=>object(value)&&string(value.nodeKey)&&
  string(value.request)&&string(value.scope)&&string(value.kind)&&string(value.state)&&
  typeof value.required==='number'&&string(value.dependenciesJson)&&
  nullableNumber(value.selectedMode)&&nullableString(value.childRunId)&&nullableString(value.candidateCommit);
const invocation=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  string(value.role)&&string(value.backend)&&nullableString(value.sessionId)&&
  string(value.status)&&string(value.startedAt)&&nullableString(value.completedAt);
const checkpoint=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  string(value.phase)&&nullableString(value.candidateCommit)&&string(value.createdAt);
const handoff=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  string(value.role)&&nullableString(value.fromSessionId)&&nullableString(value.toSessionId)&&
  string(value.status)&&string(value.trigger)&&string(value.createdAt)&&nullableString(value.activatedAt);
const finding=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  string(value.status)&&string(value.evidenceJson);
const test=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  nullableString(value.candidateCommit)&&string(value.outcome)&&string(value.evidenceJson);
const energy=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  typeof value.delta==='number'&&string(value.policyVersion)&&string(value.evidenceJson);
const resource=(value:unknown)=>object(value)&&string(value.at)&&string(value.sampleJson);
const human=(value:unknown)=>object(value)&&string(value.id)&&string(value.taskId)&&
  string(value.status)&&string(value.question)&&nullableString(value.answer);
export const isApiInspection=(value:unknown):value is ApiInspection=>{
  if(!object(value))return false;
  const parent=value.parentGraphNode,source=value.sourceAmendment;
  return (parent===null || (object(parent)&&string(parent.parentRunId)&&string(parent.nodeKey)))&&
    (source===null || (object(source)&&string(source.id)&&string(source.sourceRunId)&&string(source.content)))&&
    rows(value.tasks,inspectionTask)&&rows(value.graph,graphNode)&&
    rows(value.invocations,invocation)&&rows(value.checkpoints,checkpoint)&&
    rows(value.handoffs,handoff)&&rows(value.findings,finding)&&rows(value.tests,test)&&
    rows(value.energy,energy)&&rows(value.resources,resource)&&rows(value.humanRequests,human);
};
