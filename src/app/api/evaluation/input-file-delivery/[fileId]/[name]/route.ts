import { NextRequest, NextResponse } from "next/server";
import { backendOrigin } from "@/lib/evaluation-auth-proxy";

async function handle(request: NextRequest, { params }: { params: Promise<{ fileId: string; name: string }> }) {
  const { fileId, name } = await params;
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(fileId) || !/^[a-f0-9]{64}\.\d{13}\.[a-f0-9]{64}$/.test(token)) {
    return NextResponse.json({ error: "文件不存在或无法访问" }, { status: 404 });
  }
  try {
    const url = new URL(`/api/evaluation/input-file-delivery/${fileId}/${encodeURIComponent(name)}`, backendOrigin());
    url.searchParams.set("token", token);
    const upstream = await fetch(url, { method: request.method, cache: "no-store", redirect: "error", signal: request.signal });
    const headers = new Headers({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    for (const key of ["Content-Type", "Content-Length", "Content-Disposition", "Content-Security-Policy", "X-Content-Type-Options"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ error: "附件暂无法下载" }, { status: 503 });
  }
}

export { handle as GET, handle as HEAD };
