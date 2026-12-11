import { readQuery, safeInternalPath, type QueryValue } from "@/lib/navigation";
import { notFound, redirect } from "next/navigation";

export default async function OpenTestDetailPage({ params, searchParams }: { params: Promise<{ setId: string }>; searchParams: Promise<Record<string, QueryValue>> }) {
  const { setId } = await params;
  if (!/^[a-f0-9-]{8,40}$/i.test(setId)) notFound();
  const query = await searchParams;
  const questionId = readQuery(query.question);
  if (questionId) {
    const datasetVersion = readQuery(query.datasetVersion) || "open-v1";
    const from = safeInternalPath(readQuery(query.from), "/question-bank");
    redirect(`/question-bank/${encodeURIComponent(questionId)}?datasetVersion=${encodeURIComponent(datasetVersion)}&from=${encodeURIComponent(from)}`);
  }
  redirect("/batches?source=open&tab=batches");
}
