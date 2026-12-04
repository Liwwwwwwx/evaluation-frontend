"use client";

import { useEffect, useState } from "react";

export type GenerationScenario = { id: string; name: string; questionKind?: "composition" | "manufacturing" };
type GenerationService = { key: string; label: string; adapterKey: string; scenarios: GenerationScenario[] };

export function useGenerationServices(active = true) {
  const [services, setServices] = useState<GenerationService[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function load() {
      setError("");
      try {
        const response = await fetch("/api/question-bank/generation-services", { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.items)) throw new Error("出题配置读取失败");
        if (!controller.signal.aborted) setServices(result.items);
      } catch {
        if (!controller.signal.aborted) { setServices([]); setError("无法读取出题配置"); }
      }
    }
    void load();
    return () => controller.abort();
  }, [active, revision]);
  return { services, error, retry: () => setRevision(value => value + 1) };
}
