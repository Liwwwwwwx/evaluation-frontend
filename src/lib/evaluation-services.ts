export type EvaluationService = { key: string; label: string; enabled: boolean; supportsInputFiles?: boolean };

// 新建测评只使用独立后端支持的服务；历史记录仍保留各自的服务名称。
export const evaluationServiceCatalog: EvaluationService[] = [
  { key: "alpha-web-material", label: "ALPHA 产品 · 科学材料", enabled: false },
  { key: "alpha-web-ic", label: "ALPHA 产品 · IC 总体设计", enabled: false },
  { key: "alpha-web-research", label: "ALPHA 产品 · 高级研究", enabled: false },
  { key: "mission-material", label: "Mission 主服务", enabled: false },
  { key: "advanced_research", label: "Mission 高级研究", enabled: false },
  { key: "physics-moe", label: "Physics MoE", enabled: false },
  { key: "alpha-rsi", label: "材料配比 RSI", enabled: false },
  { key: "alpha-combined-rsi", label: "配比+制备 RSI", enabled: false },
  { key: "literature", label: "文献检索", enabled: false },
  { key: "literature-aircraft", label: "航空文献", enabled: false },
  { key: "new-material", label: "新材料", enabled: false },
  { key: "new-material-rsi", label: "新材料 RSI", enabled: false },
];

export const historicalServiceLabels: Record<string, string> = { alloy: "合金材料", synthesis: "合成制备", "physics-moe": "Physics MoE", openfoam: "OpenFoam服务", "lean-proof": "数学形式化证明", "self-iteration": "自我迭代" };

export function isEvaluationService(key: string) {
  return ["openfoam", "lean-proof", "self-iteration"].includes(key) || evaluationServiceCatalog.some(item => item.key === key) || /^custom-[a-z0-9][a-z0-9-]{0,62}$/.test(key);
}

export function availableEvaluationServices(items: unknown): EvaluationService[] {
  if (!Array.isArray(items)) return [];
  const services: EvaluationService[] = [];
  for (const item of items) {
    if (!item || item.allowed === false || typeof item.key !== "string" || !isEvaluationService(item.key)) continue;
    const label = (typeof item.label === "string" && item.label.trim()) || evaluationServiceCatalog.find(service => service.key === item.key)?.label;
    if (label) services.push({ key: item.key, label, enabled: item.enabled === true,
      ...(item.supportsInputFiles === true ? { supportsInputFiles: true } : {}) });
  }
  return services;
}

export function evaluationMode(key: string) {
  return key.startsWith("alpha-web-") ? "alpha" : "direct";
}

export function preferredEvaluationService(services: EvaluationService[], current: string) {
  services = services.filter(item => evaluationMode(item.key) === evaluationMode(current));
  return services.find(item => item.key === current && item.enabled)?.key
    || services.find(item => item.key === "mission-material" && item.enabled)?.key
    || services.find(item => item.key === "literature" && item.enabled)?.key
    || services.find(item => item.enabled)?.key || current;
}
