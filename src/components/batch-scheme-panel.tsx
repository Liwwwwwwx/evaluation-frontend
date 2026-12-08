"use client";

import { describeError } from "@/lib/error-message";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, InlineAlert, Input, ToastStack, useToasts } from "@/components/ui";
import { createRequestKey } from "@/lib/request-key";
import { serviceLabel } from "@/lib/batch-types";
import { isEvaluationService } from "@/lib/evaluation-services";
import { appendFrom } from "@/lib/navigation";
import styles from "./batch-scheme-panel.module.css";

type NumberInput = number | "";
type Config = { services: Record<string, NumberInput>; rsiManufacturingCount?: NumberInput; compareAlloyAlpha: boolean; compareSynthesisAlpha?: boolean; includeNewMaterial?: boolean; concurrency?: Record<string, NumberInput> };
type Scheme = { id: string; name: string; version: number; isNightly: boolean; createdBy?: string | null; updatedBy?: string; updatedAt?: string; config: Config };
type Catalog = { userId: string; storageReady: boolean; canManage: boolean; canSetNightly: boolean; canRun: boolean; defaultConfig: Config; enabledServices?: string[]; serviceLabels?: Record<string, string>; concurrencyCaps?: Record<string, number> | null; items: Scheme[] };
type Pending = { key: string; config: Config; schemeId: string | null; schemeVersion: number | null };
type Mode = "launch" | "edit";
const BASE = "/api/evaluation/unified/batch-schemes";
const PENDING = "evaluation-manual-batch-pending";
function capsOf(catalog: Catalog | null): Record<string, number> { return { "literature-aircraft": 1, ...catalog?.concurrencyCaps }; }
function numberInput(value: string): NumberInput { return value === "" ? "" : Number(value); }
function countOf(value: NumberInput | undefined) { return Number(value) || 0; }
function totalOf(config: Config) { return Object.entries(config.services).reduce((sum, [key, amount]) => sum + (isEvaluationService(key) ? countOf(amount) : 0), 0) + countOf(config.rsiManufacturingCount); }
function enabledService(config: Config, key: string) { return countOf(config.services[key]) > 0 || (key === "alpha-combined-rsi" && countOf(config.rsiManufacturingCount) > 0); }
function normalizeConfig(input: Config, defaults: Config): Config {
  const raw = input as { services?: Record<string, unknown>; rsiManufacturingCount?: NumberInput; includeNewMaterial?: boolean; concurrency?: Record<string, NumberInput> };
  const services: Record<string, NumberInput> = {};
  for (const key of new Set([...Object.keys(defaults.services), ...Object.keys(raw.services || {})])) {
    if (!isEvaluationService(key)) continue;
    const value = raw.services?.[key];
    services[key] = key === "new-material" && !raw.includeNewMaterial ? 0 : value && typeof value === "object"
      ? countOf((value as { aviation?: NumberInput }).aviation) + countOf((value as { synthesis?: NumberInput }).synthesis)
      : typeof value === "number" || value === "" ? value : 0;
  }
  return { services, rsiManufacturingCount: raw.rsiManufacturingCount ?? 0, compareAlloyAlpha: false, compareSynthesisAlpha: false, ...(raw.includeNewMaterial ? { includeNewMaterial: true } : {}), concurrency: raw.concurrency };
}
function effectiveConcurrency(config: Config, caps: Record<string, number>, key: string) {
  const cap = caps[key] ?? 5;
  return Math.min(countOf(config.concurrency?.[key]) || cap, cap);
}
function withConcurrency(config: Config, caps: Record<string, number>): Config {
  return { ...config, concurrency: Object.fromEntries(Object.keys(config.services).map(key => [key, effectiveConcurrency(config, caps, key)])) };
}

async function api(path: string, body?: unknown, key?: string) {
  const response = await fetch(path, { cache: "no-store", ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key || createRequestKey() }, body: JSON.stringify(body) }) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof value.error === "string" ? value.error : value.error?.message || "请求失败"), { status: response.status });
  return value;
}

