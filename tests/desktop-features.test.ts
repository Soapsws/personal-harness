import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { loadConfig } from '../src/config.ts';
import { OrganizationService } from '../src/organization.ts';
import { AttachmentService } from '../src/attachments.ts';
import { ApprovalBroker } from '../src/approval-broker.ts';

function fixture() {
  const root=mkdtempSync(join(tmpdir(),'harness-features-'));
  const repo=join(root,'repo');mkdirSync(repo);
  const git=(...args:string[])=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
  git('init','-q');git('config','user.name','Fixture');
  git('config','user.email','fixture@example.invalid');
  writeFileSync(join(repo,'README.md'),'fixture\n');git('add','README.md');git('commit','-qm','initial');
  const store=new Store(loadConfig({dataDir:join(root,'data')}));
  return {store,root,repo,close:()=>{store.close();rmSync(root,{recursive:true,force:true});}};
}

test('organization isolates project and conversation folders and rejects cycles',()=>{
  const f=fixture();
  try {
    const first=f.store.registerProject(f.repo);
    const secondRepo=join(f.root,'other');mkdirSync(secondRepo);
    execFileSync('git',['-C',secondRepo,'init','-q']);
    const second=f.store.registerProject(secondRepo);
    const org=new OrganizationService(f.store);
    const projects=org.create('projects',null,'Research');
    const child=org.create('projects',null,'Experiments',projects.id);
    assert.throws(()=>org.moveFolder(projects.id,child.id),/cycle/);
    assert.equal(org.setProject(first,projects.id,'First','Review sources').folderId,projects.id);
    const firstChat=org.create('conversations',first,'Work');
    const secondChat=org.create('conversations',second,'Work');
    assert.throws(()=>org.create('conversations',first,'Wrong scope',secondChat.id),/scope/);
    assert.throws(()=>org.setProject(second,firstChat.id,null,''),/scope/);
  } finally { f.close(); }
});

test('attachments enforce project scope, content hash and text/image validation',()=>{
  const f=fixture();
  try {
    const first=f.store.registerProject(f.repo);
    const secondRepo=join(f.root,'other');mkdirSync(secondRepo);
    execFileSync('git',['-C',secondRepo,'init','-q']);
    const second=f.store.registerProject(secondRepo);
    const attachments=new AttachmentService(f.store);
    const saved=attachments.save(first,'notes.md','text/plain',Buffer.from('hello').toString('base64'));
    const input=attachments.inputs(first,[saved.id]);
    assert.deepEqual(input.map(item=>item.type),['text']);
    assert.deepEqual(input[0].type==='text'?input[0].text_elements:null,[]);
    assert.throws(()=>attachments.inputs(second,[saved.id]),/unknown project attachment/);
    assert.throws(()=>attachments.inputs(first,[saved.id,saved.id]),/invalid attachment list/);
    assert.throws(()=>attachments.save(first,'fake.png','image/png',Buffer.from('not an image').toString('base64')),
      /does not match type/);
    assert.throws(()=>attachments.save(first,'binary.txt','text/plain',Buffer.from([0,1]).toString('base64')),
      /binary file/);
  } finally { f.close(); }
});

test('pending approval resolves once and closing declines outstanding requests',async()=>{
  const broker=new ApprovalBroker();
  const accepted=broker.request('run-a',{method:'item/fileChange/requestApproval',params:{reason:'fixture'}});
  const id=broker.list('run-a')[0].id;
  assert.equal(broker.decide(id,'accept'),true);
  assert.equal(await accepted,'accept');
  assert.equal(broker.decide(id,'accept'),false);
  const pending=broker.request('run-b',{method:'item/commandExecution/requestApproval',params:{command:'echo test'}});
  broker.close();
  assert.equal(await pending,'decline');
  assert.deepEqual(broker.list(),[]);
});
