/*
 * number-grounding-check: deterministic checker that every number in an AI answer
 * traces back to the source financial data.
 * Runs unchanged in the browser (window.Grounding) and in Node (require).
 * MIT licence. No dependencies, no network.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Grounding = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ helpers
  const EPS = 1e-9;
  const CURRENCY = { '£': 'GBP', '$': 'USD', 'US$': 'USD', '€': 'EUR', GBP: 'GBP', USD: 'USD', EUR: 'EUR', POUNDS: 'GBP', EUROS: 'EUR', DOLLARS: 'USD' };
  const SYMBOL = { GBP: '£', USD: '$', EUR: '€' };
  const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
  const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function fmt(v, maxDp) {
    if (v === null || v === undefined || !isFinite(v)) return String(v);
    const dp = maxDp === undefined ? (Math.abs(v - Math.round(v)) < 0.005 ? 0 : 2) : maxDp;
    const s = Math.abs(v).toFixed(dp).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (v < 0 ? '-' : '') + s;
  }
  function fmtKind(v, kind, currency) {
    if (kind === 'percent') return fmt(v, 2) + '%';
    if (kind === 'pp') return fmt(v, 2) + 'pp';
    if (kind === 'ratio') return fmt(v, 2) + 'x';
    if (kind === 'count') return String(v);
    return (currency && SYMBOL[currency] ? (v < 0 ? '-' + SYMBOL[currency] + fmt(-v) : SYMBOL[currency] + fmt(v)) : fmt(v));
  }
  function yearOf(d) { const m = /^(\d{4})/.exec(String(d || '')); return m ? +m[1] : null; }
  function yearsBetween(a, b) {
    const ya = yearOf(a), yb = yearOf(b); const out = [];
    if (ya && yb) for (let y = Math.min(ya, yb); y <= Math.max(ya, yb); y++) out.push(y);
    else if (ya || yb) out.push(ya || yb);
    return out;
  }
  function dateLabel(d) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
    return m ? `${+m[3]} ${MONTH_NAMES[+m[2] - 1]} ${m[1]}` : String(d);
  }
  function humanize(key) { return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()); }
  function sentenceBounds(text) {
    // sentence = split on . ! ? followed by whitespace, or on newlines; decimals are not split
    const bounds = []; let start = 0; const re = /[.!?](?=\s)|\n/g; let m;
    while ((m = re.exec(text))) { bounds.push([start, m.index + 1]); start = m.index + 1; }
    bounds.push([start, text.length]);
    return bounds;
  }
  function sentenceOf(bounds, pos) { for (const b of bounds) if (pos >= b[0] && pos < b[1]) return b; return bounds[bounds.length - 1]; }

  // ------------------------------------------------------------- date / period
  const DATE_PATTERNS = [
    { re: /\b(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+Z?)?\b/g, year: (m) => +m[1] },
    { re: /\b\d{1,2}\/\d{1,2}\/(\d{4}|\d{2})\b/g, year: (m) => normYear(m[1]) },
    { re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\.?,?\\s+(\\d{4})\\b`, 'gi'), year: (m) => +m[1] },
    { re: new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'), year: (m) => +m[1] },
    { re: new RegExp(`\\b(?:${MONTHS})\\.?\\s+(\\d{4})\\b`, 'gi'), year: (m) => +m[1] },
    { re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b`, 'gi'), year: () => null },
    { re: new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'), year: () => null },
    { re: /\bFY\s?'?(\d{4}|\d{2})(?:\s?[\/-]\s?(\d{4}|\d{2}))?\b/gi, year: (m) => normYear(m[1]) },
    { re: /\b[QH][1-4]\s?(?:FY\s?)?'?(\d{4}|\d{2})?\b/gi, year: (m) => (m[1] ? normYear(m[1]) : null) },
    { re: /\b(\d{4})\s?\/\s?(\d{2})\b/g, year: (m) => +m[1] },
    { re: /(?<![£$€\d,.\-])\b(19[5-9]\d|20\d{2})\b(?!\s?[,.]\d|\s?(?:%|k\b|m\b|bn\b|mn\b|million|billion|thousand|per\s?cent|percent))/gi, year: (m) => +m[1] },
  ];
  function normYear(s) { const n = +s; return s.length === 2 ? 2000 + n : n; }
  const PRIOR_RE = /\b(?:prior|previous|preceding)\s+(?:financial\s+|fiscal\s+)?year\b|\bthe\s+year\s+before\b|\ba\s+year\s+(?:earlier|before|ago)\b|\byear[- ]earlier\b/gi;

  function findDates(text) {
    const spans = [];
    for (const p of DATE_PATTERNS) {
      p.re.lastIndex = 0; let m;
      while ((m = p.re.exec(text))) {
        const s = m.index, e = m.index + m[0].length;
        if (spans.some((x) => s < x.end && e > x.start)) continue;
        spans.push({ start: s, end: e, text: m[0], year: p.year(m), relative: null });
      }
    }
    PRIOR_RE.lastIndex = 0; let m;
    while ((m = PRIOR_RE.exec(text))) spans.push({ start: m.index, end: m.index + m[0].length, text: m[0], year: null, relative: 'prior', noMask: true });
    return spans.sort((a, b) => a.start - b.start);
  }

  // ------------------------------------------------------------ number extraction
  const NUM_RE = new RegExp(
    String.raw`(?<![\p{L}\p{N}_\-\/.:#])` +
    String.raw`(\()?` +
    String.raw`([-−+]\s?)?` +
    String.raw`(US\$|£|\$|€|(?:GBP|USD|EUR)\s?)?\s?` +
    String.raw`([-−])?` +
    String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+,\d{1,2}(?!\d)|\d+(?:\.\d+)?|\.\d+)` +
    String.raw`(?:\s?(bn|mn|m|k|b|million|billion|thousand)(?![\p{L}\p{N}]))?` +
    String.raw`(?:\s?(GBP|USD|EUR|pounds|euros|dollars)(?![\p{L}]))?` +
    String.raw`(?:\s?(%|per\s?cent|percent|percentage\s+points?|pp|bps|basis\s+points?|x|times)(?![\p{L}\p{N}]))?` +
    String.raw`(\))?`,
    'giu');
  const DURATION_RE = /^\s?-?\s?(?:days?|weeks?|months?|years?|yrs?|hours?|hrs?|minutes?|mins?|quarters?)\b/i;

  /**
   * Extract every amount-like number from text. Dates, years, periods (FY25, Q3),
   * invoice numbers, ordinals and durations ("30 days") are not returned.
   */
  function extractNumbers(text) {
    text = String(text || '');
    const dates = findDates(text);
    let masked = text.split('');
    for (const d of dates) if (!d.noMask) for (let i = d.start; i < d.end; i++) masked[i] = ' ';
    masked = masked.join('');
    const out = [];
    NUM_RE.lastIndex = 0; let m;
    while ((m = NUM_RE.exec(masked))) {
      if (!m[5]) continue;
      let [full, lpar, sign1, cur, sign2, body, scaleWord, curWord, unit, rpar] = m;
      let start = m.index, end = m.index + full.length;
      // trim whitespace swallowed at the edges
      while (/\s/.test(text[end - 1])) end--;
      while (/\s/.test(text[start])) start++;
      // an unmatched paren is punctuation, not a negative marker
      if (lpar && !rpar) { lpar = undefined; start += 1; while (/\s/.test(text[start])) start++; }
      if (rpar && !lpar) { rpar = undefined; end -= 1; }
      // list markers: "1. Salaries" / "2) Rent" at the start of a line
      if (!cur && !scaleWord && !unit && !lpar && /^\d{1,2}$/.test(body) && /(^|\n)[ \t]*$/.test(text.slice(0, start)) && /^[.)]\s/.test(text.slice(end))) continue;
      const next = masked[end] || '';
      if (/[\p{L}\p{N}]/u.test(next)) continue; // "3rd", "10am", "1.2.3"
      if (!scaleWord && !curWord && !unit && DURATION_RE.test(masked.slice(end))) continue;
      if (/^-\s?[A-Za-z]/.test(masked.slice(end)) && !unit && !scaleWord) continue; // "12-month"
      if (sign1 && sign1.trim() === '+' && !unit) sign1 = undefined;

      let numStr = body;
      if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(body)) numStr = body.replace(/\./g, '').replace(',', '.');
      else numStr = body.replace(/,/g, '');
      const n = parseFloat(numStr);
      if (!isFinite(n)) continue;
      const decimals = numStr.includes('.') ? numStr.split('.')[1].length : 0;
      let trailingZeros = 0;
      if (!decimals) { const ip = numStr.replace(/^0+(?=\d)/, ''); const tz = /0+$/.exec(ip); trailingZeros = tz && ip !== '0' ? tz[0].length : 0; trailingZeros = Math.max(0, Math.min(trailingZeros, ip.length - 2)); }
      const scaleKey = scaleWord ? scaleWord.toLowerCase() : null;
      const scale = scaleKey ? SCALE[scaleKey] : 1;
      const unitKey = unit ? unit.toLowerCase().replace(/\s+/g, ' ') : null;
      let kind;
      let value = n * scale;
      let precision = (decimals ? Math.pow(10, -decimals) : Math.pow(10, trailingZeros)) * scale;
      if (unitKey) {
        if (unitKey === '%' || /^per ?cent$|^percent$/.test(unitKey)) kind = 'percent';
        else if (unitKey === 'pp' || unitKey.startsWith('percentage')) kind = 'pp';
        else if (unitKey === 'bps' || unitKey.startsWith('basis')) { kind = 'pp'; value = n / 100; precision = precision / 100; }
        else kind = 'ratio';
      } else if (cur || curWord || scaleKey) kind = 'amount';
      else if (!decimals && !body.includes(',') && n < 1000) kind = 'count';
      else kind = 'number';
      const currency = cur ? CURRENCY[cur.trim().toUpperCase()] || CURRENCY[cur.trim()] : curWord ? CURRENCY[curWord.toUpperCase()] : null;
      // a minus sign is a hard sign; brackets are a soft one ("INV-1041 (£48,960)" is an aside)
      const minus = !!((sign1 && /[-−]/.test(sign1)) || sign2);
      const bracketed = !!(lpar && rpar);
      const negative = minus || bracketed;
      const positive = !!(sign1 && sign1.trim() === '+');
      out.push({
        raw: text.slice(start, end), start, end, kind, currency,
        value: negative ? -value : value, abs: Math.abs(value), precision,
        explicitSign: minus ? -1 : positive ? 1 : 0, bracketed,
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ source facts
  const PL_KEYS = ['income', 'costOfSales', 'grossProfit', 'expenses', 'netOperatingProfit', 'otherIncome', 'otherExpenses', 'netOtherIncome', 'netProfit'];
  const BS_KEYS = ['assets', 'liabilities', 'netAssets', 'equity'];
  const COST_SECTIONS = new Set(['costOfSales', 'expenses', 'otherExpenses', 'liabilities']);
  const INV_FIELDS = ['subTotal', 'totalTaxAmount', 'totalDiscount', 'totalAmount', 'amountDue'];

  function buildFacts(src) {
    const facts = []; const counts = [];
    const add = (f) => { f.id = 'f' + facts.length; f.kind = f.kind || 'amount'; facts.push(f); return f; };
    const handled = new Set(['_notice', 'company', 'asOf']);

    function walkLine(line, ctx, pathNames, depth, parentKey) {
      if (!line || typeof line !== 'object') return;
      const key = [ctx.stmt, ctx.section].concat(pathNames.slice(1)).join('/');
      if (typeof line.value === 'number') {
        add({ value: line.value, label: line.name || humanize(pathNames[pathNames.length - 1]), path: `${ctx.stmtLabel} ${ctx.period} › ${pathNames.join(' › ')}`,
          group: ctx.group, lineKey: key, parentKey, depth, section: ctx.section, years: ctx.years, period: ctx.period, sortDate: ctx.sortDate, currency: ctx.currency, stmt: ctx.stmt });
      }
      for (const it of line.items || []) walkLine(it, ctx, pathNames.concat(it.name || it.accountId || '?'), depth + 1, key);
    }

    const pl = src.profitAndLoss;
    if (pl && Array.isArray(pl.reports)) {
      handled.add('profitAndLoss');
      pl.reports.forEach((r, i) => {
        const fy = /-01-01/.test(r.fromDate || '') && /-12-31/.test(r.toDate || '') && yearOf(r.fromDate) === yearOf(r.toDate);
        const period = fy ? 'FY' + yearOf(r.toDate) : `${dateLabel(r.fromDate)} to ${dateLabel(r.toDate)}`;
        for (const k of PL_KEYS) {
          const ctx = { stmt: 'pl', stmtLabel: 'P&L', group: 'pl:' + i, section: k, years: yearsBetween(r.fromDate, r.toDate), period, sortDate: r.toDate, currency: pl.currency || src.currency || null };
          if (typeof r[k] === 'number') add({ value: r[k], label: humanize(k), path: `P&L ${period} › ${humanize(k)}`, group: ctx.group, lineKey: 'pl/' + k, parentKey: null, depth: 0, section: k, years: ctx.years, period, sortDate: r.toDate, currency: ctx.currency, stmt: 'pl' });
          else if (r[k]) walkLine(r[k], ctx, [r[k].name || humanize(k)], 0, null);
        }
      });
    }
    const bs = src.balanceSheet;
    if (bs && Array.isArray(bs.reports)) {
      handled.add('balanceSheet');
      bs.reports.forEach((r, i) => {
        const period = 'at ' + dateLabel(r.date);
        for (const k of BS_KEYS) {
          const ctx = { stmt: 'bs', stmtLabel: 'Balance sheet', group: 'bs:' + i, section: k, years: yearsBetween(r.date, r.date), period, sortDate: r.date, currency: bs.currency || src.currency || null };
          if (typeof r[k] === 'number') add({ value: r[k], label: humanize(k), path: `Balance sheet ${period} › ${humanize(k)}`, group: ctx.group, lineKey: 'bs/' + k, parentKey: null, depth: 0, section: k, years: ctx.years, period, sortDate: r.date, currency: ctx.currency, stmt: 'bs' });
          else if (r[k]) walkLine(r[k], ctx, [r[k].name || humanize(k)], 0, null);
        }
      });
    }
    const invList = src.invoices && (Array.isArray(src.invoices) ? src.invoices : src.invoices.results);
    if (Array.isArray(invList)) {
      handled.add('invoices');
      const asOf = src.asOf || null;
      invList.forEach((inv) => {
        const who = inv.customerRef && inv.customerRef.companyName ? inv.customerRef.companyName : '';
        // balances are stated as of `asOf`, so that year is a valid period for an invoice too
        const years = [...new Set([yearOf(inv.issueDate), yearOf(inv.dueDate), yearOf(inv.paidOnDate), yearOf(asOf)].filter(Boolean))];
        for (const fld of INV_FIELDS) {
          if (typeof inv[fld] !== 'number') continue;
          add({ value: inv[fld], label: `${inv.invoiceNumber || inv.id} ${who} ${humanize(fld)}`.trim(), path: `Invoice ${inv.invoiceNumber || inv.id} (${who}) › ${fld}`,
            group: 'inv', record: inv.invoiceNumber || inv.id, field: fld, years, period: inv.invoiceNumber || inv.id, currency: inv.currency || null, stmt: 'inv',
            overdue: !!(asOf && inv.dueDate && inv.dueDate.slice(0, 10) < asOf.slice(0, 10) && inv.amountDue > 0), open: inv.amountDue > 0, status: inv.status, customer: who });
        }
      });
      const yrs = [...new Set(invList.flatMap((i) => [yearOf(i.issueDate), yearOf(i.dueDate)]).filter(Boolean))];
      const cnt = (label, n) => counts.push({ id: 'c' + counts.length, kind: 'count', value: n, label, path: `Invoices › count of ${label}`, years: yrs, period: 'invoices', group: 'inv', stmt: 'inv' });
      cnt('all invoices', invList.length);
      const byStatus = {};
      for (const i of invList) byStatus[i.status] = (byStatus[i.status] || 0) + 1;
      for (const s in byStatus) cnt(`${s} invoices`, byStatus[s]);
      cnt('open invoices (amountDue > 0)', invList.filter((i) => i.amountDue > 0).length);
      if (asOf) cnt(`overdue invoices at ${dateLabel(asOf)}`, invList.filter((i) => i.amountDue > 0 && i.dueDate && i.dueDate.slice(0, 10) < asOf.slice(0, 10)).length);
      const byCust = {};
      for (const i of invList) { const c = (i.customerRef && i.customerRef.companyName) || '?'; byCust[c] = (byCust[c] || 0) + 1; }
      for (const c in byCust) cnt(`invoices for ${c}`, byCust[c]);
    }
    // generic fallback: any other numbers in the document
    function walkGeneric(obj, pathArr, top) {
      if (typeof obj === 'number') { add({ value: obj, label: pathArr[pathArr.length - 1], path: pathArr.join(' › '), group: 'g:' + top, lineKey: 'g/' + pathArr.join('/'), years: [], period: top, currency: null, stmt: 'generic' }); return; }
      if (Array.isArray(obj)) obj.forEach((x, i) => walkGeneric(x, pathArr.concat('[' + i + ']'), top));
      else if (obj && typeof obj === 'object') for (const k in obj) walkGeneric(obj[k], pathArr.concat(k), top);
    }
    for (const k in src) if (!handled.has(k)) walkGeneric(src[k], [k], k);
    return { facts, counts };
  }

  // ------------------------------------------------------------- derived figures
  function buildDerived(facts) {
    const out = [];
    const D = (value, kind, op, operands, family, text) => {
      if (!isFinite(value)) return;
      const yrs = [...new Set(operands.flatMap((f) => f.years || []))];
      out.push({ value, kind, op, operands: operands.map((f) => f.id), family, years: yrs, currency: kind === 'amount' ? operands[0].currency : null, text });
    };
    const L = (f) => `${f.label} (${f.period})`;
    const byGroup = {};
    for (const f of facts) (byGroup[f.group] = byGroup[f.group] || []).push(f);

    // 1. period-over-period change of the same line (P&L and balance sheet)
    for (const stmt of ['pl', 'bs']) {
      const groups = Object.keys(byGroup).filter((g) => g.startsWith(stmt + ':'))
        .sort((a, b) => String(byGroup[b][0].sortDate).localeCompare(String(byGroup[a][0].sortDate)));
      for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
        const later = byGroup[groups[i]], earlier = byGroup[groups[j]];
        const eMap = new Map(earlier.map((f) => [f.lineKey, f]));
        const incL = later.find((f) => f.lineKey === 'pl/income'), incE = earlier.find((f) => f.lineKey === 'pl/income');
        for (const a of later) {
          const b = eMap.get(a.lineKey); if (!b) continue;
          D(a.value - b.value, 'amount', 'change', [a, b], 'change', `${fmt(a.value)} − ${fmt(b.value)} = ${fmt(a.value - b.value)}: change in ${a.label}, ${b.period} → ${a.period}`);
          if (b.value !== 0) { const p = (a.value - b.value) / Math.abs(b.value) * 100; D(p, 'percent', 'pctChange', [a, b], 'change', `(${fmt(a.value)} − ${fmt(b.value)}) ÷ ${fmt(Math.abs(b.value))} = ${fmt(p, 2)}%: % change in ${a.label}, ${b.period} → ${a.period}`); }
          if (b.value !== 0) { const r = a.value / b.value; D(r, 'ratio', 'ratio', [a, b], 'change', `${fmt(a.value)} ÷ ${fmt(b.value)} = ${fmt(r, 2)}x: ${a.label} ${a.period} vs ${b.period}`); }
          if (stmt === 'pl' && incL && incE && incL.value && incE.value && a !== incL) {
            const pp = (a.value / incL.value - b.value / incE.value) * 100;
            D(pp, 'pp', 'marginChange', [a, incL, b, incE], 'change', `${fmt(a.value / incL.value * 100, 2)}% − ${fmt(b.value / incE.value * 100, 2)}% = ${fmt(pp, 2)}pp: change in ${a.label} as % of income`);
          }
        }
      }
    }
    // 2. within one report: shares, ratios, sums, differences
    for (const g in byGroup) {
      const fs = byGroup[g];
      if (g.startsWith('pl:') || g.startsWith('bs:')) {
        const byKey = new Map(fs.map((f) => [f.lineKey, f]));
        const income = fs.find((f) => f.lineKey === 'pl/income');
        const key = fs.filter((f) => (f.depth || 0) <= (g.startsWith('bs:') ? 1 : 0));
        for (const f of fs) {
          if (income && f !== income && income.value) D(f.value / income.value * 100, 'percent', 'share', [f, income], 'within', `${fmt(f.value)} ÷ ${fmt(income.value)} = ${fmt(f.value / income.value * 100, 2)}%: ${f.label} as % of income (${f.period})`);
          const parent = f.parentKey && byKey.get(f.parentKey);
          if (parent && parent.value && parent !== income) D(f.value / parent.value * 100, 'percent', 'share', [f, parent], 'within', `${fmt(f.value)} ÷ ${fmt(parent.value)} = ${fmt(f.value / parent.value * 100, 2)}%: ${f.label} as % of ${parent.label} (${f.period})`);
        }
        for (const a of key) for (const b of fs) {
          if (a === b || !b.value) continue;
          D(a.value / b.value, 'ratio', 'ratio', [a, b], 'within', `${fmt(a.value)} ÷ ${fmt(b.value)} = ${fmt(a.value / b.value, 2)}x: ${a.label} ÷ ${b.label} (${a.period})`);
          if (g.startsWith('bs:') && key.includes(b)) D(a.value / b.value * 100, 'percent', 'ratio', [a, b], 'within', `${fmt(a.value)} ÷ ${fmt(b.value)} = ${fmt(a.value / b.value * 100, 2)}%: ${a.label} as % of ${b.label} (${a.period})`);
        }
        // sums and differences: siblings (same parent line) always; headline lines only
        // when the combination is meaningful (costs + costs, income/assets minus costs/liabilities)
        const side = (f) => (COST_SECTIONS.has(f.section) || f.section === 'equity' ? 'minus' : 'plus');
        for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
          const a = fs[i], b = fs[j];
          const siblings = a.parentKey && a.parentKey === b.parentKey;
          const bothKey = key.includes(a) && key.includes(b);
          const doSum = siblings || (bothKey && side(a) === side(b) && (side(a) === 'minus' || g.startsWith('bs:')));
          const plDiffOk = (f) => g.startsWith('pl:') ? (side(f) === 'minus' || ['income', 'grossProfit', 'otherIncome'].includes(f.section) && f.depth === 0) : (f.section === 'assets' || f.section === 'liabilities');
          const doDiff = siblings || (bothKey && side(a) !== side(b) && plDiffOk(a) && plDiffOk(b));
          if (doSum) D(a.value + b.value, 'amount', 'sum', [a, b], 'within', `${fmt(a.value)} + ${fmt(b.value)} = ${fmt(a.value + b.value)}: ${a.label} + ${b.label} (${a.period})`);
          if (doDiff) {
            const [x, y] = side(a) === 'minus' && side(b) === 'plus' ? [b, a] : [a, b];
            D(x.value - y.value, 'amount', 'diff', [x, y], 'within', `${fmt(x.value)} − ${fmt(y.value)} = ${fmt(x.value - y.value)}: ${x.label} − ${y.label} (${x.period})`);
          }
        }
      }
      if (g === 'inv') {
        // per-record: amount paid, tax rate
        const recs = {};
        for (const f of fs) (recs[f.record] = recs[f.record] || {})[f.field] = f;
        for (const r in recs) {
          const x = recs[r];
          if (x.totalAmount && x.amountDue) D(x.totalAmount.value - x.amountDue.value, 'amount', 'diff', [x.totalAmount, x.amountDue], 'within', `${fmt(x.totalAmount.value)} − ${fmt(x.amountDue.value)} = ${fmt(x.totalAmount.value - x.amountDue.value)}: amount paid on ${r}`);
          if (x.totalTaxAmount && x.subTotal && x.subTotal.value) D(x.totalTaxAmount.value / x.subTotal.value * 100, 'percent', 'share', [x.totalTaxAmount, x.subTotal], 'within', `${fmt(x.totalTaxAmount.value)} ÷ ${fmt(x.subTotal.value)} = ${fmt(x.totalTaxAmount.value / x.subTotal.value * 100, 2)}%: tax rate on ${r}`);
        }
        // subset sums of the same field, same currency (e.g. total overdue)
        for (const fld of ['amountDue', 'totalAmount']) {
          const byCur = {};
          for (const f of fs) if (f.field === fld && f.value) (byCur[f.currency] = byCur[f.currency] || []).push(f);
          for (const c in byCur) {
            const arr = byCur[c].slice(0, 12);
            for (let mask = 1; mask < (1 << arr.length); mask++) {
              const pick = arr.filter((_, i) => mask & (1 << i));
              if (pick.length < 2) continue;
              const v = pick.reduce((s, f) => s + f.value, 0);
              D(Math.round(v * 100) / 100, 'amount', 'sum', pick, 'within', `${pick.map((f) => fmt(f.value)).join(' + ')} = ${fmt(v)}: sum of ${fld} on ${pick.map((f) => f.record).join(', ')}`);
            }
          }
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------------- context
  function periodContext(text, nums, dates) {
    const bounds = sentenceBounds(text);
    const bound = new Map(); // date index -> number index
    dates.forEach((d, di) => {
      // a period right after a number via a preposition belongs to that number ("£1.84m in 2024")
      let best = -1;
      nums.forEach((n, ni) => {
        const gap = text.slice(n.end, d.start);
        if (n.end <= d.start && /^\s*(?:,\s*)?(?:in|for|during|at|as\s+at|as\s+of|by|of|over|from|on|vs\.?|versus|compared\s+(?:with|to))?\s*(?:the\s+)?(?:year\s+(?:to|ended|ending)\s+|full\s+year\s+|financial\s+year\s+)?$/i.test(gap) && gap.length <= 32) best = ni;
      });
      // "(2024: £169,806)": a period followed by a colon belongs to the next number
      if (best < 0 && /^\s*:/.test(text.slice(d.end))) {
        const ni = nums.findIndex((n) => n.start >= d.end && /^\s*:\s*$/.test(text.slice(d.end, n.start)));
        if (ni >= 0) best = ni;
      }
      if (best >= 0) bound.set(di, best);
    });
    return nums.map((n, ni) => {
      const sb = sentenceOf(bounds, n.start);
      const inSent = dates.map((d, di) => ({ d, di })).filter(({ d }) => d.start >= sb[0] && d.end <= sb[1]);
      let pick = inSent.find(({ di }) => bound.get(di) === ni);
      // "£2.21m and £345,756 in FY2024": a list shares the period bound to its last item
      for (let k = ni; !pick && k + 1 < nums.length && /^\s*(?:,|and|or|&|,\s*and)\s*$/i.test(text.slice(nums[k].end, nums[k + 1].start)); k++) {
        pick = inSent.find(({ di }) => bound.get(di) === k + 1);
      }
      if (!pick) {
        const before = inSent.filter(({ d, di }) => d.end <= n.start && !bound.has(di)).pop();
        const after = inSent.find(({ d, di }) => d.start >= n.end && !bound.has(di) && !nums.some((o) => o !== n && o.start >= n.end && o.end <= d.start));
        pick = before || after;
      }
      if (!pick) return null;
      const d = pick.d;
      if (d.relative === 'prior') {
        const abs = inSent.filter((x) => x.d.year).map((x) => x.d.year);
        return { text: d.text, relative: 'prior', year: abs.length ? Math.max(...abs) - 1 : null };
      }
      if (!d.year) return null;
      // "rose from £1.84m to £2.21m in FY2025": the "from" figure is the opening (prior-period) value
      const opening = bound.get(pick.di) !== ni && /\bfrom\s*$/i.test(text.slice(Math.max(0, n.start - 8), n.start)) && /^\s*to\b/i.test(text.slice(n.end));
      return opening ? { text: d.text, year: d.year, alsoYear: d.year - 1 } : { text: d.text, year: d.year };
    });
  }

  const UP_RE = /\b(?:up|rose|rise|rising|risen|increase[sd]?|increasing|grew|grow|grown|growth|higher|improved?|ahead|gain(?:ed)?|jump(?:ed)?|climb(?:ed)?)\b/gi;
  const DOWN_RE = /\b(?:down|fell|fall|falling|fallen|decrease[sd]?|decreasing|declin\w*|dropp?(?:ed)?|lower|reduc\w*|shr[ai]nk\w*|contract\w*|weaker|worse|loss)\b/gi;
  function directionBefore(text, sb, pos) {
    const win = text.slice(Math.max(sb[0], pos - 40), pos);
    let up = -1, down = -1, m;
    UP_RE.lastIndex = 0; while ((m = UP_RE.exec(win))) up = m.index;
    DOWN_RE.lastIndex = 0; while ((m = DOWN_RE.exec(win))) down = m.index;
    if (up < 0 && down < 0) return 0;
    return up > down ? 1 : -1;
  }

  // -------------------------------------------------------------------- check
  const COMPAT = {
    amount: ['amount'], number: ['amount', 'ratio'], count: ['count', 'amount'],
    percent: ['percent'], pp: ['pp'], ratio: ['ratio'],
  };

  function prepare(source) {
    const { facts, counts } = buildFacts(source);
    const derived = buildDerived(facts);
    const byId = new Map(facts.concat(counts).map((f) => [f.id, f]));
    return { facts, counts, derived, byId, source };
  }

  function within(n, v) { return Math.abs(n.abs - Math.abs(v)) <= n.precision / 2 + 1e-6; }

  /**
   * Check every number in `answer` against `source` (or a prepared index).
   * status: exact | rounded | derived | period_mismatch | untraced
   */
  function check(answer, source, opts) {
    opts = opts || {};
    const idx = source && source.facts && source.derived ? source : prepare(source);
    const text = String(answer || '');
    const nums = extractNumbers(text);
    const dates = findDates(text);
    const ctx = periodContext(text, nums, dates);
    const bounds = sentenceBounds(text);
    const items = nums.map((n, i) => {
      const period = ctx[i];
      const allowed = COMPAT[n.kind] || ['amount'];
      const periodOk = (yrs) => !period || !period.year || !yrs || !yrs.length || yrs.includes(period.year) || (period.alsoYear && yrs.includes(period.alsoYear));
      const curOk = (c) => !n.currency || !c || n.currency === c;
      const signOk = (f) => {
        if (!n.explicitSign || !f.value) return true;
        if (Math.sign(f.value) === n.explicitSign) return true;
        return n.explicitSign < 0 && COST_SECTIONS.has(f.section);
      };
      // direct matches
      const pool = allowed.includes('count') ? idx.facts.concat(idx.counts) : idx.facts;
      const direct = [];
      for (const f of pool) {
        if (!allowed.includes(f.kind)) continue;
        if (n.kind === 'count' && f.kind === 'amount' && !within(n, f.value)) continue;
        const exact = Math.abs(n.abs - Math.abs(f.value)) < 0.005;
        if (!exact && !within(n, f.value)) continue;
        direct.push({ f, exact, cur: curOk(f.currency), sign: signOk(f), per: periodOk(f.years) });
      }
      const sbn = sentenceOf(bounds, n.start);
      const near = (text.slice(Math.max(sbn[0], n.start - 60), n.start) + ' ' + text.slice(n.end, Math.min(sbn[1], n.end + 30))).toLowerCase();
      const labelScore = (f) => (f.label || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && near.includes(w)).length;
      const rank = (a, b) => (b.exact - a.exact) || (labelScore(b.f) - labelScore(a.f));
      const good = direct.filter((d) => d.cur && d.sign && d.per).sort(rank);
      const base = { raw: n.raw, start: n.start, end: n.end, kind: n.kind, value: n.value, currency: n.currency, precision: n.precision, period: period ? period.text : null };
      const src = (f) => ({ id: f.id, path: f.path, label: f.label, period: f.period, value: f.value });
      if (good.length) {
        const g = good[0];
        const st = g.exact ? 'exact' : 'rounded';
        const others = good.length > 1 ? ` (${good.length - 1} other cell${good.length > 2 ? 's' : ''} also match)` : '';
        return Object.assign(base, { status: st, sources: good.slice(0, 5).map((d) => src(d.f)),
          explanation: g.exact ? `Exact match: ${g.f.path} = ${fmtKind(g.f.value, g.f.kind, g.f.currency)}${others}`
            : `Matches after rounding: ${g.f.path} = ${fmtKind(g.f.value, g.f.kind, g.f.currency)}, which rounds to ${n.raw} (±${fmt(n.precision / 2)})${others}` });
      }
      const wrongPeriod = direct.filter((d) => d.cur && d.sign && !d.per).sort(rank);
      if (wrongPeriod.length) {
        const g = wrongPeriod[0];
        return Object.assign(base, { status: 'period_mismatch', sources: wrongPeriod.slice(0, 3).map((d) => src(d.f)),
          explanation: `Wrong period: ${n.raw} matches ${g.f.path} (${g.f.period}), but the answer ties it to ${period.text}${period.relative ? ` (= ${period.year})` : ''}.` });
      }
      // derived
      const dir = directionBefore(text, sentenceOf(bounds, n.start), n.start);
      const dgood = [], dbad = [];
      for (const d of idx.derived) {
        if (!allowed.includes(d.kind)) continue;
        if (!within(n, d.value)) continue;
        if (!curOk(d.currency)) continue;
        if (d.family === 'change') {
          const sgn = n.explicitSign || dir;
          if (sgn && d.value && Math.sign(d.value) !== sgn) continue;
        }
        (periodOk(d.years) ? dgood : dbad).push(d);
      }
      const dScore = (d) => d.operands.reduce((s, id) => s + labelScore(idx.byId.get(id)), 0);
      const opPref = { pctChange: 3, change: 3, share: 2, sum: 1, diff: 1, ratio: 1, marginChange: 2 };
      const dRank = (a, b) => (dScore(b) - dScore(a)) || ((opPref[b.op] || 0) - (opPref[a.op] || 0)) || (Math.abs(n.abs - Math.abs(a.value)) - Math.abs(n.abs - Math.abs(b.value)));
      if (dgood.length) {
        dgood.sort(dRank);
        const d = dgood[0];
        return Object.assign(base, { status: 'derived', sources: d.operands.map((id) => src(idx.byId.get(id))), derivation: d.text,
          explanation: `Derivable: ${d.text}${dgood.length > 1 ? ` (${dgood.length} candidate derivations; verify the intended one)` : ''}` });
      }
      if (dbad.length && period && period.year) {
        dbad.sort(dRank);
        const d = dbad[0];
        return Object.assign(base, { status: 'period_mismatch', sources: d.operands.map((id) => src(idx.byId.get(id))), derivation: d.text,
          explanation: `Wrong period: ${n.raw} is derivable only for another period (${d.text}), but the answer ties it to ${period.text}${period.relative ? ` (= ${period.year})` : ''}.` });
      }
      // untraced: say why, and what it is closest to
      const curMismatch = direct.find((d) => !d.cur);
      const signMismatch = direct.find((d) => d.cur && !d.sign);
      let why = 'No source cell or simple derivation (sum, difference, ratio, % change) matches';
      if (curMismatch) why = `Currency differs: value matches ${curMismatch.f.path} = ${fmtKind(curMismatch.f.value, 'amount', curMismatch.f.currency)}, but the answer says ${n.currency}`;
      else if (signMismatch) why = `Sign differs: magnitude matches ${signMismatch.f.path} = ${fmt(signMismatch.f.value)}, but the answer shows it as ${n.explicitSign < 0 ? 'negative' : 'positive'}`;
      let closest = null;
      if (!curMismatch && !signMismatch) {
        const cands = idx.facts.filter((f) => allowed.includes(f.kind)).concat(idx.derived.filter((d) => allowed.includes(d.kind) && d.family === 'change'));
        for (const c of cands) {
          const rel = Math.abs(n.abs - Math.abs(c.value)) / Math.max(Math.abs(c.value), 1e-9);
          if (!closest || rel < closest.rel) closest = { c, rel };
        }
      }
      const hint = closest && closest.rel < 0.25 ? `. Closest: ${closest.c.path || closest.c.text} = ${fmtKind(closest.c.value, closest.c.kind, closest.c.currency)} (${fmt(closest.rel * 100, 1)}% away)` : '';
      return Object.assign(base, { status: 'untraced', sources: curMismatch ? [src(curMismatch.f)] : signMismatch ? [src(signMismatch.f)] : [], explanation: `UNTRACED. ${why}${hint}.` });
    });
    const summary = { total: items.length };
    for (const s of ['exact', 'rounded', 'derived', 'period_mismatch', 'untraced']) summary[s] = items.filter((x) => x.status === s).length;
    summary.flagged = summary.untraced + summary.period_mismatch;
    return { items, summary };
  }

  const COLOR = { exact: 'green', rounded: 'green', derived: 'amber', period_mismatch: 'red', untraced: 'red' };
  return { extractNumbers, findDates, buildFacts, buildDerived, prepare, check, fmt, COLOR, version: '0.1.0' };
});
