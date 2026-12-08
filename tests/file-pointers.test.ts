import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFilePointers } from '../src/file-pointers.ts';

test('explicit file pointers retain text and select the intended root',()=>{
  assert.deepEqual(parseFilePointers('See [[file:reports/result.png]] and [[candidate:src/main.ts]].'),[
    {text:'See '},
    {text:'[[file:reports/result.png]]',pointer:{source:'project',path:'reports/result.png',label:'reports/result.png'}},
    {text:' and '},
    {text:'[[candidate:src/main.ts]]',pointer:{source:'candidate',path:'src/main.ts',label:'src/main.ts'}},
    {text:'.'}
  ]);
});

test('unsafe or ordinary path text never becomes a file pointer',()=>{
  const content='[[file:../secret]] [[file:/etc/passwd]] [[candidate:bad\\path]] /tmp/plain.txt';
  assert.ok(parseFilePointers(content).every(part=>!part.pointer));
});
