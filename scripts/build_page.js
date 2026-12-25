#!/usr/bin/env node
// Inlines src/grounding.js, data/sample_books.json and data/examples.json into docs/index.html
// so the page is a single static file with no external requests.
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const safeJson = (s) => JSON.stringify(JSON.parse(s)).replace(/</g, '\\u003c');
const date = process.env.BUILD_DATE || new Date().toISOString().slice(0, 10);
let html = read('src/page.template.html');
html = html.replace('/*__GROUNDING_JS__*/', () => read('src/grounding.js').trim());
html = html.replace('/*__BOOKS__*/null', () => safeJson(read('data/sample_books.json')));
html = html.replace('/*__EXAMPLES__*/[]', () => safeJson(read('data/examples.json')));
html = html.replace('__BUILD_DATE__', date);
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'index.html'), html);
console.log('wrote docs/index.html', html.length, 'bytes');
