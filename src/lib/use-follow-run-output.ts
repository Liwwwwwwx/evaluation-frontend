"use client";

import { useLayoutEffect, useRef } from "react";

export function isRunOutputActive(status?: string, executionStatus?: string) {
  return status === "queued" || (status === "running" && (!executionStatus || executionStatus === "running"));
}

// 距底部 8px 内视为贴底；用户向上滚开后停止自动跟随，回到底部再恢复。
const FOLLOW_THRESHOLD = 8;

// 仅运行期间跟随对话区域；用户向上翻阅时保留其滚动位置。
export function useFollowRunOutput(runId: string | undefined, active: boolean, answer: string | undefined, details: unknown) {
  const container = useRef<HTMLDivElement>(null);
  const previous = useRef<{ runId: string | undefined; active: boolean }>({ runId: undefined, active: false });
  const stick = useRef(true);
  const listener = useRef<{ node: HTMLDivElement; remove: () => void } | null>(null);

  // 容器在运行数据加载后才挂载，这里每次渲染检查节点是否已出现。
  useLayoutEffect(() => {
    const node = container.current;
    if (listener.current?.node === node) return;
    listener.current?.remove();
    listener.current = null;
    if (!node) return;
    const onScroll = () => {
      stick.current = node.scrollHeight - node.clientHeight - node.scrollTop <= FOLLOW_THRESHOLD;
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    listener.current = { node, remove: () => node.removeEventListener("scroll", onScroll) };
  });

  useLayoutEffect(() => () => {
    listener.current?.remove();
    listener.current = null;
  }, []);

  useLayoutEffect(() => {
    if (previous.current.runId !== runId) stick.current = true;
    const wasActive = previous.current.runId === runId && previous.current.active;
    if ((active || wasActive) && stick.current && container.current) container.current.scrollTop = container.current.scrollHeight;
    previous.current = { runId, active };
  }, [runId, active, answer, details]);

  useLayoutEffect(() => {
    const node = container.current;
    if (!active || !node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stick.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [runId, active]);

  return container;
}
