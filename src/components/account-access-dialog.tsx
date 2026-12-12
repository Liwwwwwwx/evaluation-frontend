"use client";

import { useEffect, useRef, useState } from "react";
import { message } from "antd";
import { dialogMessageConfig } from "@/components/ui/action-message";
import { Button, Checkbox, Dialog, InlineAlert, Select } from "@/components/ui";
import type { ManagedAccount } from "@/components/account-actions";
import { describeError } from "@/lib/error-message";
import { evaluationModeLabels, type EvaluationAccess } from "@/lib/evaluation-access";
import { availableEvaluationServices, type EvaluationService } from "@/lib/evaluation-services";
import styles from "./account-manager.module.css";

const modeOptions = Object.entries(evaluationModeLabels).map(([value, label]) => ({ value, label }));

export function AccountAccessDialog({ account, onClose, onSaved }: { account: ManagedAccount; onClose: () => void; onSaved: () => void }) {
  const existing = account.evaluationAccess;
  const [mode, setMode] = useState<EvaluationAccess["mode"]>(existing?.mode ?? "multi");
  const [serviceKeys, setServiceKeys] = useState(existing?.serviceKeys ?? []);
  const [allowManualBatch, setAllowManualBatch] = useState(existing?.allowManualBatch ?? true);
  const [services, setServices] = useState<EvaluationService[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const messageContainer = useRef<HTMLDivElement>(null);
  const [messageApi, holder] = message.useMessage({ ...dialogMessageConfig, getContainer: () => messageContainer.current || document.body });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/evaluation/unified/services", { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || "无法读取测评服务。");
      if (!Array.isArray(data.items)) throw new Error("测评服务列表格式异常。");
      if (controller.signal.aborted) return;
      const options = availableEvaluationServices(data.items);
      setServiceKeys(existing ? existing.serviceKeys.filter(key => options.some(item => item.key === key))
        : options.filter(item => item.enabled).map(item => item.key));
      setServices(options);
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(describeError(error, "无法读取测评服务。"));
    });
    return () => controller.abort();
  }, [existing, reload]);

  const readOnly = mode === "read_only";
  const canSave = readOnly || services !== null;

  async function save() {
    if (!canSave || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const access: EvaluationAccess = readOnly ? { mode, serviceKeys: [], allowManualBatch: false }
        : { mode, serviceKeys, allowManualBatch };
      const response = await fetch(`/api/evaluation/accounts/${encodeURIComponent(account.id)}/access`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(access),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || "保存权限失败。");
      if (data.evaluationAccess?.mode !== mode) throw new Error("保存结果异常，请刷新用户列表确认。");
      onSaved();
    } catch (error) {
      void messageApi.error({ key: "account-access-save", content: describeError(error, "保存权限失败。") });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onClose={onClose} busy={busy} title="分配测评权限"
    description={`${account.displayName || account.username}（@${account.username}）`}
    footer={<>
      <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
      <Button type="button" variant="primary" disabled={!canSave} loading={busy} onClick={() => void save()}>保存权限</Button>
    </>}>
    <div ref={messageContainer}>{holder}</div>
    <div className={styles.accessForm}>
      {!existing && <p className={styles.muted}>该账号目前沿用原有权限。保存后按下方设置执行。</p>}
      <Select label="测评方式" value={mode} options={modeOptions} onChange={value => setMode(value as EvaluationAccess["mode"])} disabled={busy} />
      {!readOnly && <>
        <fieldset className={styles.accessServices}>
          <legend>可用服务</legend>
          {loadError ? <InlineAlert tone="warning" action={<Button size="sm" variant="secondary"
            onClick={() => { setLoadError(""); setReload(count => count + 1); }}>重试</Button>}>{loadError}</InlineAlert>
            : services === null ? <p role="status" className={styles.muted}>正在读取服务…</p>
              : !services.length ? <p className={styles.muted}>暂无可分配的服务。</p>
                : <div className={styles.accessServiceList}>{services.map(service => <Checkbox key={service.key}
                  checked={serviceKeys.includes(service.key)} disabled={busy}
                  onChange={checked => setServiceKeys(keys => checked ? [...keys, service.key] : keys.filter(key => key !== service.key))}
                  label={<>{service.label}{!service.enabled && <small className={styles.serviceState}> · 当前不可用</small>}</>} />)}</div>}
        </fieldset>
        <Checkbox checked={allowManualBatch} onChange={setAllowManualBatch} disabled={busy} label="允许发起手动批量测评" />
      </>}
    </div>
  </Dialog>;
}
