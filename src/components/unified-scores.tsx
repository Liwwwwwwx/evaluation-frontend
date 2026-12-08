import { imageCoverageLabel } from "@/lib/score-image-coverage";

type RecordValue = Record<string, unknown>;
function object(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
}
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function stringList(value: unknown) { return Array.isArray(value) ? value.filter(v => typeof v === "string") as string[] : []; }
const scoreLabels: Record<string, string> = { deepSeekScore: "DeepSeek", qwenScore: "Qwen", quality: "质量解读" };
const states: Record<string, string> = { pending: "评分中", ready: "已完成", failed: "评分失败", unavailable: "未配置", absent: "无评分", skipped: "不适用" };
const taskStates: Record<string, string> = { completed: "已完成", partial: "部分完成", clarification: "请求补充信息", failed: "未完成", unclear: "无法确认" };
const requirementStates: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unclear: "无法确认" };
const checkStates: Record<string, string> = { passed: "通过", observe: "有提示", failed: "未通过", not_evaluable: "无法评估", consistent: "一致", issue: "有疑点", unclear: "无法判断", not_applicable: "不适用" };
const understandingStates: Record<string, string> = { on_target: "贴合题面", partial: "部分贴合", off_target: "偏离题面", unclear: "无法判断" };
const qualificationStates: Record<string, string> = { qualified: "合格", not_qualified: "未达标", unclear: "无法判断" };
const modeLabels: Record<string, string> = { model_inference: "模型直接推理", code_execution: "写代码执行", model_training: "训练模型", mixed: "推理与代码/训练混合", unclear: "无法判断" };

function ResultBlock({ title, status, children }: { title: string; status: string; children?: React.ReactNode }) {
  return <div className="run-score"><div className="run-score-head"><strong>{title}</strong><span className="run-score-value">{status}</span></div>{children}</div>;
}

function LegacyScores({ scores, run }: { scores: unknown; run?: unknown }) {
  const items = object(scores);
  const markdown = object(object(run)?.markdownSyntax);
  const deepSeek = object(items?.deepSeekScore);
  const quality = object(deepSeek?.quality);
  const task = object(quality?.taskCompletion);
  const scientific = object(quality?.scientificReview);
  const issues = Array.isArray(markdown?.issues) ? markdown.issues : [];
  const requirements = Array.isArray(task?.requirements) ? task.requirements : [];
  const checks = Array.isArray(scientific?.checks) ? scientific.checks : [];
  const limitations = Array.isArray(scientific?.limitations) ? scientific.limitations : [];
  return <>
    {markdown && <ResultBlock title="Markdown 机检" status={checkStates[text(markdown.status)] || "状态未知"}>
      {issues.length ? <ul className="run-list">{issues.map((value, index) => { const issue = object(value); return issue ? <li key={index}>{text(issue.id)}{issue.id && issue.detail ? " · " : ""}{text(issue.detail)}</li> : null; })}</ul> : <p className="run-score-note">机检仅覆盖已有规则。</p>}
    </ResultBlock>}
    {task && <ResultBlock title="任务完成情况" status={taskStates[text(task.status)] || "状态未知"}>
      {text(task.reason) && <p className="run-score-note">{text(task.reason)}</p>}
      {requirements.length > 0 && <ul className="run-list">{requirements.map((value, index) => { const item = object(value); return item ? <li key={index}>[{requirementStates[text(item.status)] || "状态未知"}] {text(item.requirement)}{text(item.evidence) && ` — ${text(item.evidence)}`}</li> : null; })}</ul>}
      <p className="run-score-note">要求清单由模型提取，尚未做独立外部验证。</p>
    </ResultBlock>}
    {!items ? <p className="run-score-note">等待评分结果。</p> : Object.entries(items).map(([key, value]) => {
      const item = object(value); if (!item) return null;
      const itemQuality = object(item.quality); const clarity = object(itemQuality?.clarity); const understanding = object(itemQuality?.understanding);
      const raw = clarity?.score; const validScore = typeof raw === "number" && Number.isFinite(raw) && raw >= 1 && raw <= 5;
      const scaled = validScore ? Math.round((raw / 5) * 1000) / 10 : null;
      const dimensions = object(clarity?.dimensions);
      const status = text(item.status); const ready = status === "ready";
      return <ResultBlock key={key} title={scoreLabels[key] || key} status={ready && scaled !== null ? `${scaled} / 100` : states[status] || "状态未知"}>
        {ready && scaled !== null && <p className="run-score-note">可理解度 · 原分 {String(raw)} / 5，按满分比例换算{understanding && ` · ${understandingStates[text(understanding.status)] || "无法判断"}`}</p>}
        {ready && dimensions && <details><summary className="run-score-note">查看评分维度</summary><ul className="run-list">{Object.entries(dimensions).map(([dimensionKey, value]) => {
          const dimension = object(value); const score = dimension?.score;
          return dimension && typeof score === "number" && Number.isFinite(score) && score >= 1 && score <= 5
            ? <li key={dimensionKey}>{text(dimension.label) || dimensionKey} · {Math.round((score / 5) * 1000) / 10} / 100（原分 {score} / 5）{text(dimension.note) && ` — ${text(dimension.note)}`}</li> : null;
        })}</ul></details>}
        {ready && !validScore && <p className="run-score-note">评分结果缺少有效的可理解度分数。</p>}
        {text(understanding?.note) && <p className="run-score-note">{text(understanding?.note)}</p>}
        {text(itemQuality?.summary) && <p className="run-score-note">{text(itemQuality?.summary)}</p>}
        {object(itemQuality?.source)?.truncated === true && <p className="run-score-note">回答已截断，评分只针对前段内容。</p>}
        {text(item.error) && <p className="run-score-note">{text(item.error)}</p>}
      </ResultBlock>;
    })}
    {scientific && <ResultBlock title="科学检查与局限" status={scientific.status === "ready" ? "已列出" : "不完整"}>
      {checks.length > 0 && <ul className="run-list">{checks.map((value, index) => { const item = object(value); return item ? <li key={index}>{checkStates[text(item.status)] || "状态未知"} · {text(item.item)}{text(item.evidence) && ` — ${text(item.evidence)}`}</li> : null; })}</ul>}
      {limitations.length > 0 && <ul className="run-list">{limitations.map((value, index) => typeof value === "string" ? <li key={index}>{value}</li> : null)}</ul>}
      <p className="run-score-note">以上检查未做独立核验，不代表已确认正确或错误。</p>
    </ResultBlock>}
  </>;
}

