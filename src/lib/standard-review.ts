export type StandardContent = {
  domain: string;
  taskType: string;
  explicitRequirements: { id: string; requirement: string; critical: boolean; source: string }[];
  evaluationCriteria: { id: string; name: string; category: string; description: string; howToJudge: string; source?: string | null; points?: number | null }[];
  missingInformation: string[];
  verification?: { status: string; message: string };
};
export type Supplement = { condition: string; answer: string };
export type ReviewBaseline = { content: StandardContent; standardId?: string; version: string; createdAt: string; supplements: Supplement[] };
type Row = { kind: string; title: string; source: string; fields: Record<string, string> };
type Change = { kind: string; title: string; action: "新增" | "调整" | "移除"; fields: { label: string; before: string; after: string }[] };

const categories: Record<string, string> = { required: "题目明确要求", recommended: "建议检查项", needs_verification: "需另行核实" };
function rows(content: StandardContent): Row[] {
  return [
    ...content.explicitRequirements.map(r => ({ kind: "题目要求", title: r.requirement, source: r.source,
      fields: { 要求: r.requirement, 核心要求: r.critical ? "是" : "否", 出处: r.source } })),
    ...content.evaluationCriteria.map(c => ({ kind: "评分项", title: c.name, source: c.source || "",
      fields: { 名称: c.name, 类别: categories[c.category] || c.category, 检查内容: c.description, 判断方法: c.howToJudge,
        分值: c.points == null ? "未设置" : String(c.points), 出处: c.source || "" } })),
    ...content.missingInformation.map(title => ({ kind: "待明确条件", title, source: "", fields: { 条件: title } })),
    { kind: "细则信息", title: "领域与任务", source: "", fields: { 领域: content.domain, 任务类型: content.taskType } },
  ];
}

export function standardChanges(previous: StandardContent, current: StandardContent): Change[] {
  const oldRows = rows(previous), newRows = rows(current);
  const available = new Set(oldRows);
  const pairs = new Map<Row, Row>();
  // 编号随生成顺序变化。先匹配完全相同的条目，再匹配唯一同名项或同一段引文。
  for (const row of newRows) {
    const exact = [...available].find(r => r.kind === row.kind && JSON.stringify(r.fields) === JSON.stringify(row.fields));
    if (exact) { pairs.set(row, exact); available.delete(exact); }
  }
  for (const keyOf of [(r: Row) => r.title, (r: Row) => r.source]) {
    const remaining = newRows.filter(r => !pairs.has(r));
    for (const row of remaining) {
      const key = keyOf(row);
      if (!key || remaining.filter(r => r.kind === row.kind && keyOf(r) === key).length !== 1) continue;
      const matches = [...available].filter(r => r.kind === row.kind && keyOf(r) === key);
      if (matches.length === 1) { pairs.set(row, matches[0]); available.delete(matches[0]); }
    }
  }
  const changes: Change[] = [];
  function add(before?: Row, after?: Row) {
    const row = (after || before)!;
    const fields = Object.keys(row.fields).map(label => ({ label, before: before?.fields[label] || "", after: after?.fields[label] || "" }))
      .filter(f => f.before !== f.after);
    if (fields.length) changes.push({ kind: row.kind, title: row.title, action: !before ? "新增" : !after ? "移除" : "调整", fields });
  }
  for (const row of newRows) add(pairs.get(row), row);
  for (const row of available) add(row);
  return changes;
}

export function supplementEvidence(answer: string, content: StandardContent) {
  const compact = (s: string) => s.trim().replace(/\s+/gu, " ");
  const value = compact(answer);
  function contains(a: string, b: string) {
    if (!b) return false;
    if (a === b) return true;
    // 数值和单位须完整匹配，例如 1e-3 不能命中 1e-30。
    const token = /[\w.]/u;
    for (let i = a.indexOf(b); i >= 0; i = a.indexOf(b, i + 1)) {
      if (token.test(b[0]) && token.test(a[i - 1] || "")) continue;
      if (token.test(b[b.length - 1]) && token.test(a[i + b.length] || "")) continue;
      if (b.length >= 4 || /^[\w.+-]+$/u.test(b)) return true;
    }
    return false;
  }
  const entries = [
    ...content.evaluationCriteria.map(c => ({ kind: "评分项", title: c.name, text: [c.description, c.howToJudge].join(" · "), source: c.source || "" })),
    ...content.explicitRequirements.map(r => ({ kind: "题目要求", title: r.requirement, text: r.requirement, source: r.source })),
  ];
  return entries.flatMap(entry => {
    const source = compact(entry.source);
    const direct = contains(compact(entry.text), value) || contains(compact(entry.title), value) || contains(source, value);
    const partial = source.length >= 6 && contains(value, source);
    return direct || partial ? [{ ...entry, direct }] : [];
  });
}
