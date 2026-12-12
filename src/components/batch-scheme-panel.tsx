"use client";

import { describeError } from "@/lib/error-message";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, InlineAlert, Input, useActionMessage } from "@/components/ui";
import { createRequestKey } from "@/lib/request-key";
import { fetchSchemeCatalog, launchBatch, saveScheme } from "@/lib/batch-api";
import {
  capsOf, countOf, effectiveConcurrency, enabledService, normalizeConfig, numberInput, schemePermissions,
  schemeSummary, totalOf, validCount, withConcurrency,
  type Catalog, type Config, type NumberInput, type Pending, type Scheme, type SchemeAction,
} from "@/lib/batch-scheme";
import { serviceLabel } from "@/lib/batch-types";
import { isEvaluationService } from "@/lib/evaluation-services";
import { appendFrom } from "@/lib/navigation";
import styles from "./batch-scheme-panel.module.css";

type Mode = "launch" | "edit";
const PENDING = "evaluation-manual-batch-pending";

function pendingLaunch(userId: string): Pending | null {
  try {
    const saved = sessionStorage.getItem(`${PENDING}:${userId}`);
    const pending = saved && JSON.parse(saved);
    if (typeof pending?.key !== "string" || !pending.key || !pending.config?.services) return null;
    return pending;
  } catch {
    return null;
  }
}

