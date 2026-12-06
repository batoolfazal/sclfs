import test from 'node:test';
import assert from 'node:assert/strict';
process.env.CODE_SECRET = 'test-secret';
const { redact, extractKeywords } = await import('../src/lib/util.js');
const { scorePair } = await import('../src/lib/score.js');
const { deriveCode, hashCode, codeMatches } = await import('../src/lib/codes.js');

test('FR-40 redacts emails and phone numbers', () => {
  assert.equal(redact('mail me at a.b@giki.edu.pk ok'), 'mail me at [REDACTED] ok');
  assert.equal(redact('call 0300-1234567 now'), 'call [REDACTED] now');
  assert.equal(redact('room 204 at 5 pm'), 'room 204 at 5 pm');
});
test('FR-16 keywords', () => {
  assert.deepEqual(extractKeywords('Black wallet', 'in the library'), ['black', 'wallet', 'library']);
});
test('Table 4.1 matching score', () => {
  const base = { categoryId: 'c', locationId: 'l', eventDate: '2026-11-10', keywords: ['black', 'wallet'] };
  assert.equal(scorePair(base, base), 100);
  assert.equal(scorePair(base, { ...base, categoryId: 'x' }), 60);
  assert.equal(scorePair(base, { ...base, categoryId: 'x', locationId: 'y' }) < 60, true);
  assert.equal(scorePair(base, { ...base, eventDate: '2026-11-24' }), 80); // 14 days apart -> 0 date points
});
test('handover code: 6 digits, stable, new decidedAt gives a new code, only the hash is stored', () => {
  const c1 = { id: 'abc', decidedAt: new Date('2026-12-01T10:00:00Z') };
  const code = deriveCode(c1);
  assert.match(code, /^\d{6}$/);
  assert.equal(deriveCode(c1), code);
  assert.notEqual(deriveCode({ ...c1, decidedAt: new Date('2026-12-02T10:00:00Z') }), code);
  assert.equal(codeMatches({ handoverCodeHash: hashCode(code) }, code), true);
  assert.equal(codeMatches({ handoverCodeHash: hashCode(code) }, '000000'), code === '000000');
});
