"use client";

import { useState } from "react";
import { Checkbox, Dialog, EmptyState, InlineAlert, Input, Select, Textarea } from "@/components/ui";
import { useActionMessage } from "@/components/ui/action-message";
import { useAuth } from "@/components/auth-gate";
import { useGenerationServices } from "@/lib/use-generation-services";
import { canEvaluateQuestion } from "@/lib/evaluation-access";
import { scenarioTeamKeys, scenarioTeamNames, type ScenarioDraft, type ScenarioInput } from "@/components/scenario-plan";
import styles from "./ai-question-dialog.module.css";

type Draft = { domainKey?: string; serviceKey?: string; question: string };
type Round = ScenarioDraft["scenarioPlan"]["rounds"][number];

async function request<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || `请求失败（HTTP ${response.status}）`);
  return data as T;
}

function inputSource(input: ScenarioInput) {
  if (input.kind === "previous" && input.fromRound) return `第 ${input.fromRound} 轮产出`;
  if (input.kind === "runtime") return "运行时获取";
  return input.kind === "inline" ? "题面给定" : "随题附件";
}

function shortRoundLabel(round: Round, index: number) {
  const first = round.deliverable.split(/[、，,。；;]/)[0]?.trim() || '';
  const label = first || `第 ${index + 1} 轮`;
  return label.length > 26 ? `${label.slice(0, 26)}…` : label;
}

function recommendedTeams(adapterKey = "") {
  if (adapterKey === "physics-moe") return ["physics-training"];
  if (adapterKey === "literature") return ["mechanism-literature"];
  if (adapterKey === "literature-aircraft") return ["aerospace-literature"];
  if (["alpha-rsi", "alpha-combined-rsi", "alloy", "synthesis"].includes(adapterKey)) return ["composition"];
  if (["new-material", "new-material-rsi"].includes(adapterKey)) return ["molecular-design"];
  if (["mission-material", "advanced_research"].includes(adapterKey)) return ["file-analysis", "code"];
  return [];
}

