import styles from "./moe-pending-badge.module.css";

export function MoePendingBadge({ count, showZero = false }: { count: number | null | "unavailable"; showZero?: boolean }) {
  if ((count === 0 || count === null) && !showZero) return null;
  const label = count === "unavailable" ? "待审批数量暂不可用" : count === null ? "正在读取待审批数量" : `${count} 项待审批`;
  return <span className={styles.badge} data-pending={typeof count === "number" && count > 0} title={label}>
    <span aria-hidden="true">{typeof count === "number" ? count : "—"}</span><span className="sr-only">{label}</span>
  </span>;
}
