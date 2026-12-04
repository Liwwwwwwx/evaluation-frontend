import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";
export async function GET(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/unified/daily-reports/email-settings");
}
export async function POST(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/unified/daily-reports/email-settings");
}
