// The same command shapes are available to the local client and the API boundary.
// Fastify validates these before a handler can create a run or change persisted state.
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const maybeEmptyText = (maxLength: number) => ({ type: 'string', maxLength });
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required
});

export const commandSchemas = {
  registerProject: object({ repoPath: text(4096) }, ['repoPath']),
  combineProjects: object({ projectIds: { type: 'array', items: text(200), minItems: 2,
    maxItems: 8, uniqueItems: true } }, ['projectIds']),
  createFolder: object({kind:{enum:['projects','conversations']},projectId:text(200),
    parentId:text(100),name:text(80)},['kind','name']),
  updateFolder: object({name:text(80),parentId:{anyOf:[text(100),{type:'null'}]}},[]),
  updateProjectOrganization: object({folderId:{anyOf:[text(100),{type:'null'}]},
    displayName:{anyOf:[text(120),{type:'null'}]},instructions:{type:'string',maxLength:16000}},
    ['folderId','displayName','instructions']),
  projectRuntimeDefaults: object({model:{type:'string',maxLength:100},effort:{type:'string',maxLength:40},
    approvalPolicy:{enum:['never','on-request']},appId:{type:'string',maxLength:200},
    toolIds:{type:'array',items:{enum:['browser','studio','mac']},maxItems:3,uniqueItems:true}},
    ['model','effort','approvalPolicy','appId','toolIds']),
  updateConversationOrganization: object({folderId:{anyOf:[text(100),{type:'null'}]}},['folderId']),
  uploadAttachment: object({projectId:text(200),name:text(160),mime:text(100),
    dataBase64:text(4_000_000)},['projectId','name','mime','dataBase64']),
  answerApproval: object({decision:{enum:['accept','acceptForSession','decline','cancel']}},
    ['decision']),
  createConversation: object({ projectId: text(200), title: text(120) }, ['projectId']),
  renameConversation: object({title:text(120)},['title']),
  discuss: object({ message: text(32_000), messageId: { ...text(100), pattern: '^[a-zA-Z0-9_-]+$' },
    model:maybeEmptyText(100),effort:maybeEmptyText(40),approvalPolicy:{enum:['never','on-request']},appId:maybeEmptyText(200),
    toolIds:{type:'array',items:{enum:['browser','studio','mac']},maxItems:3,uniqueItems:true},
    attachmentIds:{type:'array',items:text(100),maxItems:4} },
    ['message', 'messageId']),
  resumeDiscussion: object({ answer: text(4000) }, ['answer']),
  createPlan: object({ projectId:text(200),request:text(32_000),conversationId:text(200),
    sourceAmendmentId:text(100),model:maybeEmptyText(100),effort:maybeEmptyText(40),
    approvalPolicy:{enum:['never','on-request']},appId:maybeEmptyText(200),
    toolIds:{type:'array',items:{enum:['browser','studio','mac']},maxItems:3,uniqueItems:true},
    attachmentIds:{type:'array',items:text(100),maxItems:4}},['projectId','request']),
  revisePlan: object({feedback:text(8000),revision:{type:'integer',minimum:1}},['feedback','revision']),
  startRun: object({ projectId: text(200), request: text(32_000), key: text(200),
    mode: { enum: [1, 2, 3, 4, 'mock'] }, conversationId: text(200), sourceAmendmentId:text(100),
    planId:text(100),planRevision:{type:'integer',minimum:1},confirmation:{const:'RUN'},
    model:maybeEmptyText(100),effort:maybeEmptyText(40),approvalPolicy:{enum:['never','on-request']},appId:maybeEmptyText(200),
    toolIds:{type:'array',items:{enum:['browser','studio','mac']},maxItems:3,uniqueItems:true},
    attachmentIds:{type:'array',items:text(100),maxItems:4} },
    ['projectId', 'request', 'key', 'mode']),
  answerHuman: object({ answer: text(4000) }, ['answer']),
  retryRun: object({ key: text(200) }, ['key']),
  proposeAmendment: object({ id: { ...text(100), pattern: '^[a-zA-Z0-9_-]+$' },
    content: text(4000) }, ['id', 'content']),
  applyRun: object({ expectedHead: { ...text(40), maxLength: 40, pattern: '^[0-9a-f]{40}$' },
    expectedCandidate: { ...text(40), maxLength: 40, pattern: '^[0-9a-f]{40}$' },
    confirmation: { const: 'APPLY' } }, ['expectedHead', 'expectedCandidate', 'confirmation'])
} as const;
