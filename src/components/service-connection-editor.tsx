"use client";

import { describeError } from "@/lib/error-message";
import { useEffect, useRef, useState } from "react";
import { Button, InlineAlert, Input, Select, Textarea } from "@/components/ui";
import { createRequestKey } from "@/lib/request-key";
import styles from "./service-settings.module.css";

export type ServiceProtocol = {
  requestJson: string;
  textPath: string;
  textMode: "append" | "replace";
  donePath: string;
  doneValueJson: string;
  errorPath: string;
};

export const newServiceProtocol = (): ServiceProtocol => ({
  requestJson: '{\n  "question": "{{question}}",\n  "taskid": "{{taskId}}"\n}',
  textPath: "answer", textMode: "append", donePath: "done", doneValueJson: "true", errorPath: "error",
});

type TestResult = {
  status: "done" | "error";
  error: string | null;
  connected: boolean;
  messageCount: number;
  elapsedMs: number;
  answer: string;
  frames: string[];
  request: string;
  previewsTruncated: boolean;
  ignoredTextFrames?: number;
};

export function ServiceConnectionEditor({ serviceKey, address, protocol, legacyLabel, readOnly, saving, testing, onChange, onTestingChange }: {
  serviceKey: string;
  address: string;
  protocol: ServiceProtocol | null;
  legacyLabel: string;
  readOnly: boolean;
  saving: boolean;
  testing: boolean;
  onChange: (value: ServiceProtocol) => void;
  onTestingChange: (value: boolean) => void;
}) {
  const [question, setQuestion] = useState("你好，请回复一条简短消息，用于验证接口连通性。");
  const [result, setResult] = useState<{ signature: string; value: TestResult } | null>(null);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const signature = JSON.stringify([serviceKey, address, protocol, question]);
  const currentResult = result?.signature === signature ? result.value : null;
  const disabled = readOnly || saving || testing;

  useEffect(() => () => { controller.current?.abort(); onTestingChange(false); }, [onTestingChange]);

  function update(next: Partial<ServiceProtocol>) {
    setError("");
    if (protocol) onChange({ ...protocol, ...next });
  }

  async function sendTest() {
    if (!protocol || testing || saving) return;
    setError(""); setResult(null);
    if (!address.trim()) { setError("请先填写服务地址。"); return; }
    try { JSON.parse(protocol.requestJson); JSON.parse(protocol.doneValueJson); }
    catch { setError("请求内容和结束值都需要是有效 JSON。"); return; }
    const abort = new AbortController();
    controller.current = abort;
    onTestingChange(true);
    try {
      const response = await fetch("/api/evaluation/unified/service-settings/test", {
        method: "POST", cache: "no-store", signal: abort.signal,
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ key: serviceKey, address: address.trim(), protocol, question }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || "测试请求失败");
      if (!Array.isArray(data.frames) || !["done", "error"].includes(data.status)) throw new Error("测试结果格式异常");
      if (!abort.signal.aborted) setResult({ signature, value: data });
    } catch (reason) {
      if (abort.signal.aborted) setError("测试已取消；对方任务是否停止无法确认。");
      else setError(describeError(reason, "测试失败，请稍后重试。"));
    } finally {
      if (controller.current === abort) { controller.current = null; onTestingChange(false); }
    }
  }

  if (!protocol) return (
    <div className={styles.connection}>
      <div className={styles.infoGrid}><span>当前接入</span><strong>{legacyLabel} · 原有配置</strong></div>
      <p className={styles.fieldHint}>当前服务沿用原来的请求和解析规则。填写自定义接入后，新的测评将使用你填写的规则。</p>
      {!readOnly && <Button type="button" variant="secondary" disabled={saving} onClick={() => onChange(newServiceProtocol())}>填写自定义接入</Button>}
    </div>
  );

  return (
    <div className={styles.connection}>
      <div className={styles.infoGrid}><span>接入方式</span><strong>WebSocket · 用户自定义</strong></div>
      <p className={styles.fieldHint}>自定义接入用于单次问答，暂不支持附件和原服务专用的追问流程。</p>
      <Textarea label="请求 JSON" value={protocol.requestJson} rows={8} maxLength={65536} disabled={disabled}
        spellCheck={false} onChange={event => update({ requestJson: event.target.value })}
        hint={'连接成功后发送一次。{{question}} 填入题目，{{taskId}} 自动生成；服务支持附件时，可用 {{files}} 作为整个字段值，传入带限时下载地址的文件数组。'} />
      <Input label="回答字段" value={protocol.textPath} maxLength={200} disabled={disabled}
        placeholder="例如 data.answer" onChange={event => update({ textPath: event.target.value })}
        hint="JSON 回答填字段路径，如 data.answer；纯文本或 JSON 字符串回答填 $。混合回包中的其他 JSON 事件不会拼入纯文本回答。" />
      <Select label="回答接收方式" value={protocol.textMode} disabled={disabled}
        onChange={value => update({ textMode: value as ServiceProtocol["textMode"] })}
        options={[{ value: "append", label: "逐段追加（每次只返回新增文字）" }, { value: "replace", label: "整段替换（每次返回完整答案）" }]} />
      <Input label="结束字段" value={protocol.donePath} maxLength={200} disabled={disabled}
        placeholder="例如 done 或 status" onChange={event => update({ donePath: event.target.value })}
        hint="JSON 回包填结束字段；独立的文本结束帧填 $。" />
      <Input label="结束值（JSON）" value={protocol.doneValueJson} maxLength={1000} disabled={disabled}
        placeholder={'例如 true 或 "done"'} onChange={event => update({ doneValueJson: event.target.value })}
        hint={'需要与回包的值和类型一致。例如 true、"done"。文本结束帧 [end] 填 "[end]"，此时独立的 [start] 开始帧会被忽略。'} />
      <Input label="错误字段（可选）" value={protocol.errorPath} maxLength={200} disabled={disabled}
        placeholder="例如 error，没有可留空" onChange={event => update({ errorPath: event.target.value })}
        hint="该字段返回非空错误内容时，本次运行按失败结束。" />
      {!readOnly && <>
        <Textarea label="测试问题" value={question} rows={2} maxLength={10000} disabled={disabled}
          onChange={event => { setQuestion(event.target.value); setError(""); }} />
        <p className={styles.fieldHint}>测试会真实发送上面的 JSON，最长等待 15 秒，不保存配置、不创建测评记录。如果 JSON 是启动任务的请求，对方仍可能执行任务。取消测试或超时只会断开连接。</p>
        <div className={styles.testActions}>
          <Button type="button" variant="secondary" loading={testing} disabled={saving || !question.trim()} onClick={() => void sendTest()}>发送测试 JSON</Button>
          {testing && <Button type="button" variant="secondary" onClick={() => controller.current?.abort()}>取消测试</Button>}
        </div>
      </>}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {currentResult && <div className={styles.testResult} aria-live="polite">
        <InlineAlert tone={currentResult.status === "done" ? "success" : "warning"}>
          {currentResult.status === "done" ? "测试通过：已收到完整回答和结束标记。" : currentResult.connected && currentResult.messageCount > 0 ? "连通性通过：已连接并收到回包；完整问答未通过。" : "连通性未通过。"}
        </InlineAlert>
        {currentResult.status !== "done" && currentResult.error && <p>{currentResult.error}</p>}
        {!!currentResult.ignoredTextFrames && <p>收到 {currentResult.ignoredTextFrames} 条文本帧，当前回答字段只提取 JSON。若回答是纯文本，请将回答字段填为 $。</p>}
        <p>{currentResult.connected ? "已建立连接" : "未建立连接"} · 收到 {currentResult.messageCount} 条消息 · {(currentResult.elapsedMs / 1000).toFixed(1)} 秒</p>
        <details><summary>实际发送的 JSON（预览最多 8000 字符）</summary><pre>{currentResult.request}</pre></details>
        <details open><summary>实际回包（常见密钥字段已隐藏）</summary>
          {currentResult.frames.length ? currentResult.frames.map((frame, index) => <pre key={index}>{frame}</pre>) : <p>尚未收到可显示的文本或 JSON 回包。</p>}
          {currentResult.previewsTruncated && <p>回包预览已截断。</p>}
        </details>
        <details><summary>提取的回答（预览最多 8000 字符）</summary><pre>{currentResult.answer || "没有提取到回答"}</pre></details>
      </div>}
    </div>
  );
}
