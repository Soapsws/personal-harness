import { execFile } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DirectoryPickerResult={path:string}|{cancelled:true};
export function folderPickerExecutable():string|null {
  const binary='FolderPicker.app/Contents/MacOS/FolderPicker';
  const candidates=[
    resolve(dirname(process.execPath),'..',binary),
    resolve(dirname(fileURLToPath(import.meta.url)),'../dist',binary)
  ];
  return candidates.find(existsSync)??null;
}

export async function pickDirectory():Promise<DirectoryPickerResult> {
  if(process.platform!=='darwin')throw new Error('macOS folder picker unavailable');
  const executable=folderPickerExecutable();
  if(!executable)throw new Error('Folder picker is not installed. Build the macOS app first.');
  const result=await new Promise<{error:Error|null;stdout:string;stderr:string}>(resolve=>{
    execFile(executable,[],{timeout:300_000,maxBuffer:8192},(error,stdout,stderr)=>resolve({error,stdout,stderr}));
  });
  if(result.error){
    const code='code' in result.error?String(result.error.code):'unknown';
    if(code==='2')return {cancelled:true};
    throw new Error(`Folder picker failed (exit ${code}): ${result.stderr.trim()||result.error.message}`);
  }
  const selected=result.stdout.trim();
  if(!selected||!statSync(selected).isDirectory())throw new Error('selected path is not a directory');
  return {path:realpathSync(selected)};
}
