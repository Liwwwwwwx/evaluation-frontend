"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BackButton } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ScopeSwitch } from "@/components/ui/scope-switch";
import { StatusDot } from "@/components/ui/status";
import { ConversationStageSummary } from "@/components/conversation-stage-summary";
import { requirementSource } from "@/lib/conversation-review";
import { imageCoverageLabel } from "@/lib/score-image-coverage";
import { scenarioScoringCoverage, scenarioScoringProgress, scenarioTotalRounds } from "@/lib/scenario-scoring";

type RecordValue = Record<string, unknown>;
type Tone = "info" | "warning" | "danger" | "neutral";
function object(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
}
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function stringList(value: unknown) { return Array.isArray(value) ? value.filter(v => typeof v === "string") as string[] : []; }
function records(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.map(object).filter((item): item is RecordValue => !!item) : [];
}

const scoreLabels: Record<string, string> = { deepSeekScore: "DeepSeek", qwenScore: "Qwen", quality: "质量解读" };
const states: Record<string, string> = { pending: "评分中", ready: "已完成", failed: "评分失败", unavailable: "未配置", absent: "无评分", skipped: "不适用" };
const taskStates: Record<string, string> = { completed: "已完成", partial: "部分完成", clarification: "请求补充信息", failed: "未完成", unclear: "无法确认" };
const requirementStates: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unclear: "无法确认" };
const checkStates: Record<string, string> = { passed: "通过", observe: "有提示", failed: "未通过", not_evaluable: "无法评估", consistent: "一致", issue: "有疑点", unclear: "无法判断", not_applicable: "不适用" };
const understandingStates: Record<string, string> = { on_target: "贴合题面", partial: "部分贴合", off_target: "偏离题面", unclear: "无法判断" };
const qualificationStates: Record<string, string> = { qualified: "合格", not_qualified: "未达标", unclear: "无法判断" };
const modeLabels: Record<string, string> = { analysis: "分析回答", model_inference: "模型直接推理", code_execution: "写代码执行", model_training: "训练模型", mixed: "推理与代码/训练混合", unclear: "无法判断" };
const fixedStates: Record<string, string> = { met: "符合", partial: "部分符合", unmet: "不符合", not_applicable: "不适用", unclear: "无法核验" };
const fixedStatusOrder: Record<string, number> = { unmet: 0, missing: 0, failed: 0, partial: 1, unclear: 2, met: 3, not_applicable: 4 };
const executionModes: Record<string, string> = { analysis: "分析回答", pretrained_inference: "预训练模型推理", code_execution: "代码计算", simulation: "数值仿真", training: "模型训练", mixed: "多种方式", unclear: "无法确认" };
const adoptionStates: Record<string, string> = { full: "全部采用", partial: "部分采用", rejected: "未采用", unclear: "无法确认" };

const FIXED_FALLBACK_CHECKS = ["表达清楚", "前后一致", "依据可追溯", "执行与交付真实", "文件可用", "边界说明"];
const FIXED_PROCESS_LABELS = ["执行方式", "团队输出", "结果采用", "补救过程"];

function toneFor(status: string): Tone {
  if (["met", "passed", "consistent", "completed", "qualified", "full", "observed"].includes(status)) return "info";
  if (["partial", "observe", "issue", "pending"].includes(status)) return "warning";
  if (["missing", "unmet", "failed", "not_qualified", "rejected", "defective", "unreadable"].includes(status)) return "danger";
  if (["unverified"].includes(status)) return "warning";
  if (["readable"].includes(status)) return "info";
  return "neutral";
}

function StatusTag({ status, label }: { status: string; label: string }) {
  return <StatusDot tone={toneFor(status)} className="score-status">{label}</StatusDot>;
}

function ChevronRight() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 6 6 6-6 6" /></svg>;
}

function ChevronDown({ open }: { open: boolean }) {
  return <svg aria-hidden="true" className={open ? "is-open" : undefined} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m6 9 6 6 6-6" /></svg>;
}

function ResultBlock({ title, status, children }: { title: string; status: string; children?: React.ReactNode }) {
  return <div className="run-score"><div className="run-score-head"><strong>{title}</strong><span className="run-score-value">{status}</span></div>{children}</div>;
}

function LegacyScores({ scores, run, info }: { scores: unknown; run?: unknown; info?: ReactNode }) {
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
    {info && <div className="score-info-extra">{info}</div>}
  </>;
}

function FindingList({ label, items }: { label: string; items: string[] }) {
  if (!items.length) return null;
  return <div className="score-findings"><strong>{label}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>;
}

function fileLabel(url: string) {
  try {
    const path = decodeURIComponent(new URL(url, "http://local.invalid").pathname);
    return path.split("/").filter(Boolean).pop() || "";
  } catch { return ""; }
}

function evidenceSourceLabel(source: string) {
  if (source === "answer") return "回答原文";
  if (source === "structured") return "结构化结果";
  if (source === "image") return "图片";
  if (/^P\d+$/.test(source)) return "过程输出";
  return "附件原文";
}

