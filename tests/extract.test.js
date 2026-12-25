'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/grounding.js');

const one = (s) => {
  const r = G.extractNumbers(s);
  assert.equal(r.length, 1, `expected 1 number in ${JSON.stringify(s)}, got ${JSON.stringify(r.map((x) => x.raw))}`);
  return r[0];
};
const raws = (s) => G.extractNumbers(s).map((x) => x.raw);

test('currency symbols and codes', () => {
  assert.deepEqual([one('£1,234.56').value, one('£1,234.56').currency], [1234.56, 'GBP']);
  assert.equal(one('$12,000').currency, 'USD');
  assert.equal(one('€8,400').currency, 'EUR');
  assert.equal(one('GBP 45,000').currency, 'GBP');
  assert.equal(one('45,000 GBP').currency, 'GBP');
  assert.equal(one('US$3.5m').currency, 'USD');
});

test('scale suffixes', () => {
  assert.equal(one('£1.2m').value, 1.2e6);
  assert.equal(one('£1.2M').value, 1.2e6);
  assert.equal(one('£1.2 million').value, 1.2e6);
  assert.equal(one('£450k').value, 450e3);
  assert.equal(one('£2.5bn').value, 2.5e9);
  assert.equal(one('£3mn').value, 3e6);
  assert.equal(one('£12 thousand').value, 12e3);
});

test('precision follows the displayed digits', () => {
  assert.equal(one('£1.2m').precision, 1e5);
  assert.equal(one('£1.21m').precision, 1e4);
  assert.equal(one('£1,234.56').precision, 0.01);
  assert.equal(one('£96,000').precision, 1000); // trailing zeros may be rounding
  assert.ok(Math.abs(one('20.6%').precision - 0.1) < 1e-12);
  assert.equal(one('£500k').precision, 10e3); // at least two significant figures assumed
});

test('percentages, percentage points, multiples', () => {
  assert.deepEqual([one('20.6%').kind, one('20.6%').value], ['percent', 20.6]);
  assert.equal(one('12 per cent').kind, 'percent');
  assert.equal(one('12 percent').kind, 'percent');
  assert.equal(one('3.1pp').kind, 'pp');
  assert.equal(one('3.1 percentage points').kind, 'pp');
  assert.equal(one('50bps').value, 0.5);
  assert.equal(one('2.46x').kind, 'ratio');
});

test('negatives: brackets, minus, unicode minus', () => {
  assert.equal(one('(£139,916)').value, -139916);
  assert.equal(one('(139,916)').value, -139916);
  assert.equal(one('-£12,300').value, -12300);
  assert.equal(one('£-12,300').value, -12300);
  assert.equal(one('−£12,300').value, -12300);
  assert.equal(one('a fall of -5.2%').value, -5.2);
  assert.equal(one('(£139,916)').raw, '(£139,916)');
});

test('an unmatched bracket is punctuation, not a negative', () => {
  const r = G.extractNumbers('Net profit (£345,756 in FY2025) rose.');
  assert.equal(r.length, 1);
  assert.equal(r[0].value, 345756);
  assert.equal(r[0].raw, '£345,756');
});

test('dates, years and periods are not amounts', () => {
  assert.deepEqual(raws('On 31 December 2025 cash was £286,540.'), ['£286,540']);
  assert.deepEqual(raws('As at 2025-12-31 cash was £286,540.'), ['£286,540']);
  assert.deepEqual(raws('Due 12/31/2025: £61,272.'), ['£61,272']);
  assert.deepEqual(raws('In FY2025 and FY24 revenue was £2.21m'), ['£2.21m']);
  assert.deepEqual(raws('Q3 2025 and H1 2026 were strong; 2025/26 too.'), []);
  assert.deepEqual(raws('Revenue in 2024 was £1.84m'), ['£1.84m']);
  assert.deepEqual(raws('due on January 9, 2026 and 9 Jan'), []);
  assert.deepEqual(raws('December 2025 sales'), []);
});

test('identifiers, ordinals and durations are not amounts', () => {
  assert.deepEqual(raws('INV-1041 and INV-1047 are open'), []);
  assert.deepEqual(raws('the 3rd largest customer'), []);
  assert.deepEqual(raws('on 30-day terms, 45 days late, a 12-month loan'), []);
  assert.deepEqual(raws('account #4000'), []);
});

test('ranges and lists split into separate numbers', () => {
  assert.deepEqual(raws('£10k–£20k'), ['£10k', '£20k']);
  assert.deepEqual(raws('£48,960, £13,415.60 and £61,272'), ['£48,960', '£13,415.60', '£61,272']);
});

test('kinds for bare numbers', () => {
  assert.equal(one('4 invoices').kind, 'count');
  assert.equal(one('1,642,380').kind, 'number');
  assert.equal(one('1.8').kind, 'number');
});

test('European decimal comma', () => {
  assert.equal(one('€18.450,00').value, 18450);
});

test('positions point at the original text', () => {
  const s = 'Cash was £286.5k at year end.';
  const n = one(s);
  assert.equal(s.slice(n.start, n.end), '£286.5k');
});

test('numbered list markers are not amounts', () => {
  assert.deepEqual(raws('Top lines:\n1. Salaries: £402,150\n2) Rent: £96,000'), ['£402,150', '£96,000']);
  assert.deepEqual(raws('There were 3. Then 4.'), ['3', '4']);
});
