#!/usr/bin/env node
// Eval harness: runs the checker over every case and scores it against hand-checked gold labels.
// usage: node eval/run_eval.js [--quiet] [--baseline]
// writes results/eval_results.json (metrics per split) and results/eval_cases.json (per-number detail)
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../src/grounding.js');

const root = path.join(__dirname, '..');
const FILES = { 'eval/cases_handwritten.json': 'dev', 'eval/cases_gemini.json': 'dev', 'eval/cases_heldout.json': 'heldout' };
const allCases = Object.keys(FILES).filter((f) => fs.existsSync(path.join(root, f)))
  .flatMap((f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')).map((c) => Object.assign({ file: f, split: FILES[f] }, c)));
const prepared = {};
const indexFor = (src) => (prepared[src] = prepared[src] || G.prepare(JSON.parse(fs.readFileSync(path.join(root, src), 'utf8'))));

const LABELS = ['exact', 'rounded', 'derived', 'period_mismatch', 'untraced'];
const COLOUR = { exact: 'green', rounded: 'green', derived: 'amber', period_mismatch: 'red', untraced: 'red', missed: 'none' };
const isPos = (l) => l === 'untraced' || l === 'period_mismatch';
const r3 = (x) => (x === null ? null : Math.round(x * 1000) / 1000);

function locate(answer, text, occurrence) {
  let pos = -1;
  for (let k = 0; k < (occurrence || 1); k++) { pos = answer.indexOf(text, pos + 1); if (pos < 0) return null; }
  return [pos, pos + text.length];
}
function pr(m) {
  const precision = m.tp + m.fp ? m.tp / (m.tp + m.fp) : null;
  const recall = m.tp + m.fn ? m.tp / (m.tp + m.fn) : null;
  const f1 = precision && recall ? 2 * precision * recall / (precision + recall) : null;
  return Object.assign({}, m, { precision: r3(precision), recall: r3(recall), f1: r3(f1) });
}

// Naive baseline for comparison: a number is "traced" only if its value equals some source cell exactly
// (same extractor; no rounding, derivation, period or currency logic).
function baselineCheck(answer, idx) {
  const vals = idx.facts.concat(idx.counts).map((f) => Math.abs(f.value));
  return { items: G.extractNumbers(answer).map((n) => Object.assign({}, n, { status: vals.some((v) => Math.abs(v - n.abs) < 0.005) ? 'exact' : 'untraced', explanation: 'baseline' })) };
}
const CHECK = process.argv.includes('--baseline') ? baselineCheck : (a, idx) => G.check(a, idx);

function score(cases) {
  const t0 = Date.now();
  const confusion = {}; for (const g of LABELS) { confusion[g] = {}; for (const p of LABELS.concat('missed')) confusion[g][p] = 0; }
  const detail = [];
  let gold = 0, positives = 0, extracted = 0, matched = 0, spurious = 0, spuriousRed = 0, labelAgree = 0, colourAgree = 0;
  const red = { tp: 0, fp: 0, fn: 0, tn: 0 }, redAmber = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const byCat = {}, byOrigin = {};
  for (const c of cases) {
    const res = CHECK(c.answer, indexFor(c.source || 'data/sample_books.json'));
    extracted += res.items.length;
    const used = new Set(), rows = [];
    const origin = c.origin || 'handwritten';
    const o = (byOrigin[origin] = byOrigin[origin] || { cases: 0, numbers: 0, positives: 0, tp: 0, fp: 0, fn: 0 });
    o.cases++;
    for (const g of c.gold) {
      gold++;
      const span = locate(c.answer, g.text, g.occurrence);
      if (!span) throw new Error(`${c.id}: gold text not found: ${g.text}`);
      const hit = res.items.findIndex((x, i) => !used.has(i) && x.start < span[1] && x.end > span[0]);
      let pred = 'missed', item = null;
      if (hit >= 0) { used.add(hit); item = res.items[hit]; pred = item.status; matched++; }
      confusion[g.label][pred]++;
      if (pred === g.label) labelAgree++;
      if (COLOUR[pred] === COLOUR[g.label]) colourAgree++;
      const pos = isPos(g.label), flagRed = isPos(pred), flagAny = flagRed || pred === 'derived';
      if (pos) positives++;
      red[pos ? (flagRed ? 'tp' : 'fn') : (flagRed ? 'fp' : 'tn')]++;
      redAmber[pos ? (flagAny ? 'tp' : 'fn') : (flagAny ? 'fp' : 'tn')]++;
      const b = (byCat[c.category] = byCat[c.category] || { numbers: 0, flag_correct: 0 });
      b.numbers++; if (pos === flagRed) b.flag_correct++;
      o.numbers++; if (pos) o.positives++;
      if (pos && flagRed) o.tp++; if (!pos && flagRed) o.fp++; if (pos && !flagRed) o.fn++;
      rows.push({ text: g.text, gold: g.label, predicted: pred, agree: pred === g.label, flagCorrect: pos === flagRed, explanation: item ? item.explanation : 'not extracted', note: g.note });
    }
    res.items.forEach((x, i) => {
      if (used.has(i)) return;
      spurious++;
      if (isPos(x.status)) { spuriousRed++; red.fp++; redAmber.fp++; } else if (x.status === 'derived') redAmber.fp++;
      rows.push({ text: x.raw, gold: null, predicted: x.status, spurious: true, explanation: x.explanation });
    });
    detail.push({ id: c.id, split: c.split, origin, category: c.category, answer: c.answer, numbers: rows });
  }
  const metrics = {
    cases: cases.length,
    gold_numbers: gold,
    gold_positives: positives,
    extraction: { extracted, matched_gold: matched, missed_gold: gold - matched, spurious, spurious_flagged_red: spuriousRed, recall: r3(matched / gold), precision: r3(extracted ? matched / extracted : null) },
    flag_red: pr(red),
    flag_red_or_amber: pr(redAmber),
    label_accuracy_5_class: r3(labelAgree / gold),
    colour_accuracy_green_amber_red: r3(colourAgree / gold),
    confusion_gold_rows_pred_cols: confusion,
    by_origin: Object.fromEntries(Object.entries(byOrigin).map(([k, v]) => [k, Object.assign(pr({ tp: v.tp, fp: v.fp, fn: v.fn }), { cases: v.cases, numbers: v.numbers, positives: v.positives })])),
    by_category_flag_accuracy: Object.fromEntries(Object.entries(byCat).sort()),
    runtime_ms: Date.now() - t0,
  };
  return { metrics, detail };
}

const splits = { dev: allCases.filter((c) => c.split === 'dev'), heldout: allCases.filter((c) => c.split === 'heldout'), all: allCases };
const out = {
  generated: new Date().toISOString(),
  checker_version: G.version,
  definitions: 'Positive = gold label untraced or period_mismatch (a number that should be flagged). flag_red = checker status untraced or period_mismatch. flag_red_or_amber also counts "derived" (amber) as flagged. Missed extractions of positives are false negatives; spurious extractions flagged red are false positives.',
};
const details = [];
for (const [name, cs] of Object.entries(splits)) {
  if (!cs.length) continue;
  const s = score(cs);
  out[name] = s.metrics;
  if (name === 'all') details.push(...s.detail);
}
fs.mkdirSync(path.join(root, 'results'), { recursive: true });
if (CHECK === baselineCheck) {
  out.checker_version = 'baseline-exact-value-match';
  fs.writeFileSync(path.join(root, 'results', 'baseline_exact_match.json'), JSON.stringify(out, null, 2) + '\n');
} else {
  fs.writeFileSync(path.join(root, 'results', 'eval_results.json'), JSON.stringify(out, null, 2) + '\n');
  fs.writeFileSync(path.join(root, 'results', 'eval_cases.json'), JSON.stringify(details, null, 2) + '\n');
}
if (!process.argv.includes('--quiet')) {
  for (const d of details) for (const r of d.numbers) if (r.spurious || !r.agree) console.log(`${d.id.padEnd(5)} ${(r.gold || 'SPURIOUS').padEnd(15)} -> ${r.predicted.padEnd(15)} ${JSON.stringify(r.text)}  ${r.explanation.slice(0, 120)}`);
}
for (const name of ['dev', 'heldout', 'all']) {
  const m = out[name]; if (!m) continue;
  console.log(`[${name}] cases=${m.cases} numbers=${m.gold_numbers} positives=${m.gold_positives} | red: P=${m.flag_red.precision} R=${m.flag_red.recall} F1=${m.flag_red.f1} (tp=${m.flag_red.tp} fp=${m.flag_red.fp} fn=${m.flag_red.fn}) | red+amber: P=${m.flag_red_or_amber.precision} R=${m.flag_red_or_amber.recall} | 5-class=${m.label_accuracy_5_class} colour=${m.colour_accuracy_green_amber_red} | extraction R=${m.extraction.recall} P=${m.extraction.precision}`);
}
