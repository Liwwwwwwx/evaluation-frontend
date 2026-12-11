"use client";

import { useId, useState } from "react";
import { downloadScenarioAttachment } from "@/lib/scenario-attachment";

export type ScenarioInput = { kind: "inline" | "previous" | "attachment" | "runtime"; description: string; fromRound?: number; filename?: string; content?: string };
export type ScenarioRound = { question: string; teamKeys: string[]; inputs: ScenarioInput[]; deliverable: string; acceptance: string[] };
export type ScenarioPlan = { version: 1; title: string; goal: string; teamKeys: string[]; rounds: ScenarioRound[] };
export type ScenarioDraft = { serviceKey: string; question: string; scenarioPlan: ScenarioPlan };

export const scenarioTeamNames: Record<string, string> = {
  code: "代码工程师", "physics-inference": "AI4S 物理推理", "physics-training": "泛化物理建模与训练", dft: "材料 DFT 计算", "molecular-design": "新材料分子结构",
  composition: "材料配比与制备", optimization: "数学建模与优化", "mechanism-literature": "科学机理文献", "aerospace-literature": "航空航天文献",
  cad: "CAD 几何建模", "file-analysis": "文件分析总结", "general-qa": "通用知识问答", "robot-data": "Robot IMU 与压力数据",
};
export const scenarioTeamKeys = Object.keys(scenarioTeamNames);

function inputSource(input: ScenarioInput) {
  if (input.kind === "previous" && input.fromRound) return `（第 ${input.fromRound} 轮产出）`;
  if (input.kind === "runtime") return "（运行时获取）";
  return input.kind === "inline" ? "（题面给定）" : "（随题附件）";
}

const toneOf = (index: number) => String((index % 6) + 1);

export function ScenarioPlanSections({ plan, disabled = false, showAcceptance = true }: { plan: ScenarioPlan; disabled?: boolean; showAcceptance?: boolean }) {
  const prefix = useId().replace(/:/g, '');
  const [active, setActive] = useState(0);
  function jump(index: number) {
    setActive(index);
    const node = document.getElementById(`${prefix}-round-${index}`);
    if (node instanceof HTMLDetailsElement) node.open = true;
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return <div className="scenario-plan-sections">
    <nav className="scenario-round-nav" aria-label="轮次定位">
      {plan.rounds.map((round, index) => <button key={index} type="button" data-tone={toneOf(index)} className={`scenario-round-jump${active === index ? ' is-active' : ''}`} title={`第 ${index + 1} 轮 · ${round.deliverable}`} aria-label={`跳到第 ${index + 1} 轮：${round.deliverable}`} onClick={() => jump(index)}>
        <i aria-hidden="true" />
        <span>第 {index + 1} 轮</span>
      </button>)}
    </nav>
    {plan.rounds.map((round, index) => <details key={`${index}-${round.question}`} id={`${prefix}-round-${index}`} open className="scenario-round-card" data-tone={toneOf(index)}>
      <summary>
        <span className="scenario-round-index">第 {index + 1} 轮</span>
        <strong className="scenario-round-title">{round.deliverable}</strong>
        <span className="scenario-round-chevron" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg></span>
      </summary>
      <div className="scenario-round-body">
        <p className="scenario-round-deliverable">交付：{round.deliverable}</p>
        <p className="scenario-round-question">{round.question}</p>
        <p className="scenario-round-label">输入来源</p>
        <ul className="scenario-round-list">{round.inputs.map((input, inputIndex) => <li key={`${inputIndex}-${input.description}`}>
          {input.description} {inputSource(input)}
          {input.kind === "attachment" && input.filename && input.content && <button type="button" className="text-button" disabled={disabled} onClick={() => void downloadScenarioAttachment(input.filename!, input.content!)}>下载 {input.filename}</button>}
          {input.kind === "inline" && input.content && <pre className="scenario-inline-content">{input.content}</pre>}
        </li>)}</ul>
        {showAcceptance && <><p className="scenario-round-label">验收要点</p>
        <ul className="scenario-round-list">{round.acceptance.map(item => <li key={item}>{item}</li>)}</ul></>}
        <p className="scenario-round-teams">覆盖：{round.teamKeys.map(key => scenarioTeamNames[key] || key).join("、")}</p>
      </div>
    </details>)}
  </div>;
}
