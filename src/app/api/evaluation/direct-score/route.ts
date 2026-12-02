import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export async function POST(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/direct-score", { maxBodyBytes: 20 * 1024 * 1024 });
}
