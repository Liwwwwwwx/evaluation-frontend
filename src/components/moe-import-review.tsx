"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BackLink, Button, EmptyState, InlineAlert, Input, Select, Textarea } from "@/components/ui";
import { clearMoeImportDraft, moeImportNoticeKey, readMoeImportDraft, type ExtractedCase, type MoeImportDraft } from "@/lib/moe-import-draft";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";
import styles from "./moe-workspace.module.css";

const api = "/api/evaluation/unified/moe";
const explainError = (error: unknown) => describeError(error, "请求失败，请稍后重试");

async function importDocument<T>(body: unknown): Promise<T> {
  const response = await fetch(`${api}/import-document`, {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "专项服务暂不可用，请稍后重试");
  return data as T;
}

export function MoeImportReview() {
  const router = useRouter();
  const [draft, setDraft] = useState<MoeImportDraft | null | undefined>(undefined);
  const [cases, setCases] = useState<ExtractedCase[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const loaded = readMoeImportDraft();
    setDraft(loaded);
    if (loaded) setCases(loaded.cases);
  }, []);

  function updateCase(index: number, patch: Partial<ExtractedCase>) {
    setCases(current => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  function updateCriterion(caseIndex: number, criterionIndex: number, patch: Partial<ExtractedCase["standard"]["evaluationCriteria"][number]>) {
    setCases(current => current.map((item, i) => i === caseIndex
      ? { ...item, standard: { ...item.standard, evaluationCriteria: item.standard.evaluationCriteria.map((criterion, j) => j === criterionIndex ? { ...criterion, ...patch } : criterion) } }
      : item));
  }
  function restart() {
    clearMoeImportDraft();
    router.push("/moe?upload=1");
  }
  async function submit() {
    if (!draft) return;
    const invalid = cases.findIndex(item => item.question.trim().length < 8 || item.question.trim().length > draft.maxQuestionLength);
    if (invalid >= 0) { setError(`第 ${invalid + 1} 个案例的题面需为 8 至 ${draft.maxQuestionLength} 字符`); return; }
    setBusy(true);
    setError("");
    try {
      const items = cases.map(item => ({ domainKey: item.domainKey, question: item.question.trim(), standard: { ...item.standard, evaluationCriteria: item.standard.evaluationCriteria } }));
      const result = await importDocument<{ items: unknown[]; failures?: Array<{ message: string }> }>({
        filename: draft.filename, content: draft.content, items, model: draft.model,
      });
      const count = Array.isArray(result.items) ? result.items.length : items.length;
      const failed = Array.isArray(result.failures) ? result.failures.length : 0;
      const notice = failed
        ? `已导入 ${count} 道题，其中 ${failed} 份细则未生成，请在题目行打开「准备细则」补齐。`
        : `已导入 ${count} 道题，并生成 ${count} 份待确认细则。请逐题确认后再开始测评。`;
      clearMoeImportDraft();
      try { sessionStorage.setItem(moeImportNoticeKey, notice); } catch { /* 存储不可用。 */ }
      router.push("/moe");
    } catch (reason) { setError(explainError(reason)); }
    finally { setBusy(false); }
  }

  const header = <header className={styles.header}>
    <div>
      <h1>确认识别结果</h1>
      <p>{draft ? `识别到 ${draft.cases.length} 个案例 · ${draft.filename}${draft.model ? ` · 识别模型 ${draft.model}` : ""}` : "确认后生成 MOE 题目和待确认细则。"}</p>
    </div>
    <div className={styles.actions}><BackLink href="/moe">返回 MOE 专项</BackLink></div>
  </header>;

  if (draft === undefined) return <main className={`${styles.workspace} ${styles.reviewWorkspace}`}>{header}
    <EmptyState state="loading" compact title="正在读取识别结果…" />
  </main>;
  if (!draft) return <main className={`${styles.workspace} ${styles.reviewWorkspace}`}>{header}
    <EmptyState state="error" title="识别结果已失效" description="识别结果只保存在当前浏览器会话中，刷新或关闭页面后需要重新上传文档。"
      action={<Button variant="primary" href="/moe?upload=1">返回并重新上传</Button>} />
  </main>;

  const domainOptions = Object.entries(draft.domains).map(([value, label]) => ({ value, label }));
  return <main className={`${styles.workspace} ${styles.reviewWorkspace}`}>
    {header}
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    <div className={styles.reviewCases}>
      {cases.map((item, index) => {
        const total = item.standard.evaluationCriteria.reduce((sum, criterion) => sum + (Number.isFinite(Number(criterion.points)) ? Number(criterion.points) : 0), 0);
        return <section className={styles.documentCase} key={index}>
          <div className={styles.documentCaseHead}>
            <strong>{item.title || `案例 ${index + 1}`}</strong>
            <span className={styles.muted}>{item.standard.taskType || "未标注任务类型"}</span>
          </div>
          <Select label="领域" value={item.domainKey} options={domainOptions} onChange={value => updateCase(index, { domainKey: value })} disabled={busy} />
          <Textarea label="题面（含参数）" rows={10} maxLength={draft.maxQuestionLength} value={item.question} onChange={event => updateCase(index, { question: event.target.value })} disabled={busy} />
          <div className={styles.criterionGroup}>
            <div className={styles.documentCaseHead}><strong>评分准则</strong><span className={styles.muted}>可改名称和分值；描述和判断方法导入后在「准备细则」中调整</span></div>
            <ul className={styles.criteriaPreview}>{item.standard.evaluationCriteria.map((criterion, criterionIndex) => <li className={styles.criterionRow} key={criterionIndex}>
              <div className={styles.criterionHead}>
                <Input className={styles.criterionName} aria-label={`第 ${criterionIndex + 1} 条准则名称`} value={criterion.name} onChange={event => updateCriterion(index, criterionIndex, { name: event.target.value })} disabled={busy} />
                <Input className={styles.criterionPoints} aria-label={`第 ${criterionIndex + 1} 条准则分值`} type="number" min={0} max={100} step="any" value={Number.isFinite(Number(criterion.points)) ? String(criterion.points) : ""} onChange={event => updateCriterion(index, criterionIndex, { points: event.target.value === "" ? 0 : Number(event.target.value) })} disabled={busy} />
              </div>
              <p className={styles.criterionMeta}>{criterion.category === "required" ? "核心" : criterion.category === "recommended" ? "建议" : "待核验"} · {criterion.description}</p>
              <p className={styles.criterionMeta}>如何判断：{criterion.howToJudge}</p>
              {criterion.source && <p className={styles.criterionMeta}>依据：{criterion.source}</p>}
            </li>)}</ul>
            <p className={styles.muted}>分值合计 {Math.round(total * 10) / 10} / 100{Math.abs(total - 100) > 0.01 ? "，导入时会按比例归一到 100。" : ""}</p>
          </div>
        </section>;
      })}
    </div>
    <div className={styles.reviewActions}>
      <span className={styles.muted}>确认后生成 MOE 题目和待确认细则，原文档不会保存。</span>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={restart} disabled={busy}>重新上传</Button>
        <Button variant="primary" loading={busy} onClick={() => void submit()}>确认导入（{cases.length}）</Button>
      </div>
    </div>
  </main>;
}