function FindingList({ label, items }: { label: string; items: string[] }) {
  return <div className="score-findings"><strong>{label}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>;
}

function ScoringCriteria({ scoring, scores, expand = false }: { scoring: RecordValue | null; scores: RecordValue | null; expand?: boolean }) {
  const rubric = object(scoring?.rubric); const rule = object(scoring?.ruleSnapshot); const config = object(rule?.config);
  const judges = [["DeepSeek", object(scores?.deepSeekScore)], ["千问", object(scores?.qwenScore)]] as const;
  const assessments = judges.map(([name, item]) => ({ name, item, requirements: Array.isArray(object(object(item?.quality)?.taskCompletion)?.requirements) ? object(object(item?.quality)?.taskCompletion)?.requirements as unknown[] : [], criteria: Array.isArray(object(item?.quality)?.criteria) ? object(item?.quality)?.criteria as unknown[] : [] }));
  const stored = Array.isArray(rubric?.requirements) ? rubric.requirements.map(object).filter((item): item is RecordValue => !!item && !!text(item.requirement)) : [];
  const criteria = Array.isArray(rubric?.criteria) ? rubric.criteria.map(object).filter((item): item is RecordValue => !!item && !!text(item.name)) : [];
  const recovered = assessments.flatMap(judge => judge.requirements.map(object).filter((item): item is RecordValue => !!item && !!text(item.requirement)));
  const seen = new Set<string>();
  const requirements = (stored.length ? stored : recovered).filter(item => { const key = text(item.id) || text(item.requirement); if (seen.has(key)) return false; seen.add(key); return true; });
  const weights = object(config?.weights);
  const hasRule = !!rule && (!!text(rule.name) || !!config);
  const pending = judges.some(([, item]) => item?.status === "pending");
  return <details className="score-criteria" open={expand}>
    <summary>查看本次评判标准</summary>
    <div className="score-criteria-content">
      {hasRule && <div><strong>本轮评分规则</strong>{text(rule?.name) && <p>{text(rule?.name)}{rule?.id === "builtin-v1" ? " · 内置规则" : typeof rule?.version === "number" ? ` · 版本 ${rule.version}` : ""}</p>}
        {criteria.length === 0 && weights && <p>原始权重：{[["可读性", weights.readability], ["专业性", weights.professionalism], ["图文辅助", weights.visualAids]].filter(([, value]) => typeof value === "number" && Number.isFinite(value)).map(([label, value]) => `${label} ${value}%`).join(" · ")}。图文不适用时，其余维度按比例分配。</p>}
        {typeof config?.passScore === "number" && Number.isFinite(config.passScore) && <p>合格线 {config.passScore} 分；关键要求未满足、交付不完整或启用的格式门槛未通过，也可能未达标。</p>}
        {text(config?.contentInstructions) && <p>内容评分：{text(config?.contentInstructions)}</p>}
      </div>}
      {text(config?.completionInstructions) && <div><strong>交付判定条件</strong><p>{text(config?.completionInstructions)}</p></div>}
      {criteria.length > 0 && <div><strong>本题评分准则</strong><p>按题面分值逐项评分，总分由各准则得分相加。</p>
        <ul>{criteria.map((criterion, index) => { const id = text(criterion.id) || `C${index + 1}`; const points = typeof criterion.points === "number" && Number.isFinite(criterion.points) ? criterion.points : null; return <li key={id}><span>{id} {text(criterion.name)}{points !== null ? `（满分 ${points}）` : ""}</span>
          {text(criterion.howToJudge) && <p>判断方法：{text(criterion.howToJudge)}</p>}
          {assessments.filter(judge => judge.item?.status === "ready").map(judge => { const result = judge.criteria.map(object).find(item => item && text(item.id) === id); const raw = result?.score; const score = typeof raw === "number" && Number.isFinite(raw) ? `${raw} / ${points ?? "—"}` : "待核验"; return <p key={judge.name}>{judge.name}：{score} · {requirementStates[text(result?.status)] || "状态未知"}{text(result?.note) && ` — ${text(result?.note)}`}</p>; })}
        </li>; })}</ul>
      </div>}
      {requirements.length > 0 ? <div><strong>本题要求</strong>{!stored.length && <p>根据本轮已保存的评委结果展示，可能不完整。</p>}
        <ul>{requirements.map((requirement, index) => <li key={text(requirement.id) || index}><span>{text(requirement.requirement)}</span>{requirement.critical === true && <span>（关键要求）</span>}
          {assessments.filter(judge => judge.item?.status === "ready").map(judge => { const result = judge.requirements.map(object).find(item => item && (text(requirement.id) ? item.id === requirement.id : item.requirement === requirement.requirement)); return <p key={judge.name}>{judge.name}：{result ? requirementStates[text(result.status)] || "状态未知" : "未列出"}{text(result?.note) && ` — ${text(result?.note)}`}</p>; })}
        </li>)}</ul>
      </div> : <p>{pending ? "本题要求尚在生成。" : "本次记录未保存题目要求，无法展示。"}</p>}
      {criteria.length === 0 && typeof rubric?.visualAidsApplicable === "boolean" && <p>图文辅助：{rubric.visualAidsApplicable ? "适用" : "不适用"}{text(rubric.visualAidsReason) && ` — ${text(rubric.visualAidsReason)}`}</p>}
      <p>题目要求由模型提取，评委判断未做独立科学核验。</p>
    </div>
  </details>;
}

