import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

type Context = { params: Promise<{ action?: string[] }> };
const base = "/api/evaluation/unified/moe";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const proposalId = /^evo-[a-zA-Z0-9_-]{1,100}$/;
const notFound = () => NextResponse.json({ error: "专项接口不存在" }, { status: 404 });

export async function GET(request: NextRequest, context: Context) {
  const { action = [] } = await context.params;
  if (action[0] === "approvals") {
    if (action.length === 1) {
      const query = new URLSearchParams();
      for (const key of ["page", "filter"]) {
        const value = request.nextUrl.searchParams.get(key);
        if (value) query.set(key, value);
      }
      return proxyUnified(request, `${base}/approvals?${query}`);
    }
    if (action.length === 2 && (action[1] === "pending-count" || proposalId.test(action[1]))) return proxyUnified(request, `${base}/approvals/${action[1]}`);
    return notFound();
  }
  if (!action.length) {
    const query = new URLSearchParams();
    for (const key of ["page", "historyPage", "history"]) {
      const value = request.nextUrl.searchParams.get(key);
      if (value) query.set(key, value);
    }
    return proxyUnified(request, `${base}?${query}`);
  }
  if (action.length === 3 && action[0] === "batches" && UUID.test(action[1]) && action[2] === "signals") return proxyUnified(request, `${base}/batches/${action[1]}/signals`);
  if (action.length === 1 && action[0] === "signals") return proxyUnified(request, `${base}/signals?${request.nextUrl.searchParams.toString()}`);
  if (action.length === 1 && action[0] === "evolution-proposals") return proxyUnified(request, `${base}/evolution-proposals?${request.nextUrl.searchParams.toString()}`);
  if (action.length === 1 && action[0] === "evolution-catalog") return proxyUnified(request, `${base}/evolution-catalog`);
  if (action.length !== 2 || action[0] !== "batches" || !UUID.test(action[1])) return notFound();
  return proxyUnified(request, `${base}/batches/${action[1]}`);
}

export async function POST(request: NextRequest, context: Context) {
  const { action = [] } = await context.params;
  if (action.length === 3 && action[0] === "approvals" && proposalId.test(action[1]) && ["approve", "reject", "fusion-approve", "fusion-reject"].includes(action[2])) {
    return proxyUnified(request, `${base}/${action.join("/")}`, { maxBodyBytes: 4096 });
  }
  if (action.length !== 1 || !["import", "settings", "batches", "single-runs", "extract-document", "import-document", "evolution-cases", "evolution-proposals"].includes(action[0])) return notFound();
  const maxBodyBytes = action[0] === "import" ? 2 * 1024 * 1024 : action[0].endsWith("-document") ? 32 * 1024 * 1024 : 4096;
  return proxyUnified(request, `${base}/${action[0]}`, { maxBodyBytes });
}
