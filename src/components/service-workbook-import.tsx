"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { describeError } from "@/lib/error-message";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, InlineAlert } from "@/components/ui";
import { parseServiceWorkbook } from "@/lib/service-workbook";
import { createRequestKey } from "@/lib/request-key";
import styles from "./service-settings.module.css";

type ImportItem = { key: string; label: string; address: string | null; enabled: boolean; maxConcurrency?: number;
  protocol?: { requestJson: string; textPath: string; textMode: string; donePath: string; doneValueJson: string; errorPath: string };
  generation: { prompt: string; scenarios: Array<{ id: string; name: string; description: string; examples: string[] }> } };
type Preview = { version: number; items: ImportItem[]; summary: { create: number; update: number; unchanged: number };
  errors: Array<{ sheet: string; row: number; column: string; message: string }>;
  changes: Array<{ key: string; label: string; row: number; action: "create" | "update" | "unchanged"; fields: string[];
    before: { scenarios: number; examples: number } | null; after: { scenarios: number; examples: number }; maxConcurrency: number | null; enabled: boolean }> };

export function ServiceWorkbookImport({ version, onClose, onImport, onRefresh }: {
  version: number; onClose: () => void;
  onImport: (items: ImportItem[], version: number) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const showMessage = useActionMessage();
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function readFile(file: File) {
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    setFileName(file.name); setPreview(null); setError(""); setBusy(true);
    try {
      const workbook = await parseServiceWorkbook(file);
      if (abort.signal.aborted) return;
      const body = JSON.stringify({ version, ...workbook });
      if (new Blob([body]).size > 512 * 1024) throw new Error("配置内容超过 512 KiB，请分批导入。");
      const response = await fetch("/api/evaluation/unified/service-settings/import-preview", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body, signal: abort.signal, cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) await onRefresh();
        throw new Error(data.error?.message || "导入校验失败");
      }
      if (!Array.isArray(data.items) || !Array.isArray(data.errors) || !Array.isArray(data.changes)) throw new Error("预览结果格式异常");
      if (!abort.signal.aborted) setPreview(data);
    } catch (reason) { if (!abort.signal.aborted) setError(describeError(reason, "读取 Excel 失败")); }
    finally { if (!abort.signal.aborted) setBusy(false); }
  }
  async function confirm() {
    if (!preview || preview.errors.length || !preview.items.length || saving) return;
    setSaving(true); setError("");
    try { await onImport(preview.items, preview.version); onClose(); }
    catch (reason) {
      showMessage("error", describeError(reason, "保存失败，请重试"));
      setPreview(null);
      await onRefresh().catch(() => {});
    } finally { setSaving(false); }
  }
  return <Dialog open title="从 Excel 导入测评服务" description="先校验并预览，确认后整批保存。" onClose={() => { if (!busy && !saving) onClose(); }}
    className={styles.importDialog} footerSticky footer={<>
      <Button variant="secondary" disabled={busy || saving} onClick={onClose}>取消</Button>
      <Button variant="primary" loading={saving} disabled={busy || !preview || !!preview.errors.length || !preview.items.length} onClick={() => void confirm()}>确认导入</Button>
    </>}>
    <div className={styles.connection}>
      <p className={styles.importHint}>新版模板按服务名称、场景名称关联，不需要填写编号。同名服务更新，新名称新增；重名会提示处理。修改已有服务或场景请保持名称不变，改名请在平台编辑页操作。每个导入服务的场景和示例会按 Excel 完整替换，表中没有的服务保持不变。旧模板仍可使用。</p>
      <div className={styles.testActions}>
        <Button href="/templates/service-settings-v1.xlsx" variant="secondary">下载空白模板</Button>
        <label className={styles.fileButton} aria-disabled={busy || saving}>
          {busy ? "正在读取和校验…" : "选择 Excel 文件"}
          <input type="file" aria-label="选择 Excel 文件" accept=".xlsx" disabled={busy || saving} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = "";
            if (file) void readFile(file);
          }} />
        </label>
      </div>
      {fileName && <p className={styles.importHint}>{fileName}</p>}
      {error && <InlineAlert tone="danger">{error} 如配置版本已变化，请重新选择文件生成预览。</InlineAlert>}
      {preview && <>
        <InlineAlert tone={preview.errors.length ? "danger" : preview.items.length ? "info" : "neutral"}>
          {preview.errors.length ? `发现 ${preview.errors.length} 处错误，整批不会保存。` : `将新增 ${preview.summary.create} 个、更新 ${preview.summary.update} 个服务，${preview.summary.unchanged} 个无变化。`}
        </InlineAlert>
        {preview.errors.length > 0 && <div className={styles.importTableWrap}><table className={styles.importTable}>
          <thead><tr><th>工作表</th><th>行号</th><th>字段</th><th>问题</th></tr></thead>
          <tbody>{preview.errors.map((item, index) => <tr key={index}><td>{item.sheet}</td><td>{item.row}</td><td>{item.column || "配置"}</td><td>{item.message}</td></tr>)}</tbody>
        </table></div>}
        {preview.changes.length > 0 && <div className={styles.importTableWrap}><table className={styles.importTable}>
          <thead><tr><th>服务</th><th>操作</th><th>变化</th><th>最大并发</th><th>测评</th><th>场景／示例</th></tr></thead>
          <tbody>{preview.changes.map(item => <tr key={item.key}>
            <td>{item.label}<small>Excel 第 {item.row} 行</small></td><td>{{ create: "新增", update: "更新", unchanged: "无变化" }[item.action]}</td>
            <td>{item.fields.join("、") || "—"}</td><td>{item.maxConcurrency ?? "仅出题"}</td><td>{item.enabled ? "允许" : "暂停"}</td>
            <td>{item.before ? `${item.before.scenarios}／${item.before.examples} → ` : ""}{item.after.scenarios}／{item.after.examples}</td>
          </tr>)}</tbody>
        </table></div>}
        {preview.items.map(item => <details key={item.key} className={styles.importDetails}>
          <summary>查看「{item.label}」导入后的完整配置</summary>
          <p>地址：{item.address || "沿用默认地址"}；允许测评：{item.enabled ? "是" : "否"}；最大并发：{item.maxConcurrency ?? "仅出题"}</p>
          {item.protocol ? <>
            <p>回答字段：{item.protocol.textPath}；接收方式：{item.protocol.textMode === "replace" ? "整段替换" : "逐段追加"}；结束条件：{item.protocol.donePath} = {item.protocol.doneValueJson}；错误字段：{item.protocol.errorPath || "未设置"}</p>
            <pre>{item.protocol.requestJson}</pre>
          </> : <p>保留原有接入规则。</p>}
          <p>出题提示词：{item.generation.prompt || "未填写"}</p>
          {item.generation.scenarios.map(scenario => <div key={scenario.id}>
            <strong>{scenario.name}</strong><p>{scenario.description}</p>
            <ol>{scenario.examples.map((example, index) => <li key={index}>{example}</li>)}</ol>
          </div>)}
        </details>)}
        <p className={styles.importHint}>预览不会发送 WebSocket 请求，也不代表连接测试已通过。确认导入后，“允许测评”为“是”的服务会用于新任务。</p>
      </>}
    </div>
  </Dialog>;
}
