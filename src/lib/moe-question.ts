const moeTestSet = "MOE 专项";
const ordinal = "[0-9０-９零〇一二两三四五六七八九十百千]+";
const roundLabel = `(?:首轮|第\\s*${ordinal}\\s*轮)`;
const caseLabel = `(?:案例\\s*${ordinal}|第\\s*${ordinal}\\s*题)`;
const label = `(?:(?:新版\\s*)?${caseLabel}(?:\\s*${roundLabel})?|${roundLabel})`;
const separator = "[｜|：:，,、·—–-]";
const wrappedLabel = `[【（(]\\s*${label}\\s*[】）)]`;
// 只识别用标点或换行隔开的题头，保留“第二轮加载时的温升”等物理条件。
const prefix = new RegExp(`^(?:(?:${wrappedLabel}\\s*${separator}?|${label}(?:\\s*${separator}|$))\\s*)+`, "u");
const suffix = new RegExp(`(?:\\s*(?:${wrappedLabel}|${separator}\\s*${label}))+$`, "u");
const stripLabels = (text: string) => text.trim().replace(prefix, "").replace(suffix, "").trim();

type QuestionClassification = { testSet?: string | null; serviceKey?: string | null };

export function isMoeQuestion(question: QuestionClassification) {
  return question.testSet === moeTestSet;
}

export function moeQuestionTitle(question: string, confirmedTopic?: string | null) {
  const [heading = "", ...body] = question.split(/[。？！\r\n]+/u).map(line => line.trim()).filter(Boolean);
  const subject = stripLabels(heading);
  const topic = stripLabels(confirmedTopic || "");
  if (subject === heading) return heading || topic || "题目";
  if (topic) return topic;
  if (subject && !/^(?:仅做|只做)/u.test(subject)) return subject;
  return body.map(stripLabels).find(Boolean) || subject || "题目";
}

// 指令式题面先显示要模拟的对象；独立题名沿用原文。
export function moeQuestionCardTitle(question: string, confirmedTopic?: string | null) {
  const title = moeQuestionTitle(question, confirmedTopic);
  const instruction = /^请用[^，。]+?自编(?:一个)?(.+)$/u.exec(title);
  if (!instruction) return title;
  const target = /[，,]\s*(模拟[^，,。]+)/u.exec(instruction[1]);
  return target?.[1] || instruction[1];
}

export function moeQuestionPreview(question: string, title: string) {
  const text = question.trim();
  const firstLine = /^([^。？！\r\n]+)[。？！\r\n]+\s*/u.exec(text);
  const heading = firstLine?.[1].trim() || text;
  const subject = stripLabels(heading);
  const hasHeading = subject !== heading || subject === title;
  const body = firstLine && hasHeading ? text.slice(firstLine[0].length) : text;
  const preview = (body === text && hasHeading ? subject : body).replace(/\s+/gu, " ").trim();
  if (preview === title) return "";
  const chars = Array.from(preview);
  return chars.length > 140 ? chars.slice(0, 140).join("").trimEnd() + "…" : preview;
}

export function questionEditLimit(question: QuestionClassification) {
  if (isMoeQuestion(question)) return 4000;
  return question.serviceKey === "synthesis" ? 200 : 500;
}
