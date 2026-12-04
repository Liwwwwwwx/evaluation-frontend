import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export async function GET(request: NextRequest, { params }: { params: Promise<{ runId: string; turn: string; index: string }> }) {
  const { runId, turn, index } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(runId) || !/^[1-9]\d{0,8}$/.test(turn) || Number(turn) < 2 || !/^\d{1,3}$/.test(index)) return NextResponse.json({ error: "产物标识无效" }, { status: 400 });
  return proxyUnified(request, `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/turns/${turn}/artifacts/${index}`);
}
