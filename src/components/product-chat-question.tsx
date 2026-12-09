"use client";

import { FollowupDraftContext } from "@/components/conversation-blocks";
import { RunActionIcon } from "@/components/ui/icons";
import { useContext, useState } from "react";
import { RunCopyButton } from "@/components/run-copy-button";
import { RunInputFileChips } from "@/components/run-input-file-picker";
import type { RunInputFile } from "@/lib/run-input-files";

export function ProductChatQuestion({ question, files }: { question: string; files: RunInputFile[] }) {
  const [expanded, setExpanded] = useState(false);
  const fillDraft = useContext(FollowupDraftContext);
  const long = question.length > 600;
  return <div className="product-chat-question" role="group" aria-label="用户提问">
    <div className={`run-question-wrap${long && !expanded ? " is-clamped" : ""}`}>
      <p className="run-question">{question}</p>
      <RunInputFileChips files={files} />
      {long && <button type="button" className="run-question-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "收起题目" : "展开全部题目"}
      </button>}
    </div>
    <div className="product-message-actions">
      <RunCopyButton label="提问" getText={() => question} />
      {fillDraft && <button type="button" className="run-copy-button" aria-label="编辑后追问" title="将提问文字填入追问框" onClick={() => fillDraft(question)}>
        <RunActionIcon action="edit" />
      </button>}
    </div>
  </div>;
}
