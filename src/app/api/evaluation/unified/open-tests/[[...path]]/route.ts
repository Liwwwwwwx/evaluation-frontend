import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

async function handle(request: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  const suffix = path.map(encodeURIComponent).join("/");
  const target = `/api/evaluation/unified/open-tests${suffix ? `/${suffix}` : ""}${request.nextUrl.search}`;
  return proxyUnified(request, target, { maxBodyBytes: 128 * 1024 });
}

export function GET(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) { return handle(request, context); }
export function POST(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) { return handle(request, context); }
