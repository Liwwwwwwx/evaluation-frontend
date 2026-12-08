"use client";

import { useRouter } from "next/navigation";
import { questionDomains } from "@/lib/question-domains";
import { useAuth } from "@/components/auth-gate";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, ConfirmDialog, Dialog, EmptyState, InlineAlert, Pagination, Select, ToastStack, useToasts } from "@/components/ui";
import { createUnifiedRun } from "@/lib/unified-run-request";
import { availableEvaluationServices, evaluationServiceCatalog, isEvaluationService, preferredEvaluationService } from "@/lib/evaluation-services";
import { useGenerationServices } from "@/lib/use-generation-services";
import { RunInputFileChips, RunInputFilePicker } from "@/components/run-input-file-picker";
import { attachmentSelection, INPUT_FILES_PATH, MAX_RUN_INPUT_FILES, MAX_RUN_INPUT_TOTAL_BYTES, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import { isInputFileAccepted, uploadRunInputFile } from "@/lib/run-input-upload";
import { describeError } from "@/lib/error-message";

type BankQuestion = {
  id: string;
  question: string;
  serviceKey: string | null;
  domainKey?: string | null;
  sourceType: string;
  datasetVersion: string;
};

type IconName = "book" | "sparkles" | "close" | "check" | "search" | "chevron" | "arrow-up" | "upload";

const GENERATED_MAX = 500;
const GENERATED_MIN = 8;
const PAGE_SIZE = 20;

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20" /></>,
    sparkles: <><path d="m10 4 2.1 5.9L18 12l-5.9 2.1L10 20l-2.1-5.9L2 12l5.9-2.1z" /><path d="m19 2 .9 2.1L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.9z" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    check: <path d="m5 12.5 4.5 4.5L19 7" />,
    search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
    "arrow-up": <path d="M12 19V5m-6 6 6-6 6 6" />,
    upload: <><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function message(error: unknown) {
  return describeError(error, "请求失败，请稍后重试。");
}

async function jsonRequest(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const detail = typeof data.error === "string" ? data.error : typeof data.error?.message === "string" ? data.error.message : "";
    throw new Error(detail || `请求失败（${response.status}）`);
  }
  return data;
}

function bankUrl(service: string, params: Record<string, string>) {
  return `/api/question-bank/questions?${new URLSearchParams({ runnableFor: service, status: "active", ...params })}`;
}


