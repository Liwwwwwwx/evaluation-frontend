import { MoeApprovals } from "@/components/moe-approvals";
import { readQuery, type QueryValue } from "@/lib/navigation";

export default async function MoeApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, QueryValue>> }) {
  const id = readQuery((await searchParams).proposal);
  return <MoeApprovals initialId={id && /^evo-[a-zA-Z0-9_-]{1,100}$/.test(id) ? id : ""} />;
}
