"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-gate";
import { EmptyState, InlineAlert, Select } from "@/components/ui";
import { describeError } from "@/lib/error-message";
import styles from "./service-profile.module.css";

type Service = { key: string; label: string; enabled?: boolean; defaultAddress?: string | null; address?: string | null; generationOnly?: boolean };
type TrendPoint = { date: string; count: number; avg: number | null; passRate: number | null };
type Dimension = { id: string; label: string; value: number; count: number };
type RecentRun = { runId: string; title: string; status: string; score: number | null; startedAt: string; batchId: string | null };
type Profile = {
  judge?: { key: string; label: string };
  service: { key: string; label: string; enabled: boolean; addressConfigured: boolean; scenarios: string[] };
  range: { days: number; from: string; to: string };
  totals: { runs: number; scored: number; avg: number | null; passRate: number | null; passed: number; failed: number; timeout: number; pending: number };
  previous: { runs: number; scored: number; avg: number | null; passRate: number | null };
  trend: TrendPoint[]; dimensions: { kind: 'dimensions' | 'criteria' | 'none'; items: Dimension[] };
  distribution: { label: string; count: number }[]; recent: RecentRun[];
};

const DAYS = [{ value: "7", label: "近 7 天" }, { value: "30", label: "近 30 天" }, { value: "90", label: "近 90 天" }];
const JUDGES = [{ value: "deepSeekScore", label: "DeepSeek" }, { value: "qwenScore", label: "千问" }];
const statusLabels: Record<string, string> = { queued: "排队中", running: "运行中", scoring: "评分中", done: "已完成", error: "失败", cancelled: "已取消", paused: "已暂停" };

async function json<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "请求失败");
  return data as T;
}

