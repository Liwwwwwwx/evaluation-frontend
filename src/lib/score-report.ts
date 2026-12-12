import { imageCoverageLabel } from "@/lib/score-image-coverage";

export type RecordValue = Record<string, unknown>;
export function object(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
}
export function text(value: unknown): string { return typeof value === "string" ? value : ""; }
export function stringList(value: unknown) { return Array.isArray(value) ? value.filter(v => typeof v === "string") as string[] : []; }
export function records(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.map(object).filter((item): item is RecordValue => !!item) : [];
}

export const states: Record<string, string> = { pending: "评分中", ready: "已完成", failed: "评分失败", unavailable: "未配置", absent: "无评分", skipped: "不适用" };
export const taskStates: Record<string, string> = { completed: "已完成", partial: "部分完成", clarification: "请求补充信息", failed: "未完成", unclear: "无法确认" };
export const fixedStatusOrder: Record<string, number> = { unmet: 0, missing: 0, failed: 0, partial: 1, unclear: 2, met: 3, not_applicable: 4 };

type FixedInfo = {
  hasReview: boolean;
  evaluated: boolean;
  checks: RecordValue[];
  execution: RecordValue | null;
  teams: RecordValue[];
  recovery: RecordValue | null;
  met: number;
  partial: number;
  unmet: number;
  unclear: number;
  notApplicable: number;
};

export const fileReviewStates: Record<string, string> = {
  defective: "文件有缺陷",
  unreadable: "文件读不了",
  unverified: "尚未验证",
  readable: "已读取",
};

export type FileReview = {
  version: string;
  summary: string;
  counts: RecordValue;
  files: RecordValue[];
};

function normalizeFileReview(value: unknown): FileReview | null {
  const candidate = object(value);
  if (candidate?.version !== "file-review-v1") return null;
  return {
    version: text(candidate.version),
    summary: text(candidate.summary),
    counts: object(candidate.counts) || {},
    files: records(candidate.files),
  };
}

export function fileReviewCount(review: FileReview, status: string) {
  const stored = review.counts[status];
  if (typeof stored === "number" && Number.isFinite(stored) && stored >= 0) return stored;
  return review.files.filter(file => text(file.status) === status).length;
}

export function fileReviewSummary(review: FileReview) {
  const parts = [
    fileReviewCount(review, "defective") ? `${fileReviewCount(review, "defective")} 个有缺陷` : "",
    fileReviewCount(review, "unreadable") ? `${fileReviewCount(review, "unreadable")} 个读不了` : "",
    fileReviewCount(review, "unverified") ? `${fileReviewCount(review, "unverified")} 个尚未验证` : "",
    fileReviewCount(review, "readable") ? `${fileReviewCount(review, "readable")} 个已读取` : "",
  ].filter(Boolean);
  return text(review.summary) || parts.join(" · ") || "没有可展示的文件检查结果";
}

function buildFixedInfo(quality: RecordValue | null): FixedInfo {
  const candidate = object(quality?.fixedReview);
  const review = candidate?.version === "service-fixed-v0.1" ? candidate : null;
  const checks = records(review?.checks);
  const count = (status: string) => checks.filter(check => check.status === status).length;
  return {
    hasReview: !!review,
    evaluated: review?.status === "evaluated",
    checks,
    execution: review ? object(review.execution) : null,
    teams: review ? records(review.teams) : [],
    recovery: review ? object(review.recovery) : null,
    met: count("met"),
    partial: count("partial"),
    unmet: count("unmet"),
    unclear: count("unclear"),
    notApplicable: count("not_applicable"),
  };
}

