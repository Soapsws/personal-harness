import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { buildServer } from '../src/server.ts';

// Local browser fixture. It runs only the mock backend and makes no model call.
const option=(name:string)=>{const index=process.argv.indexOf(name);return index<0?undefined:process.argv[index+1];};
const dataDir=option('--data-dir'),repo=option('--repo');
if(!dataDir || !repo)throw new Error('--data-dir and --repo are required');
const port=Number(option('--port')??'8787');
if(!Number.isSafeInteger(port) || port<1 || port>65535)throw new Error('invalid --port');
const delayMs=Number(option('--delay-ms')??'8000');
if(!Number.isSafeInteger(delayMs) || delayMs<1 || delayMs>30000)throw new Error('invalid --delay-ms');
const store=new Store(loadConfig({dataDir}));
const projectId=store.registerProject(repo);
const {app,shutdown,accessToken}=await buildServer(store,randomBytes(32).toString('hex'),undefined,
  ()=>({run:async(_prompt,emit)=>{emit('fixture.started',{});
    await new Promise(resolve=>setTimeout(resolve,delayMs));
    emit('fixture.completed',{});return {status:'completed' as const,text:'fixture complete'};}}));
try{
  await app.listen({host:'127.0.0.1',port});
  const address=app.server.address(),actualPort=typeof address==='object'&&address?address.port:port;
  console.log(`Open http://127.0.0.1:${actualPort}/auth?token=${accessToken}`);
  console.log(`Fixture project ${projectId}`);
  const stop=async()=>{try{await shutdown();}finally{store.close();}};
  process.once('SIGINT',()=>{void stop();});process.once('SIGTERM',()=>{void stop();});
}catch(error){await app.close();store.close();throw error;}
