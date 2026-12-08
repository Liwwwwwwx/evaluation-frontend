"use client";

import { describeError } from "@/lib/error-message";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-gate";
import { Button, EmptyState, InlineAlert } from "@/components/ui";
import { createRequestKey } from "@/lib/request-key";
import styles from "./daily-reports.module.css";

type Config = { enabled: boolean; senderName: string; senderEmail: string; recipients: string[] };
type Data = { storageReady: boolean; version: number; config: Config; smtpConfigured: boolean; canEdit: boolean };
const endpoint = "/api/evaluation/unified/daily-reports/email-settings";

async function read(response: Response): Promise<Data> {
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : value.error?.message || "邮件配置请求失败");
  return value;
}

export function EmailReportSettings() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [recipients, setRecipients] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const canEdit = Boolean(user.permissions?.includes("team-services:write"));

  useEffect(() => {
    if (!canEdit) return;
    const controller = new AbortController();
    void fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(read)
      .then(value => { setData(value); setConfig(value.config); setRecipients(value.config.recipients.join("\n")); })
      .catch(reason => { if (!controller.signal.aborted) setError(describeError(reason, "无法读取邮件配置")); });
    return () => controller.abort();
  }, [canEdit]);

  if (!canEdit) return null;

  async function save() {
    if (!data || !config || saving) return;
    const list = recipients.split(/[\s,，;；]+/).map(item => item.trim()).filter(Boolean);
    setSaving(true); setError(""); setNotice("");
    try {
      const next = await read(await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ version: data.version, config: { ...config, recipients: list } }) }));
      setData(next); setConfig(next.config); setRecipients(next.config.recipients.join("\n")); setNotice("邮件日报配置已保存。");
    } catch (reason) { setError(describeError(reason, "保存邮件配置失败")); }
    finally { setSaving(false); }
  }

  return <div className={styles.emailSettings}>
    <div className={styles.emailBody}>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {notice && <p role="status" className={styles.muted}>{notice}</p>}
      {!data ? (!error && <p className={styles.muted}>正在读取邮件配置…</p>) : <>
        {!data.storageReady && <InlineAlert tone="warning">邮件配置存储尚未迁移。</InlineAlert>}
        {!data.smtpConfigured && <InlineAlert tone="warning">SMTP 发件服务尚未配置；保存的发件人和收件人会在运维配置 SMTP 后生效。</InlineAlert>}
        <label className={styles.emailToggle}><input type="checkbox" checked={config?.enabled === true} disabled={!data.storageReady || saving} onChange={event => setConfig(current => current ? { ...current, enabled: event.target.checked } : current)} />启用每日邮件日报</label>
        <div className={styles.emailGrid}>
          <label>发件人名称<input value={config?.senderName || ""} maxLength={100} disabled={!data.storageReady || saving} placeholder="Science 测评" onChange={event => setConfig(current => current ? { ...current, senderName: event.target.value } : current)} /></label>
          <label>发件邮箱<input type="email" value={config?.senderEmail || ""} maxLength={200} disabled={!data.storageReady || saving} placeholder="noreply@example.com" onChange={event => setConfig(current => current ? { ...current, senderEmail: event.target.value } : current)} /></label>
        </div>
        <label>收件人（每行一个，也可用逗号分隔）<textarea value={recipients} rows={3} disabled={!data.storageReady || saving} placeholder="xianghuir@foxmail.com" onChange={event => setRecipients(event.target.value)} /></label>
        <div className={styles.emailFoot}><p className={styles.muted}>SMTP 主机、账号和授权码由部署环境配置，不会保存在页面里。日报生成后自动发送。</p><Button type="button" variant="primary" disabled={!data.storageReady || saving} loading={saving} onClick={() => void save()}>保存邮件配置</Button></div>
      </>}
    </div>
  </div>;
}

export function EmailSettingsPage() {
  const { user } = useAuth();
  const canEdit = Boolean(user.permissions?.includes("team-services:write"));
  if (!canEdit) return <main className={styles.page}><EmptyState state="forbidden" title="没有邮件配置权限" description="仅拥有测评写权限的成员可以配置邮件日报。" /></main>;
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><h1>邮件配置</h1><p>配置每日测评总结的发件人和收件人。SMTP 登录信息只保存在部署环境。</p></div>
    </header>
    <EmailReportSettings />
  </main>;
}