function cleanEvidenceQuote(raw: string) {
  let value = raw;
  value = value.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => `［图片：${alt || "未命名"}］`);
  value = value.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => /^https?:\/\//i.test(label) ? `［附件：${fileLabel(url) || "链接"}］` : label);
  value = value.replace(/https?:\/\/[^\s)】]+/g, url => `［附件：${fileLabel(url) || "链接"}］`);
  value = value.replace(/^#{1,6}\s+/gm, "").replace(/\*\*|__|`/g, "");
  value = value.split("\n").map(line => {
    const trimmed = line.trim();
    if (/^\|?[\s:|-]+\|?$/.test(trimmed) && trimmed.includes("-")) return "";
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      return trimmed.slice(1, -1).split("|").map(cell => cell.trim()).filter(Boolean).join(" · ");
    }
    return line;
  }).join("\n");
  return value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function looksLikeData(value: string) {
  if (value.length < 120) return false;
  const keys = (value.match(/"[^"]*"\s*:/g) || []).length;
  if (keys < 2) return false;
  const punctuation = (value.match(/[{}[\]:,"]/g) || []).length;
  return punctuation / value.length > 0.06;
}

function splitEvidenceQuote(value: string) {
  const match = value.match(/[{\[]\s*(?:"[^"]+"|[\w\u4e00-\u9fa5]+\s*:)/);
  if (match && match.index !== undefined && value.length - match.index > 80) {
    return { prose: value.slice(0, match.index).trim(), data: value.slice(match.index).trim() };
  }
  if (looksLikeData(value)) return { prose: "", data: value };
  return { prose: value, data: "" };
}

function prettyEvidenceData(value: string) {
  return value
    .replace(/},\s*{/g, "},\n{")
    .replace(/],\s*\[/g, "],\n[")
    .replace(/,(?=(?:"|[{\[]))/g, ",\n");
}

function EvidenceList({ refs }: { refs: RecordValue[] }) {
  return <ul className="score-fixed-evidence-list">
    {refs.map((ref, index) => {
      const cleaned = cleanEvidenceQuote(text(ref.quote) || text(ref.label));
      const { prose, data } = splitEvidenceQuote(cleaned);
      return <li className="score-evidence-item" key={index}>
        <span className="score-evidence-source">{evidenceSourceLabel(text(ref.source))}</span>
        {prose && <p className="score-evidence-prose">{prose}</p>}
        {data && <><span className="score-evidence-kind">原始数据</span><pre className="score-evidence-code">{prettyEvidenceData(data)}</pre></>}
      </li>;
    })}
  </ul>;
}

/* ---------- 数据 ---------- */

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

const fileReviewStates: Record<string, string> = {
  defective: "文件有缺陷",
  unreadable: "文件读不了",
  unverified: "尚未验证",
  readable: "已读取",
};

type FileReview = {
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

function fileReviewCount(review: FileReview, status: string) {
  const stored = review.counts[status];
  if (typeof stored === "number" && Number.isFinite(stored) && stored >= 0) return stored;
  return review.files.filter(file => text(file.status) === status).length;
}

function fileReviewSummary(review: FileReview) {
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

function fixedSummaryText(fixed: FixedInfo) {
  if (!fixed.hasReview || !fixed.evaluated) return "未评估 · 需按新版标准重新评分";
  const parts: string[] = [];
  if (fixed.unmet) parts.push(`${fixed.unmet} 项不符合`);
  if (fixed.partial) parts.push(`${fixed.partial} 项部分符合`);
  if (fixed.unclear) parts.push(`${fixed.unclear} 项无法核验`);
  if (fixed.met) parts.push(`${fixed.met} 项符合`);
  if (fixed.notApplicable) parts.push(`${fixed.notApplicable} 项不适用`);
  return parts.join(" · ") || "0 项符合";
}

function orderedChecks(checks: RecordValue[]) {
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

type JudgeData = {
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

function buildJudge(key: string, value: unknown, name: string, shortName: string, moeCritical?: boolean): JudgeData {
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

function buildRequirements(scoring: RecordValue | null, judges: JudgeData[]) {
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

function buildCriteria(scoring: RecordValue | null) {
  return records(object(scoring?.rubric)?.criteria).filter(item => !!text(item.name));
}

function requirementResult(judge: JudgeData, requirement: RecordValue) {
  const id = text(requirement.id);
  const label = text(requirement.requirement);
  return judge.requirements.find(item => item && (id ? text(item.id) === id : text(item.requirement) === label)) || null;
}

function criteriaResult(judge: JudgeData, criterion: RecordValue) {
  const id = text(criterion.id);
  return judge.criteria.find(item => item && text(item.id) === id) || null;
}

function mergedIssues(judges: JudgeData[]) {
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

function commonValue(judges: JudgeData[], pick: (judge: JudgeData) => string | null) {
  const entries = judges.map(judge => [judge.shortName, pick(judge)] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1]);
  if (!entries.length) return "";
  return new Set(entries.map(([, value]) => value)).size === 1
    ? entries[0][1]
    : entries.map(([name, value]) => `${name} ${value}`).join(" · ");
}

/* ---------- 报告 ---------- */

function MergedIssues({ judges }: { judges: JudgeData[] }) {
  const issues = mergedIssues(judges);
  if (!issues.length) return <p className="score-report-note">评委未列出主要问题。</p>;
  return <div className="score-issues">
    <p className="score-issues-head">主要问题 <span>{issues.length}</span></p>
    <ol>{issues.map(({ issue, names }, index) => <li key={index}><span className="score-issue-who">{names.join(" · ")}</span>{issue}</li>)}</ol>
  </div>;
}

function ScoreMetrics({ judge }: { judge: JudgeData }) {
  if (judge.criteria.length > 0) {
    return <div className="score-metrics">{judge.criteria.map((criterion, index) => {
      const id = text(criterion.id) || `C${index + 1}`;
      const points = typeof criterion.points === "number" && Number.isFinite(criterion.points) ? criterion.points : null;
      const score = typeof criterion.score === "number" && Number.isFinite(criterion.score) ? criterion.score : null;
      const status = text(criterion.status);
      const percent = points && score !== null ? Math.max(0, Math.min(100, score / points * 100)) : 0;
      return <div className="score-metric" key={id}>
        <span className="score-metric-label">{id} {text(criterion.name)}{points !== null ? ` · 满分 ${points}` : ""}{status && status !== "met" ? ` · ${requirementStates[status] || "状态未知"}` : ""}</span>
        <span className="score-metric-value">{score === null ? "待核验" : `${score} / ${points}`}</span>
        {score !== null && points !== null && <span className="score-metric-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>}
        {text(criterion.note) && <span className="score-metric-note">{text(criterion.note)}</span>}
      </div>;
    })}</div>;
  }
  if (!judge.dimensions.length) return null;
  return <div className="score-metrics">{judge.dimensions.map(([key, value]) => {
    const dimension = object(value);
    if (!dimension) return null;
    const applicable = dimension.applicable !== false;
    const score = typeof dimension.score === "number" && Number.isFinite(dimension.score) ? dimension.score : null;
    const weight = typeof dimension.weight === "number" && Number.isFinite(dimension.weight) ? Math.round(Number(dimension.weight) * 100) : null;
    return <div className="score-metric" key={key}>
      <span className="score-metric-label">{text(dimension.label) || key}{weight !== null ? ` · ${weight}%` : ""}</span>
      <span className="score-metric-value">{!applicable ? "不适用" : score !== null ? `${score} / 100` : "缺少评分"}</span>
      {applicable && score !== null && <span className="score-metric-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, score))}%` }} /></span>}
      {applicable && text(dimension.note) && <span className="score-metric-note">{text(dimension.note)}</span>}
    </div>;
  })}</div>;
}

function fixedCheckLabel(check: RecordValue) {
  const label = text(check.label);
  return text(check.id) === "B06" ? `B06 · ${label}（评委判断）` : label;
}

function FixedSummary({ judge, label, onOpen }: { judge: JudgeData; label: string; onOpen: (trigger: HTMLButtonElement) => void }) {
  const fixed = judge.fixed;
  const exceptions = fixed.evaluated
    ? orderedChecks(fixed.checks.filter(check => ["partial", "unmet", "unclear"].includes(text(check.status)) && text(check.note))).slice(0, 2)
    : [];
  return <div className="score-fixed">
    <div className="score-fixed-row">
      <span className="score-fixed-label">{label}</span>
      <Button variant="secondary" size="sm" className="score-fixed-link" onClick={event => onOpen(event.currentTarget)}>
        详情
        <ChevronRight />
      </Button>
    </div>
    <p className={["score-fixed-value", fixed.evaluated ? "" : "is-empty"].filter(Boolean).join(" ")}>{fixedSummaryText(fixed)}</p>
    {exceptions.map((check, index) => <div className="score-fixed-exception" key={text(check.id) || index}>
      <div className="score-fixed-exception-head">
        <span className="score-fixed-exception-name">{fixedCheckLabel(check)}</span>
        <StatusTag status={text(check.status)} label={fixedStates[text(check.status)] || "无法核验"} />
      </div>
      <p className="score-fixed-exception-note">{text(check.note)}</p>
    </div>)}
    {judge.fileReview && <p className="score-fixed-file-summary">文件检查 · {fileReviewSummary(judge.fileReview)}</p>}
  </div>;
}

function JudgeSection({ judge }: { judge: JudgeData }) {
  return <div className="score-judge">
    <div className="score-judge-head">
      <div className="score-judge-title"><strong>{judge.name}</strong><span>{judge.statusText}</span></div>
      {judge.ready && judge.score !== null && <span className="score-judge-score"><strong>{judge.score}</strong><small> / 100</small></span>}
    </div>
    {judge.ready && <ScoreMetrics judge={judge} />}
    {judge.ready && judge.score === null && <p className="score-report-note">评分结果缺少有效的总分。</p>}
    {judge.ready && <FindingList label="改进建议" items={judge.suggestions} />}
    {judge.ready && judge.comment && <p className="score-comment">{judge.comment}</p>}
    {judge.reviewItems.length > 0 && <div className="score-note-block"><strong>需要复核</strong><ul>{judge.reviewItems.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
    {judge.ready && judge.qualification?.status === "not_qualified" && <div className="score-note-block"><strong>未达标原因</strong>
      {judge.failureGroups.length > 0
        ? <ul>{judge.failureGroups.map((group, index) => <li key={index}>{group.title}{group.items.length > 0 && <ul className="run-list">{group.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul>}</li>)}</ul>
        : <p className="score-report-note">当前记录未保存可明确展示的触发原因，请核对本次评判标准与评委结果。</p>}
    </div>}
    {judge.ready && judge.qualification?.status === "unclear" && <div className="score-note-block"><strong>无法判断的原因</strong>
      {judge.uncertainty.length > 0
        ? <ul>{judge.uncertainty.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
        : <p className="score-report-note">当前记录未保存具体原因。</p>}
    </div>}
    {judge.error && <p className="score-report-note">{judge.error}</p>}
  </div>;
}

function requirementSortValue(requirement: RecordValue, judges: JudgeData[]) {
  const statuses = judges.filter(judge => judge.ready).map(judge => text(requirementResult(judge, requirement)?.status));
  if (!statuses.length) return 5;
  return Math.min(...statuses.map(status => fixedStatusOrder[status] ?? 4));
}

function RequirementsTable({ requirements, judges }: { requirements: RecordValue[]; judges: JudgeData[] }) {
  const ordered = requirements.map((requirement, index) => ({ requirement, index }))
    .sort((a, b) => requirementSortValue(a.requirement, judges) - requirementSortValue(b.requirement, judges) || a.index - b.index)
    .map(entry => entry.requirement);
  return <div className="score-table-wrap">
    <table className="score-req-table">
      <colgroup><col /><col className="score-col-judge" /><col className="score-col-judge" /></colgroup>
      <thead><tr><th scope="col">题目要求</th>{judges.map(judge => <th scope="col" key={judge.key}>{judge.shortName}</th>)}</tr></thead>
      <tbody>{ordered.map((requirement, index) => <tr key={text(requirement.id) || index}>
        <td><span className="score-req-text"><span className="score-req-id">{text(requirement.id)}</span>{requirement.critical === true && <span className="score-tag-critical">关键</span>}{text(requirement.requirement)}</span></td>
        {judges.map(judge => {
          if (!judge.ready) return <td key={judge.key}><span className="score-req-muted">{judge.statusText}</span></td>;
          const result = requirementResult(judge, requirement);
          return <td key={judge.key}>{result
            ? <StatusTag status={text(result.status)} label={requirementStates[text(result.status)] || "状态未知"} />
            : <span className="score-req-muted">未列出</span>}</td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function CriteriaTable({ criteria, judges }: { criteria: RecordValue[]; judges: JudgeData[] }) {
  return <div className="score-table-wrap">
    <table className="score-req-table">
      <colgroup><col /><col className="score-col-judge" /><col className="score-col-judge" /></colgroup>
      <thead><tr><th scope="col">评分准则</th>{judges.map(judge => <th scope="col" key={judge.key}>{judge.shortName}</th>)}</tr></thead>
      <tbody>{criteria.map((criterion, index) => <tr key={text(criterion.id) || index}>
        <td><span className="score-req-text"><span className="score-req-id">{text(criterion.id)}</span>{text(criterion.name)}{typeof criterion.points === "number" ? <span className="score-req-muted"> · 满分 {criterion.points}</span> : null}</span></td>
        {judges.map(judge => {
          if (!judge.ready) return <td key={judge.key}><span className="score-req-muted">{judge.statusText}</span></td>;
          const result = criteriaResult(judge, criterion);
          if (!result) return <td key={judge.key}><span className="score-req-muted">未列出</span></td>;
          const value = typeof result.score === "number" && typeof result.points === "number" ? `${result.score} / ${result.points}` : "待核验";
          return <td key={judge.key}><span className="score-cell-score">{value}</span><span className="score-cell-status">{requirementStates[text(result.status)] || "状态未知"}</span></td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function RoundSection({ judges, judgeKey, onChangeJudge }: { judges: JudgeData[]; judgeKey: string; onChangeJudge: (key: string) => void }) {
  const [roundIndex, setRoundIndex] = useState(0);
  const roundJudges = judges.filter(judge => judge.ready && judge.rounds.length);
  if (!roundJudges.length) return <p className="score-report-note">本次记录未保存逐轮评分。</p>;
  const activeJudge = roundJudges.find(judge => judge.key === judgeKey) || roundJudges[0];
  const rounds = activeJudge.rounds;
  const index = Math.min(roundIndex, rounds.length - 1);
  const round = rounds[index];
  const quality = object(round?.quality);
  const total = quality?.total;
  const totals = rounds.map(item => object(item?.quality)?.total).filter((value): value is number => typeof value === "number");
  const roundReasons = activeJudge.reviewReasons;
  return <>
    <div className="score-round-controls">
      {roundJudges.length > 1 && <ScopeSwitch items={roundJudges.map(judge => ({ value: judge.key, label: judge.shortName }))}
        value={activeJudge.key} onChange={key => { onChangeJudge(key); setRoundIndex(0); }} ariaLabel="逐轮评分评委" />}
      {rounds.length > 1 && <ScopeSwitch items={rounds.map((item, itemIndex) => ({ value: String(itemIndex), label: `第 ${itemIndex + 1} 轮` }))}
        value={String(index)} onChange={value => setRoundIndex(Number(value))} ariaLabel="评分轮次" />}    </div>
    {typeof activeJudge.medianRound === "number" && <p className="score-round-note">三轮中位数 · 维度分和总评取自第 {activeJudge.medianRound} 轮</p>}
    {totals.length > 0 && <p className="score-round-note">三轮得分 {totals.join(" / ")}</p>}
    {roundReasons.map((reason, reasonIndex) => {
      const id = text(reason.path).replace(/^(?:requirements|criteria)\./, "");
      const numbers = Array.isArray(reason.rounds) ? reason.rounds.join("、") : "";
      const finding = reason.code === "MET_WITH_UNSUPPORTED_CONCLUSION" ? "评语指出结论缺少依据，该项仍标为已满足"
        : reason.code === "ROUND_STATUS_DISAGREEMENT" ? "同一项的逐轮状态不一致" : "评委输出未通过校验";
      return <p className="score-round-note" key={reasonIndex}>需要复核 · {id} · 第 {numbers} 轮 · {finding}</p>;
    })}
    <div className="score-round-score"><span>{activeJudge.name} · 第 {index + 1} 轮</span><strong>{typeof total === "number" ? `${total} 分` : states[text(round?.status)] || "待评分"}</strong></div>
    {text(round?.error) && <p className="score-report-note">{text(round?.error)}</p>}
    <div className="score-metrics">
      {Array.isArray(quality?.criteria) ? quality.criteria.map(object).map((criterion, criterionIndex) => criterion ? <div className="score-metric" key={text(criterion.id) || criterionIndex}>
        <span className="score-metric-label">{text(criterion.id)} {text(criterion.name)} · {typeof criterion.points === "number" ? `满分 ${criterion.points}` : "未设满分"}</span>
        <span className="score-metric-value">{typeof criterion.score === "number" ? `${criterion.score} / ${criterion.points}` : "待核验"} · {requirementStates[text(criterion.status)] || "状态未知"}</span>
        {text(criterion.note) && <span className="score-metric-note">{text(criterion.note)}</span>}
      </div> : null) : Object.entries(object(quality?.dimensions) || {}).map(([key, value]) => {
        const dimension = object(value);
        return dimension?.applicable === true && typeof dimension.score === "number" ? <div className="score-metric" key={key}>
          <span className="score-metric-label">{text(dimension.label)}</span>
          <span className="score-metric-value">{dimension.score} 分</span>
          {text(dimension.note) && <span className="score-metric-note">{text(dimension.note)}</span>}
        </div> : null;
      })}
    </div>
    {text(quality?.comment) && <p className="score-round-note">{text(quality?.comment)}</p>}
    {stringList(quality?.gaps).length > 0 && <FindingList label="本轮扣分原因" items={stringList(quality?.gaps)} />}
  </>;
}

function CriteriaView({ scoring, judges, requirements, criteria, storedRequirements, onBack }: {
  scoring: RecordValue | null; judges: JudgeData[]; requirements: RecordValue[]; criteria: RecordValue[]; storedRequirements: boolean; onBack: () => void;
}) {
  const rubric = object(scoring?.rubric); const rule = object(scoring?.ruleSnapshot); const config = object(rule?.config);
  const scenario = scenarioScoringCoverage(scoring);
  const weights = object(config?.weights);
  const hasRule = !!rule && (!!text(rule.name) || !!config);
  const pending = judges.some(judge => judge.statusKey === "pending");
  const criticalCount = requirements.filter(item => item.critical === true).length;
  return <div className="score-criteria-view">
    <div className="score-view-head"><BackButton onClick={onBack}>返回评分</BackButton><h2>本次评判标准</h2></div>
    <p className="score-view-intro">两家模型独立评分，不取平均；百分制只表示回答质量，不代表科学真实性。</p>
    {scenario && <section className="score-criteria-block"><h4>随题验收标准</h4>
      <p>采用运行开始时保存的场景计划。本次 {scenario.completedLabel}，共 {scenario.total} 轮。</p>
      {scenario.partial ? <p>{scenario.unassessedLabel ? `${scenario.unassessedLabel}未测，不纳入本次判定。` : "仍有轮次未完成，保留阶段结果。"}</p> : <p>全部计划轮次已完成，本次为整题结果。</p>}
      {scenario.stale && <p>对话已更新，请重新评分。</p>}
    </section>}
    {hasRule && <section className="score-criteria-block">
      <h4>本轮评分规则<em>{text(rule?.name)}{rule?.id === "builtin-v1" ? " · 内置规则" : typeof rule?.version === "number" ? ` · 版本 ${rule.version}` : ""}</em></h4>
      {criteria.length === 0 && weights && <p>原始权重：{[["可读性", weights.readability], ["专业性", weights.professionalism], ["图文辅助", weights.visualAids]].filter(([, value]) => typeof value === "number" && Number.isFinite(value)).map(([label, value]) => `${label} ${value}%`).join(" · ")}。图文不适用时，其余维度按比例分配。</p>}
      {typeof config?.passScore === "number" && Number.isFinite(config.passScore) && <p>合格线 {config.passScore} 分；关键要求未满足、交付不完整或启用的格式门槛未通过，也可能未达标。</p>}
      {text(config?.contentInstructions) && <p>内容评分：{text(config?.contentInstructions)}</p>}
    </section>}
    {text(config?.completionInstructions) && <section className="score-criteria-block">
      <h4>交付判定条件</h4>
      <p>{text(config?.completionInstructions)}</p>
    </section>}
    {criteria.length > 0 && <section className="score-criteria-block">
      <h4>本题评分准则<em>{criteria.length} 条</em></h4>
      <p>按题面分值逐项评分，总分由各准则得分相加。</p>
      <ul className="score-criteria-list">{criteria.map((criterion, index) => {
        const id = text(criterion.id) || `C${index + 1}`;
        const points = typeof criterion.points === "number" && Number.isFinite(criterion.points) ? criterion.points : null;
        return <li className="score-criteria-item" key={id}>
          <div className="score-criteria-item-head"><span>{id} {text(criterion.name)}{points !== null ? `（满分 ${points}）` : ""}</span></div>
          {text(criterion.howToJudge) && <p className="score-criteria-how">判断方法：{text(criterion.howToJudge)}</p>}
          <div className="score-criteria-judges">{judges.filter(judge => judge.ready).map(judge => {
            const result = criteriaResult(judge, criterion);
            const value = result && typeof result.score === "number" && Number.isFinite(result.score) ? `${result.score} / ${points ?? "—"}` : "待核验";
            return <span key={judge.key}>{judge.name}：{value} · {requirementStates[text(result?.status)] || "状态未知"}{text(result?.note) && ` — ${text(result?.note)}`}</span>;
          })}</div>
        </li>;
      })}</ul>
    </section>}
    <section className="score-criteria-block">
      <h4>本题要求<em>{requirements.length} 条{criticalCount ? ` · 关键 ${criticalCount} 条` : ""}</em></h4>
      {requirements.length > 0 ? <>
        {!storedRequirements && <p>根据本轮已保存的评委结果展示，可能不完整。</p>}
        <ul className="score-criteria-list">{requirements.map((requirement, index) => <li className="score-criteria-item" key={text(requirement.id) || index}>
          <div className="score-criteria-item-head"><span>{text(requirement.id)} {text(requirement.requirement)}{requirement.critical === true ? "（关键要求）" : ""}</span></div>
          {requirementSource(requirement) && <p>{requirementSource(requirement)}</p>}
          <div className="score-criteria-judges">{judges.filter(judge => judge.ready).map(judge => {
            const result = requirementResult(judge, requirement);
            return <span key={judge.key}>{judge.name}：{result ? requirementStates[text(result.status)] || "状态未知" : "未列出"}{text(result?.note) && ` — ${text(result?.note)}`}</span>;
          })}</div>
        </li>)}</ul>
      </> : <p>{pending ? "本题要求尚在生成。" : "本次记录未保存题目要求，无法展示。"}</p>}
    </section>
    {criteria.length === 0 && typeof rubric?.visualAidsApplicable === "boolean" && <section className="score-criteria-block">
      <p>图文辅助：{rubric.visualAidsApplicable ? "适用" : "不适用"}{text(rubric.visualAidsReason) && ` — ${text(rubric.visualAidsReason)}`}</p>
    </section>}
    <p className="score-view-foot">{scenario ? "验收要求来自随题标准；额外追问按用户原文核对。" : "题目要求由模型提取，"}评委判断未做独立科学核验。</p>
  </div>;
}

function FixedItem({ label, status, value, note, evidence }: { label: string; status?: { key: string; label: string }; value?: string; note?: string; evidence?: unknown }) {
  const [open, setOpen] = useState(false);
  const refs = records(evidence);
  const expandable = refs.length > 0;
  const side = <>
    {status && <StatusTag status={status.key} label={status.label} />}
    {value && <span className="score-fixed-item-value">{value}</span>}
    {expandable && <ChevronDown open={open} />}
  </>;
  return <div className="score-fixed-item">
    {expandable
      ? <button type="button" className="score-fixed-item-head is-toggle" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        <span className="score-fixed-item-label">{label}</span><span className="score-fixed-item-side">{side}</span>
      </button>
      : <div className="score-fixed-item-head">
        <span className="score-fixed-item-label">{label}</span><span className="score-fixed-item-side">{side}</span>
      </div>}
    {note && <p className="score-fixed-item-note">{note}</p>}
    {expandable && open && <EvidenceList refs={refs} />}
  </div>;
}

function FileReviewSection({ review }: { review: FileReview }) {
  const files = review.files;
  const abnormal = files.filter(file => text(file.status) !== "readable");
  const countRows = [
    ["defective", "有缺陷"],
    ["unreadable", "读不了"],
    ["unverified", "尚未验证"],
    ["readable", "已读取"],
  ] as const;
  return <section className="score-fixed-group score-file-review">
    <h4 className="score-fixed-group-head">文件检查<em>程序记录 · 不修改百分制</em></h4>
    <div className="score-file-review-counts" aria-label="文件检查计数">
      {countRows.map(([status, label]) => <span key={status}><b>{fileReviewCount(review, status)}</b>{label}</span>)}
    </div>
    {abnormal.length > 0
      ? <ul className="score-file-review-list">
        {abnormal.map((file, index) => {
          const status = text(file.status) || "unverified";
          const label = text(file.statusLabel) || fileReviewStates[status] || "尚未验证";
          const filename = text(file.filename) || "未命名文件";
          const round = typeof file.round === "number" && Number.isFinite(file.round) ? ` · 第 ${file.round} 轮` : "";
          const issues = records(file.issues);
          const limitations = stringList(file.limitations);
          return <li className="score-file-review-item" key={text(file.id) || `${filename}-${index}`}>
            <div className="score-file-review-head"><span title={filename}>{filename}{round}</span><StatusTag status={status} label={label} /></div>
            {issues.length > 0
              ? <ul>{issues.map((issue, issueIndex) => <li key={issueIndex}>{text(issue.detail) || text(issue.message) || "已记录文件问题"}</li>)}</ul>
              : text(file.summary) && <p>{text(file.summary)}</p>}
            {limitations.length > 0 && <p className="score-file-review-limitations">检查范围：{limitations.join("；")}</p>}
          </li>;
        })}
      </ul>
      : <p className="score-report-note">已读取文件未记录具体缺陷；如有“尚未验证”项，仍需按上方计数复核。</p>}
  </section>;
}

function FixedView({ judges, judgeKey, onChangeJudge, onBack }: { judges: JudgeData[]; judgeKey: string; onChangeJudge: (key: string) => void; onBack: () => void }) {
  const judge = judges.find(item => item.key === judgeKey) || judges[0];
  const fixed = judge.fixed;
  return <div className="score-fixed-view">
    <div className="score-view-head"><BackButton onClick={onBack}>返回评分</BackButton><h2>固定标准</h2></div>
    <p className="score-view-intro">独立记录，不并入 100 分；引用位置已校验，结论仍为模型判断。</p>
    {judges.length > 1 && <ScopeSwitch items={judges.map(item => ({ value: item.key, label: item.shortName }))}
      value={judge.key} onChange={onChangeJudge} ariaLabel="固定标准评委" className="score-fixed-judge-switch" />}
    {!fixed.evaluated ? <div className="score-fixed-evaluation">
      <InlineAlert tone="warning">本次记录未评估，需按新版标准重新评分。未评估不能当作通过，也不能当作未调用。</InlineAlert>
      <section className="score-fixed-group">
        <h4 className="score-fixed-group-head">交付与内容<em>{FIXED_FALLBACK_CHECKS.length} 项</em></h4>
        <ul className="score-fixed-labels">{FIXED_FALLBACK_CHECKS.map(label => <li key={label}>{label}</li>)}</ul>
      </section>
      {judge.fileReview && <FileReviewSection review={judge.fileReview} />}
      <section className="score-fixed-group">
        <h4 className="score-fixed-group-head">执行过程<em>{FIXED_PROCESS_LABELS.length} 项</em></h4>
        <ul className="score-fixed-labels">{FIXED_PROCESS_LABELS.map(label => <li key={label}>{label}</li>)}</ul>
      </section>
    </div> : <>
      <div className="score-fixed-counts">
        <div className="score-fixed-count"><b>{fixed.unmet}</b><span>不符合</span></div>
        <div className="score-fixed-count"><b>{fixed.partial}</b><span>部分符合</span></div>
        <div className="score-fixed-count"><b>{fixed.unclear}</b><span>无法核验</span></div>
        <div className="score-fixed-count"><b>{fixed.met}</b><span>符合</span></div>
        {fixed.notApplicable > 0 && <div className="score-fixed-count"><b>{fixed.notApplicable}</b><span>不适用</span></div>}
      </div>
      <section className="score-fixed-group">
        <h4 className="score-fixed-group-head">交付与内容<em>{fixed.checks.length} 项</em></h4>
        {orderedChecks(fixed.checks).map((check, index) => <FixedItem key={text(check.id) || index} label={fixedCheckLabel(check)}
          status={{ key: text(check.status), label: fixedStates[text(check.status)] || "无法核验" }}
          note={text(check.note)} evidence={check.evidenceRefs} />)}
      </section>
      {judge.fileReview && <FileReviewSection review={judge.fileReview} />}
      <section className="score-fixed-group">
        <h4 className="score-fixed-group-head">执行过程<em>{object(judge.quality?.fixedReview)?.target === "mission" ? "Mission 记录" : "服务记录"}</em></h4>
        {fixed.execution && <FixedItem label="执行方式" value={executionModes[text(fixed.execution.kind)] || "无法确认"}
          note={text(fixed.execution.note)} evidence={fixed.execution.evidenceRefs} />}
        {fixed.teams.length > 0 ? <>
          <p className="score-fixed-summary-line">团队输出 · 已记录 {fixed.teams.length} 段 · 采用情况 {Array.from(new Set(fixed.teams.map(team => adoptionStates[text(team.adoption)] || "无法确认"))).join(" / ")}</p>
          {fixed.teams.map((team, index) => <FixedItem key={text(team.id) || index} label={`${text(team.name) || "未命名团队"} · 输出 ${index + 1}`}
            status={{ key: text(team.adoption), label: adoptionStates[text(team.adoption)] || "无法确认" }} note={text(team.note)} evidence={team.evidenceRefs} />)}
        </> : <p className="score-fixed-summary-line">团队输出 · 调用情况无法确认</p>}
        {fixed.recovery && <FixedItem label="补救过程" status={{ key: fixed.recovery.status === "observed" ? "observed" : "unclear", label: fixed.recovery.status === "observed" ? "有记录" : "无法确认" }}
          note={text(fixed.recovery.note)} evidence={fixed.recovery.evidenceRefs} />}
      </section>
    </>}
    <p className="score-view-foot">未评估或证据不足不能当作通过，也不能当作未调用。</p>
  </div>;
}

function InfoSection({ run, judges, info }: { run: RecordValue | null; judges: JudgeData[]; info?: ReactNode }) {
  const markdown = object(run?.markdownSyntax);
  const hasJudgeItems = judges.some(judge => !!judge.item);
  const coverageRows = judges.flatMap(judge => [
    judge.imageCoverage ? { key: `${judge.key}-image`, label: `${judge.shortName} · 图片`, value: judge.imageCoverage } : null,
    judge.attachmentCoverage ? { key: `${judge.key}-attachment`, label: `${judge.shortName} · 附件`, value: judge.attachmentCoverage } : null,
  ]).filter((row): row is { key: string; label: string; value: string } => !!row);
  const detailRows = judges.flatMap(judge => [
    judge.mode ? { key: `${judge.key}-mode`, label: `${judge.shortName} · 输出方式`, value: `${modeLabels[text(judge.mode.kind)] || "无法判断"}${text(judge.mode.note) ? ` — ${text(judge.mode.note)}` : ""}` } : null,
    judge.contentQuality ? { key: `${judge.key}-content`, label: `${judge.shortName} · 内容质量`, value: `${typeof judge.contentQuality.score === "number" ? `${judge.contentQuality.score} / 100` : "未评分"}${text(judge.contentQuality.note) ? ` — ${text(judge.contentQuality.note)}` : ""}` } : null,
  ]).filter((row): row is { key: string; label: string; value: string } => !!row);
  const performance = judges.flatMap(judge => judge.performanceMetrics.map((metric, index) => ({ key: `${judge.key}-${index}`, label: judge.name, metric })));
  const hasAny = !!info || (markdown && hasJudgeItems) || coverageRows.length > 0 || detailRows.length > 0 || performance.length > 0;
  if (!hasAny) return <p className="score-report-note">暂无更多评分信息。</p>;
  return <div className="score-info">
    {info && <div className="score-info-extra">{info}</div>}
    {markdown && hasJudgeItems && <div className="score-info-item">
      <div className="score-info-row"><span>Markdown 语法</span><StatusTag status={text(markdown.status)} label={checkStates[text(markdown.status)] || "未检查"} /></div>
      {records(markdown.issues).length > 0 && <ul className="score-info-issues">{records(markdown.issues).map((issue, index) => <li key={index}>
        {text(issue.sourceLabel)}{typeof issue.line === "number" ? ` · 行号 ${issue.line}` : ""} · {text(issue.detail)}{text(issue.suggestion) && `；${text(issue.suggestion)}`}
      </li>)}</ul>}
    </div>}
    {coverageRows.length > 0 && <div className="score-info-item">{coverageRows.map(row => <div className="score-info-entry" key={row.key}>
      <span className="score-info-label">{row.label}</span><span className="score-info-value">{row.value}</span>
    </div>)}</div>}
    {detailRows.length > 0 && <div className="score-info-item">{detailRows.map(row => <div className="score-info-entry" key={row.key}>
      <span className="score-info-label">{row.label}</span><span className="score-info-value">{row.value}</span>
    </div>)}</div>}
    {performance.length > 0 && <div className="score-info-item">
      <p className="score-info-note">性能指标</p>
      <ul className="score-info-issues">{performance.map(row => <li key={row.key}>
        {row.label} · {text(row.metric.name)}：{text(row.metric.value)}{text(row.metric.unit) && ` ${text(row.metric.unit)}`}{row.metric.verified === true ? "（已核对证据）" : "（未核对证据）"}{text(row.metric.note) && ` — ${text(row.metric.note)}`}
      </li>)}</ul>
    </div>}
  </div>;
}

function ScoreReport({ judges, scoring, run, intro, info, rawScores }: {
  judges: JudgeData[]; scoring: RecordValue | null; run: RecordValue | null; intro?: string; info?: ReactNode; rawScores?: unknown;
}) {
  const stageReview = object(scoring?.rubric)?.conversationVersion === "conversation-stages-v1";
  const scenario = scenarioScoringProgress(scoring, scenarioTotalRounds(run));
  const legacyScenario = !scenarioScoringCoverage(scoring) && (scenarioTotalRounds(run) !== null || !!object(object(run?.scenario)?.plan)) && judges.some(judge => judge.ready);
  const firstKey = judges[0]?.key || "deepSeekScore";
  const [view, setView] = useState<"score" | "criteria" | "fixed">("score");
  const [fixedJudgeKey, setFixedJudgeKey] = useState(firstKey);
  const [roundJudgeKey, setRoundJudgeKey] = useState(firstKey);
  const rootRef = useRef<HTMLDivElement>(null);
  const criteriaViewRef = useRef<HTMLDivElement>(null);
  const fixedViewRef = useRef<HTMLDivElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
  const requirements = buildRequirements(scoring, judges);
  const criteria = buildCriteria(scoring);
  const readyJudges = judges.filter(judge => judge.ready);
  const taskLine = commonValue(readyJudges, judge => judge.task ? taskStates[text(judge.task.status)] || "无法确认" : null);
  const qualificationLine = commonValue(readyJudges, judge => {
    if (!judge.qualification) return null;
    if (judge.qualification.passScore === null) return "未设合格线";
    return qualificationStates[text(judge.qualification.status)] || "无法判断";
  });
  const passScores = Array.from(new Set(readyJudges.map(judge => typeof judge.qualification?.passScore === "number" ? Number(judge.qualification.passScore) : null).filter((value): value is number => value !== null)));
  const truncated = readyJudges.some(judge => judge.truncated);
  const needsReview = judges.some(judge => judge.reviewItems.length > 0 || judge.reviewReasons.length > 0);
  const entryMeta = [criteria.length ? `${criteria.length} 条准则` : "", requirements.list.length ? `${requirements.list.length} 条要求` : ""].filter(Boolean).join(" · ");
  const roundMetaJudge = judges.find(judge => judge.key === roundJudgeKey && judge.rounds.length) || judges.find(judge => judge.rounds.length);
  const openCriteria = (trigger: HTMLButtonElement) => { lastTriggerRef.current = trigger; setView("criteria"); };
  const openFixed = (key: string, trigger: HTMLButtonElement) => { lastTriggerRef.current = trigger; setFixedJudgeKey(key); setView("fixed"); };
  const closeView = () => { setView("score"); requestAnimationFrame(() => lastTriggerRef.current?.focus()); };
  useEffect(() => {
    if (view === "score") return;
    const target = (view === "criteria" ? criteriaViewRef : fixedViewRef).current;
    target?.focus();
  }, [view]);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const sidebar = root.closest<HTMLElement>(".run-workspace-body");
    const dialog = root.closest("dialog")?.querySelector<HTMLElement>("[class*='dialogContent']");
    (sidebar || dialog)?.scrollTo({ top: 0 });
  }, [view, fixedJudgeKey]);
  return <div className="score-report" ref={rootRef}>
    <div className="score-view" hidden={view !== "score"}>
      {intro && <p className="score-report-intro">{intro}</p>}
      {scenario && !legacyScenario && <p className="score-report-note">采用随题验收标准 · {scenario.completedLabel} · {scenario.resultLabel}{scenario.partial && scenario.unassessedLabel ? `；${scenario.unassessedLabel}未测，整题未测完` : ""}{scenario.stale ? "；对话已更新，请重新评分" : ""}</p>}
      {legacyScenario && <p className="score-report-note">这份旧评分尚未采用随题验收标准，请重新评分。</p>}
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">01</span><h3>结论</h3><em>两家独立评分，不取平均</em></div>
        <div className="score-verdict">
          <div className="score-total-pair">{judges.map(judge => judge.ready && judge.score !== null
            ? <span className="score-total" key={judge.key}><span>{judge.name}</span><strong>{judge.score}</strong><span>/ 100</span></span>
            : <span className="score-total is-empty" key={judge.key}><span>{judge.name}</span><span>{judge.statusText}</span></span>)}</div>
          {taskLine && <p className="score-verdict-line">{scenario?.partial ? "本次范围完成度" : "任务完成度"} · {taskLine}</p>}
          {qualificationLine && <p className="score-verdict-line">内容判定 · {qualificationLine}{passScores.length === 1 ? ` · 合格线 ${passScores[0]} 分` : passScores.length > 1 ? ` · 合格线 ${passScores.join(" / ")} 分` : ""}</p>}
          {truncated && <p className="score-report-note">输入不完整 · 分数仅供参考</p>}
          {needsReview && <p className="score-review-flag"><StatusTag status="issue" label="存在评判分歧或证据疑点 · 需要复核" /></p>}
        </div>
        <MergedIssues judges={judges} />
        <Button variant="secondary" size="sm" className="score-view-entry" onClick={event => openCriteria(event.currentTarget)}>
          <span>查看本次评判标准</span>
          {entryMeta && <span className="score-view-entry-meta">{entryMeta}</span>}
          <ChevronRight />
        </Button>
      </section>
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">02</span><h3>固定标准</h3><em>独立于百分制</em></div>
        <div className="score-fixed-overview">
          {judges.map(judge => <FixedSummary key={judge.key} judge={judge} label={judge.name} onOpen={trigger => openFixed(judge.key, trigger)} />)}
        </div>
      </section>
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">03</span><h3>评委得分</h3><em>独立评分，不取平均</em></div>
        {judges.map(judge => <JudgeSection key={judge.key} judge={judge} />)}
      </section>
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">04</span><h3>{stageReview ? "阶段验收" : "逐项判定"}</h3></div>
        {requirements.list.length > 0 ? <>
          {stageReview ? <ConversationStageSummary scoring={scoring} scores={rawScores} />
            : <RequirementsTable requirements={requirements.list} judges={judges} />}
          <p className="score-chapter-note">{scenario ? "按随题标准核对已执行轮次，未测轮次不计为失败。" : requirements.stored ? "要求由模型提取，评委判断未做独立科学核验。" : "根据本轮已保存的评委结果展示，可能不完整。"}</p>
        </> : criteria.length > 0 ? <CriteriaTable criteria={criteria} judges={judges} /> : <p className="score-report-note">本次记录未保存题目要求。</p>}
      </section>
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">05</span><h3>{stageReview ? "评委评分记录" : "逐轮记录"}</h3><em>{roundMetaJudge ? `${roundMetaJudge.rounds.length} ${stageReview ? "次" : "轮"}` : "未记录"}</em></div>
        <RoundSection judges={judges} judgeKey={roundJudgeKey} onChangeJudge={setRoundJudgeKey} />
      </section>
      <section className="score-chapter">
        <div className="score-chapter-head"><span className="score-chapter-no">06</span><h3>评分信息</h3></div>
        <InfoSection run={run} judges={judges} info={info} />
      </section>
    </div>
    <div className="score-view" hidden={view !== "criteria"} ref={criteriaViewRef} tabIndex={-1}>
      <CriteriaView scoring={scoring} judges={judges} requirements={requirements.list} criteria={criteria}
        storedRequirements={requirements.stored} onBack={closeView} />
    </div>
    <div className="score-view" hidden={view !== "fixed"} ref={fixedViewRef} tabIndex={-1}>
      <FixedView judges={judges} judgeKey={fixedJudgeKey} onChangeJudge={setFixedJudgeKey} onBack={closeView} />
    </div>
  </div>;
}

export function UnifiedScores({ scores, run, executionStatus, info }: {
  scores: unknown; run?: unknown; executionStatus?: string; expand?: boolean; info?: ReactNode;
}) {
  if (["queued", "running"].includes(executionStatus || "")) return <p className="run-score-note">回答生成完成后自动评分。</p>;
  const details = object(run);
  const moe = object(details?.moe);
  const moeCritical = moe ? moe.requireCritical === true : undefined;
  const scoring = object(details?.scoring);
  const items = object(scores);
  const evidenceScore = object(items?.quality);
  if (executionStatus === "failed" && !items?.deepSeekScore && !items?.qwenScore && (!evidenceScore || evidenceScore.status === "absent")) {
    return <p className="run-score-note">本轮执行失败，未生成评分。</p>;
  }
  const evidenceMethod = object(evidenceScore?.quality)?.method;
  const evidenceKey = `evidence:${text(evidenceScore?.status)}:${String(object(evidenceScore?.quality)?.total ?? "")}:${text(scoring?.attemptId)}`;
  if (evidenceMethod === "self-iteration-evidence") {
    return <ScoreReport key={evidenceKey} judges={[buildJudge("evidence", evidenceScore, "自我迭代证据评分", "证据评分")]} scoring={scoring} run={details}
      intro="按上游终态和本题的计算交付逐项核验。" info={info} />;
  }
  if (evidenceMethod === "openfoam-artifact-check" || evidenceMethod === "lean-proof-check") {
    const lean = evidenceMethod === "lean-proof-check";
    return <ScoreReport key={evidenceKey} judges={[buildJudge("evidence", evidenceScore, lean ? "Lean 证明证据评分" : "OpenFoam 证据评分", "证据评分")]}
      scoring={scoring} run={details}
      intro={lean ? "按原命题、服务返回的 Lean 验证记录和下载的证明文件核验。分数仅用于本题验收。" : "按本次任务的运行日志和下载产物逐项核验。分数仅用于本算例验收。"} info={info} />;
  }
  const isNew = scoring?.version === "evaluation-v1" || object(object(items?.deepSeekScore)?.quality)?.version === "evaluation-v1" || object(object(items?.qwenScore)?.quality)?.version === "evaluation-v1";
  if (!isNew) return <LegacyScores scores={scores} run={run} info={info} />;
  const judges = [
    buildJudge("deepSeekScore", items?.deepSeekScore, "DeepSeek", "DeepSeek", moeCritical),
    buildJudge("qwenScore", items?.qwenScore, moe ? "Qwen 3.8 Flash" : "千问", moe ? "Qwen" : "千问", moeCritical),
  ];
  const reportKey = judges.map(judge => `${judge.statusKey}:${judge.statusText}:${judge.score ?? ""}`).join("|") + `:${text(scoring?.attemptId)}`;
  return <ScoreReport key={reportKey} rawScores={scores} judges={judges} scoring={scoring} run={details} info={info} />;
}
