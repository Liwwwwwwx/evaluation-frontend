import { notFound } from "next/navigation";
import { MoeBatchDetail } from "@/components/moe-workspace";
import { readQuery, safeInternalPath, type QueryValue } from "@/lib/navigation";

export default async function MoeBatchPage({ params, searchParams }: { params: Promise<{ batchId: string }>; searchParams: Promise<Record<string, QueryValue>> }) {
  const { batchId } = await params;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(batchId)) notFound();
  const from = safeInternalPath(readQuery((await searchParams).from), "/moe?tab=history");
  return <MoeBatchDetail batchId={batchId} backHref={from === "/moe" || from.startsWith("/moe?") ? from : "/moe?tab=history"} />;
}