function updatedLabel(value: string | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(date).replace(/\//g, "-");
}

export function BatchSchemePanel({ open, onClose, onSaved, initialAction = "launch", initialSchemeId = "" }: { open: boolean; onClose: () => void; onSaved?: () => void; initialAction?: "create" | "edit" | "editDefault" | "launch"; initialSchemeId?: string }) {
  const router = useRouter();
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<Mode>("launch");
  const [editTarget, setEditTarget] = useState<Scheme | null>(null);
  const [name, setName] = useState("");
  const [nightly, setNightly] = useState(false);
  const [nightlyCreate, setNightlyCreate] = useState(false);
  const [fromLaunch, setFromLaunch] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setCatalog(null); setError(""); setMode("launch"); setEditTarget(null); setFromLaunch(false); setNightlyCreate(initialAction === "editDefault");
    api(BASE).then((value: Catalog) => {
      if (!alive) return;
      if (!("nightlyEnabled" in value) || !Array.isArray(value.items)) throw new Error("后端版本尚未更新，暂无法管理个人批次配置。");
      setCatalog(value);
      const editDefault = initialAction === "editDefault";
      const current = initialSchemeId ? value.items.find(item => item.id === initialSchemeId && item.createdBy === value.userId) || null : value.items.find(item => item.createdBy === value.userId) || null;
      if (initialSchemeId && !current) throw new Error("配置不存在或无权操作，请刷新列表。");
      setSelected(current?.id || "");
      const base = normalizeConfig(editDefault || initialAction === "create" ? value.defaultConfig : current?.config || value.defaultConfig, value.defaultConfig);
      setConfig(structuredClone(initialAction === "launch" ? base : withConcurrency(base, capsOf(value))));
      setName(editDefault ? "内置默认配置" : initialAction === "create" ? "" : current?.name || ""); setNightly(initialAction === "create" ? false : Boolean(!editDefault && current?.isNightly));
      if (editDefault) { setMode("edit"); setEditTarget(null); }
      if (initialAction === "create") { setMode("edit"); setEditTarget(null); }
      if (initialAction === "edit" && current) { setMode("edit"); setEditTarget(current); }
      try { const saved = sessionStorage.getItem(`${PENDING}:${value.userId}`); setPending(saved ? JSON.parse(saved) as Pending : null); } catch { setPending(null); }
    }).catch(err => { if (alive) setError(describeError(err, "无法读取批次配置。")); });
    return () => { alive = false; };
  }, [open, initialAction, initialSchemeId]);

  function selectScheme(id: string) {
    if (!catalog) return;
    setSelected(id); setError("");
    const item = catalog.items.find(value => value.id === id);
    setConfig(structuredClone(normalizeConfig(item?.config || catalog.defaultConfig, catalog.defaultConfig)));
  }

  function startNew() {
    if (!catalog) return;
    setFromLaunch(true); setEditTarget(null); setName(""); setNightly(false); setNightlyCreate(false);
    setConfig(structuredClone(withConcurrency(normalizeConfig(catalog.defaultConfig, catalog.defaultConfig), capsOf(catalog))));
    setMode("edit"); setError("");
  }

  function startEdit() {
    if (!catalog) return;
    setFromLaunch(true);
    const item = selected ? catalog.items.find(value => value.id === selected) : null;
    if (!item) { startNew(); return; }
    const editable = item.createdBy === catalog.userId;
    setEditTarget(editable ? item : null);
    setName(editable ? item.name : `${item.name}（副本）`);
    setNightly(editable ? item.isNightly : false); setNightlyCreate(false);
    setConfig(structuredClone(withConcurrency(normalizeConfig(item.config, catalog.defaultConfig), capsOf(catalog))));
    setMode("edit"); setError("");
  }

  function backToLaunch() {
    if (!catalog || !config) { setMode("launch"); setFromLaunch(false); return; }
    setFromLaunch(false);
    const item = selected ? catalog.items.find(value => value.id === selected) : null;
    setConfig(structuredClone(normalizeConfig(item?.config || catalog.defaultConfig, catalog.defaultConfig)));
    setName(item?.name || ""); setNightly(Boolean(item?.isNightly)); setNightlyCreate(false);
    setEditTarget(null); setMode("launch"); setError("");
  }

  function setCount(service: string, value: NumberInput) {
    setConfig(current => {
      if (!current) return current;
      const services = { ...current.services, [service]: value };
      return { ...current, services, ...(service === "new-material" ? { includeNewMaterial: countOf(value) > 0 } : {}) };
    });
  }
  function setConcurrency(service: string, value: NumberInput) {
    const cap = capsOf(catalog)[service] ?? 5;
    const next = value === "" || value === 0 ? value : Math.max(1, Math.min(cap, Math.round(Number.isFinite(value) ? value : 1)));
    setConfig(current => current && ({ ...current, concurrency: { ...current.concurrency, [service]: next } }));
  }

  async function save() {
    if (!config || !catalog || incompleteFields) return;
    setBusy(true); setError("");
    try {
      const result = await api(BASE, {
        ...(editTarget ? { id: editTarget.id, version: editTarget.version } : {}),
        name,
        version: editTarget?.version || 0,
        isNightly: nightlyCreate,
        config: withConcurrency(config, capsOf(catalog)),
      });
      const updated = await api(BASE) as Catalog;
      setCatalog(updated); setSelected(result.item.id); setConfig(structuredClone(normalizeConfig(result.item.config, updated.defaultConfig)));
      setName(result.item.name); setNightly(result.item.isNightly); setNightlyCreate(false); setEditTarget(null); setMode("launch");
      pushToast("success", result.item.isNightly ? "配置已保存为夜间配置" : "配置已保存");
      onSaved?.();
      onClose();
    } catch (err) { pushToast("error", describeError(err, "保存失败")); } finally { setBusy(false); }
  }

  async function run() {
    if (!config || !catalog?.canRun || incompleteFields || (!pending && unavailable.length)) return;
    const item = selected ? catalog.items.find(value => value.id === selected) : null;
    const request = pending || { key: createRequestKey(), config: structuredClone(config), schemeId: item?.id || null, schemeVersion: item?.version ?? null };
    const pendingKey = `${PENDING}:${catalog.userId}`;
    try { sessionStorage.setItem(pendingKey, JSON.stringify(request)); } catch { pushToast("error", "浏览器无法保存发起记录，请允许会话存储后重试。"); return; }
    setPending(request); setBusy(true); setError("");
    try {
      const result = await api(`${BASE}/run`, { config: request.config, schemeId: request.schemeId, schemeVersion: request.schemeVersion }, request.key);
      if (typeof result.batchId !== "string" || !result.batchId) throw new Error("发起结果不完整，请使用原请求重试。");
      sessionStorage.removeItem(pendingKey); setPending(null); onClose();
      router.push(appendFrom(`/batches/${encodeURIComponent(result.batchId)}`, "/batches?tab=batches"));
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500) { sessionStorage.removeItem(pendingKey); setPending(null); }
      setError(describeError(err, "发起状态未知，请使用原请求重试。"));
    } finally { setBusy(false); }
  }

  const total = config ? totalOf(config) : 0;
  const commonCount = config ? Math.min(countOf(config.services["alpha-rsi"]), countOf(config.services["alpha-combined-rsi"])) : 0;
  const commonMaterialCount = config ? Math.min(countOf(config.services["new-material"]), countOf(config.services["new-material-rsi"])) : 0;
  const generated = total - commonCount - commonMaterialCount;
  const overServiceLimit = !!config && countOf(config.services["alpha-combined-rsi"]) + countOf(config.rsiManufacturingCount) > 100;
  const overLimit = total > 400 || overServiceLimit;
  const incompleteServices = config ? Object.values(config.services).includes("") || config.rsiManufacturingCount === "" : false;
  const invalidManufacturing = !!config && config.rsiManufacturingCount !== "" && (!Number.isInteger(config.rsiManufacturingCount ?? 0) || countOf(config.rsiManufacturingCount) < 0 || countOf(config.rsiManufacturingCount) > 100);
  const incompleteConcurrency = config ? Object.values(config.concurrency || {}).some(value => value === "" || value === 0) : false;
  const incompleteFields = incompleteServices || incompleteConcurrency || invalidManufacturing;
  const caps = capsOf(catalog);
  const selectedScheme = catalog?.items.find(item => item.id === selected) || null;
  const canEditSelected = !selectedScheme || selectedScheme.createdBy === catalog?.userId;
  const summary = config && !incompleteServices ? `预计生成 ${generated} 道题 · ${total} 次运行（每批最多 400 次）` : "";
  const launch = mode === "launch";
  const isAvailable = (key: string) => catalog?.enabledServices?.includes(key) ?? !["new-material", "new-material-rsi", "advanced_research"].includes(key);
  const serviceKeys = [...new Set([...Object.keys(catalog?.defaultConfig.services || {}), ...(catalog?.enabledServices || []), ...Object.keys(config?.services || {})])].filter(isEvaluationService);
  const labelOf = (key: string) => catalog?.serviceLabels?.[key] || serviceLabel(key);
  const selectedServices = config ? serviceKeys.filter(key => enabledService(config, key)) : [];
  const unavailable = selectedServices.filter(key => !isAvailable(key)).map(labelOf);

  return <Dialog
    open={open}
    onClose={onClose}
    title={launch ? "发起批次" : nightlyCreate ? "修改夜间默认配置" : editTarget ? "编辑批次配置" : "新建批次配置"}
    description={launch ? "选择一个已保存的批次配置，确认题量和分配后发起；新建或修改请进入配置编辑。" : nightlyCreate ? "修改内置默认配置并保存为夜间方案，从后续新批次生效；不会自动发起批次。" : "配置各服务题量；保存后回到列表，不会自动发起批次。"}
    className={styles.dialog}
    contentClassName={styles.sheetContent}
    busy={busy}
    footerSticky
    footerStart={<span className={styles.footerNote}>{nightlyCreate ? "保存后设为夜间方案，后续夜间批次生效" : "手动批次不计入夜间日报"}</span>}
    footer={launch ? <>
      {catalog?.canManage && <Button variant="secondary" disabled={busy} onClick={startNew}>新建配置</Button>}
      {selectedScheme && catalog?.canManage && <Button variant="secondary" disabled={busy} onClick={startEdit}>{canEditSelected ? "编辑配置" : "另存为新配置"}</Button>}
      <Button variant="primary" disabled={busy || !catalog?.canRun || overLimit || incompleteFields || !config || (!pending && (!total || unavailable.length > 0))} loading={busy} onClick={run}>{pending ? "查询或重试原批次" : "发起批次"}</Button>
    </> : <>
      <Button variant="secondary" disabled={busy} onClick={fromLaunch ? backToLaunch : onClose}>{fromLaunch ? "返回发起" : "取消"}</Button>
      <Button variant="primary" disabled={busy || !name.trim() || overLimit || incompleteFields || !total} loading={busy} onClick={save}>保存配置</Button>
    </>}
  >
    <div className={styles.sheetBody}>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {!catalog ? (!error && <p className={styles.loading}>正在读取配置…</p>) : !catalog.storageReady ? <InlineAlert tone="danger">批次配置存储尚未迁移，请先完成部署准备。</InlineAlert> : config && (launch ? <>
      <div className={styles.schemeList}>
        <button type="button" className={styles.schemeItem} data-selected={!selected} onClick={() => selectScheme("")}>
          <span className={styles.radio} aria-hidden="true" />
          <span className={styles.schemeInfo}><strong>默认配置</strong><span>内置题池与分配</span></span>
          <span className={styles.schemeTotal}>{totalOf(catalog.defaultConfig)} 次</span>
        </button>
        {catalog.items.filter(item => item.createdBy === catalog.userId).map(item => <button type="button" key={item.id} className={styles.schemeItem} data-selected={selected === item.id} onClick={() => selectScheme(item.id)}>
          <span className={styles.radio} aria-hidden="true" />
          <span className={styles.schemeInfo}><strong>{item.name}</strong><span>{item.isNightly ? "夜间配置" : "我的配置"}{item.updatedAt ? ` · ${updatedLabel(item.updatedAt)}` : ""}</span></span>
          <span className={styles.schemeTotal}>{totalOf(item.config)} 次</span>
        </button>)}
      </div>
      <div className={styles.launchSummary}>
        <span>服务：{selectedServices.length} 个 · 运行 {total} 次</span>
        {config.concurrency && <span>并发：{selectedServices.map(key => `${labelOf(key)} ${effectiveConcurrency(config, caps, key)}`).join(" · ")}</span>}
      </div>
      <p className={styles.pairHint}>共同配比题 {commonCount} 道 · 1109 制备专项 {countOf(config.rsiManufacturingCount)} 道。两服务配比题量不同时，多余题目只由题量较多的服务执行。</p>
      {commonMaterialCount > 0 && <p className={styles.pairHint}>新材料与新材料 RSI 共用 {commonMaterialCount} 道结构题，两边分别执行。</p>}
      {countOf(config.rsiManufacturingCount) > 0 && <p className={styles.pairHint}>1109 服务汇总包含配比题和制备专项，请按题型查看运行记录。</p>}
      {selectedScheme && !enabledService(config, "alpha-combined-rsi") && <InlineAlert tone="warning">该配置未为配比+制备 RSI 设置题量；需要测评时请编辑配置。</InlineAlert>}
      {unavailable.length > 0 && !pending && <InlineAlert tone="warning">{unavailable.join("、")}未启用。请调整所选配置的题量，或在测评服务页启用。</InlineAlert>}
      {total > 400 && <InlineAlert tone="danger">总运行次数 {total} 超过每批 400 次上限，请减少题量。</InlineAlert>}
      {overServiceLimit && <InlineAlert tone="danger">1109 的配比题和制备专项合计不能超过 100 道。</InlineAlert>}
      {pending && <InlineAlert tone="warning">上次发起结果尚未确认；重试会使用原配置和原请求，不会重新创建批次。</InlineAlert>}
    </> : <>
      <div className={styles.editorHead}>
        <Input label="配置名称" value={name} maxLength={80} placeholder="例如：夜间材料测评" onChange={(event) => setName(event.target.value)} disabled={busy} />
        {nightly && <span>此配置为夜间配置，保存后对后续夜间执行生效。</span>}
      </div>
      <p className={styles.saveHint}>{editTarget ? `正在编辑「${editTarget.name}」，保存后更新该配置。` : nightlyCreate ? "内置默认配置保留为兜底；保存后生成夜间方案，后续夜间批次使用该方案。" : "保存后会创建一个新配置，不会自动发起批次。"}</p>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h3>服务题量</h3>
        </div>
        <div className={styles.tableWrap}>
          <table>
            <caption className="sr-only">各服务使用题量与并发上限</caption>
            <thead><tr><th>服务</th><th>题数</th><th>并发</th></tr></thead>
            <tbody>{serviceKeys.map(key => {
              const label = labelOf(key);
              const cap = caps[key] ?? 5;
              return <tr key={key}>
              <th scope="row">{label}{key === "alpha-combined-rsi" && "（配比题）"}{!isAvailable(key) && "（未启用）"}</th>
              <td><input className={styles.numInput} aria-label={`${label} 题数`} aria-invalid={config.services[key] === ""} type="number" min={0} max={100} value={config.services[key] ?? 0} onChange={(event) => setCount(key, numberInput(event.target.value))} /></td>
              <td><input className={styles.numInput} aria-label={`${label} 并发上限`} aria-invalid={config.concurrency?.[key] === "" || config.concurrency?.[key] === 0} title={`该批次内 ${label} 同时执行的运行数上限（1–${cap}）`} type="number" min={1} max={cap} value={config.concurrency?.[key] ?? cap} onChange={(event) => setConcurrency(key, numberInput(event.target.value))} /></td>
              </tr>;
            })}
              <tr><th scope="row">配比+制备 RSI（制备专项）</th><td><input className={styles.numInput} aria-label="配比+制备 RSI 制备专项题数" aria-invalid={config.rsiManufacturingCount === "" || invalidManufacturing} type="number" min={0} max={100} value={String(config.rsiManufacturingCount ?? 0)} onChange={(event) => setConfig(current => current && ({ ...current, rsiManufacturingCount: numberInput(event.target.value) }))} /></td><td>与 1109 共用</td></tr>
            </tbody>
          </table>
        </div>
        <p className={styles.pairHint}>1110 与 1109 共用 {commonCount} 道配比题并分别运行；题量不同时，多余题目只由题量较多的服务执行。1109 制备专项单独出题，默认 0 道。</p>
        {commonMaterialCount > 0 && <p className={styles.pairHint}>新材料与新材料 RSI 共用 {commonMaterialCount} 道结构题，两边分别执行。</p>}
        <p className={styles.pairHint}>并发为该批次内每个服务同时执行的运行数上限，保存后对后续新发起的批次生效。</p>
        {incompleteServices && <InlineAlert tone="danger">请填写所有服务的题量。</InlineAlert>}
        {invalidManufacturing && <InlineAlert tone="danger">制备专项题数须为 0 至 100 的整数。</InlineAlert>}
        {incompleteConcurrency && <InlineAlert tone="danger">请填写 1 至服务上限范围内的并发值。</InlineAlert>}
      </section>
      <p className={styles.editorSummary}>{summary}</p>
      {selectedScheme && !enabledService(config, "alpha-combined-rsi") && <InlineAlert tone="warning">该配置未为配比+制备 RSI 设置题量；需要测评时请编辑配置。</InlineAlert>}
      {total > 400 && <InlineAlert tone="danger">总运行次数 {total} 超过每批 400 次上限，请减少题量。</InlineAlert>}
      {overServiceLimit && <InlineAlert tone="danger">1109 的配比题和制备专项合计不能超过 100 道。</InlineAlert>}
    </>)}
    </div>
    <ToastStack toasts={toasts} onDismiss={dismissToast} />
  </Dialog>;
}
