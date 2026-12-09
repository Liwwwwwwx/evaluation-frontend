import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

export function GET(request: NextRequest) {
  const params = new URLSearchParams();
  const service = request.nextUrl.searchParams.get("service");
  const days = request.nextUrl.searchParams.get("days");
  if (service) params.set("service", service);
  if (days) params.set("days", days);
  return proxyUnified(request, `/api/evaluation/unified/service-profile${params.size ? `?${params}` : ""}`);
}