function delta(current: number | null, previous: number | null, suffix = "") {
  if (current === null || previous === null) return null;
  const value = Math.round((current - previous) * 10) / 10;
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

function TrendChart({ points, judgeLabel }: { points: TrendPoint[]; judgeLabel: string }) {
  const width = 720, height = 220, padX = 34, padY = 18;
  const scored = points.filter(point => point.avg !== null);
  const maxCount = Math.max(1, ...points.map(point => point.count));
  const x = (index: number) => padX + (index * (width - padX * 2)) / Math.max(1, points.length - 1);
  const y = (value: number) => padY + ((100 - value) / 100) * (height - padY * 2);
  const line = scored.map(point => `${x(points.indexOf(point))},${y(point.avg as number)}`).join(" ");
  const area = scored.length ? `${x(points.indexOf(scored[0]))},${height - padY} ${line} ${x(points.indexOf(scored[scored.length - 1]))},${height - padY}` : "";
  return <div className={styles.chart}>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${judgeLabel} 分数趋势`}>
      {[0, 25, 50, 75, 100].map(value => <g key={value}>
        <line x1={padX} x2={width - padX} y1={y(value)} y2={y(value)} className={styles.gridLine} />
        <text x={padX - 8} y={y(value) + 3} textAnchor="end" className={styles.axisText}>{value}</text>
      </g>)}
      {area && <polygon points={area} className={styles.area} />}
      {line && <polyline points={line} className={styles.line} />}
      {scored.map(point => <circle key={point.date} cx={x(points.indexOf(point))} cy={y(point.avg as number)} r={3} className={styles.dot}>
        <title>{`${point.date} · ${point.avg} 分 · ${point.count} 次`}</title>
      </circle>)}
      {points.map((point, index) => index % Math.ceil(points.length / 6) === 0 || index === points.length - 1
        ? <text key={`${point.date}-x`} x={x(index)} y={height - 3} textAnchor="middle" className={styles.axisText}>{point.date.slice(5)}</text> : null)}
      {scored.length === 0 && <text x={width / 2} y={height / 2} textAnchor="middle" className={styles.emptyText}>所选周期暂无有效评分</text>}
    </svg>
    <p className={styles.chartNote}>{judgeLabel} 单评委均分 · 单日最多 {maxCount} 次有效评分</p>
  </div>;
}

function BarList({ items, kind }: { items: Dimension[]; kind: 'dimensions' | 'criteria' }) {
  if (!items.length) return <p className={styles.emptyText}>暂无维度评分</p>;
  return <div className={styles.bars}>
    {items.map(item => <div key={item.id} className={styles.barRow}>
      <span className={styles.barLabel} title={item.label}>{item.label}</span>
      <span className={styles.barTrack}><span className={styles.barFill} style={{ width: `${Math.max(0, Math.min(100, item.value))}%` }} /></span>
      <span className={styles.barValue}>{item.value}{kind === 'criteria' ? '%' : ''}</span>
      <span className={styles.barCount}>n={item.count}</span>
    </div>)}
  </div>;
}

function Distribution({ bins }: { bins: { label: string; count: number }[] }) {
  const max = Math.max(1, ...bins.map(bin => bin.count));
  return <div className={styles.histogram}>
    {bins.map(bin => <div key={bin.label} className={styles.histColumn}>
      <span className={styles.histValue}>{bin.count || ""}</span>
      <span className={styles.histBar} style={{ height: `${Math.max(3, (bin.count / max) * 100)}%` }} data-empty={bin.count === 0 || undefined} title={`${bin.label} 分：${bin.count} 次`} />
      <span className={styles.histLabel}>{bin.label}</span>
    </div>)}
  </div>;
}

export function ServiceProfile() {
  const { user } = useAuth();
  const admin = user.canManageAccounts === true;
  const [services, setServices] = useState<Service[]>([]);
  const [service, setService] = useState("");
  const [days, setDays] = useState("30");
  const [judge, setJudge] = useState("deepSeekScore");
  const judgeLabel = JUDGES.find(item => item.value === judge)?.label || "评委";
  const [result, setResult] = useState<{ key: string; data?: Profile; error?: string }>();
  const [servicesError, setServicesError] = useState("");

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    json<{ items: Service[] }>("/api/evaluation/unified/service-settings", controller.signal)
      .then(data => {
        const items = (data.items || []).filter(item => !item.generationOnly);
        setServices(items);
        setService(current => current || items[0]?.key || "");
      })
      .catch(reason => { if (!controller.signal.aborted) setServicesError(describeError(reason, "读取服务列表失败")); });
    return () => controller.abort();
  }, [admin]);

  useEffect(() => {
    if (!admin || !service) return;
    const controller = new AbortController();
    const key = `${service}:${days}:${judge}`;
    json<Profile>(`/api/evaluation/unified/service-profile?service=${encodeURIComponent(service)}&days=${days}&judge=${encodeURIComponent(judge)}`, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(reason => { if (!controller.signal.aborted) setResult({ key, error: describeError(reason, "读取服务画像失败") }); });
    return () => controller.abort();
  }, [admin, service, days, judge]);

  const key = `${service}:${days}:${judge}`;
  const profile = result?.key === key ? result.data : undefined;
  const error = (result?.key === key ? result.error : undefined) || servicesError;
  const loading = !profile && !error;
  const comparable = Boolean(profile && profile.totals.scored >= 10 && profile.previous.scored >= 10);
  const serviceOptions = useMemo(() => services.map(item => ({ value: item.key, label: item.label })), [services]);
  if (!admin) return <section className={styles.page}><EmptyState state="forbidden" title="仅 admin 可查看服务画像" /></section>;

  return <section className={styles.page}>
    <header className={styles.head}>
      <div>
        <h1>服务画像</h1>
        <p>只统计单个服务自身的运行与评分：覆盖能力、整体质量和近期变化；不做服务间对比。</p>
      </div>
      <div className={styles.toolbar}>
        <Select label="服务" hideLabel value={service} options={serviceOptions} onChange={setService} />
        <Select label="周期" hideLabel value={days} options={DAYS} onChange={setDays} />
        <Select label="评委" hideLabel value={judge} options={JUDGES} onChange={setJudge} disabled={Boolean(profile && !profile.judge)} />
      </div>
    </header>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {loading && <p className={styles.muted} role="status">正在读取服务画像…</p>}
    {profile && <>
      {!profile.judge && <InlineAlert tone="warning">后端尚未升级到按评委统计，当前均分、趋势和维度仍是旧口径；重启后端后自动切换。</InlineAlert>}
      <section className={styles.kpis}>
        <div className={styles.kpi}><span>运行数</span><strong>{profile.totals.runs}</strong><small>{profile.totals.scored} 次有有效评分 · {profile.totals.pending} 次进行中</small></div>
        <div className={styles.kpi}><span>{judgeLabel} 均分</span><strong>{profile.totals.avg ?? "—"}</strong><small>{comparable && delta(profile.totals.avg, profile.previous.avg, " 分") ? `较上一周期 ${delta(profile.totals.avg, profile.previous.avg, " 分")}` : "样本不足，无法比较"}</small></div>
        <div className={styles.kpi}><span>双评委通过率</span><strong>{profile.totals.passRate === null ? "—" : `${profile.totals.passRate}%`}</strong><small>{comparable && delta(profile.totals.passRate, profile.previous.passRate, " 个百分点") ? `较上一周期 ${delta(profile.totals.passRate, profile.previous.passRate, " 个百分点")}` : "样本不足，无法比较"}</small></div>
        <div className={styles.kpi}><span>失败 / 超时</span><strong>{profile.totals.failed} / {profile.totals.timeout}</strong><small>失败不计入均分与通过率</small></div>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}><h2>分数趋势</h2><span className={styles.muted}>{profile.range.from} 至 {profile.range.to}</span></div>
        <TrendChart points={profile.trend} judgeLabel={judgeLabel} />
      </section>

      <div className={styles.twoColumns}>
        <section className={styles.panel}>
          <div className={styles.panelHead}><h2>{judgeLabel} · {profile.dimensions.kind === 'criteria' ? '评分准则均分' : '评分维度均分'}</h2><span className={styles.muted}>只统计已出分运行</span></div>
          <BarList items={profile.dimensions.items} kind={profile.dimensions.kind === 'criteria' ? 'criteria' : 'dimensions'} />
        </section>
        <section className={styles.panel}>
          <div className={styles.panelHead}><h2>{judgeLabel} · 分数分布</h2><span className={styles.muted}>{profile.totals.scored} 次有效评分</span></div>
          <Distribution bins={profile.distribution} />
        </section>
      </div>

      <section className={styles.panel}>
        <div className={styles.panelHead}><h2>覆盖能力</h2><span className={styles.muted}>{profile.service.enabled ? "服务已启用" : "服务已暂停"}{profile.service.addressConfigured ? " · 地址已配置" : " · 地址未配置"}</span></div>
        {profile.service.scenarios.length ? <div className={styles.chips}>{profile.service.scenarios.map(name => <span key={name}>{name}</span>)}</div> : <p className={styles.emptyText}>还没有配置出题场景。</p>}
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}><h2>最近运行</h2><Link className={styles.runLink} href={`/runs?service=${encodeURIComponent(profile.service.key)}`}>查看运行记录 →</Link></div>
        {profile.recent.length ? <div className={styles.recentList}>{profile.recent.map(run => <Link key={run.runId} href={`/runs/${encodeURIComponent(run.runId)}`} className={styles.recentRow}>
          <span className={styles.recentTitle} title={run.title}>{run.title || "未命名题目"}</span>
          <span className={styles.recentMeta}>{statusLabels[run.status] || run.status}</span>
          <span className={styles.recentScore} title={`${judgeLabel} 分数`}>{run.score ?? "—"}</span>
          <span className={styles.recentTime}>{new Date(run.startedAt).toLocaleString("zh-CN", { hour12: false })}</span>
        </Link>)}</div> : <p className={styles.emptyText}>所选周期暂无已结束运行。</p>}
      </section>
    </>}
  </section>;
}
