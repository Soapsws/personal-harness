// The same command shapes are available to the local client and the API boundary.
// Fastify validates these before a handler can create a run or change persisted state.
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required
});

export const commandSchemas = {
  registerProject: object({ repoPath: text(4096) }, ['repoPath']),
  createConversation: object({ projectId: text(200), title: text(120) }, ['projectId']),
  discuss: object({ message: text(32_000), messageId: { ...text(100), pattern: '^[a-zA-Z0-9_-]+$' } },
    ['message', 'messageId']),
  resumeDiscussion: object({ answer: text(4000) }, ['answer']),
  startRun: object({ projectId: text(200), request: text(32_000), key: text(200),
    mode: { enum: [1, 2, 3, 4, 'mock'] }, conversationId: text(200), sourceAmendmentId:text(100) },
    ['projectId', 'request', 'key', 'mode']),
  answerHuman: object({ answer: text(4000) }, ['answer']),
  retryRun: object({ key: text(200) }, ['key']),
  proposeAmendment: object({ id: { ...text(100), pattern: '^[a-zA-Z0-9_-]+$' },
    content: text(4000) }, ['id', 'content']),
  applyRun: object({ expectedHead: { ...text(40), maxLength: 40, pattern: '^[0-9a-f]{40}$' },
    expectedCandidate: { ...text(40), maxLength: 40, pattern: '^[0-9a-f]{40}$' },
    confirmation: { const: 'APPLY' } }, ['expectedHead', 'expectedCandidate', 'confirmation'])
} as const;
