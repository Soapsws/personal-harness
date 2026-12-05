import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppServer } from '../src/spike.ts';

test('app-server interruption stops the active turn and rejects later turns', async () => {
  const root=mkdtempSync(join(tmpdir(),'harness-app-server-'));
  const script=join(root,'server.cjs');
  writeFileSync(script, `const {createInterface}=require('node:readline');
const send=value=>process.stdout.write(JSON.stringify(value)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{
  const message=JSON.parse(line);
  if(message.method==='turn/start'){
    send({id:message.id,result:{turn:{id:'turn-fixture'}}});
    send({method:'turn/started',params:{threadId:message.params.threadId,turn:{id:'turn-fixture'}}});
  }else if(message.method==='turn/interrupt'){
    send({id:message.id,result:{}});
    send({method:'turn/completed',params:{threadId:message.params.threadId,turn:{id:message.params.turnId,status:'interrupted'}}});
  }
});`);
  const server=new AppServer(process.execPath,[script]);
  try{
    const turn=server.turn('thread-fixture','wait','.',3000);
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('fixture turn did not start')),3000);
      const check=setInterval(()=>{if(server.events.some(event=>event.method==='turn/started')){
        clearInterval(check);clearTimeout(timeout);resolve();}},10);
    });
    await server.interruptActiveTurns();
    await assert.rejects(turn,/interrupted by user/);
    await assert.rejects(server.turn('thread-fixture','later','.',3000),/interrupted by user/);
  }finally{await server.close();rmSync(root,{recursive:true,force:true});}
});