function updatedLabel(value: string | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(date).replace(/\//g, "-");
}

export function BatchSchemePanel({ open, onClose, onSaved, initialAction = "launch", initialSchemeId = "" }: { open: boolean; onClose: () => void; onSaved?: () => void; initialAction?: SchemeAction; initialSchemeId?: string }) {
  const router = useRouter();
  const showMessage = useActionMessage();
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
    const controller = new AbortController();
    setCatalog(null); setConfig(null); setError(""); setPending(null);
    setMode("launch"); setEditTarget(null); setFromLaunch(false); setNightlyCreate(initialAction === "editDefault");
    fetchSchemeCatalog(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      const launch = initialAction === "launch";
      const editDefault = initialAction === "editDefault";
      const retry = launch ? pendingLaunch(value.userId) : null;
      const own = value.items.filter(item => item.createdBy === value.userId);
      const current = initialSchemeId ? own.find(item => item.id === initialSchemeId) : own[0];
      if (!retry && initialSchemeId && !current) throw new Error("配置不存在或无权操作，请刷新列表。");
      if (value.storageReady && (launch ? !value.canRun : !value.canManage || (editDefault && !value.canSetNightly))) {
        throw new Error("当前账号无权执行此操作，请刷新列表。");
      }
      const item = initialAction === "create" || editDefault ? null : current;
      const base = normalizeConfig(item?.config || value.defaultConfig, value.defaultConfig);
      setCatalog(value);
      setPending(retry);
      setSelected(retry ? retry.schemeId || "" : item?.id || "");
      setConfig(retry?.config ?? (launch ? base : withConcurrency(base, capsOf(value))));
      setName(editDefault ? "内置默认配置" : item?.name || "");
      setNightly(Boolean(item?.isNightly));
      if (!launch) { setMode("edit"); setEditTarget(item || null); }
    }).catch(err => {
      if (!controller.signal.aborted) setError(describeError(err, "无法读取批次配置。"));
    });
    return () => controller.abort();
  }, [open, initialAction, initialSchemeId]);

  function selectScheme(id: string) {
    if (!catalog) return;
    setSelected(id); setError("");
    const item = catalog.items.find(value => value.id === id);
    setConfig(normalizeConfig(item?.config || catalog.defaultConfig, catalog.defaultConfig));
  }

  function startEdit(item: Scheme | null) {
    if (!catalog?.canManage || pending || (item && !schemePermissions(item, catalog).edit)) return;
    setFromLaunch(true); setEditTarget(item); setName(item?.name || "");
    setNightly(!!item?.isNightly); setNightlyCreate(false);
    const base = normalizeConfig(item?.config || catalog.defaultConfig, catalog.defaultConfig);
    setConfig(withConcurrency(base, capsOf(catalog)));
    setMode("edit"); setError("");
  }

  function backToLaunch() {
    selectScheme(selected);
    setFromLaunch(false); setEditTarget(null); setNightlyCreate(false); setMode("launch");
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
    if (!config || !catalog || !canSave) return;
    setBusy(true); setError("");
    try {
      const item = await saveScheme({
        id: editTarget?.id, version: editTarget?.version ?? 0, name,
        isNightly: nightlyCreate, config: withConcurrency(config, caps),
      });
      showMessage("success", item.isNightly ? "配置已保存为夜间配置" : "配置已保存");
    } catch (err) {
      showMessage("error", describeError(err, "保存失败"));
      return;
    } finally { setBusy(false); }
    onSaved?.();
    onClose();
  }

  async function run() {
    if (!config || !catalog || !canLaunch) return;
    const request = pending ?? {
      key: createRequestKey(), config: structuredClone(config),
      schemeId: selectedScheme?.id ?? null, schemeVersion: selectedScheme?.version ?? null,
      schemeName: selectedScheme?.name,
    };
    const pendingKey = `${PENDING}:${catalog.userId}`;
    try { sessionStorage.setItem(pendingKey, JSON.stringify(request)); } catch { showMessage("error", "浏览器无法保存发起记录，请允许会话存储后重试。"); return; }
    setBusy(true); setError("");
    try {
      const batchId = await launchBatch(request);
      sessionStorage.removeItem(pendingKey); setPending(null); onClose();
      router.push(appendFrom(`/batches/${encodeURIComponent(batchId)}`, "/batches?tab=batches"));
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500) {
        sessionStorage.removeItem(pendingKey);
        setPending(null);
        selectScheme(selectedScheme?.id || "");
      } else {
        setPending(request);
      }
      setError(describeError(err, "发起状态未知，请使用原请求重试。"));
    } finally { setBusy(false); }
  }

  const {
    total, generated, commonCount, commonMaterialCount, overServiceLimit,
    incompleteServices, invalidCounts, incompleteConcurrency, valid,
  } = schemeSummary(config ?? { services: {} });
  const caps = capsOf(catalog);
  const selectedScheme = catalog?.items.find(item => item.id === selected) || null;
  const summary = config && !incompleteServices && !invalidCounts ? `预计生成 ${generated} 道题 · ${total} 次运行（每批最多 400 次）` : "";
  const launch = mode === "launch";
  const isAvailable = (key: string) => catalog?.enabledServices?.includes(key) ?? !["new-material", "new-material-rsi", "advanced_research"].includes(key);
  const serviceKeys = [...new Set([...Object.keys(catalog?.defaultConfig.services || {}), ...(catalog?.enabledServices || []), ...Object.keys(config?.services || {})])].filter(isEvaluationService);
  const labelOf = (key: string) => catalog?.serviceLabels?.[key] || serviceLabel(key);
  const selectedServices = config ? serviceKeys.filter(key => enabledService(config, key)) : [];
  const unavailable = selectedServices.filter(key => !isAvailable(key)).map(labelOf);

  const canSave = !busy && !!catalog?.storageReady && catalog.canManage && !!name.trim() && valid;
  const canLaunch = !busy && !!catalog?.storageReady && catalog.canRun && (!!pending || (valid && unavailable.length === 0));

  return <Dialog
    open={open}
    onClose={onClose}
    title={pending ? "确认上次发起的批次" : launch ? "发起批次" : nightlyCreate ? "修改夜间默认配置" : editTarget ? "编辑批次配置" : "新建批次配置"}
    description={pending ? "重试会沿用原请求编号和题量，避免重复创建批次。" : launch ? "选择一个已保存的批次配置，确认题量和分配后发起；新建或修改请进入配置编辑。" : nightlyCreate ? "修改内置默认配置并保存为夜间方案，从后续新批次生效；不会自动发起批次。" : "配置各服务题量；保存后回到列表，不会自动发起批次。"}
    className={styles.dialog}
    contentClassName={styles.sheetContent}
    busy={busy}
    footerSticky
    footerStart={<span className={styles.footerNote}>{nightlyCreate ? "保存后设为夜间方案，后续夜间批次生效" : "手动批次不计入夜间日报"}</span>}
    footer={launch ? <>
      {catalog?.canManage && !pending && <Button variant="secondary" disabled={busy} onClick={() => startEdit(null)}>新建配置</Button>}
      {selectedScheme && catalog && !pending && schemePermissions(selectedScheme, catalog).edit && <Button variant="secondary" disabled={busy} onClick={() => startEdit(selectedScheme)}>编辑配置</Button>}
      <Button variant="primary" disabled={!canLaunch} loading={busy} onClick={run}>{pending ? "查询或重试原批次" : "发起批次"}</Button>
    </> : <>
      <Button variant="secondary" disabled={busy} onClick={fromLaunch ? backToLaunch : onClose}>{fromLaunch ? "返回发起" : "取消"}</Button>
      <Button variant="primary" disabled={!canSave} loading={busy} onClick={save}>保存配置</Button>
    </>}
  >
    <div className={styles.sheetBody}>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {!catalog ? (!error && <p className={styles.loading}>正在读取配置…</p>) : !catalog.storageReady ? <InlineAlert tone="danger">批次配置存储尚未迁移，请先完成部署准备。</InlineAlert> : config && (launch ? <>
      {pending ? <InlineAlert tone="warning">
        {pending.schemeId ? `${pending.schemeName || "原配置"} v${pending.schemeVersion}` : "默认配置"}的发起结果尚未确认。
      </InlineAlert> : <div className={styles.schemeList}>
        <button type="button" className={styles.schemeItem} disabled={busy} data-selected={!selected} onClick={() => selectScheme("")}>
          <span className={styles.radio} aria-hidden="true" />
          <span className={styles.schemeInfo}><strong>默认配置</strong><span>内置题池与分配</span></span>
          <span className={styles.schemeTotal}>{totalOf(catalog.defaultConfig)} 次</span>
        </button>
        {catalog.items.filter(item => item.createdBy === catalog.userId).map(item => <button type="button" key={item.id} className={styles.schemeItem} disabled={busy} data-selected={selected === item.id} onClick={() => selectScheme(item.id)}>
          <span className={styles.radio} aria-hidden="true" />
          <span className={styles.schemeInfo}><strong>{item.name}</strong><span>{item.isNightly ? "夜间配置" : "我的配置"}{item.updatedAt ? ` · ${updatedLabel(item.updatedAt)}` : ""}</span></span>
          <span className={styles.schemeTotal}>{totalOf(item.config)} 次</span>
        </button>)}
      </div>}
      <div className={styles.launchSummary}>
        <span>服务：{selectedServices.length} 个 · 运行 {total} 次</span>
        {config.concurrency && <span>并发：{selectedServices.map(key => `${labelOf(key)} ${effectiveConcurrency(config, caps, key)}`).join(" · ")}</span>}
      </div>
      <p className={styles.pairHint}>共同配比题 {commonCount} 道 · 1109 制备专项 {countOf(config.rsiManufacturingCount)} 道。两服务配比题量不同时，多余题目只由题量较多的服务执行。</p>
      {commonMaterialCount > 0 && <p className={styles.pairHint}>新材料与新材料 RSI 共用 {commonMaterialCount} 道结构题，两边分别执行。</p>}
      {countOf(config.rsiManufacturingCount) > 0 && <p className={styles.pairHint}>1109 服务汇总包含配比题和制备专项，请按题型查看运行记录。</p>}
      {unavailable.length > 0 && !pending && <InlineAlert tone="warning">{unavailable.join("、")}未启用。请调整所选配置的题量，或在测评服务页启用。</InlineAlert>}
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
              <td><input className={styles.numInput} aria-label={`${label} 题数`} aria-invalid={!validCount(config.services[key] ?? 0)} type="number" min={0} max={100} value={config.services[key] ?? 0} onChange={(event) => setCount(key, numberInput(event.target.value))} /></td>
              <td><input className={styles.numInput} aria-label={`${label} 并发上限`} aria-invalid={config.concurrency?.[key] === "" || config.concurrency?.[key] === 0} title={`该批次内 ${label} 同时执行的运行数上限（1–${cap}）`} type="number" min={1} max={cap} value={config.concurrency?.[key] ?? cap} onChange={(event) => setConcurrency(key, numberInput(event.target.value))} /></td>
              </tr>;
            })}
              <tr><th scope="row">配比+制备 RSI（制备专项）</th><td><input className={styles.numInput} aria-label="配比+制备 RSI 制备专项题数" aria-invalid={!validCount(config.rsiManufacturingCount ?? 0)} type="number" min={0} max={100} value={String(config.rsiManufacturingCount ?? 0)} onChange={(event) => setConfig(current => current && ({ ...current, rsiManufacturingCount: numberInput(event.target.value) }))} /></td><td>与 1109 共用</td></tr>
            </tbody>
          </table>
        </div>
        <p className={styles.pairHint}>1110 与 1109 共用 {commonCount} 道配比题并分别运行；题量不同时，多余题目只由题量较多的服务执行。1109 制备专项单独出题，默认 0 道。</p>
        {commonMaterialCount > 0 && <p className={styles.pairHint}>新材料与新材料 RSI 共用 {commonMaterialCount} 道结构题，两边分别执行。</p>}
        <p className={styles.pairHint}>并发为该批次内每个服务同时执行的运行数上限，保存后对后续新发起的批次生效。</p>
        {incompleteServices && <InlineAlert tone="danger">请填写所有服务的题量。</InlineAlert>}
        {invalidCounts && <InlineAlert tone="danger">各服务题数和制备专项题数须为 0 至 100 的整数。</InlineAlert>}
        {incompleteConcurrency && <InlineAlert tone="danger">请填写 1 至服务上限范围内的并发值。</InlineAlert>}
      </section>
      <p className={styles.editorSummary}>{summary}</p>
    </>)}
    {catalog?.storageReady && config && <>
      {selectedScheme && !enabledService(config, "alpha-combined-rsi") && <InlineAlert tone="warning">该配置未为配比+制备 RSI 设置题量；需要测评时请编辑配置。</InlineAlert>}
      {total > 400 && <InlineAlert tone="danger">总运行次数 {total} 超过每批 400 次上限，请减少题量。</InlineAlert>}
      {overServiceLimit && <InlineAlert tone="danger">1109 的配比题和制备专项合计不能超过 100 道。</InlineAlert>}
    </>}
    </div>

  </Dialog>;
}
