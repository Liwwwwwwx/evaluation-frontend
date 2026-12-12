"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, Dialog, EmptyState, InlineAlert, Pagination } from "@/components/ui";
import { changeScheme, fetchSchemeCatalog } from "@/lib/batch-api";
import {
  capsOf, effectiveConcurrency, schemePermissions, schemeServices, totalOf,
  type Scheme, type SchemeAction, type SchemeList,
} from "@/lib/batch-scheme";
import { describeError } from "@/lib/error-message";
import { previewSchemeCatalog } from "@/lib/batch-preview";
import { formatDateTime } from "@/components/batch-ui";
import { serviceLabel } from "@/lib/batch-types";
import styles from "./batches.module.css";

const PAGE_SIZE = 8;
type Change = { action: "remove" | "setNightly"; item: Scheme };
type SchemeActions = {
  onOpen: (action: SchemeAction, id?: string) => void;
  onHistory: (id: string, name: string) => void;
};

type SchemeCardProps = SchemeActions & {
  item: Scheme;
  catalog: SchemeList;
  onDetail: (item: Scheme) => void;
  onChange: (change: Change) => void;
};

function SchemeCard({ item, catalog, onDetail, onChange, onOpen, onHistory }: SchemeCardProps) {
  const builtin = item.id === "builtin-nightly";
  const permissions = schemePermissions(item, catalog);
  const owner = builtin ? "系统内置" : permissions.own ? "个人" : item.createdBy ? "其他成员" : "未知";
  const count = schemeServices(item.config).length;
  return <li className={item.isNightly ? `${styles.schemeCard} ${styles.schemeCardNightly}` : styles.schemeCard}
    aria-label={item.isNightly ? "夜间执行方案" : undefined}>
    <div className={styles.schemeCardHead}>
      <div className={styles.schemeTitle}>
        <strong>{item.name}</strong>
        {item.isNightly && <span className={styles.schemeNightly}>夜间执行</span>}
      </div>
      <span className={styles.schemeOwner}>{owner}</span>
    </div>
    <span className={styles.schemeMeta}>{builtin ? `内置默认 · ${count} 个服务 · 未指定方案时使用` : `v${item.version} · ${count} 个服务 · 更新 ${formatDateTime(item.updatedAt)}`}</span>
    <div className={styles.schemeStats}>
      <span className={styles.schemeStat}><b>{count}</b><span>服务</span></span>
      <span className={styles.schemeStat}><b>{totalOf(item.config)}</b><span>计划次数</span></span>
    </div>
    <div className={styles.schemeActions}>
      <Button size="sm" variant="secondary" onClick={() => onDetail(item)}>配置明细</Button>
      {builtin && catalog.canSetNightly && <Button size="sm" variant="secondary" onClick={() => onOpen("editDefault")}>编辑</Button>}
      {!builtin && <>
        <span className={styles.schemeActionSpacer} />
        <Button size="sm" variant="secondary" onClick={() => onHistory(item.id, item.name)}>执行记录</Button>
        {permissions.launch && <Button size="sm" variant="secondary" onClick={() => onOpen("launch", item.id)}>发起测评</Button>}
        {(permissions.edit || permissions.setNightly) && <details data-popover="" className={styles.schemeMore}>
          <summary>更多</summary>
          <div className={styles.schemeMoreMenu} onClick={event => event.currentTarget.closest("details")?.removeAttribute("open")}>
            {permissions.edit && <button type="button" onClick={() => onOpen("edit", item.id)}>编辑</button>}
            {permissions.setNightly && <button type="button" onClick={() => onChange({ action: "setNightly", item })}>设为夜间</button>}
            {permissions.edit && <button type="button" disabled={!permissions.remove} title={item.isNightly ? "请先由管理员切换夜间配置" : undefined}
              onClick={() => onChange({ action: "remove", item })}>删除</button>}
          </div>
        </details>}
      </>}
    </div>
  </li>;
}

