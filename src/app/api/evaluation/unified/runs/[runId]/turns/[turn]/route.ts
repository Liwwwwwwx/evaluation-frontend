import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ runId: string; turn: string }> }) {
  const { runId, turn } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(runId)) return NextResponse.json({ error: "运行 ID 不正确" }, { status: 400 });
  if (!/^[\x21-\x7e]{1,128}$/.test(turn)) return NextResponse.json({ error: "追问标识不正确" }, { status: 400 });
  return proxyUnified(request, `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/turns/${encodeURIComponent(turn)}`);
}
