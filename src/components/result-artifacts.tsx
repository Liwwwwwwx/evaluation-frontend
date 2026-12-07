"use client";

/* eslint-disable @next/next/no-img-element -- 登录校验的同源产物直接读取，保留GIF动图及原始比例。 */

import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RunActionIcon } from "@/components/ui/icons";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { ArtifactLinkContext, artifactStorageIdentity } from "@/components/artifact-link-context";
import { ArtifactStlPreview } from "@/components/artifact-stl-preview";
import { parsePreviewTable } from "@/lib/artifact-preview";
import { Button, Dialog } from "@/components/ui";
import { record, safeHttpUrl, text } from "@/lib/structured-results";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"];
const TEXT_EXTENSIONS = ["md", "markdown", "txt", "log", "json", "jsonl", "csv", "tsv", "cif", "py", "js", "jsx", "ts", "tsx", "html", "css", "scss", "xml", "yaml", "yml", "sh", "sql", "toml", "ini", "c", "cpp", "h", "hpp", "m", "r", "jl", "f90", "lean"];
const DOWNLOAD_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...TEXT_EXTENSIONS, "pdf", "glb", "gltf", "stl", "zip", "npz", "docx", "xlsx", "ipynb"]);

function ModelPreview({ src, title }: { src: string; title: string }) {
  const [enabled, setEnabled] = useState(true); const [ready, setReady] = useState(false); const [loaded, setLoaded] = useState(false); const [error, setError] = useState(""); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    import("@google/model-viewer").then(() => { if (active) setReady(true); }).catch(() => { if (active) setError("三维查看器加载失败，可重试或下载原文件。"); });
    return () => { active = false; };
  }, [enabled, attempt]);
  const viewerRef = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const onLoad = () => setLoaded(true); const onError = () => setError("模型加载失败，可重试或下载原文件。");
    element.addEventListener("load", onLoad); element.addEventListener("error", onError);
    return () => { element.removeEventListener("load", onLoad); element.removeEventListener("error", onError); };
  }, []);
  if (!enabled) return <button type="button" className="secondary-button" onClick={() => setEnabled(true)}>查看三维模型</button>;
  return <div className="result-model-preview">{error ? <div role="status"><p>{error}</p><button type="button" className="secondary-button" onClick={() => { setError(""); setLoaded(false); setAttempt(value => value + 1); }}>重试模型预览</button></div> : <>{!loaded && <p className="run-score-note" role="status">{ready ? "正在读取三维文件…" : "正在加载三维查看器…"}</p>}{ready && createElement("model-viewer", { key: attempt, ref: viewerRef, src: `${src}?previewAttempt=${attempt}`, alt: title, "camera-controls": true, "touch-action": "pan-y", "interaction-prompt": "none", "shadow-intensity": "0.5", class: "result-model-canvas" })}<p className="run-score-note">拖动旋转、滚轮缩放；模型内容以原服务文件为准。</p></>}</div>;
}

function ImagePreview({ src, title }: { src: string; title: string }) {
  const [error, setError] = useState(false); const [attempt, setAttempt] = useState(0);
  if (error) return <div role="status"><p className="run-score-note">图片预览失败，可重试或下载原文件。</p><button type="button" className="secondary-button" onClick={() => { setError(false); setAttempt(value => value + 1); }}>重新加载图片</button></div>;
  return <img className="result-preview-image" src={`${src}?previewAttempt=${attempt}`} alt={title} loading="lazy" onError={() => setError(true)} />;
}

function FilePreview({ src, extension, title }: { src: string; extension: string; title: string }) {
  const [content, setContent] = useState<Uint8Array | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(src, { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          const result = record(await response.json().catch(() => null));
          throw Error(text(record(result?.error)?.message) || "文件暂无法读取，请重试。");
        }
        if (!response.body) throw Error("文件暂无法读取，请重试。");
        if (Number(response.headers.get("content-length")) > 20 * 1024 * 1024) throw Error("文件超过 20 MiB 预览上限，请下载查看。");
        const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
        try {
          while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 20 * 1024 * 1024) throw Error("文件超过 20 MiB 预览上限，请下载查看。"); chunks.push(part.value); }
        } finally { await reader.cancel().catch(() => {}); }
        const data = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
        if (!controller.signal.aborted) setContent(data);
      } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "文件读取失败。"); }
    }
    void load();
    return () => controller.abort();
  }, [src]);
  if (error) return <p className="run-score-note" role="status">{error}</p>;
  if (!content) return <p className="run-score-note" role="status">正在读取文件内容…</p>;
  if (extension === "pdf") return <PdfPreview content={content} title={title} />;
  let value = new TextDecoder().decode(content);
  if (extension === "md" || extension === "markdown") return <div className="run-answer result-preview-markdown"><AnswerMarkdown content={value} /></div>;
  if (extension === "csv" || extension === "tsv") {
    const table = parsePreviewTable(value, extension === "tsv" ? "\t" : ",");
    return <div className="result-preview-table">{table.truncated && <p className="run-score-note">仅展示前 500 行、100 列，请下载查看完整文件。</p>}<div className="result-preview-table-scroll"><table><tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => i === 0 ? <th key={j}>{cell}</th> : <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div></div>;
  }
  if (extension === "json") { try { value = JSON.stringify(JSON.parse(value), null, 2); } catch { /* 保留原始文本。 */ } }
  return <pre className="result-preview-text">{value}</pre>;
}

