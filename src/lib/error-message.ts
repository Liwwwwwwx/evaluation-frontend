const NETWORK_ERROR = /^(failed to fetch|load failed|networkerror|network error|fetch failed|network request failed)$/i;

export function describeError(error: unknown, fallback = "操作失败，请稍后重试。") {
  if (!(error instanceof Error)) return fallback;
  const message = error.message.trim();
  if (!message) return fallback;
  if (NETWORK_ERROR.test(message)) return "无法连接服务，请检查网络后重试。";
  return message;
}
