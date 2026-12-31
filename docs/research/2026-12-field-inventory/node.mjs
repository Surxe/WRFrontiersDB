import './core.js';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const out = path.join(process.env.TRACE_OUT, `${process.env.TRACE_NAME}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.tsv`);
const { state, table } = globalThis.__trace;
const append = fs.appendFileSync;
state.emit = (line) => append(out, line + '\n');
state.fileOf = () => {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 12;
  const stack = new Error().stack.split('\n').slice(1);
  Error.stackTraceLimit = limit;
  for (const f of stack) {
    if (f.includes('/trace/') || f.includes('node:') || f.includes('<anonymous>') && !f.includes('(')) continue;
    const m = f.match(/apps\/site\/([^?:)]+)/);
    if (m && !m[1].startsWith('node_modules')) return m[1];
  }
  return '?';
};
const texts = new Map();
const read = fs.readFileSync;
fs.readFileSync = function (file, ...rest) {
  const value = read.call(this, file, ...rest);
  const m = typeof value === 'string' && String(file).match(/current\/Objects\/(\w+)\.json$/);
  if (m) texts.set(value, m[1]);
  return value;
};
const pread = fs.promises.readFile;
fs.promises.readFile = async function (file, ...rest) {
  const value = await pread.call(this, file, ...rest);
  const m = typeof value === 'string' && String(file).match(/current\/Objects\/(\w+)\.json$/);
  if (m) texts.set(value, m[1]);
  return value;
};
syncBuiltinESMExports();
const parse = JSON.parse;
JSON.parse = function (text, ...rest) {
  const doc = parse.call(this, text, ...rest);
  const type = typeof text === 'string' && text.length > 300 ? texts.get(text) : undefined;
  return type ? table(doc, type) : doc;
};
