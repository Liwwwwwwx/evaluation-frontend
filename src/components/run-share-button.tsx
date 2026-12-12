"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { RunActionIcon } from "@/components/ui/icons";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { message } from "antd";
import { Button, Dialog, InlineAlert } from "@/components/ui";
import { dialogMessageConfig } from "@/components/ui/action-message";
import { copyText } from "@/lib/clipboard";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";
import styles from "./run-share-button.module.css";

type Share = { id: string; path: string; expiresAt: string };
const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false });
const day = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium" });

export function RunShareButton({ runId, title, service, createdAt, onSelect }: { runId: string; title?: string; service?: string; createdAt?: string; onSelect: () => void }) {
  const [open, setOpen] = useState(false);
  const [share, setShare] = useState<Share | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const [messageApi, messageHolder] = message.useMessage({ ...dialogMessageConfig, getContainer: () => container.current || document.body });
  const link = share ? new URL(share.path, window.location.origin).href : "";

  async function request(action?: "create" | "revoke") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/share`, {
        cache: "no-store", signal: AbortSignal.timeout(15000),
        ...(action ? {
          method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
          body: JSON.stringify(action === "revoke" ? { action, shareId: share?.id } : { action }),
        } : {}),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "无法读取分享状态，请重试。");
      const next = data?.share as Share | null | undefined;
      if (next !== null && (typeof next?.id !== "string" || !/^[a-f0-9-]{36}$/i.test(next.id)
        || next.path !== `/shared/runs/${next.id}` || !Number.isFinite(Date.parse(next.expiresAt)))) throw new Error("分享链接格式异常，请重试。");
      setShare(next);
      setLoaded(true);
      if (action === "revoke") messageApi.success({ content: next ? "旧链接已失效，当前存在更新的分享链接。" : "分享链接已撤销。", key: "share-status" });
      if (action === "create") messageApi.success({ content: "分享链接已生成。", key: "share-status" });
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== "TimeoutError" ? describeError(cause, "分享操作暂未确认，请重新打开弹窗核对。") : "分享操作暂未确认，请重新打开弹窗核对。");
    } finally { setBusy(false); }
  }

  async function copy() {
    try { await copyText(link); messageApi.success({ content: "链接已复制。", key: "share-copy" }); }
    catch { messageApi.error({ content: "复制失败，可以手动选中链接复制。", key: "share-copy" }); }
  }

  return <>
    <button type="button" className="run-action-item" onClick={() => { onSelect(); setOpen(true); setLoaded(false); setShare(null); setError(""); void request(); }}><RunActionIcon action="share" />分享</button>
    {createPortal(<Dialog open={open} onClose={() => setOpen(false)} title="分享评测结果"
      description="有测评查看权限的团队成员登录后，可以查看对话、生成文件和评分。"
      busy={busy}
      footer={loaded ? share ? <>
        <Button variant="secondary" disabled={busy} onClick={() => void request("revoke")}>撤销链接</Button>
        <Button disabled={busy} onClick={() => void copy()}>复制链接</Button>
      </> : <Button loading={busy} onClick={() => void request("create")}>生成链接</Button>
        : error && <RetryReadButton variant="secondary" onClick={() => void request()}>重试</RetryReadButton>}>
      <div ref={container}>{messageHolder}</div>
      {share && <div className={styles.card}>
        <div className={styles.cardHead}><span className={styles.badge}>评测分享</span><span className={styles.expiry}>有效至 {time.format(new Date(share.expiresAt))}（北京时间）</span></div>
        <strong className={styles.title}>{title || "评测结果"}</strong>
        <span className={styles.meta}>{service || "Science 评测"}{createdAt && Number.isFinite(Date.parse(createdAt)) ? ` · ${day.format(new Date(createdAt))}` : ""}</span>
        <span className={styles.url} title={link}>{link}</span>
      </div>}
      {!loaded && busy && <p role="status" className="run-score-note">正在读取分享状态…</p>}
      {loaded && !share && <p className="run-score-note">生成的链接有效期为 30 天，可以随时撤销。</p>}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    </Dialog>, document.body)}
  </>;
}
