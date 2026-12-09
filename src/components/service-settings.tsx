"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth-gate";
import {
  Button,
  Dialog,
  EmptyState,
  InlineAlert,
  Input,
  Pagination,
  Select,
  StatusDot,
  Tabs,
  Textarea,
} from "@/components/ui";
import { ChevronDownIcon } from "@/components/ui/icons";
import { MoreActions } from "@/components/ui/more-actions";
import { createRequestKey } from "@/lib/request-key";
import pageStyles from "./account-manager.module.css";
import { describeError } from "@/lib/error-message";
import styles from "./service-settings.module.css";
import { ServiceConnectionEditor, newServiceProtocol, type ServiceProtocol } from "./service-connection-editor";
import { ServiceWorkbookImport } from "./service-workbook-import";

type QuestionKind = "composition" | "manufacturing";
type EditorTab = "basic" | "generation";
type Scenario = {
  id: string;
  name: string;
  description: string;
  examples: string[];
  questionKind?: QuestionKind;
};
type Generation = { prompt: string; scenarios: Scenario[] };
type Service = {
  key: string;
  label: string;
  adapterKey: string;
  enabled: boolean;
  generationOnly?: boolean;
  address: string | null;
  defaultAddress: string | null;
  generation: Generation;
  protocol: ServiceProtocol | null;
  maxConcurrency: number | null;
  concurrencyCeiling: number | null;
};
type Adapter = { key: string; label: string };
type Settings = {
  storageReady: boolean;
  version: number;
  items: Service[];
  adapters: Adapter[];
};
type EditorState = { mode: "new" | "edit"; detail: boolean; version: number; service: Service };

const endpoint = "/api/evaluation/unified/service-settings";
const PAGE_SIZE = 8;
const MAX_SERVICE_LABEL = 100;
const MAX_ADDRESS = 512;
const MAX_PROMPT = 30000;
const MAX_SCENARIOS = 100;
const MAX_SCENARIO_NAME = 160;
const MAX_SCENARIO_DESCRIPTION = 10000;
const MAX_EXAMPLES = 100;
const MAX_EXAMPLE_LENGTH = 10000;
const EDITOR_TAB_BASE = "service-settings-editor";

const emptyGeneration = (): Generation => ({ prompt: "", scenarios: [] });

class SettingsRequestError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "SettingsRequestError";
    this.code = code;
  }
}

function normalizeGeneration(value: unknown): Generation {
  const source = value && typeof value === "object" ? value as Partial<Generation> : {};
  const scenarios = Array.isArray(source.scenarios) ? source.scenarios : [];

  return {
    prompt: typeof source.prompt === "string" ? source.prompt : "",
    scenarios: scenarios.map((item, index) => {
      const row = item && typeof item === "object" ? item as Partial<Scenario> : {};
      const examples = Array.isArray(row.examples)
        ? row.examples.filter((example): example is string => typeof example === "string")
        : [];
      const questionKind = row.questionKind === "composition" || row.questionKind === "manufacturing"
        ? { questionKind: row.questionKind }
        : {};

      return {
        id: typeof row.id === "string" && row.id ? row.id : `scenario-${index + 1}`,
        name: typeof row.name === "string" ? row.name : `场景 ${index + 1}`,
        description: typeof row.description === "string" ? row.description : "",
        examples,
        ...questionKind,
      };
    }),
  };
}

function normalizeService(value: Partial<Service>, index: number): Service {
  return {
    key: typeof value.key === "string" ? value.key : `custom-${Date.now()}-${index}`,
    label: typeof value.label === "string" && value.label ? value.label : "未命名服务",
    adapterKey: typeof value.adapterKey === "string" ? value.adapterKey : "generic",
    enabled: value.enabled !== false,
    generationOnly: value.generationOnly === true,
    address: typeof value.address === "string" ? value.address : null,
    defaultAddress: typeof value.defaultAddress === "string" ? value.defaultAddress : null,
    generation: normalizeGeneration(value.generation),
    protocol: value.protocol || null,
    maxConcurrency: value.generationOnly ? null : value.maxConcurrency ?? (value.key === "literature-aircraft" ? 1 : 5),
    concurrencyCeiling: value.generationOnly ? null : value.concurrencyCeiling ?? (value.key === "literature-aircraft" ? 1 : 5),
  };
}

