import { BodyReadError, readLimitedBody } from "@/lib/request-body";
import { NextRequest, NextResponse } from "next/server";
import { gzipSync } from "node:zlib";
import { backendOrigin } from "@/lib/evaluation-auth-proxy";

const COMPRESS_MIN_BYTES = 1024;

type RunAction = "answer-comparison" | "conversation-score" | "end" | "reply" | "review" | "review-ai" | "score" | "turns";

export function runAction(action: RunAction) {
  return async (request: NextRequest, { params }: { params: Promise<{ runId: string }> }) => {
    const { runId } = await params;
    if (!/^[a-f0-9-]{36}$/i.test(runId)) {
      // 人工与 AI 复核调用方读取结构化错误，其余入口读取字符串。
      const message = "运行 ID 不正确";
      const error = action === "review" || action === "review-ai"
        ? { ok: false, error: { code: "INVALID_RUN", message } }
        : { error: message };
      return NextResponse.json(error, { status: 400 });
    }
    const path = `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/${action}`;
    return proxyUnified(request, path, action === "review-ai" ? { maxBodyBytes: 2 * 1024 * 1024 } : undefined);
  };
}

export async function proxyUnified(request: NextRequest, path: string, options: {maxBodyBytes?: number} = {}) {
  // 受信服务端带 Authorization 调用时原样透传，由测评后端做最终鉴权；
  // 浏览器跨站请求无法自定义 Authorization 头（会先被预检拦下），跳过会话与同源校验不引入 CSRF 面。
  const authorization = request.headers.get("authorization");
  const session = request.cookies.get("evaluation_session")?.value;
  if (!session && !authorization) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const host = request.headers.get("host");
  const origin = host ? `${request.nextUrl.protocol}//${host}` : "";
  const headers = new Headers({ Accept: path.endsWith("/events") ? "text/event-stream" : "application/json" });
  if (session) headers.set("Cookie", `evaluation_session=${session}`);
  // 令牌头对 GET 与 POST 一视同仁地转发，凭据是否有效始终由后端判定。
  if (authorization) headers.set("Authorization", authorization);
  let body: string | undefined;
  if (request.method === "POST") {
    if (!authorization) {
      if (!origin || request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
      const key = request.headers.get("Idempotency-Key") || "";
      if (!/^[\x21-\x7e]{1,128}$/.test(key)) return NextResponse.json({ error: "幂等键无效" }, { status: 400 });
    }
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return NextResponse.json({ error: "请求格式无效" }, { status: 415 });
    try {
      body = await readLimitedBody(request, options.maxBodyBytes || 16 * 1024);
    } catch (error) {
      if (error instanceof BodyReadError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
    if (!authorization) headers.set("Origin", origin);
    headers.set("Content-Type", "application/json");
    if (!authorization) headers.set("Idempotency-Key", request.headers.get("Idempotency-Key") || "");
  } else if (request.method !== "GET") {
    // 删除等无正文的写操作同样带上来源，供后端做同源校验。
    if (!authorization) {
      if (!origin || request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
      headers.set("Origin", origin);
    }
  }
  try {
    const upstream = await fetch(new URL(path, backendOrigin()), { method: request.method, headers, body, cache: "no-store", redirect: "error", signal: request.signal });
    const contentType = upstream.headers.get("content-type") || "application/json";
    const responseHeaders = new Headers({ "Content-Type": contentType, "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
    for (const name of ["Content-Disposition", "Content-Security-Policy", "X-Content-Type-Options"]) { const value = upstream.headers.get(name); if (value) responseHeaders.set(name, value); }
    const stream = path.endsWith("/events") || contentType.toLowerCase().includes("text/event-stream");
    const gzip = !stream && request.method !== "HEAD" && /application\/json/i.test(contentType)
      && /\bgzip\b/i.test(request.headers.get("accept-encoding") || "");
    if (gzip) {
      const body = Buffer.from(await upstream.arrayBuffer());
      if (body.length >= COMPRESS_MIN_BYTES) {
        const compressed = gzipSync(body);
        responseHeaders.set("Content-Encoding", "gzip");
        responseHeaders.set("Vary", "Accept-Encoding");
        responseHeaders.set("Content-Length", String(compressed.length));
        return new Response(compressed, { status: upstream.status, headers: responseHeaders });
      }
      return new Response(body, { status: upstream.status, headers: responseHeaders });
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch { return NextResponse.json({ error: "测评服务暂时不可用，请稍后重试。" }, { status: 503 }); }
}
