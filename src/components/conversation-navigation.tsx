"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import styles from "./research-followups.module.css";

type Entry = { id: string; question: string; answer: string };
type Props = { history: RefObject<HTMLDivElement | null>; entries: Entry[] };

export function ConversationNavigation({ history, entries }: Props) {
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<{ index: number; top: number } | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const count = entries.length;
  const jumpPosition = useRef<{ index: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const node = history.current;
    if (!node) return;
    const turns = Array.from(node.querySelectorAll<HTMLElement>("[data-conversation-turn]"));
    function update() {
      if (!node) return;
      if (jumpPosition.current && Math.abs(node.scrollTop - jumpPosition.current.top) < 1) {
        setActive(jumpPosition.current.index);
        return;
      }
      jumpPosition.current = null;
      const top = node.getBoundingClientRect().top + 8;
      const bottom = node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
      const index = bottom ? turns.length - 1 : turns.findLastIndex(turn => turn.getBoundingClientRect().top <= top);
      setActive(Math.max(0, index));
    }
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    turns.forEach(turn => observer.observe(turn));
    return () => { observer.disconnect(); node.removeEventListener("scroll", update); };
  }, [history, count]);

  useLayoutEffect(() => {
    const strip = rail.current;
    const mark = strip?.children[active];
    if (!strip || !mark) return;
    const bounds = strip.getBoundingClientRect(), rect = mark.getBoundingClientRect();
    if (rect.top < bounds.top) strip.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) strip.scrollTop += rect.bottom - bounds.bottom;
  }, [active]);

  function jump(index: number) {
    const node = history.current;
    const target = node?.querySelector<HTMLElement>(`[data-conversation-turn="${index}"]`);
    if (!node || !target) return;
    const top = node.scrollTop + target.getBoundingClientRect().top - node.getBoundingClientRect().top;
    node.scrollTo({ top });
    // 末尾的短轮次可能无法滚到顶部，仍标记用户实际选择的轮次。
    jumpPosition.current = { index, top };
    setActive(index);
    target.focus({ preventScroll: true });
    setPreview(null);
  }
  function show(index: number, button: HTMLButtonElement) {
    const bounds = rail.current?.getBoundingClientRect();
    if (bounds) setPreview({ index, top: button.getBoundingClientRect().top - bounds.top + button.offsetHeight / 2 });
  }
  const item = preview && entries[preview.index];
  return <nav className={styles.nav} aria-label="对话定位" onMouseLeave={() => setPreview(null)}
    onKeyDown={event => { if (event.key === "Escape") setPreview(null); }}>
    <div className={styles.marks} ref={rail} onScroll={() => setPreview(null)}>
      {entries.map((entry, index) => <button key={entry.id} type="button"
        aria-label={`第 ${index + 1} 轮：${entry.question.slice(0, 80)}`}
        aria-current={active === index ? "location" : undefined}
        onMouseEnter={event => show(index, event.currentTarget)} onFocus={event => show(index, event.currentTarget)}
        onBlur={() => setPreview(null)} onClick={() => jump(index)}><span /></button>)}
    </div>
    {preview && item && <div className={styles.turnPreview} aria-hidden="true" style={{ top: preview.top }}>
      <small>第 {preview.index + 1} 轮</small><strong>{item.question.slice(0, 180)}</strong><p>{item.answer.slice(0, 320)}</p>
    </div>}
  </nav>;
}
