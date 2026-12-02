"use client";

import { AnswerMarkdown } from "./answer-markdown";
import styles from "./answer-comparison.module.css";

const judgeList = [
  { key: "deepSeekScore", label: "DeepSeek 评委", short: "DeepSeek", tone: "ds" },
  { key: "qwenScore", label: "千问评委", short: "千问", tone: "qw" },
] as const;
type JudgeKey = (typeof judgeList)[number]["key"];
const judgeStates: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unclear: "无法确认" };
type Criterion = { id: string; requirement: string; status: string; note?: string; evidence?: string };
type Dimension = { id: string; label: string; score: number; note?: string };
type Judgment = {
  score: number | null; status?: string; comment?: string; strengths?: string[]; gaps?: string[];
  suggestions?: string[]; rounds?: (number | null)[]; medianRound?: number; needsReview?: boolean;
  requirements?: Criterion[]; error?: string; dimensions?: Dimension[];
};
type Entry = { key: string; label?: string; model?: string; answer?: string; error?: string; judges?: Partial<Record<JudgeKey, Judgment>> };
export type Comparison = {
  status: "idle" | "answering" | "scoring" | "failed" | "done";
  product?: string; question?: string; canStart?: boolean; rows?: Entry[]; error?: string; ruleName?: string; rubric?: string[];
};

function valid(score: unknown): score is number {
  return typeof score === "number" && Number.isFinite(score);
}

