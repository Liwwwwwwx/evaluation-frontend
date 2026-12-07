import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export async function GET(request: NextRequest, { params }: { params: Promise<{ shareId: string; artifact: string[] }> }) {
  const { shareId, artifact } = await params;
  const part = artifact.join("/");
  const match = /^(?:turns\/([^/]+)\/)?artifacts\/(\d{1,3})$/.exec(part);
  if (!UUID.test(shareId) || !match || (match[1] && !UUID.test(match[1]))) {
    return NextResponse.json({ error: "分享文件不存在" }, { status: 404 });
  }
  return proxyUnified(request, `/api/evaluation/unified/shared-runs/${shareId}/${part}`);
}
