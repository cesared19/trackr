// Lists the texts in Trackr's web app (the first argument of tr(), trn()'s two and trc()'s context|text) that a language's dictionary is
// missing, or with --all every text. Run after changing text: node scripts/i18n-check.mjs [es] [--all] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const args = process.argv.slice(2);
const lang = args.find((a) => !a.startsWith('--')) ?? 'es';
const SRC = path.join(ROOT, 'client/src');

const keys = new Map(); // text -> first place it's used
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['insights', 'locales'].includes(e.name)) walk(p); continue; }
    if (!/\.(jsx|js)$/.test(e.name)) continue;
    const src = fs.readFileSync(p, 'utf8');
    if (!/\btr[nc]?\(/.test(src)) continue;
    const ast = parse(src, { sourceType: 'module', plugins: ['jsx'] });
    traverse(ast, {
      CallExpression({ node }) {
        const c = node.callee;
        if (c.type !== 'Identifier' || !['tr', 'trn', 'trc'].includes(c.name)) return;
        if (c.name === 'trc') { // trc('activity', 'changed'): the key is "activity|changed"
          const [ctx, a] = node.arguments;
          if (ctx?.type === 'StringLiteral' && a?.type === 'StringLiteral' && !keys.has(`${ctx.value}|${a.value}`)) keys.set(`${ctx.value}|${a.value}`, `${path.relative(ROOT, p)}:${a.loc.start.line}`);
          return;
        }
        const lits = c.name === 'tr' ? [node.arguments[0]] : node.arguments.slice(1, 3);
        for (const a of lits) {
          if (a?.type === 'StringLiteral' && !keys.has(a.value)) keys.set(a.value, `${path.relative(ROOT, p)}:${a.loc.start.line}`);
        }
      },
    });
  }
})(SRC);

const file = path.join(SRC, 'locales', `${lang}.js`);
const dict = fs.existsSync(file) ? (await import(file)).default : {};
const list = [...keys].filter(([k]) => args.includes('--all') || !(k in dict));
if (args.includes('--json')) console.log(JSON.stringify(Object.fromEntries(list), null, 1));
else {
  for (const [k, where] of list) console.log(`${where}\t${k}`);
  console.error(`${list.length} of ${keys.size} texts ${args.includes('--all') ? 'listed' : `missing from ${lang}`}`);
}
const unused = Object.keys(dict).filter((k) => !keys.has(k));
if (unused.length && !args.includes('--json')) console.error(`${unused.length} dictionary entries no longer used`);
process.exitCode = list.length && !args.includes('--all') ? 1 : 0;