function fmt(score: number) {
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

type Direction = "ahead" | "behind" | "tie" | null;

function directionValue(score?: number | null, baseline?: number | null): Direction {
  if (!valid(score) || !valid(baseline)) return null;
  if (score > baseline) return "ahead";
  if (score < baseline) return "behind";
  return "tie";
}

function deltaValue(score?: number | null, baseline?: number | null) {
  return valid(score) && valid(baseline) ? Math.round((score - baseline) * 10) / 10 : null;
}

function deltaText(delta: number) {
  return delta === 0 ? "持平" : `${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))}`;
}

function deltaChip(delta: number) {
  return delta === 0 ? "持平" : `${deltaText(delta)} 分`;
}

function comparisonWord(directions: Set<Direction>) {
  const hasAhead = directions.has("ahead"), hasBehind = directions.has("behind"), hasTie = directions.has("tie");
  if (hasAhead && hasBehind) return "评委判断有分歧";
  if (hasAhead && hasTie) return "不低于产品回答";
  if (hasBehind && hasTie) return "不高于产品回答";
  if (hasAhead) return "高于产品回答";
  if (hasBehind) return "低于产品回答";
  if (hasTie) return "与产品回答持平";
  return "暂无可比分数";
}

function scoreText(judge: Judgment | undefined, row: Entry, status: Comparison["status"]) {
  if (valid(judge?.score)) return `${fmt(judge.score)} / 100${judge.needsReview ? " · 需复核" : ""}`;
  if (judge?.error || row.error) return judge?.error || row.error || "";
  if (judge?.status === "failed") return "评分失败";
  if (judge?.status === "unavailable") return "评委未配置";
  return ["answering", "scoring"].includes(status) ? "等待评分" : "无有效评分";
}

function truncate(text: string, length: number) {
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

function judgeName(short: string) {
  return /[A-Za-z]$/.test(short) ? `${short} 评委` : `${short}评委`;
}

function Points({ title, items }: { title: string; items?: string[] }) {
  return <div className={styles.insight}>
    <h4>{title}</h4>
    {items?.length ? <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className={styles.insightEmpty}>本次未记录。</p>}
  </div>;
}

function CriterionNote({ label, item }: { label: string; item?: Criterion }) {
  return <div className={styles.criterionSide}>
    <strong>{label} · {item ? judgeStates[item.status] || "状态未知" : "未记录"}</strong>
    {item?.note && <p>{item.note}</p>}
    {item?.evidence && <blockquote>{item.evidence}</blockquote>}
  </div>;
}

function DimensionTable({ label, rival, base, productLabel }: { label: string; rival?: Judgment; base?: Judgment; productLabel: string }) {
  const dimensions = rival?.dimensions || [];
  if (!dimensions.length) return null;
  return <details className={styles.subDetails}>
    <summary>评分维度（{dimensions.length} 项）</summary>
    <div className={styles.tableWrap}>
      <table className={styles.dimensionTable}>
        <thead><tr><th>评分维度</th><th>{productLabel}</th><th>{label}</th></tr></thead>
        <tbody>{dimensions.map(dimension => {
          const own = base?.dimensions?.find(item => item.id === dimension.id);
          return <tr key={dimension.id}>
            <th scope="row">{dimension.label}</th>
            <td>{own ? <>{fmt(own.score)} / 100{own.note && <small>{own.note}</small>}</> : "未记录"}</td>
            <td>{fmt(dimension.score)} / 100{dimension.note && <small>{dimension.note}</small>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </details>;
}

function RequirementDetails({ label, rival, base, productLabel }: { label: string; rival?: Judgment; base?: Judgment; productLabel: string }) {
  const left = base?.requirements || [], right = rival?.requirements || [];
  const ids = [...new Set([...left, ...right].map(item => item.id))];
  if (!ids.length) return null;
  const criteria = ids.map(id => ({ id, a: left.find(item => item.id === id), b: right.find(item => item.id === id) }));
  const differs = criteria.filter(item => item.a && item.b && item.a.status !== item.b.status);
  return <details className={styles.subDetails} open={differs.length > 0}>
    <summary>逐项判定（{criteria.length} 项{differs.length ? `，${differs.length} 项不同` : ""}）</summary>
    {[...differs, ...criteria.filter(item => !differs.includes(item))].map(({ id, a, b }) =>
      <div className={styles.criterion} key={id}>
        <h4>{a?.requirement || b?.requirement}</h4>
        <div className={styles.criterionPair}>
          <CriterionNote label={productLabel} item={a} />
          <CriterionNote label={label} item={b} />
        </div>
      </div>)}
  </details>;
}

function scorerNotes(judge: Judgment | undefined, row: Entry, status: Comparison["status"]) {
  if (!valid(judge?.score)) return scoreText(judge, row, status);
  const rounds = (judge?.rounds || []).map(round => valid(round) ? fmt(round) : "缺分").join(" · ");
  return rounds ? `三轮 ${rounds}${judge?.medianRound ? ` · 采用第 ${judge.medianRound} 轮评语` : ""}` : "";
}

export function AnswerComparisonReport({ result }: { result: Comparison }) {
  const rows = result.rows || [];
  const base = rows.find(row => row.key === "product");
  const competitors = rows.filter(row => row.key !== "product");
  const productLabel = result.product || "产品回答";
  const labelOf = (row: Entry) => {
    if (row.key === "product") return productLabel;
    const label = row.label || row.key;
    if (/回答$/.test(label)) return label;
    return `${label}${/[A-Za-z0-9]$/.test(label) ? " " : ""}回答`;
  };
  const judgeOf = (row: Entry | undefined, key: JudgeKey) => row?.judges?.[key];
  const baselineScore = (key: JudgeKey) => judgeOf(base, key)?.score;
  const status = result.status;

  const competitorInfo = competitors.map(row => {
    const deltas = judgeList.map(judge => {
      const score = judgeOf(row, judge.key)?.score;
      const baseScore = baselineScore(judge.key);
      return { judge, dir: directionValue(score, baseScore), delta: deltaValue(score, baseScore) };
    });
    const directions = new Set(deltas.map(item => item.dir).filter(Boolean));
    return { row, deltas, directions, word: comparisonWord(directions) };
  });
  const scoredJudges = judgeList.filter(judge => rows.some(row => valid(judgeOf(row, judge.key)?.score)));
  const comparable = competitorInfo.some(info => info.deltas.some(item => item.dir));
  const allScored = scoredJudges.length === judgeList.length;
  const consistent = comparable && allScored && competitorInfo.every(info => !(info.directions.has("ahead") && info.directions.has("behind")));
  const chainParts = competitorInfo.map(info => `${labelOf(info.row)}${info.word}`);
  const summary = competitorInfo.map(info => {
    const pieces = info.deltas
      .filter(item => item.dir)
      .map(item => `${judgeName(item.judge.short)}${item.dir === "tie" ? "持平" : `${item.dir === "ahead" ? "高" : "低"} ${fmt(Math.abs(item.delta || 0))} 分`}`);
    return pieces.length ? `${labelOf(info.row)}：${pieces.join("，")}。` : "";
  }).filter(Boolean).join(" ");

  const hasEvidence = rows.some(row => judgeList.some(judge => judgeOf(row, judge.key)?.requirements?.length));

  function overallBadge(directions: Set<Direction>) {
    const values = [...directions].filter(Boolean) as Direction[];
    if (!values.length) return null;
    if (values.includes("ahead") && values.includes("behind")) return { text: "评委判断不一致", tone: styles.badgeMixed };
    if (!values.includes("behind") && values.includes("ahead")) return { text: values.includes("tie") ? "不低于产品" : "高于产品", tone: styles.badgeAhead };
    if (!values.includes("ahead") && values.includes("behind")) return { text: values.includes("tie") ? "不高于产品" : "低于产品", tone: styles.badgeBehind };
    return { text: "与产品接近", tone: styles.badgeMixed };
  }

  return <>
    <section className={styles.verdict}>
      <span className={styles.verdictLabel}>结论</span>
      <h2 className={styles.verdictTitle}>
        {!comparable ? "评分完成后将在这里给出两位评委的判断"
          : consistent || !allScored ? <>{allScored ? "两位评委的排序一致：" : "已完成的评委判断："}<b>
            {chainParts.map((part, index) => <span className={styles.chainPart} key={index}>{part}{index < chainParts.length - 1 ? "；" : ""}</span>)}
          </b></>
            : "两位评委的判断不完全一致"}
      </h2>
      <p className={styles.verdictText}>{comparable ? summary : "两位评委将按同一份清单独立打三轮分，这里只并列展示各自结论，不取平均。"}</p>
      <div className={styles.facts}>
        <div className={styles.fact}>
          <span>评委判断</span>
          <b>{comparable && allScored ? (consistent ? "方向一致" : "有分歧") : `${scoredJudges.length} / ${judgeList.length} 位完成`}</b>
          <small>{comparable && allScored ? "两位评委相对产品回答的方向" : "同清单独立打三轮分"}</small>
        </div>
        {comparable ? competitorInfo.slice(0, 2).map(info => <div className={styles.fact} key={info.row.key}>
          <span>{labelOf(info.row)}的分差</span>
          <b>{info.deltas.map(item => item.dir === null ? "—" : item.dir === "tie" ? "持平" : deltaText(item.delta || 0)).join(" / ")}</b>
          <small>{judgeList.map(judge => judge.short).join(" / ")} 评委口径</small>
        </div>) : <div className={styles.fact}>
          <span>参与评分</span>
          <b>3 份回答</b>
          <small>产品回答与两位外部模型</small>
        </div>}
      </div>
    </section>

    <div className={styles.sectionHead}>
      <h2>评分总览</h2>
      <p>百分制 · 取三轮中位数</p>
    </div>
    <div className={styles.scoreGrid}>
      {rows.map(row => {
        const isBase = row.key === "product";
        const info = competitorInfo.find(item => item.row.key === row.key);
        const badge = info ? overallBadge(info.directions) : null;
        const ready = judgeList.filter(judge => judgeOf(row, judge.key)?.status === "ready").length;
        return <article className={`${styles.scoreCard}${isBase ? ` ${styles.scoreCardBase}` : ""}`} key={row.key}>
          <div className={styles.scoreHead}>
            <span className={`${styles.dot} ${isBase ? styles.dotProduct : row.key === "deepSeekScore" ? styles.dotDs : styles.dotQw}`} />
            <div className={styles.scoreIdentity}>
              <h3>{labelOf(row)}</h3>
              <p>{row.model || (isBase ? "本次评测" : row.key)}</p>
            </div>
            {badge && <span className={`${styles.badge} ${badge.tone}`}>{badge.text}</span>}
            {isBase && <span className={styles.badge}>基准</span>}
          </div>
          <div className={styles.scoreRows}>
            {judgeList.map(judge => {
              const judgment = judgeOf(row, judge.key);
              const baseScore = baselineScore(judge.key);
              const delta = isBase ? null : deltaValue(judgment?.score, baseScore);
              return <div className={styles.scoreRow} key={judge.key}>
                <span className={`${styles.dot} ${judge.tone === "ds" ? styles.dotDs : styles.dotQw}`} />
                <span className={styles.scoreJudge}>{judge.label}</span>
                <span className={styles.scoreRight}>
                  {valid(judgment?.score)
                    ? <span className={styles.scoreValue}>{fmt(judgment.score)}<small> / 100</small></span>
                    : <span className={styles.scorePending}>{scoreText(judgment, row, status)}</span>}
                  {judgment?.needsReview && <span className={styles.reviewTag}>需复核</span>}
                  {delta !== null && <span className={`${styles.delta} ${delta > 0 ? styles.deltaUp : delta < 0 ? styles.deltaDown : styles.deltaFlat}`}>{deltaChip(delta)}</span>}
                  {isBase && valid(judgment?.score) && <span className={`${styles.delta} ${styles.deltaFlat}`}>基准</span>}
                </span>
                {!!judgment?.rounds?.length && <span className={styles.roundsLine}>三轮 {judgment.rounds.map(round => valid(round) ? fmt(round) : "缺分").join(" · ")}</span>}
              </div>;
            })}
          </div>
          <div className={styles.scoreFoot}>
            <span>{isBase ? "对比基准" : "分差以产品回答为基准"}</span>
            <span>{row.error || `${ready} / ${judgeList.length} 位评委完成`}</span>
          </div>
        </article>;
      })}
    </div>

    {competitors.length > 0 && <>
      <div className={styles.sectionHead}>
        <h2>分差从哪来</h2>
        <p>按回答来源，并列两位评委的判断</p>
      </div>
      <div className={styles.compareList}>
        {competitorInfo.map(info => {
          const row = info.row;
          const badge = overallBadge(info.directions);
          const firstGaps = judgeList.map(judge => judgeOf(row, judge.key)?.gaps?.[0]).filter((gap): gap is string => !!gap);
          const distinctGaps = new Set(firstGaps.map(gap => gap.trim()));
          const bothBehind = judgeList.every(judge => directionValue(judgeOf(row, judge.key)?.score, baselineScore(judge.key)) === "behind");
          return <article className={styles.compareCard} key={row.key}>
            <div className={styles.compareHead}>
              <span className={`${styles.dot} ${row.key === "deepSeekScore" ? styles.dotDs : styles.dotQw}`} />
              <h3>{labelOf(row)}</h3>
              {row.model && <span className={styles.modelTag}>{row.model}</span>}
              <span className={styles.compareSpacer} />
              {badge && <span className={`${styles.badge} ${badge.tone}`}>{badge.text === "高于产品" || badge.text === "不低于产品" ? "两位评委均不低于产品" : badge.text === "低于产品" || badge.text === "不高于产品" ? "两位评委均不高于产品" : badge.text}</span>}
            </div>
            {judgeList.map(judge => {
              const rival = judgeOf(row, judge.key);
              const baseJudgment = judgeOf(base, judge.key);
              const dir = directionValue(rival?.score, baseJudgment?.score);
              const delta = deltaValue(rival?.score, baseJudgment?.score);
              const insights = dir === "behind"
                ? [{ title: "回答被扣分的地方", items: rival?.gaps }, { title: "产品回答受到肯定的地方", items: baseJudgment?.strengths }]
                : [{ title: "回答受到肯定的地方", items: rival?.strengths }, { title: "产品回答的不足", items: baseJudgment?.gaps }];
              return <div className={styles.judgeBlock} key={judge.key}>
                <div className={styles.judgeSide}>
                  <span className={styles.judgeName}><span className={`${styles.dot} ${judge.tone === "ds" ? styles.dotDs : styles.dotQw}`} />{judge.label}</span>
                  <div className={styles.judgePair}>
                    {valid(rival?.score)
                      ? <span className={styles.bigScore}>{fmt(rival.score)}</span>
                      : <span className={styles.bigPending}>{scoreText(rival, row, status)}</span>}
                    <span className={styles.versus}>产品 <b>{valid(baseJudgment?.score) ? fmt(baseJudgment.score) : "—"}</b></span>
                    {delta !== null && <span className={`${styles.delta} ${delta > 0 ? styles.deltaUp : delta < 0 ? styles.deltaDown : styles.deltaFlat}`}>{deltaChip(delta)}</span>}
                  </div>
                  <div className={styles.judgeMeta}>
                    {rival?.needsReview && <span className={styles.reviewTag}>需复核</span>}
                    {valid(rival?.score) && !!scorerNotes(rival, row, status) && <span>{scorerNotes(rival, row, status)}</span>}
                  </div>
                </div>
                <div className={styles.judgeBody}>
                  <p className={styles.judgeComment}>{rival?.comment || rival?.error || (["answering", "scoring"].includes(status) ? "等待评分。" : "本次未记录评语。")}</p>
                  <div className={styles.insightColumns}>
                    {insights.map(insight => <Points key={insight.title} title={insight.title} items={insight.items} />)}
                  </div>
                  <DimensionTable label={labelOf(row)} rival={rival} base={baseJudgment} productLabel={productLabel} />
                  <RequirementDetails label={labelOf(row)} rival={rival} base={baseJudgment} productLabel={productLabel} />
                  {!!(rival?.suggestions?.length || baseJudgment?.suggestions?.length) && <details className={styles.subDetails}>
                    <summary>改进建议</summary>
                    <div className={styles.insightColumns}>
                      <Points title={productLabel} items={baseJudgment?.suggestions} />
                      <Points title={labelOf(row)} items={rival?.suggestions} />
                    </div>
                  </details>}
                </div>
              </div>;
            })}
            {firstGaps.length === 2 && distinctGaps.size === 2 && <p className={styles.splitNote}>
              <strong>评委侧重不同</strong>
              　{judgeName(judgeList[0].short)}更关注「{truncate(firstGaps[0], 44)}」；{judgeName(judgeList[1].short)}更关注「{truncate(firstGaps[1], 44)}」。{bothBehind ? "两位评委都给了低于产品的分数。" : ""}
            </p>}
          </article>;
        })}
      </div>
    </>}

    {rows.some(row => row.answer || row.error) && <details className={styles.answers}>
      <summary>
        <span>回答原文</span>
        <small>三份回答 · 保留 Markdown 与公式</small>
      </summary>
      {rows.filter(row => row.answer || row.error).map(row => <details className={styles.answerRow} key={row.key}>
        <summary>
          <span className={`${styles.dot} ${row.key === "product" ? styles.dotProduct : row.key === "deepSeekScore" ? styles.dotDs : styles.dotQw}`} />
          <span>{labelOf(row)}</span>
          {row.model && <span className={styles.answerModel}>{row.model}</span>}
          <span className={styles.answerLength}>{row.answer ? `${row.answer.length.toLocaleString("zh-CN")} 字` : "未保存"}</span>
        </summary>
        <div className={styles.answerBody}>
          {row.answer ? <div className="run-answer"><AnswerMarkdown content={row.answer} readOnlyShare /></div> : <p className={styles.mutedText}>{row.error}</p>}
        </div>
      </details>)}
    </details>}

    {!!result.rubric?.length && <details className={styles.rubric} id="comparison-rubric">
      <summary>共同评分清单 · {result.ruleName || "默认评分规则"}</summary>
      <ol>{result.rubric.map((item, index) => <li key={index}>{item}</li>)}</ol>
    </details>}

    <p className={styles.footnote}>
      {status === "done" && !hasEvidence ? "本次记录只保存了评语、优缺点与三轮分数，逐项判定和原文引用未留存。" : "逐项判定与原文引用按本次记录展示；未记录的部分不推测。"}
      模型评分不等于科学真实性验证。
    </p>
  </>;
}