function cloneService(service: Service): Service {
  return {
    ...service,
    generation: {
      ...service.generation,
      scenarios: service.generation.scenarios.map(scenario => ({
        ...scenario,
        examples: [...scenario.examples],
      })),
    },
  };
}

function createCustomKey() {
  try {
    return `custom-${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  } catch {
    return `custom-${Date.now().toString(36)}`;
  }
}

async function settingsRequest(init?: RequestInit): Promise<Settings> {
  const response = await fetch(endpoint, { cache: "no-store", ...init });
  const data = await response.json().catch(() => ({}));
  const message = typeof data.error === "string"
    ? data.error
    : data.error?.message || "服务配置请求失败";

  if (!response.ok) throw new SettingsRequestError(message, data.error?.code);
  if (!Array.isArray(data.items) || !Number.isInteger(data.version)) {
    throw new SettingsRequestError("服务配置返回格式异常");
  }

  return {
    storageReady: data.storageReady === true,
    version: data.version,
    adapters: Array.isArray(data.adapters)
      ? data.adapters.filter((item: unknown): item is Adapter => Boolean(
        item
        && typeof item === "object"
        && typeof (item as Adapter).key === "string"
        && typeof (item as Adapter).label === "string",
      ))
      : [],
    items: data.items.map((item: Partial<Service>, index: number) => normalizeService(item, index)),
  };
}

function statusOf(service: Service) {
  if (service.enabled) return "已启用";
  return service.address || service.defaultAddress ? "已暂停" : "待配置";
}

function servicePayload(service: Service, extra: Record<string, boolean> = {}) {
  return {
    key: service.key,
    label: service.label.trim(),
    adapterKey: service.adapterKey,
    address: service.address?.trim() || null,
    enabled: service.enabled,
    generation: service.generation,
    ...(service.protocol ? { protocol: service.protocol } : {}),
    ...(!service.generationOnly ? { maxConcurrency: service.maxConcurrency } : {}),
    ...extra,
  };
}

function supportsQuestionKind(adapterKey: string) {
  return adapterKey === "alpha-rsi" || adapterKey === "alpha-combined-rsi";
}

function questionKindOptions(adapterKey: string) {
  const options = [{ value: "", label: "通用场景" }, { value: "composition", label: "配比题" }];
  if (adapterKey === "alpha-combined-rsi") options.push({ value: "manufacturing", label: "制备题" });
  return options;
}

function errorMessage(reason: unknown, fallback: string) {
  return describeError(reason, fallback);
}

export function ServiceSettings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorTab, setEditorTab] = useState<EditorTab>("basic");
  const [expandedScenarios, setExpandedScenarios] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Service | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const showMessage = useActionMessage();

  useEffect(() => {
    if (!user.canManageAccounts) return;
    const controller = new AbortController();

    void settingsRequest({ signal: controller.signal })
      .then(next => {
        if (!controller.signal.aborted) {
          setSettings(next);
          setError("");
        }
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(errorMessage(reason, "无法读取服务配置"));
      });

    return () => controller.abort();
  }, [user.canManageAccounts, reload]);

  const filtered = useMemo(() => {
    if (!settings) return [];
    const normalized = query.trim().toLowerCase();

    return settings.items.filter(item => {
      const matchesQuery = !normalized || [item.label, item.key, item.address, item.defaultAddress]
        .some(value => value?.toLowerCase().includes(normalized));
      const matchesStatus = statusFilter === "all"
        || (statusFilter === "enabled" && item.enabled)
        || (statusFilter === "paused" && !item.enabled && Boolean(item.address || item.defaultAddress))
        || (statusFilter === "pending" && !item.generationOnly && !item.address && !item.defaultAddress)
        || (statusFilter === "generation" && item.generationOnly);
      return matchesQuery && matchesStatus;
    });
  }, [query, settings, statusFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  if (!user.canManageAccounts) {
    return (
      <div className={pageStyles.page}>
        <EmptyState state="forbidden" title="没有服务配置权限" description="仅管理员可启停测评服务和修改服务地址。" />
      </div>
    );
  }

  function resetScenarioExpansion(service: Service) {
    setExpandedScenarios(new Set(service.generation.scenarios.slice(0, 1).map(scenario => scenario.id)));
  }

  function openEditor(service: Service, detail = false) {
    if (!settings) return;
    const draft = cloneService(service);
    setError("");
    setEditorTab("basic");
    resetScenarioExpansion(draft);
    setEditor({ mode: "edit", detail, version: settings.version, service: draft });
  }

  function openCreate() {
    if (!settings) return;
    const draft = normalizeService({
      key: createCustomKey(),
      label: "新测评服务",
      adapterKey: "custom-json",
      protocol: newServiceProtocol(),
      enabled: false,
      generation: emptyGeneration(),
    }, 0);
    setError("");
    setEditorTab("basic");
    resetScenarioExpansion(draft);
    setEditor({ mode: "new", detail: false, version: settings.version, service: draft });
  }

  function closeEditor() {
    if (!saving && !testing) setEditor(null);
  }

  function updateEditor(next: Partial<Service>) {
    setError("");
    setEditor(current => current ? { ...current, service: { ...current.service, ...next } } : current);
  }

  function updateGeneration(next: Partial<Generation>) {
    setError("");
    setEditor(current => current ? {
      ...current,
      service: {
        ...current.service,
        generation: { ...current.service.generation, ...next },
      },
    } : current);
  }

  function updateScenario(id: string, next: Partial<Scenario>) {
    updateGeneration({
      scenarios: editor?.service.generation.scenarios.map(item => item.id === id ? { ...item, ...next } : item) || [],
    });
  }

  function addScenario() {
    if (!editor) return;
    if (editor.service.generation.scenarios.length >= MAX_SCENARIOS) {
      setError(`最多配置 ${MAX_SCENARIOS} 个出题场景。`);
      return;
    }
    const id = `${editor.service.key}-scenario-${Date.now().toString(36)}`;
    updateGeneration({
      scenarios: [...editor.service.generation.scenarios, { id, name: "新场景", description: "", examples: [] }],
    });
    setExpandedScenarios(current => new Set(current).add(id));
    setEditorTab("generation");
  }

  function removeScenario(id: string) {
    updateGeneration({
      scenarios: editor?.service.generation.scenarios.filter(item => item.id !== id) || [],
    });
    setExpandedScenarios(current => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  function toggleScenario(id: string) {
    setExpandedScenarios(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addExample(id: string) {
    const scenario = editor?.service.generation.scenarios.find(item => item.id === id);
    if (!scenario) return;
    if (scenario.examples.length >= MAX_EXAMPLES) {
      setError(`每个场景最多配置 ${MAX_EXAMPLES} 个参考案例。`);
      return;
    }
    updateScenario(id, { examples: [...scenario.examples, ""] });
  }

  function updateExample(id: string, index: number, value: string) {
    const scenario = editor?.service.generation.scenarios.find(item => item.id === id);
    if (scenario) updateScenario(id, { examples: scenario.examples.map((example, exampleIndex) => exampleIndex === index ? value : example) });
  }

  function removeExample(id: string, index: number) {
    const scenario = editor?.service.generation.scenarios.find(item => item.id === id);
    if (scenario) updateScenario(id, { examples: scenario.examples.filter((_, exampleIndex) => exampleIndex !== index) });
  }

  async function refreshLatestSettings() {
    try {
      const next = await settingsRequest();
      setSettings(next);
    } catch {
      // 保留当前错误；刷新失败时不覆盖编辑器里的草稿。
    }
  }

  function requestReload() {
    if (editor) {
      setError("当前抽屉中有未保存修改，请先关闭抽屉再重新读取。编辑草稿不会被自动覆盖。");
      return;
    }
    setError("");
    setSettings(null);
    showMessage("info", "正在重新读取…");
    setReload(value => value + 1);
  }

  function discardEditorAndReload() {
    if (saving || testing) return;
    setEditor(null);
    setError("");
    setSettings(null);
    setReload(value => value + 1);
  }

  async function saveEditor(event?: FormEvent) {
    event?.preventDefault();
    if (!settings?.storageReady || !editor || saving || testing) return;
    if (!editor.service.label.trim()) {
      setError("请填写服务名称。");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const item = servicePayload(editor.service, editor.mode === "new" ? { create: true } : {});
      const next = await settingsRequest({
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ version: editor.version, items: [item] }),
      });
      setSettings(next);
      setEditor(null);
      showMessage("success", "服务配置已保存。");
    } catch (reason) {
      if (reason instanceof SettingsRequestError && reason.code === "SERVICE_SETTINGS_CONFLICT") {
        await refreshLatestSettings();
        setError("当前编辑草稿已保留。请重新读取服务配置，再继续修改。");
        showMessage("error", "保存失败，服务配置已被其他人更新。");
      } else {
        showMessage("error", errorMessage(reason, "保存服务配置失败"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!settings?.storageReady || !deleteTarget || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const next = await settingsRequest({
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ version: settings.version, items: [{ key: deleteTarget.key, deleted: true }] }),
      });
      setSettings(next);
      setDeleteTarget(null);
      showMessage("success", `已删除「${deleteTarget.label}」。`);
      setPage(current => Math.min(current, Math.max(1, Math.ceil(next.items.length / PAGE_SIZE))));
    } catch (reason) {
      if (reason instanceof SettingsRequestError && reason.code === "SERVICE_SETTINGS_CONFLICT") {
        setDeleteTarget(null);
        await refreshLatestSettings();
      }
      showMessage("error", errorMessage(reason, "删除服务失败"));
    } finally {
      setDeleting(false);
    }
  }

  async function toggleService(service: Service, close: () => void) {
    close();
    setError("");
    try {
      if (!settings?.storageReady) throw new Error("服务配置存储暂未开放保存。");
      const next = await settingsRequest({
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ version: settings.version, items: [servicePayload({ ...service, enabled: !service.enabled })] }),
      });
      setSettings(next);
      showMessage("success", `${service.label}已${!service.enabled ? "启用" : "暂停"}。`);
    } catch (reason) {
      if (reason instanceof SettingsRequestError && reason.code === "SERVICE_SETTINGS_CONFLICT") await refreshLatestSettings();
      showMessage("error", errorMessage(reason, "更新服务状态失败"));
    }
  }

  const editorService = editor?.service;
  const editorGenerationOnly = editorService?.generationOnly === true;
  const editorSupportsQuestionKind = editorService ? supportsQuestionKind(editorService.adapterKey) : false;

  return (
    <div className={[pageStyles.page, styles.page].join(" ")}>
      <div className={[pageStyles.content, styles.content].join(" ")}>
        <header className={pageStyles.header}>
          <div>
            <h1>测评服务</h1>
          </div>
          <div className={styles.testActions}>
            <Button variant="secondary" disabled={!settings?.storageReady} onClick={() => setImportOpen(true)}>Excel 导入</Button>
            <Button variant="primary" onClick={openCreate}>＋ 新增服务</Button>
          </div>
        </header>

        {!editor && !deleteTarget && (
          <div className={styles.feedback}>
            {error && (
              <InlineAlert
                tone="danger"
                action={(
                  <Button type="button" variant="secondary" size="sm" disabled={deleting} onClick={requestReload}>
                    重新读取
                  </Button>
                )}
              >
                {error}
              </InlineAlert>
            )}
            {settings && !settings.storageReady && (
              <InlineAlert tone="warning">服务配置暂未开放保存。当前显示后端已配置的服务。</InlineAlert>
            )}
          </div>
        )}

        {!settings ? (
          !error && <EmptyState compact state="loading" title="正在读取服务配置…" />
        ) : (
          <div className={styles.management}>
            <div className={styles.toolbar}>
              <div>
                <h2>服务列表 <span>{filtered.length}</span></h2>
              </div>
              <div className={styles.filters}>
                <label className={styles.search}>
                  <span className="sr-only">搜索服务</span>
                  <input
                    value={query}
                    onChange={event => { setQuery(event.target.value); setPage(1); }}
                    placeholder="搜索名称或地址"
                  />
                </label>
                <Select
                  hideLabel
                  label="服务状态"
                  value={statusFilter}
                  onChange={value => { setStatusFilter(value); setPage(1); }}
                  options={[
                    { value: "all", label: "全部状态" },
                    { value: "enabled", label: "已启用" },
                    { value: "paused", label: "已暂停" },
                    { value: "pending", label: "待配置" },
                    { value: "generation", label: "仅出题" },
                  ]}
                />
              </div>
            </div>

            <div className={styles.listViewport}>
              {visible.length === 0 ? (
                <EmptyState
                  state="empty"
                  title={filtered.length ? "当前页暂无服务" : "没有找到匹配的服务"}
                  description="调整搜索词或状态筛选后再试。"
                />
              ) : (
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>服务</th>
                      <th>地址</th>
                      <th>状态</th>
                      <th>出题配置</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(item => {
                      const adapterLabel = item.protocol ? "自定义 WebSocket" : settings.adapters.find(adapter => adapter.key === item.adapterKey)?.label;
                      const exampleCount = item.generation.scenarios.reduce((sum, scenario) => sum + scenario.examples.length, 0);
                      return (
                        <tr key={item.key}>
                          <td>
                            <button type="button" className={styles.serviceLink} onClick={() => openEditor(item, true)}>
                              <strong>{item.label}</strong>
                              {adapterLabel && adapterLabel !== item.label && <span>{adapterLabel}</span>}
                            </button>
                          </td>
                          <td>
                            {item.generationOnly ? (
                              <span className={styles.generationOnlyLabel}>—</span>
                            ) : (
                              <span className={styles.address} title={item.address || item.defaultAddress || undefined}>
                                {item.address || item.defaultAddress || "待填写服务地址"}
                              </span>
                            )}
                          </td>
                          <td>
                            {item.generationOnly ? (
                              <StatusDot tone="neutral">仅出题</StatusDot>
                            ) : (
                              <StatusDot tone={item.enabled ? "success" : item.address || item.defaultAddress ? "warning" : "neutral"}>
                                {statusOf(item)}
                              </StatusDot>
                            )}
                          </td>
                          <td>
                            <span className={styles.configSummary}>
                              {item.generation.prompt ? "已配置提示词" : "待配置提示词"} · {item.generation.scenarios.length} 个场景 · {exampleCount} 个案例
                            </span>
                          </td>
                          <td className={styles.actionCell}>
                            <MoreActions variant="row" label={`${item.label}操作`}>
                              {close => (
                                <>
                                  <button type="button" className="run-action-item" onClick={() => { close(); openEditor(item, true); }}>
                                    查看详情
                                  </button>
                                  <button type="button" className="run-action-item" onClick={() => { close(); openEditor(item); }}>
                                    编辑配置
                                  </button>
                                  {!item.generationOnly && (
                                    <button type="button" className="run-action-item" onClick={() => void toggleService(item, close)}>
                                      {item.enabled ? "暂停服务" : "启用服务"}
                                    </button>
                                  )}
                                  <button type="button" className="run-action-item run-action-danger" onClick={() => { close(); setError(""); setDeleteTarget(item); }}>
                                    删除服务
                                  </button>
                                </>
                              )}
                            </MoreActions>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <Pagination page={safePage} pages={pages} total={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        )}

        {importOpen && settings && <ServiceWorkbookImport version={settings.version} onClose={() => setImportOpen(false)}
          onRefresh={async () => { setSettings(await settingsRequest()); }}
          onImport={async (items, version) => {
            const next = await settingsRequest({ method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ version, items }) });
            setSettings(next); showMessage("success", `已导入 ${items.length} 个服务配置。`); setError("");
          }} />}

        <Dialog
          open={!!editor}
          onClose={closeEditor}
          title={editor?.mode === "new" ? "新增测评服务" : editor?.service.label || "服务详情"}
          description={editor?.detail ? undefined : "可先发送测试，再保存配置。保存后用于新的出题和测评。"}
          className={styles.drawerDialog}
          contentClassName={styles.drawerContent}
          footerSticky
          footer={editor && !editor.detail ? (
            <>
              <Button variant="secondary" disabled={saving || testing} onClick={closeEditor}>取消</Button>
              <Button variant="primary" loading={saving} disabled={!settings?.storageReady || testing} onClick={() => void saveEditor()}>
                保存修改
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={closeEditor}>关闭</Button>
          )}
        >
          {editor && editorService && (
            <form className={styles.editor} onSubmit={saveEditor}>
              {error && (
                <InlineAlert
                  tone="danger"
                  action={(
                    <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={discardEditorAndReload}>
                      关闭并重新读取
                    </Button>
                  )}
                >
                  {error}
                </InlineAlert>
              )}

              <div className={styles.editorToolbar}>
                <Tabs
                  variant="underline"
                  bordered={false}
                  ariaLabel="服务配置"
                  idBase={EDITOR_TAB_BASE}
                  value={editorTab}
                  onChange={value => setEditorTab(value as EditorTab)}
                  items={[
                    { value: "basic", label: "基本信息" },
                    { value: "generation", label: "出题配置" },
                  ]}
                />
                {editor.detail && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setEditor(current => current ? { ...current, detail: false } : current)}>
                    编辑配置
                  </Button>
                )}
              </div>

              {editorTab === "basic" && (
                <section className={styles.editorSection} id={`${EDITOR_TAB_BASE}-panel-basic`} role="tabpanel" aria-labelledby={`${EDITOR_TAB_BASE}-tab-basic`}>
                  <Input
                    label="服务名称"
                    value={editorService.label}
                    disabled={editor.detail || saving}
                    onChange={event => updateEditor({ label: event.target.value })}
                    maxLength={MAX_SERVICE_LABEL}
                    required
                  />
                  {editorGenerationOnly ? (
                    <div className={styles.infoGrid}>
                      <span>服务能力</span>
                      <strong>仅出题，不发起测评</strong>
                    </div>
                  ) : (
                    <>
                      <Input
                        label="服务地址"
                        value={editorService.address || ""}
                        placeholder={editorService.defaultAddress || "ws://公网 IPv4:端口/start"}
                        disabled={editor.detail || saving || testing}
                        onChange={event => updateEditor({ address: event.target.value || null })}
                        maxLength={MAX_ADDRESS}
                        autoComplete="off"
                        spellCheck={false}
                        hint="支持 ws://、wss:// 公网 IPv4 地址和路径，不包含账号、密码或查询参数。已有服务可留空沿用默认地址。"
                      />
                      <ServiceConnectionEditor key={editorService.key} serviceKey={editorService.key}
                        address={editorService.address || editorService.defaultAddress || ""} protocol={editorService.protocol}
                        legacyLabel={settings?.adapters.find(adapter => adapter.key === editorService.adapterKey)?.label || "已有服务"}
                        readOnly={editor.detail} saving={saving} testing={testing} onTestingChange={setTesting}
                        onChange={protocol => updateEditor({ protocol })} />
                      <Input label="最大并发" type="number" min={1} max={editorService.concurrencyCeiling || 5} step={1}
                        value={editorService.maxConcurrency ?? ""} disabled={editor.detail || saving || testing}
                        onChange={event => updateEditor({ maxConcurrency: event.target.value === "" ? null : Number(event.target.value) })}
                        hint={`同时执行的任务上限，超过后排队。可填 1–${editorService.concurrencyCeiling || 5}，还受平台总并发限制。`} />
                    </>
                  )}
                  {!editor.detail && !editorGenerationOnly && (
                    <label className={styles.toggle}>
                      <input type="checkbox" checked={editorService.enabled} disabled={saving} onChange={event => updateEditor({ enabled: event.target.checked })} />
                      允许发起测评
                    </label>
                  )}
                </section>
              )}

              {editorTab === "generation" && (
                <section className={styles.editorSection} id={`${EDITOR_TAB_BASE}-panel-generation`} role="tabpanel" aria-labelledby={`${EDITOR_TAB_BASE}-tab-generation`}>
                  {editor.detail ? (
                    <div className={styles.readField}>
                      <h4>通用提示词</h4>
                      <p>{editorService.generation.prompt || "暂无提示词"}</p>
                    </div>
                  ) : (
                    <Textarea
                      label="通用提示词"
                      value={editorService.generation.prompt}
                      disabled={saving}
                      rows={7}
                      maxLength={MAX_PROMPT}
                      placeholder="描述这个服务适合生成什么问题、需要遵守哪些边界。"
                      onChange={event => updateGeneration({ prompt: event.target.value })}
                    />
                  )}
                  <div className={styles.scenarioHeading}>
                    <h4>出题场景 <span>{editorService.generation.scenarios.length}</span></h4>
                    {!editor.detail && (
                      <Button type="button" variant="secondary" size="sm" disabled={editorService.generation.scenarios.length >= MAX_SCENARIOS} onClick={addScenario}>
                        ＋ 添加场景
                      </Button>
                    )}
                  </div>
                  <div className={styles.scenarios}>
                    {editorService.generation.scenarios.length === 0 ? (
                      <p className={styles.emptyHint}>还没有场景。添加场景后，可以为它维护独立的参考案例。</p>
                    ) : (
                      editorService.generation.scenarios.map(scenario => {
                        const expanded = expandedScenarios.has(scenario.id);
                        return (
                          <article className={styles.scenario} key={scenario.id}>
                            <div className={styles.scenarioHeader}>
                              <button type="button" className={styles.scenarioToggle} aria-expanded={expanded} onClick={() => toggleScenario(scenario.id)}>
                                <ChevronDownIcon className={styles.scenarioChevron} />
                                <span className={styles.scenarioTitle}>
                                  <strong title={scenario.name}>{scenario.name || "未命名场景"}</strong>
                                  <small>{scenario.examples.length} 个参考案例</small>
                                </span>
                              </button>
                              {!editor.detail && (
                                <Button type="button" variant="ghost" size="sm" onClick={() => removeScenario(scenario.id)}>
                                  删除
                                </Button>
                              )}
                            </div>
                            {expanded && editor.detail && (
                              <div className={styles.scenarioBody}>
                                {editorSupportsQuestionKind && (
                                  <div className={styles.readKind}>
                                    题型约束 · {questionKindOptions(editorService.adapterKey).find(item => item.value === (scenario.questionKind || ""))?.label}
                                  </div>
                                )}
                                <div className={styles.readField}>
                                  <h5>场景说明</h5>
                                  <p>{scenario.description || "暂无说明"}</p>
                                </div>
                                {scenario.examples.length > 0 && (
                                  <div className={styles.readField}>
                                    <h5>参考案例</h5>
                                    <ol>{scenario.examples.map((example, index) => <li key={index}>{example}</li>)}</ol>
                                  </div>
                                )}
                              </div>
                            )}
                            {expanded && !editor.detail && (
                              <div className={styles.scenarioBody}>
                                <div className={styles.scenarioFields}>
                                  <Input
                                    label="场景名称"
                                    value={scenario.name}
                                    disabled={saving}
                                    onChange={event => updateScenario(scenario.id, { name: event.target.value })}
                                    maxLength={MAX_SCENARIO_NAME}
                                  />
                                  {editorSupportsQuestionKind && (
                                    <Select
                                      label="题型约束"
                                      value={scenario.questionKind || ""}
                                      disabled={saving}
                                      onChange={value => updateScenario(scenario.id, { questionKind: value ? value as QuestionKind : undefined })}
                                      options={questionKindOptions(editorService.adapterKey)}
                                    />
                                  )}
                                </div>
                                {editorSupportsQuestionKind && scenario.questionKind === "manufacturing" && (
                                  <p className={styles.fieldHint}>制备题仅用于「配比+制备 RSI」场景，批次会按制备题型派发。</p>
                                )}
                                <Textarea
                                  label="场景说明"
                                  value={scenario.description}
                                  disabled={saving}
                                  rows={4}
                                  maxLength={MAX_SCENARIO_DESCRIPTION}
                                  onChange={event => updateScenario(scenario.id, { description: event.target.value })}
                                />
                                <div className={styles.examples}>
                                  <div className={styles.exampleHeading}>
                                    <h5>参考案例 <span>{scenario.examples.length}</span></h5>
                                    <Button type="button" variant="ghost" size="sm" disabled={scenario.examples.length >= MAX_EXAMPLES} onClick={() => addExample(scenario.id)}>
                                      ＋ 添加案例
                                    </Button>
                                  </div>
                                  {scenario.examples.length === 0 ? (
                                    <p className={styles.emptyHint}>暂无案例，出题会使用提示词和场景说明。</p>
                                  ) : (
                                    scenario.examples.map((example, index) => (
                                      <div className={styles.example} key={`${scenario.id}-${index}`}>
                                        <span>{index + 1}</span>
                                        <Textarea
                                          label={<span className="sr-only">参考案例 {index + 1}</span>}
                                          value={example}
                                          disabled={saving}
                                          rows={3}
                                          maxLength={MAX_EXAMPLE_LENGTH}
                                          onChange={event => updateExample(scenario.id, index, event.target.value)}
                                        />
                                        <button type="button" className={styles.removeExample} aria-label={`删除参考案例 ${index + 1}`} onClick={() => removeExample(scenario.id, index)}>
                                          ×
                                        </button>
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              )}
            </form>
          )}
        </Dialog>

        <Dialog
          open={!!deleteTarget}
          onClose={() => { if (!deleting) setDeleteTarget(null); }}
          title="删除测评服务？"
          description={deleteTarget ? `删除「${deleteTarget.label}」后，新的出题和测评将无法选择它。历史运行记录会保留。` : undefined}
          busy={deleting}
          footer={(
            <>
              <Button variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>取消</Button>
              <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>删除服务</Button>
            </>
          )}
        >
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        </Dialog>
      </div>
    </div>
  );
}
