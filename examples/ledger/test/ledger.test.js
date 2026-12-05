import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totalCents } from '../src/ledger.js';

test('adds integer-cent line totals',()=>{
  assert.equal(totalCents([{quantity:2,unitCents:125},{quantity:1,unitCents:50}]),300);
});

test('rejects invalid numeric lines',()=>{
  assert.throws(()=>totalCents([{quantity:-1,unitCents:1}]),RangeError);
  assert.throws(()=>totalCents([{quantity:1,unitCents:0.5}]),RangeError);
});
