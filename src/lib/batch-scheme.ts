import { SERVICE_LABELS } from "./batch-types";
import { isEvaluationService } from "./evaluation-services";

export type NumberInput = number | "";
export type Config<T extends NumberInput = NumberInput> = {
  services: Record<string, T>;
  rsiManufacturingCount?: T;
  includeNewMaterial?: boolean;
  concurrency?: Record<string, T>;
};
export type Scheme = {
  id: string;
  name: string;
  version: number;
  isNightly: boolean;
  createdBy: string | null;
  updatedAt: string;
  config: Config<number>;
};
export type SchemeList = {
  userId: string;
  storageReady: boolean;
  canManage: boolean;
  canSetNightly: boolean;
  canRun: boolean;
  defaultConfig?: Config<number>;
  enabledServices?: string[];
  serviceLabels?: Record<string, string>;
  concurrencyCaps?: Record<string, number> | null;
  items: Scheme[];
  nightly: { id?: string; name: string; version: number } | null;
  nightlyEnabled: boolean | null;
};
export type Catalog = SchemeList & { defaultConfig: Config<number> };
export type Pending = {
  key: string;
  config: Config;
  schemeId: string | null;
  schemeVersion: number | null;
  schemeName?: string;
};
export type SchemeAction = "create" | "edit" | "editDefault" | "launch";

export function capsOf(catalog: Pick<Catalog, "concurrencyCaps"> | null): Record<string, number> { return { "literature-aircraft": 1, ...catalog?.concurrencyCaps }; }
export function numberInput(value: string): NumberInput { return value === "" ? "" : Number(value); }
export function countOf(value: NumberInput | undefined) { return Number(value) || 0; }
export function enabledService(config: Config, key: string) { return countOf(config.services[key]) > 0 || (key === "alpha-combined-rsi" && countOf(config.rsiManufacturingCount) > 0); }
export function normalizeConfig(input: Config, defaults: Config): Config {
  const raw = input as { services?: Record<string, unknown>; rsiManufacturingCount?: NumberInput; includeNewMaterial?: boolean; concurrency?: Record<string, NumberInput> };
  const services: Record<string, NumberInput> = {};
  for (const key of new Set([...Object.keys(defaults.services), ...Object.keys(raw.services || {})])) {
    if (!isEvaluationService(key)) continue;
    const value = raw.services?.[key];
    services[key] = key === "new-material" && !raw.includeNewMaterial ? 0 : value && typeof value === "object"
      ? countOf((value as { aviation?: NumberInput }).aviation) + countOf((value as { synthesis?: NumberInput }).synthesis)
      : typeof value === "number" || value === "" ? value : 0;
  }
  return { services, rsiManufacturingCount: raw.rsiManufacturingCount ?? 0, ...(raw.includeNewMaterial ? { includeNewMaterial: true } : {}), concurrency: raw.concurrency };
}
export function effectiveConcurrency(config: Config, caps: Record<string, number>, key: string) {
  const cap = caps[key] ?? 5;
  return Math.min(countOf(config.concurrency?.[key]) || cap, cap);
}
export function withConcurrency(config: Config, caps: Record<string, number>): Config {
  return { ...config, concurrency: Object.fromEntries(Object.keys(config.services).map(key => [key, effectiveConcurrency(config, caps, key)])) };
}

const serviceOrder = Object.keys(SERVICE_LABELS);

export function schemeServices(config: Config) {
  const keys = new Set(Object.keys(config.services));
  if (countOf(config.rsiManufacturingCount) > 0) keys.add("alpha-combined-rsi");
  return [...keys]
    .filter(key => isEvaluationService(key) && enabledService(config, key))
    .sort((a, b) => serviceOrder.indexOf(a) - serviceOrder.indexOf(b));
}

export function totalOf(config: Config) {
  return Object.entries(config.services).reduce((sum, [key, amount]) =>
    sum + (isEvaluationService(key) ? countOf(amount) : 0), 0) + countOf(config.rsiManufacturingCount);
}

export function validCount(value: NumberInput) {
  return value !== "" && Number.isInteger(value) && value >= 0 && value <= 100;
}

export function schemeSummary(config: Config) {
  const count = (key: string) => countOf(config.services[key]);
  const total = totalOf(config);
  const commonCount = Math.min(count("alpha-rsi"), count("alpha-combined-rsi"));
  const commonMaterialCount = Math.min(count("new-material"), count("new-material-rsi"));
  const generated = total - commonCount - commonMaterialCount;
  const overServiceLimit = count("alpha-combined-rsi") + countOf(config.rsiManufacturingCount) > 100;
  const counts = [...Object.values(config.services), config.rsiManufacturingCount ?? 0];
  const incompleteServices = counts.includes("");
  const invalidCounts = counts.some(value => value !== "" && !validCount(value));
  const incompleteConcurrency = Object.values(config.concurrency || {}).some(value => value === "" || value === 0);
  const valid = total > 0 && total <= 400 && !overServiceLimit && !invalidCounts && !incompleteServices && !incompleteConcurrency;
  return { total, generated, commonCount, commonMaterialCount, overServiceLimit, incompleteServices, invalidCounts, incompleteConcurrency, valid };
}

export function schemePermissions(item: Scheme, catalog: SchemeList) {
  const own = item.createdBy === catalog.userId;
  return {
    own,
    edit: own && catalog.canManage,
    launch: own && catalog.canRun,
    setNightly: !item.isNightly && catalog.canSetNightly,
    remove: own && catalog.canManage && !item.isNightly,
  };
}
