import { NextRequest, NextResponse } from "next/server";
import { proxyUnified } from "@/lib/unified-evaluation-proxy";

type Context = { params: Promise<{ action?: string[] }> };
const base = "/api/evaluation/unified/moe";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const notFound = () => NextResponse.json({ error: "专项接口不存在" }, { status: 404 });

export async function GET(request: NextRequest, context: Context) {
  const { action = [] } = await context.params;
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
  if (action.length !== 1 || !["import", "settings", "batches", "single-runs", "extract-document", "import-document", "signals", "evolution-cases", "evolution-proposals"].includes(action[0])) return notFound();
  const maxBodyBytes = action[0] === "import" ? 2 * 1024 * 1024 : action[0].endsWith("-document") ? 32 * 1024 * 1024 : 4096;
  return proxyUnified(request, `${base}/${action[0]}`, { maxBodyBytes });
}
