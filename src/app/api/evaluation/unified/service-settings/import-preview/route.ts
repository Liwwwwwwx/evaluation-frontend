import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export function POST(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/unified/service-settings/import-preview", { maxBodyBytes: 512 * 1024 });
}
