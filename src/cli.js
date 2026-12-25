#!/usr/bin/env node
// Command-line / batch use of the same checker that runs in docs/index.html.
//
//   node src/cli.js --source data/sample_books.json "Revenue was £2.3m in FY2025."
//   echo "Revenue was £2.3m" | node src/cli.js --source data/sample_books.json
//   node src/cli.js --source data/sample_books.json --batch answers.jsonl   # {"id":..,"answer":..} per line
//
// Prints JSON. Exit code 1 if any number is flagged (untraced or wrong period), so it can gate CI.
'use strict';
const fs = require('fs');
const G = require('./grounding.js');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const sourcePath = opt('--source') || require('path').join(__dirname, '..', 'data', 'sample_books.json');
const batch = opt('--batch');
const idx = G.prepare(JSON.parse(fs.readFileSync(sourcePath, 'utf8')));

const slim = (r) => ({ summary: r.summary, numbers: r.items.map((x) => ({ text: x.raw, status: x.status, explanation: x.explanation, sources: x.sources.map((s) => s.path) })) });
let flagged = 0;
if (batch) {
  for (const line of fs.readFileSync(batch, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    const r = G.check(row.answer, idx);
    flagged += r.summary.flagged;
    process.stdout.write(JSON.stringify(Object.assign({ id: row.id }, slim(r))) + '\n');
  }
} else {
  const text = args.length ? args.join(' ') : fs.readFileSync(0, 'utf8');
  const r = G.check(text, idx);
  flagged = r.summary.flagged;
  process.stdout.write(JSON.stringify(slim(r), null, 2) + '\n');
}
process.exitCode = flagged ? 1 : 0;
