import type { Catalog, Config, Pending, Scheme } from "./batch-scheme";
import { createRequestKey } from "./request-key";
import type { BatchComparison, BatchDetail, BatchSummary, RunBrief } from "@/lib/batch-types";

const BASE = "/api/evaluation/unified/batches";

const SCHEMES = "/api/evaluation/unified/batch-schemes";

type QueryValue = string | number | undefined | null;

function query(params: Record<string, QueryValue>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  return search.toString();
}

async function request<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof value?.error === "string" ? value.error : value?.error?.message || value?.error?.code || (options.method === "POST" ? "操作失败" : "批次数据读取失败。");
    throw Object.assign(new Error(message), { status: response.status });
  }
  return value as T;
}

function read<T>(url: string, signal?: AbortSignal) {
  return request<T>(url, { signal });
}

function post<T>(url: string, body: unknown, key = createRequestKey()) {
  return request<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
}

export async function fetchSchemeCatalog(signal?: AbortSignal) {
  const catalog = await read<Catalog>(SCHEMES, signal);
  if (!catalog || typeof catalog !== "object" || !("nightlyEnabled" in catalog) || !Array.isArray(catalog.items) || !catalog.defaultConfig?.services) {
    throw new Error("后端版本尚未更新，暂无法管理个人批次配置。");
  }
  return catalog;
}

export function changeScheme(action: "remove" | "setNightly", { id, version }: Scheme) {
  return post(SCHEMES, { action, id, version });
}

export async function saveScheme(data: { id?: string; version: number; name: string; isNightly: boolean; config: Config }) {
  const { item } = await post<{ item: Scheme }>(SCHEMES, data);
  if (!item?.id) throw new Error("未能确认保存结果，请刷新列表查看。");
  return item;
}

export async function launchBatch({ key, config, schemeId, schemeVersion }: Pending) {
  const result = await post<{ batchId: string }>(`${SCHEMES}/run`, { config, schemeId, schemeVersion }, key);
  if (typeof result.batchId !== "string" || !result.batchId) throw new Error("发起结果不完整，请使用原请求重试。");
  return result.batchId;
}

export async function fetchBatchList(params: { source?: string; state?: string; from?: string; to?: string; schemeId?: string; page: number; pageSize: number }, signal?: AbortSignal) {
  const queryString = query(params);
  return read<{ items: BatchSummary[]; total: number; page: number; pageSize: number; storageReady: boolean; schemeFilterApplied?: boolean }>(`${BASE}${queryString ? `?${queryString}` : ""}`, signal);
}

export async function fetchBatchDetail(batchId: string, signal?: AbortSignal) {
  return read<BatchDetail>(`${BASE}/${encodeURIComponent(batchId)}`, signal);
}

export async function fetchBatchRuns(batchId: string, params: { serviceKey?: string; status?: string; execution?: string; sort?: string; page: number; pageSize: number }, signal?: AbortSignal) {
  const queryString = query(params);
  return read<{ batchId: string; items: RunBrief[]; total: number; page: number; pageSize: number }>(`${BASE}/${encodeURIComponent(batchId)}/runs${queryString ? `?${queryString}` : ""}`, signal);
}

export async function fetchBatchComparison(batchId: string, against = "previous", signal?: AbortSignal) {
  const queryString = query({ against });
  return read<BatchComparison>(`${BASE}/${encodeURIComponent(batchId)}/comparison${queryString ? `?${queryString}` : ""}`, signal);
}
