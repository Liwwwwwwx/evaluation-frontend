import { QuestionBank } from "@/components/question-bank";
import { pageNumber, readQuery } from "@/lib/navigation";

type QueryValue = string | string[] | undefined;

export default async function QuestionBankPage({ searchParams }: { searchParams: Promise<Record<string, QueryValue>> }) {
  const query = await searchParams;
  const kind = readQuery(query.source);
  const source = kind === "random" || kind === "fixed" || kind === "scenario" ? kind : "all";
  const search = readQuery(query.q) || "";
  const domain = readQuery(query.domain) || "";
  const testSet = readQuery(query.testSet) || "";
  const page = pageNumber(readQuery(query.page));
  return <QuestionBank key={JSON.stringify([source, search, domain, testSet, page])} initialSource={source} initialSearch={search} initialDomain={domain} initialTestSet={testSet} initialPage={page} />;
}

