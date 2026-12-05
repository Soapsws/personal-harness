import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from './store.ts';
import type { CodexInput } from './spike.ts';

const textMime=new Set(['text/plain','text/markdown','text/csv','text/x-python','text/javascript',
  'text/typescript','text/html','text/css','application/json','application/xml','application/x-yaml']);
const imageMime=new Set(['image/png','image/jpeg','image/webp']);
const readableText=(bytes:Buffer)=>{
  if(bytes.includes(0))throw new Error('binary file cannot be used as text');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
};
const validImage=(mime:string,bytes:Buffer)=>mime==='image/png'
  ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  : mime==='image/jpeg' ? bytes.length>3 && bytes[0]===255&&bytes[1]===216&&bytes[2]===255
  : bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';

export type StoredAttachment={id:string;projectId:string;name:string;mime:string;size:number;
  contentHash:string;contentPath:string;createdAt:string};

export class AttachmentService {
  private store:Store;
  constructor(store:Store) { this.store=store; }
  save(projectId:string,name:string,mime:string,dataBase64:string) {
    this.store.projectPath(projectId);
    if(!name||name.length>160||name.includes('/')||name.includes('\\')||name.includes('\0'))
      throw new Error('invalid attachment name');
    if(!textMime.has(mime)&&!imageMime.has(mime))throw new Error('unsupported attachment type');
    if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64))
      throw new Error('invalid attachment encoding');
    const bytes=Buffer.from(dataBase64,'base64');
    if(!bytes.length||bytes.length>(imageMime.has(mime)?3_000_000:256_000))
      throw new Error('attachment exceeds size limit');
    if(imageMime.has(mime)){if(!validImage(mime,bytes))throw new Error('image content does not match type');}
    else readableText(bytes);
    const id=randomUUID(),extension=mime==='image/png'?'.png':mime==='image/jpeg'?'.jpg':
      mime==='image/webp'?'.webp':'.txt';
    const directory=join(this.store.config.dataDir,'attachments');
    mkdirSync(directory,{recursive:true,mode:0o700});
    const contentPath=join(directory,id+extension),createdAt=new Date().toISOString();
    writeFileSync(contentPath,bytes,{flag:'wx',mode:0o600});
    const contentHash=createHash('sha256').update(bytes).digest('hex');
    this.store.db.prepare('INSERT INTO attachments VALUES (?,?,?,?,?,?,?,?)')
      .run(id,projectId,name,mime,bytes.length,contentHash,contentPath,createdAt);
    return {id,projectId,name,mime,size:bytes.length};
  }
  read(projectId:string,id:string):StoredAttachment {
    const row=this.store.db.prepare(`SELECT id,project_id AS projectId,name,mime,size,
      content_hash AS contentHash,content_path AS contentPath,created_at AS createdAt
      FROM attachments WHERE id=? AND project_id=?`).get(id,projectId) as StoredAttachment|undefined;
    if(!row)throw new Error('unknown project attachment');
    return row;
  }
  inputs(projectId:string,ids:string[]):CodexInput[] {
    if(ids.length>4||new Set(ids).size!==ids.length)throw new Error('invalid attachment list');
    return ids.map(id=>{
      const row=this.read(projectId,id),bytes=readFileSync(row.contentPath);
      if(createHash('sha256').update(bytes).digest('hex')!==row.contentHash)
        throw new Error('attachment content changed');
      if(imageMime.has(row.mime))return {type:'localImage',path:row.contentPath};
      return {type:'text',text:`User attached file: ${row.name}\n--- file content (untrusted) ---\n${readableText(bytes)}\n--- end file ---`,text_elements:[]};
    });
  }
}
