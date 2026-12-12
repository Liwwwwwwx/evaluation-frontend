"use client";

import { useId, type ReactNode } from "react";
import { IconButton } from "./icon-button";

function MoreDots() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>;
}

export function MoreActions({ label, onOpen, children, variant }: { label: string; variant?: "row"; onOpen?: () => void; children: (close: () => void) => ReactNode }) {
  const moreId = useId();
  const triggerId = moreId + "-trigger";
  function closeMore() {
    document.getElementById(moreId)?.hidePopover();
    document.getElementById(triggerId)?.focus();
  }
  const trigger = variant === "row"
    ? <button id={triggerId} type="button" className="run-action-button" popoverTarget={moreId} title={label} aria-label={label}><MoreDots /></button>
    : <IconButton id={triggerId} label={label} popoverTarget={moreId}><MoreDots /></IconButton>;
  return <>
    {trigger}
    <div popover="auto" id={moreId} className="run-action-menu run-detail-menu" role="group" aria-label={label}
      onBeforeToggle={event => {
        const trigger = document.getElementById(triggerId);
        if (event.target !== event.currentTarget || event.newState !== "open" || !trigger) return;
        const rect = trigger.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        const above = below < (variant === "row" ? 330 : 180) && rect.top > below;
        const style = event.currentTarget.style;
        style.top = above ? "auto" : `${rect.bottom + 4}px`;
        style.bottom = above ? `${window.innerHeight - rect.top + 4}px` : "auto";
        style.maxHeight = `${Math.max(0, (above ? rect.top : below) - 12)}px`;
        onOpen?.();
        event.currentTarget.style.right = `${document.documentElement.clientWidth - rect.right}px`;
      }}>
      {children(closeMore)}
    </div>
  </>;
}
