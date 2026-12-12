"use client";

import { ThemeSelect } from "./theme-controls";
import { message } from "antd";
import { dialogMessageConfig } from "@/components/ui/action-message";
import { useEffect, useRef, useId, useState } from "react";
import { Button, Dialog, InlineAlert, Input, Tabs, tabButtonId, tabPanelId } from "@/components/ui";

const endpoint = "/api/evaluation/unified/product-account";
type Binding = { account: string | null; hasDefault: boolean; needsRebind?: boolean };

async function request(options?: RequestInit): Promise<Binding> {
  const response = await fetch(endpoint, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message || (typeof data?.error === "string" && data.error) || "无法读取 ALPHA 产品账号");
  return data;
}

export function PersonalSettingsDialog({ onClose }: { onClose: () => void }) {
  const form = useId();
  const [tab, setTab] = useState("appearance");
  const showAccount = tab === "account";
  const [binding, setBinding] = useState<Binding | null>(null);
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const [feedback, holder] = message.useMessage({ ...dialogMessageConfig, getContainer: () => host.current || document.body });

  useEffect(() => {
    if (!showAccount || binding) return;
    const controller = new AbortController();
    request({ signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      setBinding(value); setAccount(value.account || ""); setError("");
    }).catch(() => { if (!controller.signal.aborted) setError("无法读取产品账号配置，请稍后重新打开。"); });
    return () => controller.abort();
  }, [showAccount, binding]);

  async function update(remove: boolean) {
    if (!binding || busy) return;
    setBusy(true); feedback.destroy();
    try {
      const value = await request(remove ? { method: "DELETE" } : {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": form + "-" + Date.now() },
        body: JSON.stringify({ account: account.trim(), password }),
      });
      setBinding(value); setAccount(value.account || ""); setPassword("");
      void feedback.success({ key: "binding", content: remove ? "已解除绑定" : "已验证并保存" });
    } catch (e) {
      void feedback.error({ key: "binding", content: e instanceof Error ? e.message : "操作失败，请稍后重试" });
    } finally { setBusy(false); }
  }

  const status = binding?.needsRebind ? "已保存的产品凭据无法读取，请重新绑定账号。" : binding?.account ? `当前绑定账号为 ${binding.account}。`
    : binding?.hasDefault ? "当前使用平台默认账号。" : "使用 ALPHA 产品测评前，请先绑定账号。";
  return <Dialog open title="个人设置" onClose={onClose} busy={busy}
    footerStart={showAccount && (binding?.account || binding?.needsRebind) && <Button variant="ghost" disabled={busy} onClick={() => void update(true)}>解除绑定</Button>}
    footer={<><Button onClick={onClose} disabled={busy}>关闭</Button>{showAccount && <Button variant="primary" form={form} type="submit" loading={busy} disabled={!binding || busy || !account.trim() || !password}>验证并保存</Button>}</>}>
    <div ref={host}>{holder}</div>
    <Tabs ariaLabel="个人设置" idBase={form} value={tab} onChange={setTab}
      items={[{ value: "appearance", label: "外观", disabled: busy }, { value: "account", label: "ALPHA 产品账号" }]} />
    <section role="tabpanel" id={tabPanelId(form, "appearance")} aria-labelledby={tabButtonId(form, "appearance")} hidden={showAccount}>
      <div className="personal-settings-appearance"><span>主题</span><ThemeSelect /></div>
    </section>
    <section role="tabpanel" id={tabPanelId(form, "account")} aria-labelledby={tabButtonId(form, "account")} hidden={!showAccount}>
      {binding ? <p className="personal-settings-status">{status}</p> : !error && <p className="personal-settings-status" role="status">正在读取账号配置…</p>}
      <form id={form} className="import-fields personal-settings-binding" onSubmit={event => { event.preventDefault(); void update(false); }}>
        <Input label="ALPHA 账号" autoComplete="off" maxLength={256} value={account} disabled={!binding || busy} onChange={event => setAccount(event.target.value)} />
        <Input label="ALPHA 密码" type="password" autoComplete="off" maxLength={1024} value={password} disabled={!binding || busy} onChange={event => setPassword(event.target.value)} />
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      </form>
    </section>
  </Dialog>;
}
