"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StandardsAssistant, type StandardsAssistantHandle } from "@/components/standards-assistant";
import { DirectScore, type DirectScoreHandle, type StandardContent } from "@/components/direct-score";
import { BackLink, ConfirmDialog, Tabs, tabButtonId, tabPanelId } from "@/components/ui";
import styles from "./standards-workspace.module.css";

const items = [{ value: "generate", label: "生成标准" }, { value: "direct", label: "回答评分" }];
export function StandardsWorkspace({ returnTo }: { returnTo?: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"generate" | "direct">("generate");
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const assistant = useRef<StandardsAssistantHandle>(null);
  const direct = useRef<DirectScoreHandle>(null);
  function useForScore(question: string, standard: StandardContent) {
    const error = direct.current?.useStandard(question, standard);
    if (error) return error;
    setTab("direct");
    return "";
  }
  return <div className={styles.workspace}>
    <header className={styles.top}>
      <div className={styles.hero}>
        <div>
          <div className={styles.heading}>
            {returnTo && <BackLink href={returnTo} onClick={event => {
              if (!(assistant.current?.hasWork() || direct.current?.hasWork())) return;
              event.preventDefault();
              setPendingLeave(returnTo);
            }}>{returnTo.startsWith("/question-bank/") ? "返回题目详情" : "返回题库"}</BackLink>}
            <h1>测评助手</h1>
          </div>
          <p>生成可审阅的题目标准，或对已有回答做独立评分。</p>
        </div>
      </div>
      <div className={styles.tabsRow}>
        <Tabs variant="underline" items={items} value={tab} onChange={value => { if (value === "generate" || value === "direct") setTab(value); }} ariaLabel="测评助手" idBase="standards-workspace" />
      </div>
    </header>
    <section id={tabPanelId("standards-workspace", "generate")} role="tabpanel" aria-labelledby={tabButtonId("standards-workspace", "generate")} hidden={tab !== "generate"} className={styles.panel}>
      <StandardsAssistant ref={assistant} onUseForScore={useForScore} />
    </section>
    <section id={tabPanelId("standards-workspace", "direct")} role="tabpanel" aria-labelledby={tabButtonId("standards-workspace", "direct")} hidden={tab !== "direct"} className={styles.panel}>
      <DirectScore ref={direct} />
    </section>
    <ConfirmDialog
      open={Boolean(pendingLeave)}
      onClose={() => setPendingLeave(null)}
      onConfirm={() => {
        const href = pendingLeave;
        setPendingLeave(null);
        if (href) router.push(href);
      }}
      title="离开测评助手？"
      description="返回后，助手中未保存的内容和评分结果将丢失。"
      confirmLabel="离开"
      danger
    />
  </div>;
}
