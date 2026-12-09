import { NextRequest } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

function handle(request: NextRequest) {
  return proxyUnified(request, "/api/evaluation/unified/product-account", { maxBodyBytes: 8192 });
}

export { handle as GET, handle as POST, handle as DELETE };
