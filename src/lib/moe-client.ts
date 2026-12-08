import { useEffect, useState } from "react";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";

const api = "/api/evaluation/unified/moe";
export const explainError = (error: unknown) => describeError(error, "请求失败，请稍后重试");

export class MoeRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(api + path, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new MoeRequestError(typeof data?.error === "string" ? data.error : data?.error?.message || "专项服务暂不可用，请稍后重试", response.status);
  return data as T;
}

export function post<T>(path: string, body: unknown, key = createRequestKey()) {
  return request<T>(path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body) });
}

export function useData<T>(path: string, refresh: number, poll?: (item: T) => boolean) {
  const [result, setResult] = useState<{ path: string; refresh: number; data: T } | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const item = await request<T>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult({ path, refresh, data: item });
        setFailure(null);
        if (poll?.(item)) timer = setTimeout(load, 5000);
      } catch (error) {
        if (!controller.signal.aborted) setFailure({ path, message: explainError(error) });
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, refresh, poll]);
  return { current: result?.path === path && result.refresh === refresh, data: result?.path === path ? result.data : null, error: failure?.path === path ? failure.message : "" };
}
