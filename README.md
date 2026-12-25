# number-grounding-check

A deterministic checker, plus an eval set and harness, that tests whether **every number in an AI assistant's answer traces back to the source books**.

Paste an answer, press **Check**, and each number is coloured:

| Colour | Status | Meaning |
|---|---|---|
| green | `exact` | Same value as a source cell or line |
| green | `rounded` | Same value after rounding or a unit change (£2.21m, 2,214k, 54.6%) |
| amber | `derived` | Not in the source, but equals a sum, difference, ratio, % change or margin change of source figures, within rounding tolerance |
| red | `period_mismatch` | Matches a source figure, but from a different period than the sentence claims |
| red | `untraced` | Nothing in the source explains it. The checker shows the closest figure and the reason (wrong rounding, currency differs, sign differs) |

Each result names the source line it matched (for example `P&L FY2025 › Income = £2,214,295`), and clicking a number highlights that cell in the books.

**Try it:** open `docs/index.html` in a browser. It is a single static file with no network calls, no CDN, no fonts, no trackers and no API key, so it works offline. It loads with an example that contains planted errors. You can edit the answer, or the books JSON, and check again.

Unofficial. Not affiliated with Codat. Synthetic sample data only. Built on 2026-12-25.

## Why

Codat's public Senior AI Engineer posting (Advisory Intelligence Platform, delivered through Microsoft Copilot and MCP) says: *"Every number it gives has to trace back to a source"*. It also asks for eval sets and a harness, where *"when a banker corrects an answer, that correction becomes a new test case"*. This repo is a small, working version of that loop. It has a checker, gold-labelled cases, measured precision and recall, and a baseline.

## Data

`data/sample_books.json` holds the books of one **synthetic** company, "Larkfield Ceramics Ltd (SYNTHETIC)", with:

- a profit and loss report for FY2025 and FY2024
- a balance sheet at 31 Dec 2025 and 31 Dec 2024
- six invoices in GBP and EUR, with statuses Paid, PartiallyPaid and Submitted

The JSON shape is modelled on the public Codat Accounting API schemas (`codatio/oas`, `Codat-Accounting.json`: `ProfitAndLossReport`, `BalanceSheet`, `ReportLine`, `Invoice`). All totals are computed from line items by `scripts/make_books.js`. No real company or customer data is used.

## Run

Requires Node 18 or later. There are no dependencies.

```bash
npm test                          # 29 offline tests: extractor and matcher
node eval/run_eval.js             # eval: writes results/eval_results.json and results/eval_cases.json
node eval/run_eval.js --baseline  # naive exact-value baseline: writes results/baseline_exact_match.json
node scripts/build_page.js        # rebuilds docs/index.html from src/ and data/
```

CLI. It prints JSON and exits with code 1 if any number is flagged, so it can gate CI.

```bash
node src/cli.js --source data/sample_books.json "Revenue was £2.3m in FY2025."
echo "Net profit rose 103.6% to £345,756." | node src/cli.js --source data/sample_books.json
node src/cli.js --source data/sample_books.json --batch answers.jsonl
```

Library. The same file runs in Node and in the browser.

```js
const g = require('./src/grounding.js');
const r = g.check(answerText, books);   // r.items[i].status, .explanation, .sources; r.summary
```

## What the checker does

1. **Extracts numbers.** It handles:
   - `£ $ € US$ GBP USD EUR`, and `1,234.56`
   - `1.2m`, `£450k`, `2.1bn`, `million` and `thousand`
   - `%`, `pp`, `bps` and `x`
   - negatives with a minus sign or in brackets `(£12,400)`
   - the European decimal comma

   It does not treat these as amounts: dates (ISO, `31 Dec 2025`, `FY2025`, `Q3`), invoice IDs, list markers, ordinals and durations.
2. **Normalises them.** Each number gets a value, a kind (amount, percent, pp, ratio or count) and a precision taken from the digits shown. That precision sets the rounding tolerance.
3. **Matches them.**
   - Every source number becomes a fact with its period.
   - The checker precomputes a limited set of derivations: same-line change and % change across periods, margins and shares, sibling sums and differences, key ratios, and invoice subset sums per currency.
   - The period a number refers to is read from the sentence. It uses the nearest year, `(2024: £X)`, "prior year", lists like "X and Y in FY2024", and "from X to Y".
   - Currency and sign must agree with the matched fact.

It is fully deterministic and takes about 10 ms per answer.

## Eval set

