import { MoeWorkspace } from "@/components/moe-workspace";
import { pageNumber, readQuery, type QueryValue } from "@/lib/navigation";

export default async function MoePage({ searchParams }: { searchParams: Promise<Record<string, QueryValue>> }) {
  const query = await searchParams;
  return <MoeWorkspace view={readQuery(query.tab) === "history" ? "history" : "questions"}
    page={pageNumber(readQuery(query.page))} historyPage={pageNumber(readQuery(query.historyPage))}
    autoUpload={readQuery(query.upload) === "1"} />;
}
