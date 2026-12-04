import { parseXlsxNamedSheets, type XlsxRow, type XlsxValue } from "./xlsx-parser";

export const SERVICE_WORKBOOK_HEADERS = {
  services: ['服务标识', '服务名称', '服务地址', '允许测评', '最大并发', '接入方式', '请求JSON', '回答字段', '回答接收方式', '结束字段', '结束值JSON', '错误字段', '出题提示词', '维护说明'],
  scenarios: ['服务标识', '场景标识', '场景名称', '场景说明', '题型'],
  examples: ['服务标识', '场景标识', '序号', '题目示例'],
};
export const SERVICE_WORKBOOK_SHEETS = { services: '服务配置', scenarios: '出题场景', examples: '题目示例' };
export const SERVICE_WORKBOOK_NAME_HEADERS = {
  services: SERVICE_WORKBOOK_HEADERS.services.slice(1),
  scenarios: ['服务名称', '场景名称', '场景说明', '题型'],
  examples: ['服务名称', '场景名称', '序号', '题目示例'],
};
export type ServiceWorkbookRow = { row: number; values: Record<string, XlsxValue> };
export type ServiceWorkbook = Record<keyof typeof SERVICE_WORKBOOK_SHEETS, ServiceWorkbookRow[]>;

export function serviceWorkbookRows(sheets: Record<string, XlsxRow[]>): { referenceMode: 'key' | 'name'; sheets: ServiceWorkbook } {
  const output = {} as ServiceWorkbook;
  let referenceMode: 'key' | 'name' = 'name';
  for (const key of Object.keys(SERVICE_WORKBOOK_SHEETS) as Array<keyof typeof SERVICE_WORKBOOK_SHEETS>) {
    const name = SERVICE_WORKBOOK_SHEETS[key];
    const rows = sheets[name];
    if (!rows) throw new Error(`缺少“${name}”工作表`);
    const headerIndex = rows.findIndex(row => row.row <= 20 && (key === 'services'
      ? row.cells.includes('服务名称') && row.cells.includes('服务地址')
      : row.cells.includes(referenceMode === 'name' ? '服务名称' : '服务标识') && row.cells.includes(key === 'scenarios' ? '场景名称' : '题目示例')));
    if (headerIndex < 0) throw new Error(`“${name}”前 20 行中找不到模板表头`);
    const headers = rows[headerIndex].cells.map(value => String(value ?? '').trim());
    if (key === 'services') referenceMode = headers.includes('服务标识') ? 'key' : 'name';
    if (referenceMode === 'name' && (headers.includes('服务标识') || headers.includes('场景标识'))) throw new Error('请使用同一版模板，不要混合名称列和标识列');
    const columns = (referenceMode === 'name' ? SERVICE_WORKBOOK_NAME_HEADERS : SERVICE_WORKBOOK_HEADERS)[key];
    const required = columns.filter(header => header !== '维护说明');
    for (const header of required) {
      if (headers.filter(value => value === header).length !== 1) throw new Error(`“${name}”需要且只能有一列“${header}”`);
    }
    output[key] = rows.slice(headerIndex + 1).filter(row => row.cells.some(value => value != null && String(value).trim() !== '')).map(row => ({
      row: row.row,
      values: Object.fromEntries(columns.map(header => [header, row.cells[headers.indexOf(header)] ?? null])),
    }));
    const max = { services: 100, scenarios: 500, examples: 5000 }[key];
    if (output[key].length > max) throw new Error(`“${name}”最多 ${max} 行`);
  }
  if (!output.services.length) throw new Error('请在服务配置中至少填写一个服务');
  return { referenceMode, sheets: output };
}

export async function parseServiceWorkbook(file: File) {
  return serviceWorkbookRows(await parseXlsxNamedSheets(file, Object.values(SERVICE_WORKBOOK_SHEETS)));
}
