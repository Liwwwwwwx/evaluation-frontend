import { redirect } from "next/navigation";

export default function OpenTestsPage() {
  redirect("/batches?source=open&tab=batches");
}
