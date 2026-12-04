import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/lib/service-workbook.ts', import.meta.url), 'utf8').replace(/^import .*xlsx-parser.*;$/m, '');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { serviceWorkbookRows, SERVICE_WORKBOOK_HEADERS: headers, SERVICE_WORKBOOK_NAME_HEADERS: nameHeaders, SERVICE_WORKBOOK_SHEETS: names } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
function sheets() {
  return Object.fromEntries(Object.entries(names).map(([key, name]) => [name, [
    { row: 2, cells: [null, '维护模板'] }, { row: 6, cells: ['x', ...headers[key]] },
    ...(key === 'services' ? [{ row: 9, cells: [null, 'custom-team', '团队服务', 'ws://8.8.8.8/start', false, 2] }] : []),
    { row: 5006, cells: [null, null] },
  ]]));
}
test('有标题和留白的模板保留真实 Excel 行号及数值、布尔类型，忽略空行', () => {
  const parsed = serviceWorkbookRows(sheets());
  assert.equal(parsed.referenceMode, 'key');
  const result = parsed.sheets;
  assert.equal(result.services.length, 1); assert.equal(result.services[0].row, 9);
  assert.equal(result.services[0].values['最大并发'], 2); assert.equal(result.services[0].values['允许测评'], false);
  assert.deepEqual(result.scenarios, []); assert.deepEqual(result.examples, []);
});
test('列顺序可调整，维护说明可省略，表头缺失或重复时拒绝解析', () => {
  const input = sheets(); input['服务配置'][1].cells.pop();
  [input['服务配置'][1].cells[1], input['服务配置'][1].cells[2]] = [input['服务配置'][1].cells[2], input['服务配置'][1].cells[1]];
  [input['服务配置'][2].cells[1], input['服务配置'][2].cells[2]] = [input['服务配置'][2].cells[2], input['服务配置'][2].cells[1]];
  assert.equal(serviceWorkbookRows(input).sheets.services[0].values['服务标识'], 'custom-team');
  input['服务配置'][1].cells.push('最大并发'); assert.throws(() => serviceWorkbookRows(input), /只能有一列/);
  const missing = sheets(); missing['服务配置'][1].cells[5] = '其他'; assert.throws(() => serviceWorkbookRows(missing), /最大并发/);
});
test('新版名称模板自动识别，说明和示例行不参与导入，拒绝混搭旧表', () => {
  const input = Object.fromEntries(Object.entries(names).map(([key, name]) => [name, [
    { row: 6, cells: ['必填', '选填'] }, { row: 8, cells: [null, '团队问答', '示例'] },
    { row: 10, cells: [null, ...nameHeaders[key]] },
    ...(key === 'services' ? [{ row: 11, cells: [null, '团队问答', 'ws://8.8.8.8/start', '否', 1, '自定义JSON'] }] : []),
  ]]));
  const parsed = serviceWorkbookRows(input);
  assert.equal(parsed.referenceMode, 'name'); assert.equal(parsed.sheets.services.length, 1);
  assert.equal(parsed.sheets.services[0].values['服务名称'], '团队问答');
  assert.equal(Object.hasOwn(parsed.sheets.services[0].values, '服务标识'), false);
  input['出题场景'][2].cells = [null, ...headers.scenarios];
  assert.throws(() => serviceWorkbookRows(input), /表头|混合/);
});
test('缺少关联表、空服务表和过多服务明确报错', () => {
  const missing = sheets(); delete missing['出题场景']; assert.throws(() => serviceWorkbookRows(missing), /缺少.*出题场景/);
  const empty = sheets(); empty['服务配置'].splice(2, 1); assert.throws(() => serviceWorkbookRows(empty), /至少填写/);
  const large = sheets(); large['服务配置'].push(...Array.from({ length: 100 }, (_, i) => ({ row: i + 10, cells: [null, `custom-${i}`] })));
  assert.throws(() => serviceWorkbookRows(large), /最多 100/);
});
