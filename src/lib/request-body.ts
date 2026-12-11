const BODY_READ_TIMEOUT_MS = 30_000;

export class BodyReadError extends Error {
  get code() {
    if (this.status === 413) return "REQUEST_TOO_LARGE";
    if (this.status === 408) return "REQUEST_TIMEOUT";
    return "INVALID_INPUT";
  }

  constructor(public status: number, message: string) { super(message); }
}

export async function readLimitedBody(request: Request, maxBytes: number): Promise<string> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    void request.body?.cancel().catch(() => {});
    throw new BodyReadError(400, "请求长度无效");
  }
  if (length !== null && Number(length) > maxBytes) {
    void request.body?.cancel().catch(() => {});
    throw new BodyReadError(413, "请求内容过大");
  }
  if (request.signal.aborted) {
    void request.body?.cancel().catch(() => {});
    throw new BodyReadError(400, "请求已取消");
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  const interrupted = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BodyReadError(408, "请求正文接收超时，请重试")), BODY_READ_TIMEOUT_MS);
    onAbort = () => reject(new BodyReadError(400, "请求已取消"));
    request.signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([interrupted, (async () => {
      let size = 0;
      let buffer = Buffer.alloc(0);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const nextSize = size + value.byteLength;
        // Content-Length 可缺失或伪造，始终按实际收到的字节数限制。
        if (nextSize > maxBytes) throw new BodyReadError(413, "请求内容过大");
        // 合并到有界缓冲区，避免大量极小分块的数组和对象开销绕过内存限制。
        if (nextSize > buffer.length) {
          const grown = Buffer.alloc(Math.min(maxBytes, Math.max(nextSize, buffer.length * 2, 1024)));
          buffer.copy(grown, 0, 0, size);
          buffer = grown;
        }
        buffer.set(value, size);
        size = nextSize;
      }
      return new TextDecoder().decode(buffer.subarray(0, size));
    })()]);
  } catch (error) {
    // 不等待底层取消完成，避免异常或恶意慢流拖住错误响应。
    void reader.cancel().catch(() => {});
    throw error instanceof BodyReadError ? error : new BodyReadError(400, "请求正文读取失败");
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}
