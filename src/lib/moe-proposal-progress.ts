type ProposalState = { status: string; source: string; recipe: string; automationError: string };
type Phase = { title: string; next?: string; badge?: string; tone?: "review" | "issue" | "done" };

export function proposalProgress({ status, source, recipe, automationError }: ProposalState): Phase {
  const asset = source === "asset-center";
  const dispatch = asset ? "拉取资产并生成报告" : "派发训练任务";
  let phase: Phase;
  switch (status) {
    case "submitted":
      phase = { title: "提案初审", badge: "待我审批", tone: "review", next: `批准后，${dispatch}` };
      break;
    case "approved":
      phase = { title: "提案已批准", next: `等待${recipe ? "自动流程" : "执行端"}${dispatch}` };
      break;
    case "queued":
      phase = { title: "训练排队中", next: "等待训练服务领取任务" };
      break;
    case "training":
      phase = { title: "任务执行中", next: "等待执行端返回报告" };
      break;
    case "report_review":
      phase = { title: asset ? "资产报告复核" : "训练报告复核", badge: recipe ? "可人工复核" : "待我审批",
        tone: "review", next: recipe ? "按配方推进，复核通过后构建候选" : "批准后，构建候选版本" };
      break;
    case "fusion_approved":
      phase = { title: "候选构建已批准", next: "等待候选版本就绪并完成验收" };
      break;
    case "fused":
      phase = { title: "候选验收通过", next: "等待发布候选版本" };
      break;
    case "published": return { title: "版本已发布", tone: "done" };
    case "rolled_back": return { title: "版本已回滚" };
    case "rejected": return { title: "提案已拒绝" };
    case "fusion_rejected": return { title: "候选构建已拒绝" };
    case "failed": return { title: "执行失败", tone: "issue" };
    default: return { title: status || "阶段未知" };
  }
  return automationError
    ? { ...phase, badge: phase.tone === "review" ? phase.badge : "待核查", tone: "issue", next: "核查自动流程异常" }
    : phase;
}