function unclearReasons(quality: RecordValue, task: RecordValue | null, qualification: RecordValue) {
  const source = object(quality.source);
  const truncated = source?.truncated === true;
  const issues = Array.isArray(quality.evaluationIssues) ? quality.evaluationIssues.map(object) : [];
  const reasons: string[] = [];
  if (qualification.passScore === null) reasons.push("本次单题测评未设置合格线，已记录得分。");
  if (truncated) reasons.push(source?.outputTruncated === false
    ? "题目所需的图片未能全部发送给评委。总分仅供参考。"
    : "本次评分输入不完整，无法核验全部交付。总分仅供参考。");
  if (issues.some(issue => issue?.code === "EVIDENCE_INVALID")) reasons.push("评委引用的依据未通过核验。");
  if (issues.some(issue => issue?.code === "REQUIREMENT_MISSING_OR_DUPLICATED")) reasons.push("评委漏评或重复评价了部分题目要求。");
  if (qualification.markdownGate === true && quality.markdownStatus === "not_evaluable") reasons.push("已启用的 Markdown 门槛无法核验。");

  const delivery = object(quality.deliveryReview);
  const deliveryNote = !truncated && delivery?.status === "unclear" && delivery.evidenceIssue !== true ? text(delivery.note) : "";
  if (deliveryNote) reasons.push(deliveryNote);

  for (const value of Array.isArray(task?.requirements) ? task.requirements : []) {
    const requirement = object(value);
    if (requirement?.status !== "unclear" || (requirement.critical !== true && task?.status !== "unclear")) continue;
    const label = text(requirement.requirement);
    if (!label) continue;
    const hasIssue = issues.some(issue => issue?.path === `requirements.${text(requirement.id)}`);
    const note = !truncated && !hasIssue ? text(requirement.note) : "";
    reasons.push(`${requirement.critical === true ? "关键要求" : "要求"}待确认「${label}」${note && note !== deliveryNote ? `。${note}` : ""}`);
  }
  return reasons;
}

