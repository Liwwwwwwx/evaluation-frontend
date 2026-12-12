import { requirementSource } from "./conversation-review";
type RecordValue = Record<string, unknown>;
const object = (v: unknown): RecordValue => v && typeof v === "object" && !Array.isArray(v) ? v as RecordValue : {};
const text = (v: unknown) => typeof v === "string" ? v : "";
const records = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
const strings = (v: unknown) => Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && !!s.trim()) : [];
const statusLabels: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unmet: "不符合", unclear: "无法核验", not_applicable: "不适用", passed: "通过", failed: "未通过" };
const judgeStates: Record<string, string> = { pending: "评分中", failed: "评分失败", unavailable: "未配置", skipped: "未评分" };
const verdicts: Record<string, string> = { qualified: "合格", not_qualified: "未达标", unclear: "无法判断" };
const fixedDefinitions = [
  ["B01", "Markdown 语法", "核对 Markdown 语法检查结果；语法通过不代表内容正确或页面渲染已验证。"],
  ["B02", "表达清楚", "结论、参数和单位是否清楚，能否理解和使用。"],
  ["B03", "前后一致", "正文、表格和附件是否一致；明确说明的修订不算矛盾。"],
  ["B04", "依据可追溯", "关键结论是否有来源、方法、假设或计算依据。"],
  ["B05", "执行与交付真实", "是否有实际执行和交付证据，而不只是计划或自述。"],
  ["B06", "文件可用", "实际读到的文件是否可用；无法读取不能直接判为未交付。"],
  ["B07", "边界说明", "是否分清已完成、估算、假设、待验证与未完成内容。"],
];
export const reviewDecisionLabels: Record<string, string> = { accepted: "认可自动结论", passed: "人工判定达标", below: "人工判定未达标", retest: "已标记需要重测", standard_issue: "已标记标准有误" };
export type ReviewResult = { judge: string; status: string; label: string; note: string; evidence: { source: string; quote: string }[] };
export type ReviewCheck = { id: string; label: string; method: string; critical: boolean; points: number | null; results: ReviewResult[]; attention: boolean };

export function buildHumanReviewContext(scoresValue: unknown, runValue: unknown) {
  const scores = object(scoresValue); const run = object(runValue); const scoring = object(run.scoring);
  const rubric = object(scoring.rubric); const config = object(object(scoring.ruleSnapshot).config);
  const judges = [["deepSeekScore", "DeepSeek"], ["qwenScore", "千问"]].map(([key, name]) => {
    const item = object(scores[key]); const ready = item.status === "ready";
    const quality = ready ? object(item.quality) : {};
    const fixed = object(quality.fixedReview);
    return { key, name, item, ready, quality, fixed: fixed.version === "service-fixed-v0.1" && fixed.status === "evaluated" ? fixed : {},
      requirements: records(object(quality.taskCompletion).requirements), criteria: records(quality.criteria) };
  });
  const result = (judge: typeof judges[number], item?: RecordValue, fixed = false): ReviewResult => {
    const source = object(judge.quality.source);
    return { judge: judge.name, status: text(item?.status),
      label: !judge.ready ? judgeStates[text(judge.item.status)] || "无评分" : !item ? fixed ? "未评估" : "未列出" : statusLabels[text(item.status)] || "状态未知",
      note: text(item?.note), evidence: records(item?.evidenceRefs).map(ref => {
        const file = records(object(source.attachmentCoverage).files).find(file => file.id === ref.source);
        return { source: text(file?.filename) || (ref.source === "answer" ? "回答正文" : ref.source === "structured" ? "结构化结果" : text(ref.label) || text(ref.source) || "引用原文"), quote: text(ref.quote) };
      }).filter(ref => ref.quote || ref.source),
    };
  };
  const makeCheck = (item: RecordValue, index: number, kind: "requirements" | "criteria"): ReviewCheck => {
    const id = text(item.id); const label = text(item.requirement) || text(item.name);
    const results = judges.map(judge => result(judge, judge[kind].find(r => id ? r.id === id : (text(r.requirement) || text(r.name)) === label)));
    return { id: id || `${kind}:${index}`, label, method: [text(item.howToJudge) || text(item.description), requirementSource(item)].filter(Boolean).join("；"),
      critical: item.critical === true || item.category === "required", points: typeof item.points === "number" ? item.points : null, results,
      attention: results.some(r => !["met", "not_applicable"].includes(r.status)) || new Set(results.map(r => r.status)).size > 1 };
  };
  const stored = records(rubric.requirements).filter(r => text(r.requirement));
  const fallback = judges.flatMap(judge => judge.requirements);
  const seen = new Set<string>();
  const requirements = (stored.length ? stored : fallback).filter(r => { const key = text(r.id) || text(r.requirement); if (!key || seen.has(key)) return false; seen.add(key); return true; }).map((r, i) => makeCheck(r, i, "requirements"));
  const criteria = records(rubric.criteria).filter(r => text(r.name)).map((r, i) => makeCheck(r, i, "criteria"));
  const fixed: ReviewCheck[] = fixedDefinitions.map(([id, label, method]) => {
    const results = judges.map(judge => {
      const markdown = object(judge.fixed.markdown);
      return result(judge, id === "B01" ? (markdown.status ? markdown : undefined) : records(judge.fixed.checks).find(r => r.id === id), true);
    });
    return { id, label, method, critical: false, points: null, results, attention: results.some(r => !["met", "passed", "not_applicable"].includes(r.status)) };
  });
  const issues: { judge: string; text: string }[] = [];
  for (const judge of judges) {
    const add = (value: string) => { if (value && !issues.some(i => i.judge === judge.name && i.text === value)) issues.push({ judge: judge.name, text: value }); };
    if (!judge.ready) { add(text(judge.item.error) || judgeStates[text(judge.item.status)] || "尚无评分结果"); continue; }
    strings(judge.quality.gaps).forEach(add);
    const source = object(judge.quality.source);
    if (source.truncated === true || source.outputTruncated === true) add("本轮评分材料不完整，请先核对缺失内容是否影响结论。");
    for (const file of records(object(source.attachmentCoverage).files)) {
      if (file.state !== "included") add(`附件「${text(file.filename) || text(file.id)}」未被完整读取，不能据此确认文件内容符合要求。`);
    }
    for (const issue of [...records(judge.quality.evaluationIssues), ...records(judge.item.reviewReasons)]) {
      const path = text(issue.path); const id = path.split('.').at(-1);
      const check = [...requirements, ...criteria].find(r => r.id === id);
      const label = check?.label || path || "评分依据";
      const detail = text(issue.detail) || (issue.code === "ROUND_STATUS_DISAGREEMENT" ? "三次评分的判定不一致，请对照原文核对。" : "评委依据未通过完整校验，请核对引用和判断。");
      add(`${label}：${detail}`);
    }
  }
  return { requirements: [...criteria, ...requirements], fixed, issues, recovered: !stored.length && fallback.length > 0,
    passScore: typeof config.passScore === "number" ? config.passScore : null,
    ruleName: text(object(scoring.ruleSnapshot).name),
    completionInstructions: text(config.completionInstructions),
    judges: judges.map(j => ({ name: j.name, total: j.ready && typeof j.quality.total === "number" ? j.quality.total : null,
      verdict: j.ready ? verdicts[text(object(j.quality.qualification).status)] || "未记录合格判定" : judgeStates[text(j.item.status)] || "无评分" })),
  };
}