| File | Cases | Gold numbers | Positives\* | Source of answers |
|---|---|---|---|---|
| `eval/cases_handwritten.json` | 38 | 72 | 19 | Hand-written, targeting tricky formats and planted errors |
| `eval/cases_gemini.json` | 17 | 159 | 12 | 12 gemini-2.5-flash answers plus 5 copies with planted errors |
| `eval/cases_heldout.json` | 8 | 58 | 1 | gemini-2.5-flash answers to new questions, labelled before the first scoring |

\*A positive is a number whose gold label is `untraced` or `period_mismatch`, meaning it should be flagged.

- Every gold label was checked by hand against the books.
- Planted errors cover wrong rounding, swapped periods, invented totals, wrong % change, wrong % base, direction words ("fell" for a rise), currency mix-ups, transposed digits and a figure taken from the wrong line.
- The Gemini answers also contain natural errors, for example a 13.47x ratio that should be 12.47x, and a net debt figure attributed to the wrong year.
- In one Gemini answer, a customer name was substituted after generation to match a renamed synthetic customer. No numbers were changed.

## Measured results

Primary metric: **flagging precision and recall on untraced numbers**. A prediction counts as flagged when it is red (`untraced` or `period_mismatch`). Missed extractions count as false negatives, and spurious extractions that are flagged count as false positives.

| Split | Numbers | Positives | Precision | Recall | F1 | 5-class accuracy |
|---|---|---|---|---|---|---|
| Dev (handwritten + Gemini), final | 231 | 31 | **0.933** (28/30) | **0.903** (28/31) | 0.918 | 0.974 |
| Dev, first full run before the last fix | 231 | 31 | 0.903 | 0.903 | 0.903 | |
| Held-out, **first and only blind score** | 61 extracted | 1 | 0.5 (1/2) | 1.0 (1/1) | 0.667 | 1.0 on gold numbers |
| All 63 cases, final | 289 | 32 | 0.935 (29/31) | 0.906 (29/32) | 0.921 | 0.979 |
| Baseline: naive exact-value match, all | 289 | 32 | 0.194 | 0.813 | 0.313 | |

Other numbers:

- Extraction recall is 1.0 on all gold numbers.
- If amber is also treated as flagged (red or amber), recall is 1.0 and precision is 0.33 on all cases.

Be honest about what these numbers mean:

- **The dev set was iterated on.** After seeing dev errors, I added the "from X to Y" opening-value rule and the list-marker skip. Read the dev figures as tuned.
- **The held-out set was scored once, blind.**
  - It had only 1 true positive. The Gemini answers to the new questions were mostly correct, so its recall figure says little.
  - Its one false positive was a list marker ("3.") read as a number. I fixed this after scoring, and `results/heldout_first_score.json` keeps the original blind score.
- Remaining dev misses: 3 false negatives, all coincidental amber derivations.
  - A wrong £1.28m happens to equal Liabilities + Retained Earnings.
  - A wrong 50.9% equals the FY2024 gross margin, but in the wrong sentence.
  - 40.61% is used for the wrong line.
- Remaining dev false flags: 2.
  - "3 invoices": that count is not precomputed.
  - A correct net debt (loan − cash): this metric needs a definition the checker does not yet have.

Raw outputs: `results/eval_results.json` and `results/eval_cases.json` (per-number predictions), `results/baseline_exact_match.json`, `results/dev_first_full_run.json`, `results/heldout_first_score.json`.

## Limits

- It does not check labels. A correct number on the wrong line can pass as amber. Line or label binding is the obvious next step.
- Coincidental derivations: the more derivations allowed, the more wrong numbers match by chance. The set is limited on purpose.
- Business metrics such as net debt, DSO and EBITDA need explicit definitions (a semantic layer), not a generic search.
- Periods are checked at year level only. Numbers written as words ("four") are not extracted. Claims without numbers (for example "INV-1058 is not yet due") are not checked.

## Regenerating the Gemini answers (optional)

`scripts/gen_gemini_answers.py` reads the key from a file whose path is given in `GEMINI_API_KEY_FILE`. It never prints the key, throttles requests, and retries on 429. The committed eval files do not need it.

```bash
GEMINI_API_KEY_FILE=/path/to/keyfile [QUESTION_SET=heldout] python3 -I scripts/gen_gemini_answers.py data/sample_books.json /tmp/out.json
```

## Layout

```
src/grounding.js        extractor + matcher (UMD: Node and browser)
src/cli.js              command-line wrapper
src/page.template.html  demo page template
docs/index.html         built single-file demo (GitHub Pages)
data/                   synthetic books + demo examples
eval/                   cases + harness
results/                measured outputs
tests/                  node:test suites
scripts/                book generator, page builder, Gemini answer generator
```

License: MIT.