function attachmentCoverageLabel(value: unknown) {
  const coverage = object(value);
  if (!Array.isArray(coverage?.files) || !coverage.files.length) return "";
  const states = coverage.files.map(file => object(file)?.state);
  const partial = states.filter(state => state === "partial").length;
  const included = states.filter(state => state === "included").length + partial;
  const details = [
    partial ? `${partial} 份部分读取` : "",
    ...[["blocked", "来源不可读取"], ["unreadable", "读取失败"], ["limited", "超过评分读取上限"], ["unsupported", "仅供下载"]].map(([state, label]) => {
      const count = states.filter(fileState => fileState === state).length;
      return count ? `${count} 份${label}` : "";
    }),
  ].filter(Boolean);
  return `附件文本已纳入 ${included} / ${states.length} 份${details.length ? ` · ${details.join(" · ")}` : ""}`;
}

function JudgeRounds({ item, expand = false }: { item: RecordValue; expand?: boolean }) {
  if (!Array.isArray(item.rounds) || !item.rounds.length) return null;
  const rounds = item.rounds.map(object);
  const reasons = Array.isArray(item.reviewReasons) ? item.reviewReasons.map(object) : [];
  return <>
    {typeof item.medianRound === "number" && <p className="run-score-note">三轮中位数 · 维度分和总评取自第 {item.medianRound} 轮</p>}
    {reasons.filter(Boolean).map((reason, index) => {
      const id = text(reason?.path).replace(/^(?:requirements|criteria)\./, "");
      const numbers = Array.isArray(reason?.rounds) ? reason.rounds.join("、") : "";
      const finding = reason?.code === "MET_WITH_UNSUPPORTED_CONCLUSION" ? "评语指出结论缺少依据，该项仍标为已满足"
        : reason?.code === "ROUND_STATUS_DISAGREEMENT" ? "同一项的逐轮状态不一致" : "评委输出未通过校验";
      return <p className="score-qualification" key={index}>需要复核 · {id} · 第 {numbers} 轮 · {finding}</p>;
    })}
    <details className="score-criteria" open={expand}><summary>每轮评分 · {rounds.map(r => object(r?.quality)?.total ?? (states[text(r?.status)] || "待评分")).join(" / ")}</summary>
      {rounds.map((round, i) => {
        const q = object(round?.quality);
        const requirements = object(q?.taskCompletion)?.requirements;
        return <section key={i} className="score-criteria-content"><strong>第 {i + 1} 轮 · {typeof q?.total === "number" ? q.total + " 分" : states[text(round?.status)]}</strong>
          {text(round?.error) && <p>{text(round?.error)}</p>}
          {Array.isArray(q?.criteria) && <ul>{q.criteria.map(object).map(c => c ? <li key={text(c.id)}>{text(c.id)} {text(c.name)} · {typeof c.score === "number" ? `${c.score} / ${c.points}` : "待核验"} · {requirementStates[text(c.status)] || "状态未知"}{text(c.note) && ` — ${text(c.note)}`}</li> : null)}</ul>}
          {!Array.isArray(q?.criteria) && Object.entries(object(q?.dimensions) || {}).map(([key, value]) => {
            const d = object(value);
            return d?.applicable === true && typeof d.score === "number" ? <p key={key}>{text(d.label)} {d.score} 分 · {text(d.note)}</p> : null;
          })}
          {text(q?.comment) && <p>{text(q?.comment)}</p>}
          {stringList(q?.gaps).length > 0 && <FindingList label="扣分原因" items={stringList(q?.gaps)} />}
          {Array.isArray(requirements) && <ul>{requirements.map(object).map(r => <li key={text(r?.id)}>{text(r?.id)} {text(r?.requirement)} · {requirementStates[text(r?.status)] || "状态未知"} {text(r?.note)}</li>)}</ul>}
        </section>;
      })}
    </details>
  </>;
}

