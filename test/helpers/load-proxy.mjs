import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
export const { NextRequest } = require('next/server');

// 与应用共用实际的正文读取器和鉴权代理，测试只替换外部 fetch。
export function loadProxy(path) {
  const source = fs.readFileSync(new URL('../../src/' + path + '.ts', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', output)(name =>
    name.startsWith('@/') ? loadProxy(name.slice(2)) : require(name), mod, mod.exports);
  return mod.exports;
}