export function AiQuestionDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const showMessage = useActionMessage();
  const generationCatalog = useGenerationServices();
  const canRunMulti = !user.evaluationAccess || user.evaluationAccess.mode === "multi";
  const [format, setFormat] = useState<"scenario" | "single">("scenario");
  const [mode, setMode] = useState<"domain" | "service">("service");
  const [serviceKey, setServiceKey] = useState("");
  const [scenarioId, setScenarioId] = useState("");
  const [roundCount, setRoundCount] = useState(4);
  const [teams, setTeams] = useState<string[]>([]);
  const [material, setMaterial] = useState<"auto" | "thermal-spec" | "thermal-series">("auto");
  const [topic, setTopic] = useState("");
  const [domainKey, setDomainKey] = useState("materials-rd");
  const [focus, setFocus] = useState("general");
  const [count, setCount] = useState(3);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [plan, setPlan] = useState<ScenarioDraft | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [collapsedRounds, setCollapsedRounds] = useState<Set<number>>(() => new Set());
  const [editingRound, setEditingRound] = useState<number | null>(null);
  const [editQuestion, setEditQuestion] = useState("");
  const [editDeliverable, setEditDeliverable] = useState("");
  const [editAcceptance, setEditAcceptance] = useState("");

  const services = generationCatalog.services;
  const activeService = services.find(item => item.key === serviceKey) || services.find(item => item.scenarios.length) || services[0];
  const serviceTeams = teams.length ? teams : recommendedTeams(activeService?.adapterKey || activeService?.key);
  const selectedScenario = activeService?.scenarios.find(item => item.id === scenarioId);
  const canGenerate = !generating && !saving && (format === "scenario"
    ? canRunMulti && Boolean(activeService) && serviceTeams.length > 0 && roundCount >= 2 && roundCount <= 6
    : mode === "service" ? Boolean(activeService) : focus !== "custom" || Boolean(topic.trim()));
  const resultCount = plan ? plan.scenarioPlan.rounds.length : drafts.length;

  function selectService(next: string) {
    setServiceKey(next);
    setScenarioId("");
    setTeams(recommendedTeams(services.find(item => item.key === next)?.adapterKey || next));
    setPlan(null);
    setEditingRound(null);
  }

  function changeFormat(next: "scenario" | "single") {
    setFormat(next);
    setPlan(null);
    setDrafts([]);
    setEditingRound(null);
    if (next === "scenario") {
      setMode("service");
      setTeams(recommendedTeams(activeService?.adapterKey || activeService?.key));
    }
  }

  async function generate() {
    if (!canGenerate) return;
    setGenerating(true);
    setPlan(null);
    setDrafts([]);
    try {
      const payload = format === "scenario"
        ? { questionFormat: "scenario", generationMode: "service", serviceKey: activeService.key, roundCount, teamKeys: serviceTeams, ...(material !== "auto" ? { materialTemplate: material } : {}), ...(selectedScenario ? { scenarioId: selectedScenario.id } : {}), ...(topic.trim() ? { topic: topic.trim() } : {}), count: 1 }
        : mode === "service"
          ? { generationMode: "service", serviceKey: activeService.key, ...(selectedScenario ? { scenarioId: selectedScenario.id } : {}), ...(topic.trim() ? { topic: topic.trim() } : {}), count }
          : { domainKey, focus, ...(focus === "custom" ? { topic: topic.trim() } : {}), count };
      const data = await request<{ items: unknown[] }>("/api/question-bank/generate", payload);
      if (!Array.isArray(data.items)) throw new Error("生成结果格式异常");
      if (format === "scenario") {
        const item = data.items[0] as ScenarioDraft | undefined;
        if (!item?.scenarioPlan || item.serviceKey !== activeService.key) throw new Error("生成结果缺少有效的多轮方案，请重试。");
        setPlan(item);
        setCollapsedRounds(new Set());
      } else {
        const items = data.items.filter((item): item is Draft => Boolean(item && typeof (item as Draft).question === "string"));
        if (!items.length) throw new Error("模型没有返回有效题目，请重试。");
        setDrafts(items);
      }
    } catch (reason) {
      showMessage("error", reason instanceof Error ? reason.message : "生成失败，请重试。");
    } finally {
      setGenerating(false);
    }
  }

  async function save() {
    if (saving || generating) return;
    setSaving(true);
    try {
      if (format === "scenario") {
        if (!plan) return;
        const data = await request<{ question?: { id?: string } }>("/api/question-bank/scenario-save", { serviceKey: plan.serviceKey, scenarioPlan: plan.scenarioPlan });
        if (!data.question?.id) throw new Error("保存结果格式异常，请刷新列表核实");
      } else {
        if (!drafts.length) return;
        await request("/api/question-bank/import", { items: drafts });
      }
      showMessage("success", format === "scenario" ? "多轮题目已保存到题库" : `已保存 ${drafts.length} 道题目`);
      onSaved();
      onClose();
    } catch (reason) {
      showMessage("error", reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(index: number) {
    if (!plan) return;
    const round = plan.scenarioPlan.rounds[index];
    setEditingRound(index);
    setEditQuestion(round.question);
    setEditDeliverable(round.deliverable);
    setEditAcceptance(round.acceptance.join("\n"));
  }

  function saveRound() {
    if (!plan || editingRound === null) return;
    const acceptance = editAcceptance.split("\n").map(item => item.trim()).filter(Boolean);
    if (!editQuestion.trim() || !editDeliverable.trim() || !acceptance.length) {
      showMessage("error", "本轮的原话、交付和验收要点都需要填写。");
      return;
    }
    const rounds = plan.scenarioPlan.rounds.map((item, index) => index === editingRound ? { ...item, question: editQuestion.trim(), deliverable: editDeliverable.trim(), acceptance } : item);
    setPlan({ ...plan, scenarioPlan: { ...plan.scenarioPlan, rounds } });
    setEditingRound(null);
  }

  const footerText = format === "scenario"
    ? plan ? `多轮题目 · ${plan.scenarioPlan.rounds.length} 轮 · ${plan.scenarioPlan.teamKeys.length} 项能力` : `多轮题目 · ${roundCount} 轮 · ${serviceTeams.length} 项能力`
    : drafts.length ? `单题 · ${drafts.length} 道待保存` : `单题 · ${count} 道`;

  return <Dialog
    open
    onClose={onClose}
    title="AI 出题"
    description={format === "scenario" ? "一次生成一份多轮方案，逐轮调整后保存到题库。" : "生成单题，确认后保存到题库。"}
    className={styles.dialog}
    contentClassName={styles.content}
    busy={generating || saving}
    footerStart={<span className={styles.footerStart}>{footerText}</span>}
    footer={<>
      <button type="button" className={styles.footerSecondary} disabled={generating || saving} onClick={onClose}>取消</button>
      {resultCount > 0
        ? <button type="button" className={styles.footerPrimary} disabled={generating || saving} onClick={() => void save()}>{saving ? "保存中…" : format === "scenario" ? "保存多轮题目" : `保存 ${drafts.length} 道`}</button>
        : <button type="button" className={styles.footerPrimary} disabled={!canGenerate} onClick={() => void generate()}>{generating ? "生成中…" : "生成题目"}</button>}
    </>}
  >
    <div className={styles.workspace}>
      <aside className={styles.settings}>
        <Select block label="题目形式" value={format} onChange={value => changeFormat(value as "scenario" | "single")} disabled={generating || saving} options={[{ value: "scenario", label: "多轮题目" }, { value: "single", label: "单题" }]} />
        {format === "scenario" ? <>
          <Select block label="被测服务" value={activeService?.key || ""} onChange={selectService} disabled={generating || saving} options={services.map(item => ({ value: item.key, label: item.label, disabled: !canEvaluateQuestion(user.evaluationAccess, { serviceKey: item.key }) }))} />
          {generationCatalog.error && <InlineAlert tone="danger">{generationCatalog.error}</InlineAlert>}
          {activeService && activeService.scenarios.length === 0 && <InlineAlert tone="warning">该服务尚未配置出题场景。</InlineAlert>}
          <Select block label="出题场景" value={scenarioId} onChange={value => { setScenarioId(value); setPlan(null); }} disabled={generating || saving} options={[{ value: "", label: "自动选择场景" }, ...(activeService?.scenarios || []).map(item => ({ value: item.id, label: item.name }))]} />
          <Input label="轮次数量" type="number" min={2} max={6} value={roundCount} onChange={event => { setRoundCount(Number(event.target.value)); setPlan(null); }} disabled={generating || saving} />
          <details className={styles.teamPicker} open>
            <summary>覆盖能力 · {serviceTeams.length} 项</summary>
            <div className={styles.teamGrid}>{scenarioTeamKeys.map(key => <Checkbox key={key} label={scenarioTeamNames[key]} checked={serviceTeams.includes(key)} disabled={generating || saving} onChange={() => { setTeams(current => { const source = current.length ? current : serviceTeams; return source.includes(key) ? source.filter(item => item !== key) : [...source, key]; }); setPlan(null); }} />)}</div>
          </details>
          <Select block label="随题材料" value={material} onChange={value => { setMaterial(value as typeof material); setPlan(null); }} disabled={generating || saving} options={[{ value: "auto", label: "自动选择" }, { value: "thermal-spec", label: "散热规格书 PDF" }, { value: "thermal-series", label: "热工况数据 CSV" }]} />
          <Textarea label="主题（选填）" rows={2} maxLength={500} value={topic} onChange={event => { setTopic(event.target.value); setPlan(null); }} disabled={generating || saving} placeholder="例如：低功耗边缘盒子" />
        </> : <>
          <Select block label="出题方式" value={mode} onChange={value => { setMode(value as "domain" | "service"); setPlan(null); }} disabled={generating || saving} options={[{ value: "domain", label: "按领域" }, { value: "service", label: "按被测服务" }]} />
          {mode === "domain" ? <>
            <Select block label="领域" value={domainKey} onChange={value => { setDomainKey(value); setDrafts([]); }} disabled={generating || saving} options={[{ value: "materials-rd", label: "材料研发" }, { value: "chip-packaging", label: "芯片封装" }, { value: "space-computing-interdisciplinary", label: "太空计算" }]} />
            <Select block label="出题方向" value={focus} onChange={value => { setFocus(value); setDrafts([]); }} disabled={generating || saving} options={[{ value: "general", label: "综合出题（推荐）" }, { value: "principles", label: "基础原理" }, { value: "design", label: "方案设计" }, { value: "comparison", label: "性能对比" }, { value: "validation", label: "实验验证" }, { value: "diagnosis", label: "问题诊断" }, { value: "custom", label: "自定义主题" }]} />
            {focus === "custom" && <Textarea label="自定义主题" rows={2} maxLength={500} value={topic} onChange={event => setTopic(event.target.value)} disabled={generating || saving} />}
          </> : <>
            <Select block label="被测服务" value={activeService?.key || ""} onChange={selectService} disabled={generating || saving} options={services.map(item => ({ value: item.key, label: item.label, disabled: !canEvaluateQuestion(user.evaluationAccess, { serviceKey: item.key }) }))} />
            <Select block label="出题场景" value={scenarioId} onChange={setScenarioId} disabled={generating || saving} options={[{ value: "", label: "自动选择场景" }, ...(activeService?.scenarios || []).map(item => ({ value: item.id, label: item.name }))]} />
            <Textarea label="主题（选填）" rows={2} maxLength={500} value={topic} onChange={event => setTopic(event.target.value)} disabled={generating || saving} />
          </>}
          <Input label="生成数量" type="number" min={1} max={10} value={count} onChange={event => { setCount(Number(event.target.value)); setDrafts([]); }} disabled={generating || saving} />
        </>}
      </aside>
      <section className={styles.results}>
        {format === "scenario" ? <>
          {generating && !plan && <div className={styles.generating}><EmptyState state="loading" title="正在生成多轮方案…" description={`${roundCount} 轮 · ${serviceTeams.length} 项能力`} /></div>}
          {!generating && !plan && <div className={styles.generating}><EmptyState state="empty" title="还没有生成方案" description="调整左侧设置后点击生成题目。" /></div>}
          {plan && <div className={styles.plan}>
            <header className={styles.planHead}>
              <div><h2>{plan.scenarioPlan.title}</h2><p>{plan.scenarioPlan.goal}</p><div className={styles.meta}><span className={styles.tag}>{activeService?.label || plan.serviceKey}</span><span className={styles.tag}>{plan.scenarioPlan.rounds.length} 轮</span><span className={styles.tag}>{plan.scenarioPlan.teamKeys.length} 项能力</span></div></div>
              <button type="button" className={styles.planAction} aria-label="重新生成整题" title="重新生成整题" disabled={generating || saving} onClick={() => void generate()}>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.47-3.54" /><path d="M13 3.6V6h-2.4" /></svg>
              </button>
            </header>
            <div className={styles.planScroll}>
              {plan.scenarioPlan.rounds.map((round, index) => <article className={styles.round} key={`${index}-${round.deliverable}`}>
                <div className={styles.roundHead}>
                  <button type="button" className={styles.roundToggle} aria-expanded={!collapsedRounds.has(index)} onClick={() => setCollapsedRounds(current => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next; })}>
                    <span className={styles.roundCaret} aria-hidden="true">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={collapsedRounds.has(index) ? "m6 4 4 4-4 4" : "m4 6 4 4 4-4"} /></svg>
                    </span>
                    <span className={styles.roundStep}>第 {index + 1} 轮</span>
                    <strong className={styles.roundName}>{shortRoundLabel(round, index)}</strong>
                  </button>
                  <button type="button" className={styles.roundEdit} disabled={generating || saving} onClick={() => startEdit(index)}>编辑</button>
                </div>
                {editingRound === index ? <div className={styles.editor}>
                  <Textarea label="本轮用户原话" rows={4} value={editQuestion} onChange={event => setEditQuestion(event.target.value)} disabled={saving} />
                  <Input label="本轮交付" value={editDeliverable} onChange={event => setEditDeliverable(event.target.value)} disabled={saving} />
                  <Textarea label="验收要点（每行一条）" rows={4} value={editAcceptance} onChange={event => setEditAcceptance(event.target.value)} disabled={saving} />
                  <div className={styles.editorActions}><button type="button" className={styles.roundAction} disabled={saving} onClick={() => setEditingRound(null)}>取消</button><button type="button" className={styles.editorPrimary} disabled={saving} onClick={saveRound}>保存本轮</button></div>
                </div> : <>
                  <p className={styles.roundDeliverable} title={round.deliverable}>交付：{round.deliverable}</p>
                  <p className={styles.question}>{round.question}</p>
                  <div className={styles.meta}><span>输入 {round.inputs.length}</span><span>验收 {round.acceptance.length}</span><span>{round.teamKeys.map(key => scenarioTeamNames[key] || key).join("、")}</span></div>
                  {!collapsedRounds.has(index) && <div className={styles.details}>
                    <div><p className={styles.detailLabel}>输入来源</p><ul className={styles.inputList}>{round.inputs.map((input, inputIndex) => <li key={`${inputIndex}-${input.description}`}><span>{input.description}</span><small>{inputSource(input)}</small></li>)}</ul></div>
                    <div><p className={styles.detailLabel}>验收要点</p><ul className={styles.checkList}>{round.acceptance.map(item => <li key={item}>{item}</li>)}</ul></div>
                  </div>}
                </>}
              </article>)}
            </div>
          </div>}
        </> : <>
          {generating && !drafts.length && <div className={styles.generating}><EmptyState state="loading" title="正在生成题目…" description={`${count} 道 · ${mode === "service" ? activeService?.label || "" : "按领域"}`} /></div>}
          {!generating && !drafts.length && <div className={styles.generating}><EmptyState state="empty" title="还没有生成题目" description="调整左侧设置后点击生成题目。" /></div>}
          {drafts.length > 0 && <div className={styles.drafts}>
            <div className={styles.draftsHead}><div><strong>生成结果</strong><span>{drafts.length} 道待保存</span></div><button type="button" className={styles.roundAction} disabled={generating || saving} onClick={() => void generate()}>重新生成</button></div>
            {drafts.map((draft, index) => <article className={styles.draft} key={`${index}-${draft.question}`}>
              <span className={styles.draftIndex}>{String(index + 1).padStart(2, "0")}</span>
              <div><p>{draft.question}</p><div className={styles.meta}><span className={styles.tag}>{draft.serviceKey ? activeService?.label || draft.serviceKey : "按领域"}</span><span className={styles.tag}>单题</span></div></div>
              <button type="button" className={styles.textAction} disabled={saving} onClick={() => setDrafts(current => current.filter((_, itemIndex) => itemIndex !== index))}>移除</button>
            </article>)}
          </div>}
        </>}
      </section>
    </div>
  </Dialog>;
}
