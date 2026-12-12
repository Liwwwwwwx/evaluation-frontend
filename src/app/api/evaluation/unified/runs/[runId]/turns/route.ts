import { runAction } from "@/lib/unified-evaluation-proxy";

const handle = runAction("turns");
export { handle as GET, handle as POST };