export function Evaluate() {
  const router = useRouter();
  const mounted = useRef(false);
  const { user } = useAuth();
  const canWrite = user.permissions?.includes("team-services:write");
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<RunInputFile[]>([]);
  const [source, setSource] = useState<BankQuestion | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [service, setService] = useState("mission-material");
  const [services, setServices] = useState(evaluationServiceCatalog);
  const catalog = useGenerationServices();
  const generationEntry = catalog.services.find(item => item.key === service);
  const scenarios = generationEntry?.scenarios || [];
  const [scenarioMenuOpen, setScenarioMenuOpen] = useState(false);
  const [domain, setDomain] = useState("");
  const [bankSource, setBankSource] = useState("");
  const [randomBusy, setRandomBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const dragDepth = useRef(0);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [hasPendingRequest, setHasPendingRequest] = useState(false);
  const draftKey = user.id ? `evaluation-draft:${user.id}` : "";
  const [draftReady, setDraftReady] = useState(false);
  const [newConfirmOpen, setNewConfirmOpen] = useState(false);
  const [overwriteConfirm, setOverwriteConfirm] = useState<null | { title: string; description: string; run: () => void }>(null);
  const resetRun = useCallback(() => {
    setSubmitError("");
    // 待确认请求必须保留原题才能重试；其余情况清空输入，避免新建测评后仍残留上一题。
    if (!sessionStorage.getItem("evaluation-unified-pending")) {
      setDraft(""); setSource(null); setFiles([]);
      if (draftKey) { try { localStorage.removeItem(draftKey); } catch { /* 存储不可用时只清空当前页。 */ } }
    }
  }, [draftKey]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<BankQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<BankQuestion | null>(null);

  const menuWrap = useRef<HTMLDivElement>(null);
  const serviceMenu = useRef<HTMLDivElement>(null);
  const scenarioWrap = useRef<HTMLDivElement>(null);
  const scenarioMenuRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const trimmed = draft.trim();
  const length = draft.length;
  const hasWork = Boolean(trimmed || files.length || source);
  const unsupportedPending = hasPendingRequest && !isEvaluationService(service);
  const sourceMatchesService = !source?.serviceKey || source.serviceKey === service;
  const supportsInputFiles = services.some(item => item.key === service && item.enabled && item.supportsInputFiles);
  const draftValid = canWrite && (!files.length || supportsInputFiles) && sourceMatchesService && services.some(item => item.key === service && item.enabled) && trimmed.length > 0 && !submitting && !randomBusy && !uploadingFiles;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const serviceLabel = services.find((item) => item.key === service)?.label ?? "暂未接入的服务";
  const busy = submitting || randomBusy;

  useEffect(() => {
    const controller = new AbortController();
    jsonRequest("/api/evaluation/unified/services", { signal: controller.signal }).then(data => {
      const available = availableEvaluationServices(data.items);
      setServices(available);
      // 待确认请求必须保留原服务，避免在刷新后改投其他服务。
      setService(current => sessionStorage.getItem("evaluation-unified-pending") ? current : preferredEvaluationService(available, current));
      if (!available.some(item => item.enabled)) setSubmitError("测评执行尚未启用，当前可查看题库和运行记录。");
    }).catch(error => { if (!controller.signal.aborted) setSubmitError(message(error)); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!user.id) return;
    if (sessionStorage.getItem("evaluation-unified-pending") || sessionStorage.getItem("evaluation-selected-question")) { setDraftReady(true); return; }
    try {
      const raw = localStorage.getItem(`evaluation-draft:${user.id}`);
      const saved = raw ? JSON.parse(raw) : null;
      if (saved && typeof saved.draft === "string") {
        setDraft(saved.draft);
        if (typeof saved.service === "string" && isEvaluationService(saved.service)) setService(saved.service);
        const value = saved.source;
        if (value && typeof value.id === "string" && typeof value.datasetVersion === "string" && typeof value.question === "string" && ["fixed", "random"].includes(value.sourceType) && (value.serviceKey == null || typeof value.serviceKey === "string")) setSource(value);
        if (Array.isArray(saved.files)) setFiles(readInputFiles(saved.files));
      }
    } catch { /* 草稿损坏时忽略，保持空白页。 */ }
    setDraftReady(true);
  }, [user.id]);

  useEffect(() => {
    if (!draftReady || !user.id) return;
    const key = `evaluation-draft:${user.id}`;
    if (!draft.trim() && !source && files.length === 0) { try { localStorage.removeItem(key); } catch { /* ignore */ } return; }
    try { localStorage.setItem(key, JSON.stringify({ draft, service, source, files })); } catch { /* ignore */ }
  }, [draft, service, source, files, draftReady, user.id]);

  useEffect(() => {
    const selected = sessionStorage.getItem("evaluation-selected-question");
    if (!selected || sessionStorage.getItem("evaluation-unified-pending")) return;
    try {
      const row = JSON.parse(selected) as BankQuestion;
      if (row && typeof row.id === "string" && typeof row.datasetVersion === "string" && typeof row.question === "string" && (row.serviceKey === null || typeof row.serviceKey === "string") && ["fixed", "random"].includes(row.sourceType)) {
        if (row.serviceKey && !isEvaluationService(row.serviceKey)) {
          sessionStorage.removeItem("evaluation-selected-question");
          setSubmitError("这道题绑定的服务暂未接入，请重新选题或直接输入新题目。");
          return;
        }
        setDraft(row.question); if (row.serviceKey) setService(row.serviceKey); setSource(row);
        sessionStorage.removeItem("evaluation-selected-question");
      }
    } catch { setSubmitError("无法读取选中的题目，请返回题库重试。"); }
  }, []);

  useEffect(() => {
    const pendingText = sessionStorage.getItem("evaluation-unified-pending");
    if (!pendingText) return;
    setHasPendingRequest(true);
    try {
      const pending = JSON.parse(pendingText) as { body?: string };
      const body = JSON.parse(pending.body || "{}") as Record<string, unknown>;
      if (typeof body.question === "string" && typeof body.serviceKey === "string") {
        setDraft(body.question); setService(body.serviceKey);
        if (Array.isArray(body.attachmentIds)) {
          const drafts = readInputFiles(body.attachmentIds.map((id, index) => ({ id, name: `附件 ${index + 1}`, size: 0 })));
          setFiles(drafts);
          void jsonRequest(INPUT_FILES_PATH).then(data => {
            const stored = new Map(readInputFiles(data.files).map(file => [file.id, file]));
            setFiles(items => items.map(file => stored.get(file.id) || file));
          }).catch(() => {});
        }
        if (typeof body.questionId === "string" && typeof body.datasetVersion === "string" && typeof body.sourceType === "string") {
          setSource({ id: body.questionId, question: body.question, serviceKey: body.serviceKey, datasetVersion: body.datasetVersion, sourceType: body.sourceType });
        }
        setSubmitError(isEvaluationService(body.serviceKey) ? "上次提交的结果尚未确认，可使用原题重试以恢复原运行。" : "上次提交对应的服务暂不接入，请先核对运行记录，再允许新建测评。");
      }
    } catch { setSubmitError("上次提交状态无法读取，请先核对运行记录。"); }
  }, []);

  useEffect(() => {
    const startNew = (event: Event) => {
      if (submitting) { event.preventDefault(); setSubmitError("正在创建运行，请稍候。"); return; }
      if (hasWork) { event.preventDefault(); setNewConfirmOpen(true); return; }
      resetRun();
    };
    window.addEventListener("evaluation-new-request", startNew);
    return () => window.removeEventListener("evaluation-new-request", startNew);
  }, [submitting, hasWork, resetRun]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => { if (!menuWrap.current?.contains(event.target as Node)) setMenuOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const anchor = menuWrap.current;
    const menu = serviceMenu.current;
    const page = anchor?.closest(".eval-page");
    if (!anchor || !menu || !page) return;
    const viewport = window.visualViewport;
    const fitMenu = () => {
      const triggerBounds = anchor.getBoundingClientRect();
      const pageBounds = page.getBoundingClientRect();
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const top = Math.max(pageBounds.top, viewportTop) + 8;
      const bottom = Math.min(pageBounds.top + page.clientHeight, viewportTop + (viewport?.height ?? window.innerHeight)) - 8;
      const left = Math.max(pageBounds.left, viewportLeft) + 8;
      const right = Math.min(pageBounds.left + page.clientWidth, viewportLeft + (viewport?.width ?? window.innerWidth)) - 8;
      const above = triggerBounds.top - top - 8;
      const below = bottom - triggerBounds.bottom - 8;
      const fullHeight = menu.scrollHeight + (menu.offsetHeight - menu.clientHeight);
      const opensBelow = above < fullHeight && below > above;
      const width = Math.max(0, Math.min(240, right - left));
      menu.dataset.opensBelow = String(opensBelow);
      menu.style.maxHeight = `${Math.max(0, opensBelow ? below : above)}px`;
      menu.style.width = `${width}px`;
      menu.style.left = `${Math.max(left, Math.min(triggerBounds.left, right - width)) - triggerBounds.left}px`;
    };
    fitMenu();
    page.addEventListener("scroll", fitMenu);
    window.addEventListener("resize", fitMenu);
    viewport?.addEventListener("resize", fitMenu);
    viewport?.addEventListener("scroll", fitMenu);
    return () => {
      page.removeEventListener("scroll", fitMenu);
      window.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("scroll", fitMenu);
    };
  }, [menuOpen, services.length]);

  useEffect(() => {
    if (!scenarioMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!scenarioWrap.current?.contains(target) && !scenarioMenuRef.current?.contains(target)) setScenarioMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setScenarioMenuOpen(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [scenarioMenuOpen]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [draft]);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(input.trim()); setPage(0); }, 250);
    return () => clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (!pickerOpen) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    const params: Record<string, string> = { limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) };
    if (search) params.search = search;
    if (domain) params.domain = domain;
    if (bankSource) params.source = bankSource;
    jsonRequest(bankUrl(service, params), { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data.items) || typeof data.total !== "number") throw new Error("题库数据格式异常，请稍后重试。");
        setRows(data.items);
        setTotal(data.total);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setLoadError(message(error));
        setRows([]);
        setTotal(0);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [pickerOpen, page, search, reload, service, domain, bankSource]);

  function openPicker() {
    setPicked(null);
    setInput("");
    setSearch("");
    setPage(0);
    setPickerOpen(true);
  }

  function usePicked() {
    if (!picked) return;
    const next = picked;
    const apply = () => {
      setDraft(next.question);
      setSource(next);
      setSubmitError("");
      setPickerOpen(false);
    };
    if (draft.trim() && draft.trim() !== next.question.trim()) {
      setOverwriteConfirm({ title: "替换当前题目？", description: "使用题库题目会替换当前已输入的题目；附件不会自动移除。", run: apply });
      return;
    }
    apply();
  }

  async function generateQuestion(scenarioId?: string, confirmed = false) {
    if (busy || unsupportedPending || !scenarios.length) return;
    if (!confirmed && draft.trim()) {
      setOverwriteConfirm({ title: "AI 出题会替换当前题目", description: "当前已输入的题目会被新生成的题目替换；附件不会自动移除。", run: () => { setOverwriteConfirm(null); void generateQuestion(scenarioId, true); } });
      return;
    }
    setScenarioMenuOpen(false);
    setRandomBusy(true);
    setSubmitError("");
    try {
      const data = await jsonRequest("/api/question-bank/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generationMode: "service", serviceKey: service, count: 1, focus: "general", ...(scenarioId ? { scenarioId } : {}) }),
      });
      const row = data?.items?.[0];
      const generatedMax = service === "synthesis" ? 200 : GENERATED_MAX;
      if (!row || row.serviceKey !== service || typeof row.question !== "string" || row.question.trim().length < GENERATED_MIN || row.question.trim().length > generatedMax) {
        throw new Error("生成结果不符合当前服务或字数要求，请重试。");
      }
      setDraft(row.question.trim());
      setSource(null);
      pushToast("success", "题目已填入");
    } catch (error) {
      pushToast("error", message(error));
    } finally {
      setRandomBusy(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!draftValid) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const body = JSON.stringify({ serviceKey: service, question: trimmed, ...attachmentSelection(files), ...(source ? { questionId: source.id, datasetVersion: source.datasetVersion, sourceType: source.sourceType } : {}) });
      const id = await createUnifiedRun(body);
      sessionStorage.setItem("evaluation-unified-run", id);
      sessionStorage.removeItem("evaluation-unified-pending");
      setHasPendingRequest(false);
      resetRun();
      window.dispatchEvent(new Event("evaluation-unified-change"));
      if (mounted.current) router.replace(`/runs/${encodeURIComponent(id)}`);
    } catch (error) {
      const pending = Boolean(sessionStorage.getItem("evaluation-unified-pending"));
      setHasPendingRequest(pending);
      setSubmitError(`${message(error)}${pending ? " 请先核对运行记录后再重试。" : ""}`);
      setSubmitting(false);
    }
  }

  async function handleDrop(event: React.DragEvent<HTMLFormElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files || []);
    if (!dropped.length) return;
    if (!supportsInputFiles) { pushToast("error", "当前服务不支持附件，请切换服务后再添加。"); return; }
    if (busy || hasPendingRequest || uploadingFiles) return;
    setUploadingFiles(true);
    let selected = files;
    let added = 0;
    for (const file of dropped) {
      if (!isInputFileAccepted(file.name)) { pushToast("error", `不支持 ${file.name} 的格式，请选择 txt、md、csv、tsv、json、pdf 或 docx 文件。`); continue; }
      if (selected.length >= MAX_RUN_INPUT_FILES || selected.reduce((bytes, item) => bytes + item.size, 0) + file.size > MAX_RUN_INPUT_TOTAL_BYTES) {
        pushToast("error", "每次最多携带 6 个附件，合计不超过 12 MB。");
        break;
      }
      try {
        const stored = await uploadRunInputFile(file);
        if (!selected.some(item => item.id === stored.id)) { selected = [...selected, stored]; setFiles(selected); added += 1; }
      } catch (reason) {
        pushToast("error", message(reason));
      }
    }
    setUploadingFiles(false);
    if (added) pushToast("success", `已添加 ${added} 个附件`);
  }

  const draftError = files.length && !supportsInputFiles ? "请切换到支持附件的服务，或移除本题附件。" : !sourceMatchesService
    ? "这道题仅适用于原服务，请切回对应服务或重新选题。"
    : "";

  if (!canWrite) return <main className="eval-page"><EmptyState state="forbidden" title="发起测评需要写权限" description="你仍可查看有权限的题库和运行记录。" action={<Button href="/runs" variant="secondary">查看运行记录</Button>} /></main>;

  return (
    <main className="eval-page">
      <div className="eval-inner">
        <section className="eval-intro eval-compose-heading">
          <h1>要测评什么？</h1>
          <p>选择服务后直接输入题目；也可以从题库选题，或让 AI 按场景出题。</p>
        </section>

        <form className="eval-composer eval-single" data-disabled={busy} data-dragging={dragging || undefined} onSubmit={handleSubmit}
          onDragEnter={(event) => {
            if (!event.dataTransfer.types.includes("Files") || !supportsInputFiles || busy || hasPendingRequest) return;
            event.preventDefault();
            dragDepth.current += 1;
            setDragging(true);
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = dragDepth.current ? "copy" : "none";
          }}
          onDragLeave={() => {
            if (!dragDepth.current) return;
            dragDepth.current -= 1;
            if (!dragDepth.current) setDragging(false);
          }}
          onDrop={(event) => void handleDrop(event)}
        >
          {source && (
            <div className="eval-source">
              <span className="eval-chip">
                <Icon name="book" />
                <span>题库 {source.id} · {source.sourceType === "random" ? "随机题" : "固定题"}</span>
                <button type="button" aria-label="清除题库题目" disabled={busy} onClick={() => { setSource(null); setDraft(""); }}>
                  <Icon name="close" />
                </button>
              </span>
              <span className="eval-note">数据集 {source.datasetVersion} · 不会修改题库原题</span>
            </div>
          )}

          <div className="eval-attach-chips">
            <RunInputFileChips files={files} disabled={busy || hasPendingRequest} onRemove={id => setFiles(value => value.filter(file => file.id !== id))} />
          </div>

          <label className="sr-only" htmlFor="eval-question">题目内容</label>
          <textarea
            ref={textareaRef}
            id="eval-question"
            value={draft}
            disabled={busy || unsupportedPending}
            enterKeyHint="send"
            placeholder="输入测评题目…"
            onChange={(event) => {
              const value = event.target.value;
              setDraft(value);
              if (source && value !== source.question) setSource(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              if (!event.repeat && draftValid) event.currentTarget.form?.requestSubmit();
            }}
          />

          <div className="eval-bar">
            <div className="eval-tools">
              {supportsInputFiles && <RunInputFilePicker iconOnly files={files} onChange={setFiles} disabled={busy || hasPendingRequest || uploadingFiles} />}
              <div className="eval-service" ref={menuWrap}>
                <button
                  type="button"
                  className="eval-service-trigger"
                  aria-haspopup="listbox"
                  aria-expanded={menuOpen}
                  aria-controls="eval-service-menu"
                  disabled={busy || unsupportedPending}
                  onClick={() => { setMenuOpen((value) => !value); setScenarioMenuOpen(false); }}
                >
                  <span>{serviceLabel}</span>
                  <Icon name="chevron" />
                </button>
                {menuOpen && (
                  <div ref={serviceMenu} className="eval-menu eval-service-menu" id="eval-service-menu" role="listbox" aria-label="选择服务">
                    {services.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        role="option"
                        aria-selected={item.key === service}
                        aria-disabled={!item.enabled}
                        disabled={!item.enabled}
                        onClick={() => { setService(item.key); setScenarioMenuOpen(false); if (source?.serviceKey && source.serviceKey !== item.key) setSource(null); setMenuOpen(false); }}
                      >
                        <span className="check"><Icon name="check" /></span>
                        <span className="menu-option">{item.label}</span>
                        {!item.enabled && <span className="tag">{["new-material", "new-material-rsi"].includes(item.key) ? "暂停测评" : "未启用"}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <span className="eval-divider" aria-hidden="true" />

              <button type="button" className="eval-tool" aria-label="题库选题" title={service === "physics-moe" ? "Physics MoE 直接输入题目" : "题库选题"}
                onClick={openPicker} disabled={busy || unsupportedPending || service === "physics-moe"}>
                <Icon name="book" /><span>题库选题</span>
              </button>
              <div className="eval-scenario" ref={scenarioWrap}>
                <button type="button" className="eval-tool eval-ai"
                  aria-label={catalog.error ? "重试读取出题配置" : randomBusy ? "AI 正在出题" : "AI 出题"}
                  aria-haspopup={scenarios.length > 1 ? "menu" : undefined}
                  aria-expanded={scenarios.length > 1 ? scenarioMenuOpen : undefined}
                  aria-controls={scenarios.length > 1 ? "eval-scenario-menu" : undefined}
                  aria-busy={randomBusy || undefined}
                  title={catalog.error || (scenarios.length ? "AI 出题" : "暂无可用出题场景")}
                  disabled={busy || unsupportedPending || (!catalog.error && !scenarios.length)}
                  onClick={() => {
                    if (catalog.error) catalog.retry();
                    else if (scenarios.length > 1) { setMenuOpen(false); setScenarioMenuOpen((value) => !value); }
                    else void generateQuestion();
                  }}
                >
                  {randomBusy ? <span className="eval-spinner" aria-hidden="true" /> : <Icon name="sparkles" />}
                  <span>{randomBusy ? "出题中…" : "AI 出题"}</span>
                  {catalog.error && <span className="eval-ai-dot" aria-hidden="true" />}
                </button>
              </div>
            </div>

            <div className="eval-actions">
              {uploadingFiles && <span className="eval-count" role="status">正在上传附件…</span>}
              {length > 0 && <span className="eval-count">{length} 字</span>}
              <button type="submit" className="eval-send" aria-label="开始测评" disabled={!draftValid}>
                {submitting ? <span className="eval-spinner" aria-hidden="true" /> : <Icon name="arrow-up" />}
              </button>
            </div>
          </div>
          {scenarioMenuOpen && (
            <div ref={scenarioMenuRef} className="eval-menu eval-scenario-menu" id="eval-scenario-menu" role="menu" aria-label="按场景出题">
              <button type="button" role="menuitem" className="eval-menu-auto" onClick={() => void generateQuestion()}>
                <Icon name="sparkles" /><span className="menu-option">自动选场景</span>
              </button>
              {scenarios.map(scenario => (
                <button key={scenario.id} type="button" role="menuitem" onClick={() => void generateQuestion(scenario.id)}>
                  <span className="menu-option">{scenario.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="eval-drop" aria-hidden="true"><Icon name="upload" />松开添加附件</div>
        </form>

        {hasPendingRequest && <div className="eval-pending-recovery"><p>上次提交可能已创建任务，请先核对运行记录。允许新建不会取消已发出的运行。</p><div className="run-review-actions"><Button href="/runs" target="_blank" rel="noopener noreferrer" variant="ghost" size="sm">查看运行记录</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => { sessionStorage.removeItem("evaluation-unified-pending"); setHasPendingRequest(false); setSubmitError(""); if (unsupportedPending) { setService(preferredEvaluationService(services, "mission-material")); setSource(null); setDraft(""); } }}>已核对记录，允许新建</Button></div></div>}
        {submitError ? (
          <InlineAlert tone="danger" className="eval-alert">{submitError}</InlineAlert>
        ) : draftError ? (
          <InlineAlert tone="danger" className="eval-alert">{draftError}</InlineAlert>
        ) : null}
        {submitting && <p className="eval-hint" role="status">正在打开运行详情…</p>}
      </div>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <Dialog
        open={pickerOpen}
        className="eval-question-picker"
        onClose={() => setPickerOpen(false)}
        title="从题库选择"
        description="选择领域和题型；仅显示可在当前服务执行且不带专属评分规则的题目"
        footerStart={<p>{loading ? "正在加载…" : `共 ${total} 道可用题目`}</p>}
        footer={<>
          <Button type="button" variant="secondary" onClick={() => setPickerOpen(false)}>取消</Button>
          <Button type="button" variant="primary" disabled={!picked} onClick={usePicked}>使用此题</Button>
        </>}
      >
        <div className="import-fields">
          <Select block label="领域" value={domain} onChange={(value) => { setDomain(value); setPage(0); setPicked(null); }} options={[{ value: "", label: "全部领域" }, { value: "unclassified", label: "未分类" }, ...Object.entries(questionDomains).map(([key, label]) => ({ value: key, label }))]} />
          <Select block label="题型" value={bankSource} onChange={(value) => { setBankSource(value); setPage(0); setPicked(null); }} options={[{ value: "", label: "固定题和随机题" }, { value: "fixed", label: "固定题" }, { value: "random", label: "随机题" }]} />
        </div>
        <div className="search-field eval-search">
          <Icon name="search" />
          <label className="sr-only" htmlFor="eval-search">搜索题目</label>
          <input id="eval-search" type="search" value={input} placeholder="搜索题面" autoComplete="off" onChange={(event) => setInput(event.target.value)} />
        </div>

        {loading ? (
          <EmptyState compact state="loading" title="正在加载题目…" />
        ) : loadError ? (
          <EmptyState compact state="error" title={loadError} action={<Button type="button" variant="secondary" onClick={() => setReload((value) => value + 1)}>重试</Button>} />
        ) : rows.length === 0 ? (
          <EmptyState compact state="empty" title={search ? "没有找到符合条件的题目。" : "当前条件下没有可用题目。"} />
        ) : (
          <div className="eval-options" role="listbox" aria-label="题目列表">
            {rows.map((row) => {
              const key = `${row.id}|${row.datasetVersion}`;
              const selected = picked?.id === row.id && picked?.datasetVersion === row.datasetVersion;
              return (
                <button
                  key={key}
                  type="button"
                  className="eval-option"
                  role="option"
                  aria-selected={selected}
                  onClick={() => setPicked(selected ? null : row)}
                >
                  <span className="eval-check" aria-hidden="true" />
                  <span className="eval-option-body">
                    <span className="eval-option-meta">{questionDomains[row.domainKey || ""] || "未分类"} · {row.sourceType === "random" ? "随机题" : "固定题"} · 数据集 {row.datasetVersion}</span>
                    <span className="eval-option-text">{row.question}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {pages > 1 && <Pagination page={page + 1} pages={pages} total={total} pageSize={PAGE_SIZE} disabled={loading} onPageChange={(next) => setPage(next - 1)} />}
      </Dialog>

      <ConfirmDialog
        open={newConfirmOpen}
        onClose={() => setNewConfirmOpen(false)}
        onConfirm={() => { resetRun(); setNewConfirmOpen(false); requestAnimationFrame(() => textareaRef.current?.focus()); }}
        title="清空当前题目并新建？"
        description="当前输入的题目、选择的题库题目和已添加的附件都会被清空。"
        confirmLabel="清空并新建"
        danger
      />
      <ConfirmDialog
        open={!!overwriteConfirm}
        onClose={() => setOverwriteConfirm(null)}
        onConfirm={() => { const pending = overwriteConfirm; setOverwriteConfirm(null); pending?.run(); }}
        title={overwriteConfirm?.title || "替换当前题目？"}
        description={overwriteConfirm?.description}
        confirmLabel="替换并继续"
        danger
      />
    </main>
  );
}
