const labels: Record<string, string> = { queued: "排队中", paused: "已暂停", running: "运行中", scoring: "评分中", done: "已结束", cancelled: "已取消", error: "失败" };

export function isTerminalRun(status?: string) {
  return ["done", "error", "cancelled", "paused"].includes(status || "");
}

export function isUncertainRun(status?: string, recoveryState?: string) {
  return recoveryState === "snapshot_only" && ["queued", "running", "scoring"].includes(status || "");
}

export function runStatusLabel(status?: string, recoveryState?: string) {
  return isUncertainRun(status, recoveryState) ? "状态待确认" : labels[status || ""] || "状态未知";
}

const RUN_TITLE_MAX = 32;

export function runTitle(question?: string | null) {
  const chars = Array.from(question || "");
  return chars.length > RUN_TITLE_MAX ? `${chars.slice(0, RUN_TITLE_MAX).join("")}…` : chars.join("");
}

type RunTiming = { startedAt?: string | null; finishedAt?: string | null };

function formatDuration(seconds: number) {
  if (seconds === 0) return "不到 1 秒";
  const parts = [[Math.floor(seconds / 3600), "小时"], [Math.floor(seconds % 3600 / 60), "分"], [seconds % 60, "秒"]] as const;
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value} ${unit}`).join(" ");
}

export function formatRunElapsed(startedAt?: string | null, now = Date.now()) {
  if (!startedAt) return null;
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return null;
  const seconds = Math.floor(Math.max(0, now - started) / 1000);
  return formatDuration(seconds);
}

export function formatRunTotalDuration(timing?: RunTiming | null) {
  if (!timing?.startedAt || !timing.finishedAt) return null;
  const elapsedMs = Date.parse(timing.finishedAt) - Date.parse(timing.startedAt);
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  return formatDuration(Math.floor(elapsedMs / 1000));
}
