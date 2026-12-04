import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  if (!/^[a-f0-9]{64}$/.test(fileId)) return NextResponse.json({ error: "文件不存在" }, { status: 404 });
  return proxyUnified(request, `/api/evaluation/unified/input-files/${fileId}`);
}
