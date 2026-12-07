import { createInterface } from 'node:readline';

let nextThread = 1;
let nextTurn = 1;
let approval = null;
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ id: msg.id, result: { platformOs: 'test' } });
  else if (msg.method === 'thread/start') send({ id: msg.id, result: { thread: {
    id: `thread-${nextThread++}`, config: msg.params.config ?? null,
    receivedHarnessFlag: Object.hasOwn(msg.params,'allowHarnessTools') } } });
  else if (msg.method === 'thread/resume') send({ id: msg.id, result: { thread: {
    id: msg.params.threadId, config: msg.params.config ?? null,
    receivedHarnessFlag: Object.hasOwn(msg.params,'allowHarnessTools') } } });
  else if (msg.method === 'turn/start') {
    const turnId = `turn-${nextTurn++}`;
    send({ id: msg.id, result: { turn: { id: turnId } } });
    send({ method: 'turn/started', params: { threadId: msg.params.threadId, turn: { id: turnId } } });
    if (msg.params.input[0].text === 'approval') {
      approval = { threadId: msg.params.threadId, turnId };
      send({ id: 999, method: 'item/fileChange/requestApproval', params: approval });
    } else if (msg.params.input[0].text === 'permissions') {
      approval = { threadId: msg.params.threadId, turnId, kind:'permissions' };
      send({ id: 999, method: 'item/permissions/requestApproval', params: {
        ...approval,permissions:{network:{enabled:true},fileSystem:null},cwd:'/fixture',reason:'fixture' } });
    } else if (msg.params.input[0].text === 'mcpApproval') {
      approval = { threadId: msg.params.threadId, turnId, kind:'mcp',
        approvalPolicy:msg.params.approvalPolicy };
      send({ id: 999, method:'mcpServer/elicitation/request', params:{
        threadId:msg.params.threadId,turnId,serverName:'harness_browser',
        environmentId:null,mode:'form',_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'browser_tabs'},
        message:'Approve browser_tabs',
        requestedSchema:{type:'object',properties:{}}
      } });
    } else {
      const text=msg.params.input[0].text.startsWith('options') ? JSON.stringify({
        model:msg.params.model,effort:msg.params.effort,approvalPolicy:msg.params.approvalPolicy,
        inputTypes:msg.params.input.map(item=>item.type)}) : msg.params.input[0].text;
      send({ method: 'item/completed', params: { threadId: msg.params.threadId, turnId, item: { type: 'agentMessage', text } } });
      send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: turnId, status: 'completed', error: null } } });
    }
  } else if (msg.id === 999 && approval) {
    send({ method: 'item/completed', params: { threadId: approval.threadId, turnId: approval.turnId, item: {
      type: 'agentMessage', text: approval.kind==='permissions'||approval.kind==='mcp'
        ?JSON.stringify(approval.kind==='mcp'?{...msg.result,approvalPolicy:approval.approvalPolicy}:msg.result)
        :msg.result.decision } } });
    send({ method: 'turn/completed', params: { threadId: approval.threadId, turn: { id: approval.turnId, status: 'completed', error: null } } });
    approval = null;
  }
});
