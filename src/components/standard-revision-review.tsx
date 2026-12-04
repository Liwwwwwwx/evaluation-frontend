import { standardChanges, supplementEvidence, type ReviewBaseline, type StandardContent } from "@/lib/standard-review";
import styles from "./question-detail.module.css";

export function StandardRevisionReview({ baseline, current }: { baseline: ReviewBaseline; current: StandardContent }) {
  const changes = standardChanges(baseline.content, current);
  const actions = ["新增", "调整", "移除"] as const;
  return <section className={styles.revisionReview} aria-label="本次细则变更">
    <h3>本次细则变更</h3>
    {baseline.supplements.length > 0 && <><h4>补充条件的对应条文</h4>
      <ol className={styles.revisionList}>{baseline.supplements.map(({ condition, answer }, i) => {
        const evidence = supplementEvidence(answer, current);
        const label = evidence.some(e => e.direct && e.kind === "评分项") ? "已定位评分项"
          : evidence.some(e => e.direct) ? "已定位题目要求" : evidence.length ? "部分引文匹配" : "需人工核对";
        return <li key={i}><div className={styles.reviewHeading}><strong>{condition}</strong><span>{label}</span></div>
          <p>{answer}</p>
          {evidence.length ? <details><summary>对应条文 · {evidence.length} 条</summary>{evidence.map((e, j) =>
            <blockquote key={j}><strong>{e.kind} · {e.title}</strong><p>{e.text}</p>{e.source && <p>引用：{e.source}</p>}</blockquote>)}</details>
            : <small>未找到直接文字依据，可在下方细则中核对是否换了表述。</small>}
        </li>;
      })}</ol></>}
    <h4>与上一版对比</h4>
    <small>对比基准 · {baseline.version} · {new Date(baseline.createdAt).toLocaleString("zh-CN")}</small>
    {changes.length ? actions.map(action => {
      const group = changes.filter(change => change.action === action);
      return group.length > 0 && <details key={action}><summary>{action} {group.length} 项</summary>
        <ul className={styles.revisionList}>{group.map((c, i) => <li key={i}><strong>{c.kind} · {c.title}</strong>
          <dl>{c.fields.map(f => <div key={f.label}><dt>{f.label}</dt><dd>
            {action !== "新增" && <div><small>上一版</small> {f.before || "未填写"}</div>}
            {action !== "移除" && <div><small>新版</small> {f.after || "未填写"}</div>}
          </dd></div>)}</dl></li>)}</ul></details>;
    }) : <p>两版细则内容相同。</p>}
  </section>;
}