export function fixedSummaryText(fixed: FixedInfo) {
  if (!fixed.hasReview || !fixed.evaluated) return "未评估 · 需按新版标准重新评分";
  const parts: string[] = [];
  if (fixed.unmet) parts.push(`${fixed.unmet} 项不符合`);
  if (fixed.partial) parts.push(`${fixed.partial} 项部分符合`);
  if (fixed.unclear) parts.push(`${fixed.unclear} 项无法核验`);
  if (fixed.met) parts.push(`${fixed.met} 项符合`);
  if (fixed.notApplicable) parts.push(`${fixed.notApplicable} 项不适用`);
  return parts.join(" · ") || "0 项符合";
}

export function orderedChecks(checks: RecordValue[]) {
  return checks.map((check, index) => ({ check, index }))
    .sort((a, b) => (fixedStatusOrder[text(a.check.status)] ?? 5) - (fixedStatusOrder[text(b.check.status)] ?? 5) || a.index - b.index)
    .map(entry => entry.check);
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

function attachmentCoverageText(value: unknown, fileReview?: FileReview | null) {
  if (fileReview) {
    const summary = fileReviewSummary(fileReview);
    return `文件检查 · ${summary}`;
  }
  const coverage = object(value);
  if (!Array.isArray(coverage?.files) || !coverage.files.length) return "";
  const files = coverage.files.map(object).filter((file): file is RecordValue => !!file);
  const coverageStates = files.map(file => text(file.state));
  const geometryFiles = files.filter(file => !!object(file.geometryInspection));
  const textFiles = files.filter(file => !object(file.geometryInspection));
  const partial = textFiles.filter(file => text(file.state) === "partial").length;
  const included = textFiles.filter(file => ["included", "partial"].includes(text(file.state))).length;
  const details = [
    partial ? `${partial} 份部分读取` : "",
    geometryFiles.length ? `${geometryFiles.length} 份已记录几何检查结果` : "",
    ...[["blocked", "来源不可读取"], ["unreadable", "读取失败"], ["limited", "超过评分读取上限"], ["unsupported", "仅供下载"]].map(([state, label]) => {
      const count = coverageStates.filter(fileState => fileState === state).length;
      return count ? `${count} 份${label}` : "";
    }),
  ].filter(Boolean);
  return `附件文本已纳入 ${included} / ${coverageStates.length} 份${details.length ? ` · ${details.join(" · ")}` : ""}`;
}

export type JudgeData = {
  key: string;
  name: string;
  shortName: string;
  item: RecordValue | null;
  quality: RecordValue | null;
  ready: boolean;
  score: number | null;
  statusText: string;
  statusKey: string;
  truncated: boolean;
  dimensions: [string, RecordValue][];
  criteria: RecordValue[];
  task: RecordValue | null;
  qualification: RecordValue | null;
  requirements: RecordValue[];
  rounds: RecordValue[];
  medianRound: number | null;
  gaps: string[];
  suggestions: string[];
  comment: string;
  mode: RecordValue | null;
  contentQuality: RecordValue | null;
  performanceMetrics: RecordValue[];
  imageCoverage: string;
  attachmentCoverage: string;
  fileReview: FileReview | null;
  fixed: FixedInfo;
  reviewItems: string[];
  reviewReasons: RecordValue[];
  uncertainty: string[];
  failureGroups: { title: string; items: string[] }[];
  error: string;
};

export function buildJudge(key: string, value: unknown, name: string, shortName: string, moeCritical?: boolean): JudgeData {
  const item = object(value);
  const quality = object(item?.quality);
  const ready = item?.status === "ready" && quality?.version === "evaluation-v1";
  const total = quality?.total;
  const score = typeof total === "number" && Number.isFinite(total) && total >= 0 && total <= 100 ? total : null;
  const task = object(quality?.taskCompletion);
  const qualification = object(quality?.qualification);
  const source = object(quality?.source);
  const fileReview = normalizeFileReview(quality?.fileReview) || normalizeFileReview(source?.fileReview);
  const truncated = source?.truncated === true;
  const statusKey = text(item?.status);
  const statusText = ready ? (score === null ? "缺少总分" : truncated ? "参考分" : "评分完成") : states[statusKey] || "无评分";
  const criteria = records(quality?.criteria);
  const reviewItems = (Array.isArray(quality?.evaluationIssues) ? quality.evaluationIssues : [])
    .map(object).filter(issue => issue?.code === "MET_WITH_UNSUPPORTED_CONCLUSION")
    .map(issue => {
      const id = text(issue?.path).replace(/^requirements\./, "");
      const requirement = Array.isArray(task?.requirements) ? task.requirements.map(object).find(r => r?.id === id) : null;
      const label = text(requirement?.requirement);
      return `${id}${label ? `「${label}」` : ""}标为“已满足”，评语指出结论缺少依据。${text(issue?.detail)}`;
    });
  const reviewReasons = records(item?.reviewReasons);
  const uncertainty = ready && qualification?.status === "unclear" ? unclearReasons(quality!, task, qualification) : [];
  if (ready && qualification?.status === "unclear") {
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
  const performance = object(quality?.performance);
  return {
    key, name, shortName, item, quality, ready, score, statusText, statusKey, truncated,
    dimensions: Object.entries(object(quality?.dimensions) || {})
      .map(([key, value]) => [key, object(value)] as [string, RecordValue | null])
      .filter((entry): entry is [string, RecordValue] => !!entry[1]),
    criteria, task, qualification,
    requirements: records(task?.requirements),
    rounds: records(item?.rounds),
    medianRound: typeof item?.medianRound === "number" ? item.medianRound : null,
    gaps: stringList(quality?.gaps),
    suggestions: stringList(quality?.suggestions),
    comment: text(quality?.comment),
    mode: object(quality?.answerMode),
    contentQuality: object(quality?.contentQuality),
    performanceMetrics: records(performance?.metrics),
    imageCoverage: imageCoverageLabel(source?.imageCoverage),
    attachmentCoverage: attachmentCoverageText(source?.attachmentCoverage, fileReview),
    fileReview,
    fixed: buildFixedInfo(quality),
    reviewItems, reviewReasons, uncertainty, failureGroups,
    error: text(item?.error),
  };
}

export function buildRequirements(scoring: RecordValue | null, judges: JudgeData[]) {
  const rubric = object(scoring?.rubric);
  const stored = records(rubric?.requirements).filter(item => !!text(item.requirement));
  const recovered = judges.flatMap(judge => judge.requirements.filter(item => !!text(item.requirement)));
  const seen = new Set<string>();
  const list = (stored.length ? stored : recovered).filter(item => {
    const key = text(item.id) || text(item.requirement);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  return { list, stored: stored.length > 0 };
}

export function buildCriteria(scoring: RecordValue | null) {
  return records(object(scoring?.rubric)?.criteria).filter(item => !!text(item.name));
}

export function requirementResult(judge: JudgeData, requirement: RecordValue) {
  const id = text(requirement.id);
  const label = text(requirement.requirement);
  return judge.requirements.find(item => item && (id ? text(item.id) === id : text(item.requirement) === label)) || null;
}

export function criteriaResult(judge: JudgeData, criterion: RecordValue) {
  const id = text(criterion.id);
  return judge.criteria.find(item => item && text(item.id) === id) || null;
}

export function mergedIssues(judges: JudgeData[]) {
  const map = new Map<string, string[]>();
  for (const judge of judges) {
    for (const gap of judge.gaps) {
      const names = map.get(gap) || [];
      if (!names.includes(judge.name)) names.push(judge.name);
      map.set(gap, names);
    }
  }
  return Array.from(map.entries()).map(([issue, names]) => ({ issue, names }));
}

export function commonValue(judges: JudgeData[], pick: (judge: JudgeData) => string | null) {
  const entries = judges.map(judge => [judge.shortName, pick(judge)] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1]);
  if (!entries.length) return "";
  return new Set(entries.map(([, value]) => value)).size === 1
    ? entries[0][1]
    : entries.map(([name, value]) => `${name} ${value}`).join(" · ");
}
