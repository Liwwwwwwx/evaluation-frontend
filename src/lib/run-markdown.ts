import { normalizeAnswerMarkdown } from "@/lib/answer-markdown";
import { conversationMessages, conversationSegments, conversationTimeline, type ConversationSegment } from "@/lib/conversation-layout";
import { record, records, text } from "@/lib/structured-results";
import { type UnifiedRunSnapshot } from "@/lib/unified-run-poll";
import { isScenarioRun, scenarioScoringProgress, scenarioTotalRounds } from "@/lib/scenario-scoring";
import { imageCoverageLabel } from "@/lib/score-image-coverage";

const scoreStates: Record<string, string> = { pending: "评分中", ready: "已完成", failed: "评分失败", unavailable: "未配置", absent: "无评分", partial: "部分完成", skipped: "不适用", unknown: "状态未知" };
const scoreNames: Record<string, string> = { deepSeekScore: "DeepSeek", qwenScore: "千问", quality: "质量解读" };
const criterionStates: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unclear: "待核验" };

function serviceAddress(value: unknown): string {
  try {
    const url = new URL(typeof value === "string" ? value : "");
    return ["ws:", "wss:", "http:", "https:"].includes(url.protocol) ? `${url.protocol}//${url.host}${url.pathname}` : "";
  } catch { return ""; }
}

function fenced(content: string): string {
  let longest = 2;
  for (const match of content.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${content}\n${fence}`;
}

function modelReport(name: string, value: unknown): string[] {
  const item = record(value);
  const quality = record(item?.quality);
  const lines = [`## ${name}`, ""];
  if (!item) return [...lines, "暂无评分。", ""];
  if (item.status !== "ready") {
    lines.push(scoreStates[text(item.status)] || "状态未知", "");
    if (text(item.error)) lines.push(text(item.error), "");
    return lines;
  }

  const total = quality?.total;
  const clarity = record(quality?.clarity);
  const raw = clarity?.score;
  const legacyScore = typeof raw === "number" && Number.isFinite(raw) && raw >= 1 && raw <= 5 ? raw : null;
  if (typeof total === "number" && Number.isFinite(total) && total >= 0 && total <= 100) lines.push(`总分：${total} / 100`, "");
  else if (legacyScore !== null) lines.push(`可理解度：${Math.round(legacyScore / 5 * 1000) / 10} / 100（原分 ${legacyScore} / 5）`, "");
  else lines.push("暂无有效分数。", "");

  const criteria = Array.isArray(quality?.criteria) ? quality.criteria.map(record).filter((item): item is Record<string, unknown> => !!item && typeof item.name === "string") : [];
  if (criteria.length) {
    lines.push("评分准则：");
    for (const criterion of criteria) {
      const points = typeof criterion.points === "number" && Number.isFinite(criterion.points) ? criterion.points : null;
      const criterionScore = typeof criterion.score === "number" && Number.isFinite(criterion.score) ? criterion.score : null;
      lines.push(`- ${text(criterion.id)}${text(criterion.name) ? ` ${text(criterion.name)}` : ""}：${criterionScore === null ? "待核验" : `${criterionScore} / ${points ?? "—"}`} · ${criterionStates[text(criterion.status)] || "状态未知"}${text(criterion.note) ? ` — ${text(criterion.note)}` : ""}`);
    }
    lines.push("");
  }
  const dimensions = record(quality?.dimensions) || record(clarity?.dimensions);
  if (!criteria.length && dimensions) {
    for (const [key, value] of Object.entries(dimensions)) {
      const dimension = record(value); if (!dimension) continue;
      const score = dimension.score;
      const valid = typeof score === "number" && Number.isFinite(score);
      const display = dimension.applicable === false ? "不适用" : valid && legacyScore !== null && score >= 1 && score <= 5 ? `${Math.round(score / 5 * 1000) / 10} / 100（原分 ${score} / 5）` : valid && legacyScore === null && score >= 0 && score <= 100 ? `${score} / 100` : "缺少评分";
      lines.push(`- ${text(dimension.label) || key}：${display}`);
    }
    lines.push("");
  }
  const source = record(quality?.source);
  const imageCoverage = imageCoverageLabel(source?.imageCoverage);
  if (imageCoverage) lines.push(`> ${imageCoverage}。`, "");
  if (source?.truncated === true) lines.push("> 评分输入不完整，分数仅供参考。", "");
  return lines;
}

// 与运行详情共用同一份正文、团队输出和最终总结导出逻辑。
function exportSegments(content: string, details: Record<string, unknown> | null): ConversationSegment[] {
  if (!Array.isArray(details?.productMessages)) {
    const outputs = records(details?.displayEvents).filter(event => ["display.team_output", "display.final_answer"].includes(text(event.type)));
    return conversationSegments(content, outputs);
  }
  const segments: ConversationSegment[] = [];
  for (const message of conversationMessages(content, details)) {
    const teams = message.events.filter(event => event.type === "display.team_output");
    for (const segment of conversationTimeline(message.content, [], teams, [], true)) {
      if (segment.kind === "text") segments.push(segment);
      if (segment.kind === "team") segments.push({ kind: "event", key: segment.key, event: segment.event });
    }
    for (const event of message.events.filter(event => event.type === "display.final_answer")) {
      segments.push({ kind: "event", key: text(event.event_id), event });
    }
  }
  return segments;
}

export function buildRunAnswerMarkdown(run: { answer?: string | null; run?: unknown; executionStatus?: string; status?: string }): string {
  const details = record(record(run.run)?.details);
  const streaming = run.executionStatus === "running" || (!run.executionStatus && run.status === "running");
  const lines: string[] = [];
  const segments = exportSegments(run.answer || "", details);
  let hasBody = false;
  for (const segment of segments) {
    if (segment.kind === "text") {
      const body = normalizeAnswerMarkdown(segment.content, { streaming }).trim();
      if (body) { lines.push(body, ""); hasBody = true; }
      continue;
    }
    const event = segment.event;
    const ended = event.phase === "end" || event.phase === "exit";
    const body = event.phase === "end" && typeof event.content === "string" ? event.content : text(event.delta);
    if (!body.trim()) continue;
    const team = record(event.team);
    lines.push(event.type === "display.final_answer" ? "**最终总结**" : `**团队输出 · ${text(team?.name) || "未命名团队"}**`, "", event.fence_risk === true ? fenced(body) : normalizeAnswerMarkdown(body, { streaming: streaming && !ended }), "");
    hasBody = true;
  }
  if (!hasBody) lines.push(streaming ? "等待服务输出…" : "暂无正文。", "");

  return lines.join("\n");
}

function plainArtifactLinks(value: string): string {
  return value.replace(/!?\[([^\]]*)\]\(([^)\s]+)\)/g, (full, label, href) => {
    if (!/\/minio\//.test(href) && !/\/api\/evaluation\/.*\/artifacts\//.test(href)) return full;
    let filename = "";
    try { filename = decodeURIComponent(new URL(href, "http://local.invalid").pathname.split("/").pop() || ""); } catch { /* 保留原链接。 */ }
    return label && !/^Generated Image$/i.test(label) ? label : filename || label || full;
  });
}

