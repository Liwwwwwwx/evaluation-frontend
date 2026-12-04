"use client";

import { useEffect, useSyncExternalStore } from "react";
import { request } from "@/lib/moe-client";

type PendingCount = number | null | "unavailable";
let count: PendingCount = null;
let readVersion = 0;
let active: AbortController | null = null;
const listeners = new Set<() => void>();

function publish(value: PendingCount) {
  if (count === value) return;
  count = value;
  for (const listener of listeners) listener();
}

export async function refreshPendingCount() {
  if (active || document.hidden) return;
  const controller = new AbortController();
  active = controller;
  try {
    const result = await request<{ count: number }>("/approvals/pending-count", { signal: controller.signal });
    if (!Number.isSafeInteger(result.count) || result.count < 0) throw new Error("无效的待审批数量");
    if (!controller.signal.aborted) {
      readVersion++;
      publish(result.count);
    }
  } catch {
    if (!controller.signal.aborted) publish("unavailable");
  } finally {
    if (active === controller) active = null;
  }
}

export function getPendingCountVersion() { return readVersion; }

export function reconcileApprovalDecision(leftQueue: boolean, versionAtSubmit: number) {
  // 先作废审批前开始的读取，避免它覆盖已确认的状态变化。
  active?.abort();
  active = null;
  if (leftQueue && readVersion === versionAtSubmit && typeof count === "number") publish(Math.max(0, count - 1));
  void refreshPendingCount();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const snapshot = () => count;
const serverSnapshot = () => null;
export function usePendingApprovalCount() {
  useEffect(() => {
    void refreshPendingCount();
    const timer = window.setInterval(refreshPendingCount, 30000);
    document.addEventListener("visibilitychange", refreshPendingCount);
    window.addEventListener("focus", refreshPendingCount);
    window.addEventListener("pageshow", refreshPendingCount);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshPendingCount);
      window.removeEventListener("focus", refreshPendingCount);
      window.removeEventListener("pageshow", refreshPendingCount);
    };
  }, []);
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
