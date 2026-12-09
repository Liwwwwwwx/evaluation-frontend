export function AnswerWaiting() {
  return <span role="status" className="answer-waiting">
    <span className="sr-only">正在等待回答</span>
    <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
  </span>;
}
