import { createInterface } from 'node:readline';

let nextThread = 1;
let nextTurn = 1;
let approval = null;
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ id: msg.id, result: { platformOs: 'test' } });
  else if (msg.method === 'thread/start') send({ id: msg.id, result: { thread: { id: `thread-${nextThread++}` } } });
  else if (msg.method === 'turn/start') {
    const turnId = `turn-${nextTurn++}`;
    send({ id: msg.id, result: { turn: { id: turnId } } });
    send({ method: 'turn/started', params: { threadId: msg.params.threadId, turn: { id: turnId } } });
    if (msg.params.input[0].text === 'approval') {
      approval = { threadId: msg.params.threadId, turnId };
      send({ id: 999, method: 'item/fileChange/requestApproval', params: approval });
    } else {
      send({ method: 'item/completed', params: { threadId: msg.params.threadId, turnId, item: { type: 'agentMessage', text: msg.params.input[0].text } } });
      send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: turnId, status: 'completed', error: null } } });
    }
  } else if (msg.id === 999 && approval) {
    send({ method: 'item/completed', params: { threadId: approval.threadId, turnId: approval.turnId, item: { type: 'agentMessage', text: msg.result.decision } } });
    send({ method: 'turn/completed', params: { threadId: approval.threadId, turn: { id: approval.turnId, status: 'completed', error: null } } });
    approval = null;
  }
});
