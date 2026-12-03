"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Dialog, InlineAlert } from "@/components/ui";
import { CloseIcon } from "@/components/ui/icons";
import { INPUT_FILES_PATH, MAX_RUN_INPUT_FILES, MAX_RUN_INPUT_FILE_BYTES, MAX_RUN_INPUT_TOTAL_BYTES, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import { createRequestKey } from "@/lib/request-key";
import styles from "./run-input-file-picker.module.css";

function FileIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="m8 13 6-6a2.2 2.2 0 1 1 3.1 3.1L9 18.2a4 4 0 1 1-5.7-5.7l8.6-8.6a5.5 5.5 0 0 1 7.8 7.8l-8.3 8.3" />
  </svg>;
}

async function readResponse(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "附件请求失败");
  return data;
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.split(",", 2)[1]) : reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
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
      {onRemove && <button type="button" aria-label={`移除 ${file.name}`} disabled={disabled} onClick={() => onRemove(file.id)}><CloseIcon /></button>}
    </li>)}
  </ul>;
}

export function RunInputFilePicker({ files, onChange, disabled, compact }: {
  files: RunInputFile[]; onChange: (files: RunInputFile[]) => void; disabled?: boolean; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<RunInputFile[] | null>(null);
  const [deliveryReady, setDeliveryReady] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch(INPUT_FILES_PATH, { signal: controller.signal, cache: "no-store" })
      .then(readResponse).then(data => {
        if (controller.signal.aborted) return;
        setLibrary(readInputFiles(data.files));
        setDeliveryReady(data.deliveryReady === true);
      }).catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "读取个人附件失败");
      });
    return () => controller.abort();
  }, [open, refresh]);

  function add(file: RunInputFile, selected: RunInputFile[]) {
    if (selected.some(item => item.id === file.id)) return selected;
    if (selected.length >= MAX_RUN_INPUT_FILES || selected.reduce((bytes, item) => bytes + item.size, file.size) > MAX_RUN_INPUT_TOTAL_BYTES) {
      setError("每次最多携带 6 个附件，合计不超过 12 MB。文件已保存时，可稍后重新选择。");
      return selected;
    }
    return [...selected, file];
  }

  async function upload(chosen: File) {
    setError("");
    if (!chosen.size || chosen.size > MAX_RUN_INPUT_FILE_BYTES) { setError("请选一个内容非空且不超过 4 MB 的文件"); return; }
    setBusy(true);
    try {
      const data = await readResponse(await fetch(INPUT_FILES_PATH, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ name: chosen.name, content: await encodeFile(chosen) }),
      }));
      const [file] = readInputFiles([data.file]);
      if (!file) throw new Error("上传结果不完整，请重新打开个人附件");
      setLibrary(previous => [file, ...(previous || []).filter(item => item.id !== file.id)]);
      onChange(add(file, files));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "上传失败");
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className={compact ? styles.compact : "eval-tool"} aria-label="添加附件" title="添加附件" disabled={disabled}
      onClick={() => { setError(""); setLibrary(null); setDeliveryReady(null); setOpen(true); }}>
      <FileIcon />{!compact && <span>附件</span>}
    </button>
    <Dialog open={open} onClose={() => setOpen(false)} busy={busy} title="我的附件"
      description="上传的文件保存在你的账号下，可在其他提问中再次选择。单个文件最多 4 MB。"
      footer={<Button type="button" variant="primary" disabled={busy} onClick={() => setOpen(false)}>完成</Button>}>
      {deliveryReady === false && <InlineAlert tone="warning">当前环境还未配置团队服务可访问的下载地址。文件可以保存，暂时无法随提问发送。</InlineAlert>}
      <Button type="button" disabled={library === null} loading={busy} onClick={() => input.current?.click()}>上传文件</Button>
      <input ref={input} type="file" accept=".txt,.md,.csv,.tsv,.json,.pdf,.docx" className="sr-only" tabIndex={-1}
        aria-label="上传个人附件" disabled={busy} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }} />
      {error && <InlineAlert tone="danger" action={library === null ? <Button type="button" size="sm" disabled={busy} onClick={() => { setError(""); setRefresh(value => value + 1); }}>重新读取</Button> : undefined}>{error}</InlineAlert>}
      {library === null && !error && <p role="status">正在读取附件…</p>}
      {library?.length === 0 && <p>还没有保存的附件。</p>}
      {Boolean(library?.length) && <ul className={styles.library}>
        {library?.map(file => {
          const selected = files.some(item => item.id === file.id);
          return <li key={file.id}>
            <label><input type="checkbox" checked={selected} disabled={busy} onChange={() => {
              setError("");
              onChange(selected ? files.filter(item => item.id !== file.id) : add(file, files));
            }} /><span>{file.name}</span><small>{sizeLabel(file.size)}</small></label>
          </li>;
        })}
      </ul>}
    </Dialog>
  </>;
}
