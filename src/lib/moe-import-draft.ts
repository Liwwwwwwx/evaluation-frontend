export type ExtractedCriterion = { id?: string; name: string; category: string; description: string; howToJudge: string; source: string | null; points?: number | null; verification?: unknown };
export type ExtractedRequirement = { id?: string; requirement: string; critical: boolean; source: string };
export type ExtractedStandard = { domain: string; taskType: string; explicitRequirements: ExtractedRequirement[]; evaluationCriteria: ExtractedCriterion[]; missingInformation: string[]; verification?: unknown };
export type ExtractedCase = { title: string; domainKey: string; question: string; standard: ExtractedStandard };

export type MoeImportDraft = {
  filename: string;
  content: string;
  model: string | null;
  cases: ExtractedCase[];
  domains: Record<string, string>;
  maxQuestionLength: number;
};

// 识别结果和原文档只保留在内存中：确认页刷新或关闭后失效，需重新上传。
let draft: MoeImportDraft | null = null;

export function saveMoeImportDraft(next: MoeImportDraft) { draft = next; }
export function readMoeImportDraft() { return draft; }
export function clearMoeImportDraft() { draft = null; }

export const moeImportNoticeKey = "evaluation-moe-import-notice";