export function BatchSchemesList({ refresh, onOpen, onHistory, preview = false }: SchemeActions & { refresh: number; preview?: boolean }) {
  const [catalog, setCatalog] = useState<SchemeList | null>(preview ? previewSchemeCatalog : null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<Change | null>(null);
  const [detail, setDetail] = useState<Scheme | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    fetchSchemeCatalog(controller.signal).then(value => {
      if (!controller.signal.aborted) { setCatalog(value); setError(""); }
    }).catch(err => {
      if (!controller.signal.aborted) setError(describeError(err, "读取配置失败"));
    });
    return () => controller.abort();
  }, [preview, refresh, retry]);
  async function confirm() {
    if (!pending) return;
    setBusy(true); setError("");
    try {
      await changeScheme(pending.action, pending.item);
      setPending(null); setRetry(value => value + 1);
    } catch (err) { setError(describeError(err, "操作失败")); setPending(null); }
    finally { setBusy(false); }
  }
  const gridItems = catalog ? catalog.items.filter(item => !item.isNightly) : [];
  const schemePages = Math.max(1, Math.ceil(gridItems.length / PAGE_SIZE));
  const schemePage = Math.min(page, schemePages);
  const schemeItems = gridItems.slice((schemePage - 1) * PAGE_SIZE, schemePage * PAGE_SIZE);
  const nightlyState = catalog?.nightlyEnabled === null ? "状态待确认" : catalog?.nightlyEnabled ? "已开启" : "未开启";
  const nightlyConfig = catalog?.storageReady ? catalog?.nightly ? `${catalog.nightly.name} v${catalog.nightly.version}` : "内置默认配置" : "待确认";
  // 夜间实际使用的方案可能未显式指定：此时展示内置默认配置，避免管理员看不到夜间在跑什么。
  const nightlyItem: Scheme | undefined = catalog?.nightly
    ? catalog.items.find(item => item.isNightly && (!catalog.nightly?.id || item.id === catalog.nightly.id))
    : catalog?.defaultConfig && { id: "builtin-nightly", name: "内置默认配置", version: 0, createdBy: null, isNightly: true, updatedAt: "", config: catalog.defaultConfig };
  const visible = nightlyItem ? [nightlyItem, ...schemeItems] : schemeItems;
  const caps = capsOf(catalog);

  return <div className={styles.schemeManagement}>
    {error && <InlineAlert tone="danger" action={<RetryReadButton size="sm" onClick={() => setRetry(value => value + 1)}>重试</RetryReadButton>}>{error}</InlineAlert>}
    {!catalog && !error && <EmptyState state="loading" title="正在读取批次配置…" />}
    {catalog && <>
      <div className={styles.schemeStatusBar}>
        <span className={styles.schemeStatusValue} title={`北京时间 02:00–02:10 · 归属前一晚 · 当前配置：${nightlyConfig}`}>
          <span className={styles.schemeStatusDot} data-on={catalog.nightlyEnabled === true ? "true" : catalog.nightlyEnabled === false ? "false" : "unknown"} />
          夜间调度{nightlyState}{catalog.storageReady ? ` · ${nightlyConfig}` : ""}
        </span>
        {catalog.storageReady && catalog.canManage && <Button className={styles.schemeCreate} variant="primary" onClick={() => onOpen("create")}>新建批次配置</Button>}
      </div>
      {!catalog.storageReady ? <InlineAlert tone="warning">批次配置管理尚未完成数据库迁移。</InlineAlert> : <>
        <div className={styles.schemeListArea}>
        {!gridItems.length && <EmptyState state="empty" title="暂无批次配置" description="创建配置后可以重复发起测评。" />}
        <ul className={styles.schemeGrid}>
          {!nightlyItem && catalog.nightly && <li className={`${styles.schemeCard} ${styles.schemeCardNightly}`} aria-label="夜间执行方案">
            <div className={styles.schemeCardHead}>
              <div className={styles.schemeTitle}>
                <strong>{catalog.nightly.name}</strong><span className={styles.schemeNightly}>夜间执行</span>
              </div>
            </div>
            <span className={styles.schemeMeta}>v{catalog.nightly.version} · 由管理员维护，当前账号无权查看该方案明细。</span>
          </li>}
          {visible.map(item => <SchemeCard key={item.id} item={item} catalog={catalog}
            onOpen={onOpen} onHistory={onHistory} onDetail={setDetail} onChange={setPending} />)}
        </ul>
        </div>
        <Pagination page={schemePage} pages={schemePages} total={gridItems.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
      </>}
    </>}
    <ConfirmDialog open={!!pending} onClose={() => setPending(null)} onConfirm={() => void confirm()} busy={busy} danger={pending?.action === "remove"} title={pending?.action === "remove" ? "删除批次配置" : "切换夜间配置"} description={pending?.action === "remove" ? `删除「${pending.item.name}」后不能再用于发起，已有执行记录会保留。` : `将「${pending?.item.name || ""}」设为夜间配置，从后续新批次生效。`} confirmLabel={pending?.action === "remove" ? "删除配置" : "确认切换"} />
    <Dialog
      open={!!detail}
      onClose={() => setDetail(null)}
      title={detail?.name || "配置明细"}
      description={detail ? `${detail.version ? `v${detail.version}` : "内置默认"} · ${detail.version === 0 ? "系统内置" : detail.createdBy === catalog?.userId ? "个人配置" : detail.createdBy ? "其他成员配置" : "创建人未知"}${detail.updatedAt ? ` · 更新 ${formatDateTime(detail.updatedAt)}` : ""}` : undefined}
      className={styles.detailDialog}
      contentClassName={styles.detailSheet}
      footerSticky
      footer={<Button variant="secondary" onClick={() => setDetail(null)}>关闭</Button>}
    >
      {detail && <div className={styles.detailBody}>
        {detail.isNightly && <span className={styles.schemeNightly}>夜间配置</span>}
        <section className={styles.detailSection}>
          <h3>服务题量</h3>
          <table className={styles.detailTable}>
            <caption className="sr-only">各服务题量与并发上限</caption>
            <thead><tr><th>服务</th><th>题数</th><th>并发</th></tr></thead>
            <tbody>{schemeServices(detail.config).map(key => <tr key={key}>
              <th scope="row">{catalog?.serviceLabels?.[key] || serviceLabel(key)}{key === "alpha-combined-rsi" ? "（配比题）" : ""}</th>
              <td>{detail.config.services[key] ?? 0}</td>
              <td>{effectiveConcurrency(detail.config, caps, key)}</td>
            </tr>)}
              {(detail.config.rsiManufacturingCount || 0) > 0 && <tr><th scope="row">配比+制备 RSI（制备专项）</th><td>{detail.config.rsiManufacturingCount}</td><td>与 1109 共用</td></tr>}
            </tbody>
          </table>
          {!detail.config.concurrency && <p className={styles.detailHint}>并发未单独设置，按服务默认上限执行。</p>}
        </section>
        <section className={styles.detailSection}>
          <h3>运行</h3>
          <div className={styles.detailRows}>
            <div className={styles.detailRow}><span>预计运行</span><b>{totalOf(detail.config)} 次</b></div>
          </div>
        </section>
      </div>}
    </Dialog>
  </div>;
}
