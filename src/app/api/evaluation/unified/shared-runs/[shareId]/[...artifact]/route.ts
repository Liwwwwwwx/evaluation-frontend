import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const TURN_ID = /^[\x21-\x7e]{1,128}$/;

export async function GET(request: NextRequest, { params }: { params: Promise<{ shareId: string; artifact: string[] }> }) {
  const { shareId, artifact } = await params;
  const part = artifact.join("/");
  const match = /^(?:turns\/([^/]+)\/)?artifacts\/(\d{1,3})$/.exec(part);
  let turnId = match?.[1] || "";
  try { turnId = turnId ? decodeURIComponent(turnId) : ""; } catch { turnId = ""; }
  if (!UUID.test(shareId) || !match || (match[1] && !TURN_ID.test(turnId))) {
    return NextResponse.json({ error: "分享文件不存在" }, { status: 404 });
  }
  return proxyUnified(request, `/api/evaluation/unified/shared-runs/${shareId}/${part}`);
}
