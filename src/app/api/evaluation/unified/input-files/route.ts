import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

function handle(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/unified/input-files", { maxBodyBytes: Math.ceil(4 * 1024 * 1024 / 3) * 4 + 4096 });
}

export { handle as GET, handle as POST };
