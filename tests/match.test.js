'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../src/grounding.js');

const books = require('../data/sample_books.json');
const idx = G.prepare(books);
const status = (s) => G.check(s, idx).items.map((x) => [x.raw, x.status]);
const first = (s) => G.check(s, idx).items[0];

test('facts carry statement, period and path', () => {
  const f = idx.facts.find((x) => x.label === 'Sales - Wholesale' && x.period === 'FY2025');
  assert.equal(f.value, 1642380);
  assert.match(f.path, /P&L FY2025 › Income › Sales - Wholesale/);
  assert.deepEqual(f.years, [2025]);
  const c = idx.facts.find((x) => x.label === 'Cash at Bank' && x.period === 'at 31 Dec 2024');
  assert.equal(c.value, 154920);
});

test('exact match', () => {
  const r = first('Wholesale sales were £1,642,380.');
  assert.equal(r.status, 'exact');
  assert.match(r.sources[0].path, /Sales - Wholesale/);
});

test('rounding and unit conversion', () => {
  assert.equal(first('Revenue was £2.21m').status, 'rounded');
  assert.equal(first('Revenue was £2.2m').status, 'rounded');
  assert.equal(first('Revenue was £2,214k').status, 'rounded');
  assert.equal(first('Cash was £286.5k').status, 'rounded');
});

test('wrong rounding is not accepted as rounding', () => {
  // 2,214,295 does not round to 2.3m
  assert.notEqual(first('Revenue was £2.3m in FY2025.').status, 'rounded');
  assert.notEqual(first('Revenue was £2.22m in FY2025.').status, 'rounded');
});

test('derived: % change, difference, margin, ratio, invoice totals', () => {
  assert.equal(first('Revenue grew 20.6% year on year').status, 'derived');
  assert.equal(first('Revenue grew by £378,430').status, 'derived');
  assert.equal(first('Gross margin was 54.6% in FY2025').status, 'derived');
  assert.equal(first('Current ratio of 2.46x at 31 December 2025').status, 'derived');
  assert.equal(first('Overdue GBP invoices total £123,647.60').status, 'derived');
  assert.equal(first('Working capital was £480,800').status, 'derived');
});

test('wrong % change base is flagged', () => {
  // (2,214,295 - 1,835,865) / 2,214,295 = 17.1% is the wrong base
  assert.equal(first('Revenue grew 17.1% year on year').status, 'untraced');
});

test('direction words must agree with the sign of a change', () => {
  assert.equal(first('Utilities rose 12.6% on 2024').status, 'untraced');
  assert.equal(first('Utilities fell 12.6% on 2024').status, 'derived');
});

test('swapped periods are flagged', () => {
  const r = first('Revenue in FY2025 was £1.84m.');
  assert.equal(r.status, 'period_mismatch');
  assert.match(r.explanation, /FY2024/);
  assert.deepEqual(status('Revenue was £1.84m in 2024 and £2.21m in 2025.'), [['£1.84m', 'rounded'], ['£2.21m', 'rounded']]);
  assert.deepEqual(status('Revenue was £2.21m in 2024 and £1.84m in 2025.'), [['£2.21m', 'period_mismatch'], ['£1.84m', 'period_mismatch']]);
  assert.deepEqual(status('Net profit was £345,756 (2024: £169,806).'), [['£345,756', 'exact'], ['£169,806', 'exact']]);
  assert.deepEqual(status('In FY2025 net profit was £345,756 versus £169,806 the prior year.'), [['£345,756', 'exact'], ['£169,806', 'exact']]);
});

test('same value in two periods is fine for either period', () => {
  assert.equal(first('Rent was £96,000 in FY2024').status, 'exact');
  assert.equal(first('Rent was £96,000 in FY2025').status, 'exact');
});

test('invented numbers are untraced', () => {
  assert.equal(first('EBITDA was £612,345').status, 'untraced');
  assert.equal(first('Headcount costs were £1,111,111').status, 'untraced');
});

test('currency mismatch is flagged', () => {
  const r = first('Atelier Lumen owes £18,450.');
  assert.equal(r.status, 'untraced');
  assert.match(r.explanation, /Currency differs/);
  assert.equal(first('Atelier Lumen owes €18,450.').status, 'exact');
});

test('negatives and signs', () => {
  assert.equal(first('Net other income was (£139,916)').status, 'exact');
  assert.equal(first('Net other costs were £139,916').status, 'exact');
  assert.equal(first('Expenses were (£723,218)').status, 'exact'); // costs shown in brackets
  assert.equal(first('Net profit was -£345,756').status, 'untraced'); // a profit shown as a loss
  assert.equal(first('INV-1041 (£48,960) is overdue').status, 'exact'); // brackets as an aside
  assert.deepEqual(status('compared with £2.21m and £345,756 in FY2024'), [['£2.21m', 'period_mismatch'], ['£345,756', 'period_mismatch']]);
});

test('counts', () => {
  assert.equal(first('There are 4 overdue invoices').status, 'exact');
  assert.equal(first('There are 9 overdue invoices').status, 'untraced');
});

test('dates in the answer are never checked', () => {
  const r = G.check('INV-1041 was due on 5 November 2025 and is still open at 15 Jan 2026.', idx);
  assert.equal(r.items.length, 0);
});

test('docs/index.html embeds the current checker and sample books', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'grounding.js'), 'utf8');
  assert.ok(html.includes(src.trim()), 'docs/index.html is stale: run node scripts/build_page.js');
  assert.ok(!/<script[^>]+src=/i.test(html), 'no external scripts');
  assert.ok(!/<link[^>]+href=["']https?:/i.test(html), 'no external stylesheets/fonts');
  assert.ok(!/https?:\/\/(?!github\.com|docs\.codat\.io|jobs\.ashbyhq\.com)/.test(html.replace(src, '')), 'no external URLs besides plain links');
});

test('"from X to Y" treats X as the opening (prior-period) value', () => {
  assert.deepEqual(status('In FY2025 revenue rose from £1.84m to £2.21m.'), [['£1.84m', 'rounded'], ['£2.21m', 'rounded']]);
  assert.deepEqual(status('In FY2025 revenue rose from £2.21m to £1.84m.'), [['£2.21m', 'rounded'], ['£1.84m', 'period_mismatch']]);
});
