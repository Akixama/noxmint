import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTokenAmount, formatTokenAmount } from '../src/amount.mjs';

test('converts SOL and token amounts without floating point rounding', () => {
  assert.equal(parseTokenAmount('0.000000001', 9).toString(), '1');
  assert.equal(parseTokenAmount('1.25', 6).toString(), '1250000');
  assert.equal(formatTokenAmount('1250000', 6), '1.25');
  assert.equal(formatTokenAmount('1', 9), '0.000000001');
});

test('rejects amounts that could be rounded or overflow an on-chain u64', () => {
  assert.throws(() => parseTokenAmount('0.0000000001', 9), /decimal places/);
  assert.throws(() => parseTokenAmount('0', 9), /supported range/);
  assert.throws(() => parseTokenAmount('18446744073.709551616', 9), /supported range/);
  assert.throws(() => parseTokenAmount('1e3', 9), /positive decimal/);
});
