import { notFound } from "next/navigation";
import { OpenTestDetail } from "@/components/open-tests";

export default async function OpenTestDetailPage({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  if (!/^[a-f0-9-]{8,40}$/i.test(setId)) notFound();
  return <OpenTestDetail setId={setId} />;
}
