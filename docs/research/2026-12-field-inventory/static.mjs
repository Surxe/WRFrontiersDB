// Every property of a src/types interface that Site code names, by the checker.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2];
const require = createRequire(root + '/package.json');
const ts = require('typescript');
const lsRequire = createRequire(require.resolve('@astrojs/language-server/package.json'));
const { convertToTSX } = lsRequire('@astrojs/compiler/sync');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(root + '/src').filter((f) => /\.(ts|astro)$/.test(f));
const virtual = new Map();
for (const f of files.filter((f) => f.endsWith('.astro')))
  virtual.set(f + '.tsx', convertToTSX(fs.readFileSync(f, 'utf8'), { filename: f }).code);
const options = { ...ts.parseJsonConfigFileContent(ts.readConfigFile(root + '/tsconfig.json', ts.sys.readFile).config, ts.sys, root).options, noEmit: true, allowJs: false, skipLibCheck: true };
const host = ts.createCompilerHost(options);
const { readFile, fileExists, getSourceFile } = host;
host.fileExists = (f) => virtual.has(f) || fileExists(f);
host.readFile = (f) => virtual.get(f) ?? readFile(f);
host.getSourceFile = (f, v, ...r) => virtual.has(f) ? ts.createSourceFile(f, virtual.get(f), v, true, ts.ScriptKind.TSX) : getSourceFile.call(host, f, v, ...r);
const program = ts.createProgram([...files.filter((f) => f.endsWith('.ts')), ...virtual.keys()], options, host);
const checker = program.getTypeChecker();
const out = new Set();
function note(symbol, sf) {
  for (const d of symbol?.declarations ?? []) {
    const file = d.getSourceFile().fileName;
    if (!file.includes('/src/') || file.includes('node_modules')) continue;
    if (!ts.isPropertySignature(d)) continue;
    const names = [];
    let owner = d;
    while (owner && !ts.isInterfaceDeclaration(owner) && !ts.isTypeAliasDeclaration(owner)) {
      if (ts.isPropertySignature(owner)) names.unshift(owner.name.getText());
      owner = owner.parent;
    }
    if (!owner) continue;
    out.add([file.split('/src/')[1], owner.name.text, names.join('.'), sf.fileName.split('/apps/site/')[1].replace(/\.astro\.tsx$/, '.astro')].join('\t'));
  }
}
for (const sf of program.getSourceFiles()) {
  if (!sf.fileName.startsWith(root + '/src') || sf.fileName.includes('/src/types/')) continue;
  (function visit(n) {
    if (ts.isPropertyAccessExpression(n)) note(checker.getSymbolAtLocation(n.name), sf);
    else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression)) note(checker.getSymbolAtLocation(n.argumentExpression), sf);
    else if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      const key = n.propertyName ?? n.name;
      if (ts.isIdentifier(key)) note(checker.getTypeAtLocation(n.parent).getProperty(key.text), sf);
    }
    ts.forEachChild(n, visit);
  })(sf);
}
console.log([...out].sort().join('\n'));