function PdfPreview({ content, title }: { content: Uint8Array; title: string }) {
  const ref = useCallback((iframe: HTMLIFrameElement | null) => {
    if (!iframe) return;
    const url = URL.createObjectURL(new Blob([content as BlobPart], { type: "application/pdf" }));
    iframe.src = url;
    return () => { iframe.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [content]);
  return <iframe ref={ref} title={title} className="result-preview-pdf" />;
}

function previewType(file: Record<string, unknown> | null) {
  if (!file) return "";
  const size = typeof file.size === "number" && Number.isFinite(file.size) ? file.size : null;
  return size && size > 0 ? `${Math.max(1, Math.round(size / 1024))} KB` : "";
}

function fileEntries(values: unknown, prefix: string) {
  if (!Array.isArray(values)) return [];
  return values.flatMap((value, index) => {
    const file = record(value);
    const original = safeHttpUrl(file?.url);
    const localProofName = file?.source === "nexus_verified_source" ? text(file.name) : "";
    if (!original && !/^[a-zA-Z_][a-zA-Z0-9_]{0,119}\.(lean|json)$/.test(localProofName)) return [];
    const source = original ? new URL(original) : null;
    const filename = source?.pathname.split("/").pop() || localProofName;
    let extension = "";
    try { extension = decodeURIComponent(filename).split(".").pop()?.toLowerCase() || ""; } catch { /* 按未知格式展示。 */ }
    const storageIdentity = DOWNLOAD_EXTENSIONS.has(extension) ? artifactStorageIdentity(original) : "";
    return [{ src: `${prefix}/artifacts/${index}`, original, storageIdentity, extension, size: previewType(file),
      title: text(file?.name) || `文件 ${index + 1}` }];
  });
}

type Group = { round: number; files: ReturnType<typeof fileEntries> };
const FilesContext = createContext<{ groups: Group[]; open: (group: Group) => void } | null>(null);

export function TurnFilesLink({ round }: { round: number }) {
  const context = useContext(FilesContext);
  const group = context?.groups.find(item => item.round === round);
  if (!context || !group) return null;
  const label = group.files.length === 1 ? group.files[0].title : `本轮生成了 ${group.files.length} 个文件`;
  return <button type="button" className="run-turn-files" aria-haspopup="dialog" onClick={() => context.open(group)}>
    <RunActionIcon action="files" /><span title={label}>{label}</span><span aria-hidden="true">›</span>
  </button>;
}

export function ResultArtifacts({ run, runId, turns, headerHost, children }: {
  run: unknown; runId: string; turns: { artifacts?: unknown }[]; headerHost: HTMLElement | null; children: ReactNode;
}) {
  const native = record(run);
  const base = `/api/evaluation/unified/runs/${encodeURIComponent(runId)}`;
  const groups = [
    { round: native?.taskId || native?.serviceAddressSource === "run" ? 1 : 0,
      files: fileEntries(record(native?.details)?.artifacts, base) },
    ...turns.map((turn, i) => ({ round: i + 2, files: fileEntries(turn.artifacts, `${base}/turns/${i + 2}`) })),
  ].filter(group => group.files.length);
  const valid = groups.flatMap(group => group.files);
  const artifactLinks = new Map<string, string>();
  for (const file of valid) {
    if (file.storageIdentity && !artifactLinks.has(file.storageIdentity)) artifactLinks.set(file.storageIdentity, file.src);
  }
  const [drawerRound, setDrawerRound] = useState<number | null>(null);
  const [activeSrc, setActiveSrc] = useState("");
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const position = valid.findIndex(file => file.src === activeSrc);
  const active = valid[position];
  const activeOriginal = active?.storageIdentity ? "" : active?.original;
  const activeTitle = active?.title || "";
  const activeExtension = active?.extension || "";
  useEffect(() => {
    if (!drawerRound) return;
    const section = list.current?.querySelector<HTMLElement>(`[data-round="${drawerRound}"]`);
    if (section && list.current) {
      list.current.scrollTop += section.getBoundingClientRect().top - list.current.getBoundingClientRect().top;
      section.focus({ preventScroll: true });
    }
  }, [drawerRound]);
  const headerButton = <Button type="button" size="sm" aria-haspopup="dialog" onClick={() => setDrawerRound(0)}>
    <RunActionIcon action="files" />文件 {valid.length}
  </Button>;
  return <FilesContext.Provider value={{ groups, open: group => {
    if (group.files.length === 1) setActiveSrc(group.files[0].src);
    else setDrawerRound(group.round);
  } }}>
    <ArtifactLinkContext.Provider value={artifactLinks.size ? artifactLinks : null}>{children}</ArtifactLinkContext.Provider>
    {headerHost && valid.length > 0 && createPortal(headerButton, headerHost)}
    {valid.length > 0 && <Dialog open={drawerRound !== null} onClose={() => setDrawerRound(null)} title={`生成文件 · ${valid.length}`}
      className="run-artifacts-dialog" contentClassName="run-artifacts-shell">
      {drawerRound !== null && <div ref={list} className="run-file-groups">
        {groups.map(group => <section key={group.round} data-round={group.round} tabIndex={-1} aria-label={group.round ? `第 ${group.round} 轮` : "本次测评"}>
          <h3>{group.round ? `第 ${group.round} 轮` : "本次测评"}</h3>
          <ul>{group.files.map(file => <li key={file.src}>
            <button type="button" className="run-file-row" aria-label={`预览 ${file.title}`} onClick={() => setActiveSrc(file.src)}>
              <RunActionIcon action="details" />
              <span className="result-artifact-body"><strong title={file.title}>{file.title}</strong>
                <span>{[file.extension.toUpperCase() || "文件", file.size].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>)}</ul>
        </section>)}
      </div>}
    </Dialog>}
    <Dialog
      open={Boolean(active)}
      onClose={() => { setActiveSrc(""); setExpanded(false); }}
      title={activeTitle}
      description={`${activeExtension.toUpperCase() || "文件"} · 文件内容以服务原始产物为准`}
      className={`result-preview-dialog${expanded ? " is-expanded" : ""}`}
      contentClassName="result-preview-shell"
      headerActions={<div className="result-preview-actions">
        {active && <a className="secondary-button" href={activeSrc} download={activeTitle}>下载</a>}
        {activeOriginal && <a className="secondary-button" href={activeOriginal} target="_blank" rel="noopener noreferrer">原始地址</a>}
        <button type="button" className="secondary-button" onClick={() => setExpanded(value => !value)}>{expanded ? "退出全屏" : "全屏"}</button>
      </div>}
      footer={active ? <>
        <button type="button" className="secondary-button" disabled={position <= 0} onClick={() => setActiveSrc(valid[position - 1].src)}>上一个</button>
        <span className="result-preview-counter" aria-live="polite">{position + 1} / {valid.length}</span>
        <button type="button" className="secondary-button" disabled={position >= valid.length - 1} onClick={() => setActiveSrc(valid[position + 1].src)}>下一个</button>
      </> : undefined}
    >
      {active && <div className="result-preview-content" key={activeSrc}>
        {IMAGE_EXTENSIONS.includes(activeExtension) && <ImagePreview src={activeSrc} title={activeTitle} />}
        {activeExtension === "glb" && <ModelPreview src={activeSrc} title={activeTitle} />}
        {activeExtension === "stl" && <ArtifactStlPreview src={activeSrc} />}
        {(activeExtension === "pdf" || TEXT_EXTENSIONS.includes(activeExtension)) && <FilePreview src={activeSrc} extension={activeExtension} title={activeTitle} />}
        {!IMAGE_EXTENSIONS.includes(activeExtension) && !["glb", "stl", "pdf"].includes(activeExtension) && !TEXT_EXTENSIONS.includes(activeExtension) && <p className="run-score-note">该格式暂不支持在线预览，请下载文件或打开原始地址。</p>}
      </div>}
    </Dialog>
  </FilesContext.Provider>;
}