// 只导出可见原文：正文片段、团队输出和最终总结；不写题目、过程、标签或评分。
export function buildRunRawAnswer(run: { answer?: string | null; run?: unknown; runId?: string; executionStatus?: string; status?: string }, { origin = "" } = {}): string {
  const details = record(record(run.run)?.details);
  const segments = exportSegments(run.answer || "", details);
  const artifacts = records(details?.artifacts);
  const clean = artifacts.length ? plainArtifactLinks : (value: string) => value;
  const parts: string[] = [];
  for (const segment of segments) {
    if (segment.kind === "text") {
      const body = clean(segment.content.replace(/\[(?:start|end)\]/gi, "")).trim();
      if (body) parts.push(body);
      continue;
    }
    const event = segment.event;
    const body = event.phase === "end" && typeof event.content === "string" ? event.content : text(event.delta);
    if (body.trim()) parts.push(clean(body).trim());
  }
  if (artifacts.length) {
    parts.push(`文件清单（${artifacts.length} 个）`);
    for (const [index, raw] of artifacts.entries()) {
      const file = record(raw);
      if (!file) continue;
      const name = text(file.name) || `文件 ${index + 1}`;
      const extension = text(file.extension) || name.split(".").pop()?.toLowerCase() || "";
      const type = extension.toUpperCase() || "文件";
      const size = typeof file.size === "number" && Number.isFinite(file.size) ? `${Math.max(1, Math.round(file.size / 1024))} KB` : "";
      const href = origin && run.runId ? `${origin}/api/evaluation/unified/runs/${encodeURIComponent(run.runId)}/artifacts/${index}` : text(file.url);
      parts.push(`${name} [${[type, size].filter(Boolean).join(" · ")}]${href ? ` ${href}` : ""}`);
    }
  }
  return parts.join("\n\n");
}

export function buildRunMarkdown(run: UnifiedRunSnapshot, { readError = "" } = {}): string {
  const native = record(run.run);
  const scenario = isScenarioRun(run);
  const conversation = record(native?.conversation);
  const scores = record(scenario ? conversation?.scores : run.scores);
  const address = serviceAddress(native?.serviceAddress);
  const addressNote = address && native?.serviceAddressSource === "configuration" ? "（当前配置）" : "";
  const lines = ["# 问题", "", run.question || "未记录题目。", "", "# 服务地址", "", `${address || "未记录。"}${addressNote}`, "", "# 正文内容", ""];

  if (run.answerTruncated) lines.push("> 正文已截断。", "");
  if (run.recoveryState === "snapshot_only") lines.push("> 当前为已保存快照，可能不是最新内容。", "");
  if (readError) lines.push(`> 页面读取异常，内容可能不是最新状态：${readError}`, "");

  lines.push(buildRunAnswerMarkdown(run), "");

  lines.push(scenario ? "# 多轮评分" : "# 评分", "");
  const coverage = scenario ? scenarioScoringProgress(conversation?.scoring, scenarioTotalRounds(native)) : null;
  if (coverage) lines.push(`${coverage.completedLabel} · ${coverage.resultLabel}${coverage.stale ? '；对话已更新，请重新评分' : ''}`, "");
  const scoreError = scenario ? text(conversation?.error) : run.scoreError;
  if (scoreError) lines.push(`> 评分错误：${scoreError}`, "");
  const entries = scores ? Object.entries(scores).filter(([key, value]) => Object.hasOwn(scoreNames, key) && record(value)) : [];
  if (!entries.length) lines.push(run.scoringStatus === "ready" ? "暂无评分。" : scoreStates[run.scoringStatus || ""] || "暂无评分。", "");
  else for (const [key, value] of entries) lines.push(...modelReport(scoreNames[key] || key, value));
  return lines.join("\n");
}

export function runMarkdownFilename(runId: string): string {
  const safe = runId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "run";
  return `测评运行-${safe}.md`;
}

export function rawAnswerFilename(runId: string): string {
  const safe = runId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "run";
  return `原始内容-${safe}.txt`;
}
