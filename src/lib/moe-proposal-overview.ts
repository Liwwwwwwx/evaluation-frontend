// 只摘取提案原句；观测误差、训练报告与验收要求在页面上分别展示。
const clauses = (text: string) => text.split(/[。；;\n]+/u).map(s => s.trim()).filter(Boolean);

export function proposalOverview(description: string, rationale: string) {
  const sources = [...new Set([description.trim(), rationale.trim()].filter(Boolean))];
  const blocks = sources.flatMap(source => source.split(/[。；;\n]\s*(?=[\p{Script=Han}]{2,12}[：:]|请补充)/u));
  function labeledText(label: RegExp) {
    const block = blocks.map(text => text.trim()).find(text => label.test(text));
    return block?.replace(label, "").trim() || "";
  }
  const legacy = /(?:^|\n)题目要求[：:]/u.test(description);
  const first = clauses(description)[0] || "";
  const goal = labeledText(/^(?:变更目标|提案目标|目标)[：:]/u) || (legacy ? "" : first.replace(/^.{1,90}?专家[：:]\s*/u, ""));
  const reasons = clauses(rationale);
  const gap = reasons.find(line => /未覆盖|未发现|未显示|尚无|超限|超过.{0,8}上限|未达标|缺少/u.test(line));
  const reason = labeledText(/^(?:提出原因|提案理由|变更原因|原因)[：:]/u) || gap ||
    (description.trim() !== rationale.trim() ? reasons[0] : "") || "";
  const explicit = labeledText(/^(?:已确认验收准则|验收准则|验收条件|验收要求|验收标准|验收方法)[：:]/u);
  const checks = explicit ? clauses(explicit) : clauses(description).filter(line =>
    /验证|复算|收敛对照|独立测试|交付|回归测试|误差.{0,8}(?:不超过|低于|≤)/u.test(line) &&
    !/^(?:本轮评估未满足|改进建议|提出原因|训练结论|原因)[：:]|^(?:尚未|未能|暂无|未提供|缺少|已完成)/u.test(line));
  return { goal, reason, checks: [...new Set(checks)] };
}
