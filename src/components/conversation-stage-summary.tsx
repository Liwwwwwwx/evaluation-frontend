import { conversationStages } from "@/lib/conversation-review";

export function ConversationStageSummary({ scoring, scores }: { scoring: unknown; scores: unknown }) {
  const stages = conversationStages(scoring, scores);
  if (!stages.length) return null;
  return <div className="score-table-wrap">
    <table className="score-req-table" aria-label="业务阶段验收">
      <colgroup><col /><col className="score-col-judge" /><col className="score-col-judge" /></colgroup>
      <thead><tr><th scope="col">业务阶段</th><th scope="col">DeepSeek</th><th scope="col">千问</th></tr></thead>
      <tbody>{stages.map(stage => <tr key={stage.id}>
        <td><span className="score-req-text">{stage.name}</span><p className="score-req-muted">第 {stage.rounds} 轮</p></td>
        {stage.results.map((result, index) => <td key={index}>{result}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
