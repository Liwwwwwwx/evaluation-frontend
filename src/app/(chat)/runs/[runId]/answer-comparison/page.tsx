import { AnswerComparison } from "@/components/answer-comparison";
import { readQuery, safeInternalPath, type QueryValue } from "@/lib/navigation";

export default async function AnswerComparisonPage({ params, searchParams }: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ from?: QueryValue }>;
}) {
  const [{ runId }, query] = await Promise.all([params, searchParams]);
  const backHref = safeInternalPath(readQuery(query.from), `/runs/${encodeURIComponent(runId)}`);
  return <AnswerComparison key={runId} runId={runId} backHref={backHref} />;
}
