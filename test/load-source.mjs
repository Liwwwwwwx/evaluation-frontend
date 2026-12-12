import fs from 'node:fs';
import ts from 'typescript';

const sourceCache = new Map();
// 样式导入替换为空对象桩：渲染断言只关心结构，不关心 CSS 模块。
const cssStub = `data:text/javascript;base64,${Buffer.from('export default {}').toString('base64')}`;
// next/link 无法从 data: 模块按包导出解析；被测组件不渲染链接按钮，用空组件桩替代。
const linkStub = `data:text/javascript;base64,${Buffer.from('export default () => null').toString('base64')}`;
function resolveModule(base, specifier) {
  for (const suffix of ['.tsx', '.ts', '/index.ts']) {
    const candidate = new URL(specifier + suffix, base);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}
function loadSource(relative) {
  const file = new URL(relative, import.meta.url);
  if (sourceCache.has(file.href)) return sourceCache.get(file.href);
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = compiled.replace(/from "([^"]+)"/g, (_, specifier) => {
    if (specifier.endsWith('.css')) return `from "${cssStub}"`;
    if (specifier === 'next/link') return `from "${linkStub}"`;
    if (specifier.startsWith('@/')) {
      const resolved = resolveModule(new URL('../src/', import.meta.url), specifier.slice(2));
      if (!resolved) throw new Error(`无法解析 ${specifier}`);
      return `from "${loadSource(resolved.href)}"`;
    }
    if (specifier.startsWith('.')) {
      const resolved = resolveModule(file, specifier);
      if (!resolved) throw new Error(`无法从 ${file.href} 解析 ${specifier}`);
      return `from "${loadSource(resolved.href)}"`;
    }
    return `from "${import.meta.resolve(specifier)}"`;
  });
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  sourceCache.set(file.href, url); return url;
}

export function importSource(path) {
  return import(loadSource(path));
}
