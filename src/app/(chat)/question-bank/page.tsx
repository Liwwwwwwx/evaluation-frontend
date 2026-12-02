import { QuestionBank } from "@/components/question-bank";
import { pageNumber, readQuery } from "@/lib/navigation";

type QueryValue = string | string[] | undefined;

export default async function QuestionBankPage({ searchParams }: { searchParams: Promise<Record<string, QueryValue>> }) {
  const query = await searchParams;
  const source = readQuery(query.source) === "random" ? "random" : "fixed";
  const search = readQuery(query.q) || "";
  const domain = readQuery(query.domain) || "";
  const testSet = readQuery(query.testSet) || "";
  const page = pageNumber(readQuery(query.page));
  const status = readQuery(query.status) === "retired" ? "retired" : "active";
  return <QuestionBank key={JSON.stringify([source, search, domain, testSet, page, status])} initialSource={source} initialSearch={search} initialDomain={domain} initialTestSet={testSet} initialPage={page} initialStatus={status} />;
}

