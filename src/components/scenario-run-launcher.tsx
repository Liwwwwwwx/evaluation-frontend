"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, InlineAlert, Select } from "@/components/ui";
import { useAuth } from "@/components/auth-gate";
import { canEvaluateQuestion } from "@/lib/evaluation-access";
import { availableEvaluationServices, type EvaluationService } from "@/lib/evaluation-services";
import { attachmentSelection } from "@/lib/run-input-files";
import { createUnifiedRun } from "@/lib/unified-run-request";
import { describeError } from "@/lib/error-message";
import { prepareScenarioRoundFiles, scenarioRoundQuestion, SCENARIO_ROUND_QUESTION_MAX_LENGTH } from "@/lib/scenario-run";
import type { ScenarioPlan } from "@/components/scenario-plan";

const SCENARIO_SERVICE_KEYS = new Set(["alpha-web-material", "alpha-web-ic", "alpha-web-research"]);

type Props = {
  question: { id: string; question: string; serviceKey?: string | null; applicableServices?: string[] | null; datasetVersion: string };
  plan: ScenarioPlan;
};

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || "服务列表读取失败");
  return data as T;
}

export function ScenarioRunLauncher({ question, plan }: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const [services, setServices] = useState<EvaluationService[]>([]);
  const [loadingServices, setLoadingServices] = useState(true);
  const [serviceError, setServiceError] = useState("");
  const [service, setService] = useState("");
  const [runtimeConfirmed, setRuntimeConfirmed] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState("");
  const firstRound = plan.rounds[0];
  const runtimeInputs = useMemo(() => (firstRound?.inputs || []).filter(input => input.kind === "runtime"), [firstRound]);
  const firstQuestion = useMemo(() => firstRound ? scenarioRoundQuestion(firstRound) : "", [firstRound]);
  const questionTooLong = firstQuestion.length > SCENARIO_ROUND_QUESTION_MAX_LENGTH;
  const hasWrite = user.permissions?.includes("team-services:write") === true;
  const hasMulti = !user.evaluationAccess || user.evaluationAccess.mode === "multi";
  const runnableServices = services.filter(item => SCENARIO_SERVICE_KEYS.has(item.key) && item.enabled
    && (!question.serviceKey || ["mission-material", "advanced_research", item.key].includes(question.serviceKey) || question.applicableServices?.includes(item.key))
    && canEvaluateQuestion(user.evaluationAccess, { serviceKey: item.key }));
  const selectedService = runnableServices.find(item => item.key === service);
  const canLaunch = Boolean(firstRound && selectedService && hasWrite && hasMulti && !questionTooLong && !launching && (runtimeInputs.length === 0 || runtimeConfirmed));

  useEffect(() => {
    const controller = new AbortController();
    setLoadingServices(true);
    fetch("/api/evaluation/unified/services", { cache: "no-store", signal: controller.signal })
      .then(readJson<{ items?: unknown }>)
      .then(data => {
        if (controller.signal.aborted) return;
        setServices(availableEvaluationServices(data.items));
        setServiceError("");
      })
      .catch(error => { if (!controller.signal.aborted) setServiceError(describeError(error, "无法读取可用测评服务。")); })
      .finally(() => { if (!controller.signal.aborted) setLoadingServices(false); });
    return () => controller.abort();
  }, []);

  async function launch() {
    if (!canLaunch || !firstRound || !selectedService) return;
    setLaunching(true); setLaunchError("");
    try {
      const files = await prepareScenarioRoundFiles(firstRound, user.id || "");
      const body = JSON.stringify({
        serviceKey: selectedService.key,
        question: firstQuestion,
        sourceType: "scenario",
        questionId: question.id,
        datasetVersion: question.datasetVersion,
        ...attachmentSelection(files),
      });
      const runId = await createUnifiedRun(body);
      sessionStorage.setItem("evaluation-unified-run", runId);
      sessionStorage.removeItem("evaluation-unified-pending");
      window.dispatchEvent(new Event("evaluation-unified-change"));
      router.replace(`/runs/${encodeURIComponent(runId)}`);
    } catch (error) {
      setLaunchError(describeError(error, "无法发起多轮测评。"));
    } finally { setLaunching(false); }
  }

  return <section className="scenario-run-launcher" aria-labelledby="scenario-run-title">
    <div className="scenario-run-heading">
      <div><h2 id="scenario-run-title">进入多轮测评</h2><p>先发送第 1 轮，后续轮次会在运行页按计划逐轮载入；不会把验收标准发送给被测服务。</p></div>
      <span className="scenario-run-count">共 {plan.rounds.length} 轮</span>
    </div>
    {!hasWrite && <InlineAlert tone="warning">当前账号没有测评执行权限，只能查看场景方案。</InlineAlert>}
    {hasWrite && !hasMulti && <InlineAlert tone="warning">当前账号未开通多轮测评权限，请联系管理员。</InlineAlert>}
    {serviceError && <InlineAlert tone="danger">{serviceError}</InlineAlert>}
    <div className="scenario-run-fields">
      <Select block label="测评服务" value={service} onChange={setService} disabled={loadingServices || launching} options={[{ value: "", label: loadingServices ? "正在读取可用服务…" : "请选择 ALPHA 产品服务", disabled: true }, ...runnableServices.map(item => ({ value: item.key, label: item.label }))]} />
      <p className="scenario-run-hint">各轮使用同一服务，保留前面的对话内容。</p>
      {!loadingServices && !serviceError && runnableServices.length === 0 && <InlineAlert tone="warning">当前没有适用且已授权的多轮服务，请联系管理员开通。</InlineAlert>}
    </div>
    {firstRound && <details className="scenario-run-preview" open>
      <summary>预览首轮发送内容</summary>
      <pre>{firstQuestion || "首轮题面为空"}</pre>
      <p>正文 {firstQuestion.length} / {SCENARIO_ROUND_QUESTION_MAX_LENGTH} 字符 · 附件 {firstRound.inputs.filter(input => input.kind === "attachment").length} 个</p>
    </details>}
    {questionTooLong && <InlineAlert tone="danger">首轮题面（含内联输入）超过 2000 字符，当前不会发送；请先编辑题目或把长内容改为附件。</InlineAlert>}
    {runtimeInputs.length > 0 && <div className="scenario-run-runtime">
      <p><strong>首轮运行时前置条件</strong>：请确认以下输入已准备好，页面不会自动替你补齐。</p>
      <ul>{runtimeInputs.map((input, index) => <li key={`${index}-${input.description}`}>{input.description}</li>)}</ul>
      <Checkbox checked={runtimeConfirmed} onChange={() => setRuntimeConfirmed(value => !value)} disabled={launching} label="我已确认首轮所需的运行时输入已准备好" />
    </div>}
    {launchError && <InlineAlert tone="danger">{launchError}</InlineAlert>}
    <div className="scenario-run-actions"><Button variant="primary" loading={launching} disabled={!canLaunch} onClick={() => void launch()}>{launching ? "准备首轮输入…" : "开始多轮测评"}</Button></div>
  </section>;
}
