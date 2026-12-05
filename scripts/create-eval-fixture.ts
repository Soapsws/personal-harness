import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const index=process.argv.indexOf('--out');
if(index<0 || !process.argv[index+1])throw new Error('usage: pnpm eval:fixture --out PATH');
const output=resolve(process.argv[index+1]);
if(existsSync(output))throw new Error(`destination already exists: ${output}`);
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../examples/ledger');
if(output===source || output.startsWith(source+sep))throw new Error('destination cannot be inside fixture source');
mkdirSync(output,{recursive:true});
cpSync(source,output,{recursive:true});
const git=(...args:string[])=>execFileSync('git',['-C',output,...args],{encoding:'utf8'}).trim();
git('init','-q');
git('config','user.name','Harness Fixture');git('config','user.email','fixture@example.invalid');
git('add','.');git('commit','-qm','Initial ledger fixture');
const baseline={repository:output,commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
console.log(JSON.stringify(baseline));
