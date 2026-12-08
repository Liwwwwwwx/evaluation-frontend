"use client";

import { describeError } from "@/lib/error-message";
import { useEffect, useRef, useState } from "react";
import { message } from "antd";
import { Button, Dialog } from "@/components/ui";
import { CloseIcon } from "@/components/ui/icons";
import { INPUT_FILES_PATH, MAX_RUN_INPUT_FILES, MAX_RUN_INPUT_TOTAL_BYTES, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import { INPUT_FILE_ACCEPT, isInputFileAccepted, uploadRunInputFile } from "@/lib/run-input-upload";
import styles from "./run-input-file-picker.module.css";

function FileIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="m8 13 6-6a2.2 2.2 0 1 1 3.1 3.1L9 18.2a4 4 0 1 1-5.7-5.7l8.6-8.6a5.5 5.5 0 0 1 7.8 7.8l-8.3 8.3" />
  </svg>;
}

function UploadIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" />
  </svg>;
}

function DocIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z" /><path d="M14 3v4h4" />
  </svg>;
}

async function readResponse(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "附件请求失败");
  return data;
}

function sizeLabel(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

export function RunInputFileChips({ files, onRemove, disabled }: { files: RunInputFile[]; onRemove?: (id: string) => void; disabled?: boolean }) {
  if (!files.length) return null;
  return <ul className={styles.chips} aria-label="问题附件">
    {files.map(file => <li key={file.id} className={styles.chip}>
      <FileIcon />
      <a href={`${INPUT_FILES_PATH}/${file.id}`} download={file.name} title={file.name}>{file.name}</a>
      {file.size > 0 && <small className={styles.size}>{sizeLabel(file.size)}</small>}
      {onRemove && <button type="button" aria-label={`移除 ${file.name}`} disabled={disabled} onClick={() => onRemove(file.id)}><CloseIcon /></button>}
    </li>)}
  </ul>;
}

function withinLimits(files: RunInputFile[], file: RunInputFile) {
  return files.length < MAX_RUN_INPUT_FILES && files.reduce((bytes, item) => bytes + item.size, 0) + file.size <= MAX_RUN_INPUT_TOTAL_BYTES;
}

export function RunInputFilePicker({ files, onChange, disabled, compact, iconOnly }: {
  files: RunInputFile[]; onChange: (files: RunInputFile[]) => void; disabled?: boolean; compact?: boolean; iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<RunInputFile[] | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [zoneOver, setZoneOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const messageHost = useRef<HTMLDivElement>(null);
  const [messageApi, messageHolder] = message.useMessage({ top: 16, getContainer: () => messageHost.current || document.body });

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch(INPUT_FILES_PATH, { signal: controller.signal, cache: "no-store" })
      .then(readResponse).then(data => {
        if (controller.signal.aborted) return;
        setLibrary(readInputFiles(data.files));
        if (data.deliveryReady === false) messageApi.warning({ content: "当前环境还未配置团队服务可访问的下载地址。文件可以保存，暂时无法随提问发送。", key: "input-file-delivery", duration: 5 });
      }).catch(reason => {
        if (controller.signal.aborted) return;
        const text = describeError(reason, "读取个人附件失败");
        setError(text);
        messageApi.error(text);
      });
    return () => controller.abort();
  }, [open, refresh, messageApi]);

  async function uploadMany(chosen: File[]) {
    if (!chosen.length) return;
    setBusy(true);
    let selected = files;
    let added = 0;
    for (const file of chosen) {
      if (!isInputFileAccepted(file.name)) {
        messageApi.error(`不支持 ${file.name} 的格式，请选择 txt、md、csv、tsv、json、pdf 或 docx 文件。`);
        continue;
      }
      if (!withinLimits(selected, { id: "", name: file.name, size: file.size })) {
        messageApi.error("每次最多携带 6 个附件，合计不超过 12 MB。");
        break;
      }
      try {
        const stored = await uploadRunInputFile(file);
        setLibrary(previous => [stored, ...(previous || []).filter(item => item.id !== stored.id)]);
        if (!selected.some(item => item.id === stored.id)) { selected = [...selected, stored]; added += 1; }
      } catch (reason) {
        messageApi.error(describeError(reason, "附件上传失败"));
      }
    }
    onChange(selected);
    setBusy(false);
    if (added) messageApi.success(`已添加 ${added} 个附件`, 2);
  }

  function toggle(file: RunInputFile, checked: boolean) {
    if (!checked) { onChange(files.filter(item => item.id !== file.id)); return; }
    if (!withinLimits(files, file)) { messageApi.error("每次最多携带 6 个附件，合计不超过 12 MB。"); return; }
    onChange([...files.filter(item => item.id !== file.id), file]);
  }

  return <>
    <button type="button" className={compact ? styles.compact : iconOnly ? styles.iconOnly : "eval-tool"} aria-label="添加附件" title="添加附件 · txt/md/csv/tsv/json/pdf/docx · 单个 ≤4MB" disabled={disabled}
      onClick={() => { setError(""); setLibrary(null); setOpen(true); }}>
      <FileIcon />{!compact && !iconOnly && <span>附件</span>}
    </button>
    <Dialog open={open} onClose={() => setOpen(false)} busy={busy} title="添加附件" className="attach-dialog"
      description="文件保存在你的账号下，可在其他提问中再次选择。单个文件最多 4 MB，每次最多 6 个。"
      footerStart={<span>{files.length ? `已选 ${files.length} 个 · ${sizeLabel(files.reduce((bytes, file) => bytes + file.size, 0))}` : "未选择附件"}</span>}
      footer={<Button type="button" variant="primary" disabled={busy} onClick={() => setOpen(false)}>完成</Button>}>
      <div ref={messageHost} />
      {messageHolder}
      <div className={styles.dropzone} data-over={zoneOver || undefined} role="button" tabIndex={busy ? -1 : 0}
        aria-label="上传附件，也可把文件拖到这里" aria-disabled={busy || undefined} aria-busy={busy || undefined}
        onClick={() => { if (!busy) input.current?.click(); }}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (!busy) input.current?.click(); } }}
        onDragEnter={event => { event.preventDefault(); if (!busy) setZoneOver(true); }}
        onDragOver={event => event.preventDefault()}
        onDragLeave={() => setZoneOver(false)}
        onDrop={event => { event.preventDefault(); event.stopPropagation(); setZoneOver(false); if (!busy) void uploadMany(Array.from(event.dataTransfer.files)); }}>
        <span className={styles.dropIcon}>{busy ? <span className="eval-spinner" /> : <UploadIcon />}</span>
        <p className={styles.dropTitle}>{busy ? "正在上传…" : "拖拽文件到此处，或点击上传"}</p>
        <p className={styles.dropHint}>支持 txt / md / csv / tsv / json / pdf / docx · 单个 ≤4MB</p>
      </div>
      <input ref={input} type="file" accept={INPUT_FILE_ACCEPT} multiple className="sr-only" tabIndex={-1}
        aria-label="上传个人附件" disabled={busy} onChange={event => {
          const chosen = Array.from(event.currentTarget.files || []);
          event.currentTarget.value = "";
          void uploadMany(chosen);
        }} />

      <div className={styles.libraryHead}><span>我的附件</span>{library?.length ? <span>{library.length} 个</span> : null}</div>
      {library === null && !error && <p className={styles.libraryState} role="status">正在读取附件…</p>}
      {library === null && error && <p className={styles.libraryState}>读取附件失败。<button type="button" className={styles.link} disabled={busy} onClick={() => { setError(""); setRefresh(value => value + 1); }}>重新读取</button></p>}
      {library?.length === 0 && <p className={styles.libraryState}>还没有保存的附件，上传后会显示在这里。</p>}
      {Boolean(library?.length) && <ul className={styles.library}>
        {library?.map(file => {
          const selected = files.some(item => item.id === file.id);
          return <li key={file.id}>
            <label>
              <input type="checkbox" checked={selected} disabled={busy} onChange={() => toggle(file, !selected)} />
              <DocIcon />
              <span>{file.name}</span>
              <small>{sizeLabel(file.size)}</small>
            </label>
          </li>;
        })}
      </ul>}
    </Dialog>
  </>;
}
