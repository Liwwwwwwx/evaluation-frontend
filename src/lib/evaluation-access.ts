export const evaluationModeLabels = {
  read_only: "仅查看",
  single: "单轮测评",
  multi: "多轮测评",
} as const;

export type EvaluationAccess = {
  mode: keyof typeof evaluationModeLabels;
  serviceKeys: string[];
  allowManualBatch: boolean;
};

export function canEvaluateQuestion(access: EvaluationAccess | undefined, question: { serviceKey?: string | null; applicableServices?: string[] | null }) {
  if (!access) return true;
  if (access.mode === "read_only") return false;
  if (question.serviceKey) return access.serviceKeys.includes(question.serviceKey);
  const applicable = question.applicableServices || [];
  return access.serviceKeys.some(key => !applicable.length || applicable.includes(key));
}