function JudgeCard({ value, name, moeCritical, expand = false }: { value: unknown; name: string; moeCritical?: boolean; expand?: boolean }) {
  const item = object(value); const quality = object(item?.quality); const ready = item?.status === "ready" && quality?.version === "evaluation-v1";
  const total = quality?.total; const score = typeof total === "number" && Number.isFinite(total) && total >= 0 && total <= 100 ? total : null;
  const dimensions = object(quality?.dimensions);
  const task = object(quality?.taskCompletion);
  const qualification = object(quality?.qualification);
  const gaps = stringList(quality?.gaps); const suggestions = stringList(quality?.suggestions);
  const source = object(quality?.source);
  const mode = object(quality?.answerMode);
  const contentQuality = object(quality?.contentQuality);
  const performance = object(quality?.performance);
  const performanceMetrics = Array.isArray(performance?.metrics) ? performance.metrics.map(object).filter((item): item is RecordValue => !!item) : [];
  const truncated = source?.truncated === true;
  const imageCoverage = imageCoverageLabel(source?.imageCoverage);
  const attachmentCoverage = attachmentCoverageLabel(source?.attachmentCoverage);
  const state = states[text(item?.status)] || "无评分";
  const unclear = qualification?.status === "unclear";
  const reviewItems = (Array.isArray(quality?.evaluationIssues) ? quality.evaluationIssues : [])
    .map(object).filter(issue => issue?.code === "MET_WITH_UNSUPPORTED_CONCLUSION")
    .map(issue => {
      const id = text(issue?.path).replace(/^requirements\./, "");
      const requirement = Array.isArray(task?.requirements) ? task.requirements.map(object).find(r => r?.id === id) : null;
      const label = text(requirement?.requirement);
      return `${id}${label ? `「${label}」` : ""}标为“已满足”，评语指出结论缺少依据。${text(issue?.detail)}`;
    });
  const criteria = Array.isArray(quality?.criteria) ? quality.criteria.map(object).filter((item): item is RecordValue => !!item) : [];
  const reviewReasons = Array.isArray(item?.reviewReasons) ? item.reviewReasons.map(object).filter((reason): reason is RecordValue => !!reason) : [];
  const uncertainty = ready && unclear ? unclearReasons(quality, task, qualification) : [];
  if (ready && unclear) {
    if (reviewReasons.length) uncertainty.push(`存在 ${reviewReasons.length} 项逐轮结论不一致，需复核后才能判定。`);
    if (quality?.criteriaIncomplete === true) uncertainty.push("有评分准则证据不足，无法确认全部得分。");
  }
  const failureGroups: { title: string; items: string[] }[] = [];
  const addFailure = (title: string) => { failureGroups.push({ title, items: [] }); };
  if (qualification?.status === "not_qualified") {
    if (score !== null && typeof qualification.passScore === "number" && score < qualification.passScore) addFailure(`总分低于合格线 ${qualification.passScore} 分。`);
    const partial: string[] = []; const missing: string[] = [];
    for (const value of Array.isArray(task?.requirements) ? task.requirements : []) {
      const requirement = object(value);
      if (moeCritical !== false && requirement?.critical === true && ["missing", "partial"].includes(text(requirement.status)) && text(requirement.requirement)) (text(requirement.status) === "partial" ? partial : missing).push(text(requirement.requirement));
    }
    if (partial.length) failureGroups.push({ title: `关键要求部分满足（${partial.length} 项）`, items: partial });
    if (missing.length) failureGroups.push({ title: `关键要求缺失（${missing.length} 项）`, items: missing });
    const criteriaMissing: string[] = [];
    for (const criterion of criteria) {
      if (text(criterion.category) === "required" && text(criterion.status) === "missing" && text(criterion.name)) criteriaMissing.push(text(criterion.name));
    }
    if (criteriaMissing.length) failureGroups.push({ title: `关键准则缺失（${criteriaMissing.length} 项）`, items: criteriaMissing });
    if (moeCritical === undefined && ["partial", "failed"].includes(text(task?.status))) addFailure(`任务完成度为${taskStates[text(task?.status)]}。`);
    if (qualification.markdownGate === true && quality?.markdownStatus === "failed") addFailure("已启用的 Markdown 门槛未通过。");
  }
  return <article className="score-card">
    <div className="score-card-head"><strong className="score-card-name">{name}</strong><span className="score-card-state">{ready && score !== null ? (truncated ? "参考分" : "评分完成") : state}</span></div>
    {ready && score !== null && <div className="score-number"><strong>{score}</strong><span> / 100</span></div>}
    {item && <JudgeRounds item={item} expand={expand} />}
    {ready && score === null && <p className="run-score-note">评分结果缺少有效的总分。</p>}
    {ready && task && <p className="score-card-task">任务完成度 · {taskStates[text(task.status)] || "无法确认"}</p>}
    {ready && qualification && <p className="score-card-task">内容判定 · {qualification.passScore === null ? "未设合格线" : qualificationStates[text(qualification.status)] || "无法判断"}{typeof qualification.passScore === "number" && Number.isFinite(qualification.passScore) ? ` · 合格线 ${Number(qualification.passScore)} 分` : ""}</p>}
    {ready && mode && <p className="run-score-note">输出方式 · {modeLabels[text(mode.kind)] || "无法判断"}{text(mode.note) && ` — ${text(mode.note)}`}</p>}
    {ready && contentQuality && <p className="run-score-note">内容质量 · {typeof contentQuality.score === "number" ? `${contentQuality.score} / 100` : "未评分"}{text(contentQuality.note) && ` — ${text(contentQuality.note)}`}</p>}
    {ready && performanceMetrics.length > 0 && <div className="run-score-note"><strong>性能指标</strong><ul className="run-list">{performanceMetrics.map((metric, index) => <li key={index}>{text(metric.name)}：{text(metric.value)}{text(metric.unit) && ` ${text(metric.unit)}`}{metric.verified === true ? "（已核对证据）" : "（未核对证据）"}{text(metric.note) && ` — ${text(metric.note)}`}</li>)}</ul></div>}
    {ready && imageCoverage && <p className="run-score-note">{imageCoverage}</p>}
    {ready && attachmentCoverage && <p className="run-score-note">{attachmentCoverage}</p>}
    {ready && qualification?.status === "not_qualified" && <div className="score-qualification"><strong>未达标原因</strong>{failureGroups.length ? <ul>{failureGroups.map((group, index) => <li key={index}>{group.title}{group.items.length > 0 && <ul className="run-list">{group.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul>}</li>)}</ul> : <p>当前记录未保存可明确展示的触发原因，请核对本次评判标准与评委结果。</p>}</div>}
    {ready && unclear && <div className="score-qualification"><strong>无法判断的原因</strong>{uncertainty.length ? <ul>{uncertainty.map((reason, index) => <li key={index}>{reason}</li>)}</ul> : <p>当前记录未保存具体原因。</p>}</div>}
    {ready && criteria.length > 0 && <div className="score-visual">{criteria.map((criterion, index) => {
      const id = text(criterion.id) || `C${index + 1}`;
      const name = text(criterion.name);
      const points = typeof criterion.points === "number" && Number.isFinite(criterion.points) ? criterion.points : null;
      const criterionScore = typeof criterion.score === "number" && Number.isFinite(criterion.score) ? criterion.score : null;
      const status = text(criterion.status);
      const percent = points && criterionScore !== null ? Math.max(0, Math.min(100, criterionScore / points * 100)) : 0;
      return <div className="score-visual-row" key={id}><span className="score-visual-label">{id} {name}{points !== null ? ` · 满分 ${points}` : ""}</span><span className="score-visual-value">{criterionScore === null ? "待核验" : `${criterionScore} / ${points}`}{status && status !== "met" ? ` · ${requirementStates[status] || "状态未知"}` : ""}</span>{criterionScore !== null && points !== null && <span className="score-visual-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>}{text(criterion.note) && <span className="score-visual-note">{text(criterion.note)}</span>}</div>;
    })}</div>}
    {ready && criteria.length === 0 && dimensions && <div className="score-visual">{Object.entries(dimensions).map(([key, v]) => { const d = object(v); if (!d) return null; const applicable = d.applicable !== false; const dimScore = typeof d.score === "number" && Number.isFinite(d.score) ? d.score : null; const weight = typeof d.weight === "number" && Number.isFinite(d.weight) ? Math.round(Number(d.weight) * 100) : null; return <div className="score-visual-row" key={key}><span className="score-visual-label">{text(d.label) || key}{weight !== null ? ` · ${weight}%` : ""}</span><span className="score-visual-value">{!applicable ? "不适用" : dimScore !== null ? `${dimScore} / 100` : "缺少评分"}</span>{applicable && dimScore !== null && <span className="score-visual-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, dimScore))}%` }} /></span>}{applicable && text(d.note) && <span className="score-visual-note">{text(d.note)}</span>}</div>; })}</div>}
    {ready && !Array.isArray(item?.rounds) && reviewItems.length > 0 && <FindingList label="需要复核" items={reviewItems} />}
    {ready && gaps.length > 0 && <FindingList label="扣分原因" items={gaps} />}
    {ready && suggestions.length > 0 && <FindingList label="改进建议" items={suggestions} />}
    {ready && text(quality?.comment) && <p className="score-comment"><strong>总评：</strong>{text(quality?.comment)}</p>}
    {truncated && !unclear && <p className="run-score-note">输入不完整 · 分数仅供参考</p>}
    {text(item?.error) && <p className="run-score-note">{text(item?.error)}</p>}
  </article>;
}

export function UnifiedScores({ scores, run, executionStatus, expand = false }: { scores: unknown; run?: unknown; executionStatus?: string; expand?: boolean }) {
  if (["queued", "running"].includes(executionStatus || "")) return <p className="run-score-note">回答生成完成后自动评分。</p>;
  const details = object(run);
  const moe = object(details?.moe);
  const scoring = object(details?.scoring);
  const items = object(scores);
  const evidenceScore = object(items?.quality);
  if (executionStatus === "failed" && !items?.deepSeekScore && !items?.qwenScore && (!evidenceScore || evidenceScore.status === "absent")) {
    return <p className="run-score-note">本轮执行失败，未生成评分。</p>;
  }
  const evidenceMethod = object(evidenceScore?.quality)?.method;
  if (evidenceMethod === "self-iteration-evidence") {
    return <div className="score-board">
      <p className="score-intro">按上游终态和本题的计算交付逐项核验。</p>
      <JudgeCard name="自我迭代证据评分" value={evidenceScore} expand={expand} />
    </div>;
  }
  if (evidenceMethod === "openfoam-artifact-check" || evidenceMethod === "lean-proof-check") {
    const lean = evidenceMethod === "lean-proof-check";
    return <div className="score-board">
      <p className="score-intro">{lean ? "按原命题、服务返回的 Lean 验证记录和下载的证明文件核验。分数仅用于本题验收。" : "按本次任务的运行日志和下载产物逐项核验。分数仅用于本算例验收。"}</p>
      <JudgeCard name={lean ? "Lean 证明证据评分" : "OpenFoam 证据评分"} value={evidenceScore} expand={expand} />
    </div>;
  }
  const isNew = scoring?.version === "evaluation-v1" || object(object(items?.deepSeekScore)?.quality)?.version === "evaluation-v1" || object(object(items?.qwenScore)?.quality)?.version === "evaluation-v1";
  if (!isNew) return <LegacyScores scores={scores} run={run} />;
  return <div className="score-board">
    <p className="score-intro">{moe ? "两家模型按本题已确认的 MOE 标准独立评分，不取平均。" : "两家模型独立评分，不取平均；百分制只表示回答质量，不代表科学真实性。"}</p>
    <ScoringCriteria scoring={scoring} scores={items} expand={expand} />
    <div className="score-cards"><JudgeCard name="DeepSeek" value={items?.deepSeekScore} moeCritical={moe ? moe.requireCritical === true : undefined} expand={expand} /><JudgeCard name={moe ? "Qwen 3.8 Flash" : "千问"} value={items?.qwenScore} moeCritical={moe ? moe.requireCritical === true : undefined} expand={expand} /></div>
  </div>;
}
