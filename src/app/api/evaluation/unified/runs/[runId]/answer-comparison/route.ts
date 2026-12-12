import { runAction } from "@/lib/unified-evaluation-proxy";

const handle = runAction("answer-comparison");
export { handle as GET, handle as POST };
