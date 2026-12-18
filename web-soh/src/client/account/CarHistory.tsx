/**
 * Battery history of one car in the account: a trend chart over the saved
 * scans and what changed between the first and the newest.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { summarizeHistory, type HistoryPoint, type HistorySummary } from '../../shared/history';
import { formatDateTime, formatNumber, type MessageKey } from '../../shared/i18n';
import type { Locale } from '../../shared/report';
import { carHistory } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Card, Icon, StatusText } from '../components/ui';

type Metric = 'soh' | 'usable' | 'cells';

const METRICS: Array<{ id: Metric; key: MessageKey; unit: string; digits: number; read(p: HistoryPoint): number | null }> = [
  { id: 'soh', key: 'history.metric.soh', unit: '%', digits: 1, read: (p) => p.sohPct },
  { id: 'usable', key: 'history.metric.usable', unit: 'kWh', digits: 1, read: (p) => p.usableKwh },
  { id: 'cells', key: 'history.metric.cells', unit: 'mV', digits: 0, read: (p) => p.cellDeltaMv },
];

/** A typical battery warranty promises this much SOH. */
const WARRANTY_SOH = 70;

const MINUS = '−';
const signed = (locale: Locale, n: number, digits: number) =>
  `${n > 0 ? '+' : n < 0 ? MINUS : ''}${formatNumber(locale, Math.abs(n), digits)}`;

const shortDate = (locale: Locale, ms: number, withDay: boolean) =>
  new Intl.DateTimeFormat(locale, withDay ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' }).format(new Date(ms));

/** Round tick values covering [min, max]. */
function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

export function CarHistory({ reportId, carName, onClose }: { reportId: string; carName: string; onClose(): void }) {
  const { t, locale } = usePreferences();
  const [points, setPoints] = useState<HistoryPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<Metric>('soh');
  const [table, setTable] = useState(false);

  useEffect(() => {
    let current = true;
    setPoints(null);
    setFailed(false);
    carHistory(reportId)
      .then((result) => current && setPoints(result.points))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [reportId]);

  const summary = useMemo(() => (points ? summarizeHistory(points) : null), [points]);
  const available = useMemo(() => METRICS.filter((m) => (points ?? []).filter((p) => m.read(p) !== null).length >= 2), [points]);
  const active = available.find((m) => m.id === metric) ?? available[0];

  return (
    <Card
      title={t('history.title', { car: carName })}
      subtitle={summary ? t('history.scans', { n: summary.scans, from: shortDate(locale, summary.first.scannedAt, false), to: shortDate(locale, summary.last.scannedAt, false) }) : undefined}
      icon="chart"
      actions={
        <button type="button" className="btn-base btn-secondary !min-h-[34px] !w-[34px] !p-0" aria-label={t('history.close')} title={t('history.close')} onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      }
    >
      {failed && (
        <Banner kind="bad" icon="alert">
          {t('history.failed')}
        </Banner>
      )}
      {!failed && !points && <p className="text-sm text-[var(--text-3)]">{t('history.loading')}</p>}
      {points && !summary && <p className="text-sm text-[var(--text-2)]">{t('history.needTwo')}</p>}
      {points && summary && (
        <div className="space-y-6">
          <SummaryBlock summary={summary} />

          {active && (
            <div className="space-y-3">
              {available.length > 1 && (
                <div className="flex items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1 w-fit max-w-full overflow-x-auto" role="tablist">
                  {available.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={active.id === m.id}
                      onClick={() => setMetric(m.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                        active.id === m.id ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-2)] hover:text-[var(--text)]'
                      }`}
                    >
                      {t(m.key)}
                    </button>
                  ))}
                </div>
              )}
              <TrendChart points={points} metric={active} />
            </div>
          )}

          <div>
            <button type="button" className="text-sm font-medium text-[var(--accent)] hover:underline underline-offset-4" onClick={() => setTable(!table)} aria-expanded={table}>
              {table ? t('history.hideTable') : t('history.showTable')}
            </button>
            {table && <HistoryTable points={points} />}
          </div>
        </div>
      )}
    </Card>
  );
}

function SummaryBlock({ summary }: { summary: HistorySummary }) {
  const { t, locale } = usePreferences();
  const { first, last } = summary;
  const tone =
    summary.trend === 'declining' ? ((summary.sohPerYear ?? 0) <= -4 ? 'bad' : 'watch') : summary.trend === 'unknown' ? 'unknown' : 'good';
  const months = summary.days / 30.44;

  const tiles: Array<{ label: string; value: string; detail?: string }> = [
    {
      label: t('history.span'),
      value: months >= 2 ? t('history.months', { n: formatNumber(locale, months, 0) }) : t('history.days', { n: summary.days }),
    },
  ];
  if (summary.km !== null) tiles.push({ label: t('history.distance'), value: `${formatNumber(locale, summary.km, 0)} km` });
  if (summary.sohPerYear !== null) tiles.push({ label: t('history.perYear'), value: t('history.pts', { n: signed(locale, summary.sohPerYear, 1) }) });
  if (summary.sohPer10kKm !== null) tiles.push({ label: t('history.per10k'), value: t('history.pts', { n: signed(locale, summary.sohPer10kKm, 1) }) });
  if (summary.usableChangeKwh !== null && first.usableKwh !== null && last.usableKwh !== null) {
    tiles.push({
      label: t('history.usable'),
      value: `${signed(locale, summary.usableChangeKwh, 1)} kWh`,
      detail: `${formatNumber(locale, first.usableKwh, 1)} → ${formatNumber(locale, last.usableKwh, 1)} kWh`,
    });
  }
  if (summary.cellDeltaChangeMv !== null && first.cellDeltaMv !== null && last.cellDeltaMv !== null) {
    tiles.push({
      label: t('history.cellSpread'),
      value: `${signed(locale, summary.cellDeltaChangeMv, 0)} mV`,
      detail: `${formatNumber(locale, first.cellDeltaMv, 0)} → ${formatNumber(locale, last.cellDeltaMv, 0)} mV`,
    });
  }
  if (summary.chargedKwh !== null) {
    tiles.push({
      label: t('history.charged'),
      value: `${formatNumber(locale, summary.chargedKwh, 0)} kWh`,
      detail: summary.cycles !== null ? t('history.cycles', { n: formatNumber(locale, summary.cycles, 1) }) : undefined,
    });
  }

  return (
    <div className="space-y-4">
      <div className="surface-inset p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-[var(--text-3)]">{t('history.firstToNewest')}</div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-2xl sm:text-3xl font-extrabold mono text-[var(--text)]">
              {first.sohPct === null ? '—' : `${formatNumber(locale, first.sohPct, 1)}%`}
              <span className="text-[var(--text-3)] font-semibold"> → </span>
              {last.sohPct === null ? '—' : `${formatNumber(locale, last.sohPct, 1)}%`}
            </span>
            {summary.sohChange !== null && (
              <span className="text-base font-bold mono text-[var(--text-2)]">{t('history.pts', { n: signed(locale, summary.sohChange, 1) })}</span>
            )}
          </div>
          <div className="text-xs text-[var(--text-3)]">
            {formatDateTime(locale, new Date(first.scannedAt).toISOString())} → {formatDateTime(locale, new Date(last.scannedAt).toISOString())}
          </div>
        </div>
        <StatusText tone={tone}>{t(`history.trend.${summary.trend}` as MessageKey)}</StatusText>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {tiles.map((tile) => (
          <div key={tile.label} className="surface-inset px-3.5 py-3">
            <div className="text-xs text-[var(--text-3)]">{tile.label}</div>
            <div className="mt-1 text-lg font-bold mono text-[var(--text)]">{tile.value}</div>
            {tile.detail && <div className="text-xs text-[var(--text-3)] mono mt-0.5">{tile.detail}</div>}
          </div>
        ))}
      </div>

      <div className="space-y-1.5 text-xs text-[var(--text-2)]">
        {summary.trend === 'stable' && <p>{t('history.stableNote')}</p>}
        {summary.trend === 'improved' && <p>{t('history.improvedNote')}</p>}
        {summary.mixedSources && <p>{t('history.mixedSources')}</p>}
        {summary.days < 60 && summary.sohChange !== null && <p>{t('history.shortSpan')}</p>}
      </div>
    </div>
  );
}

function TrendChart({ points, metric }: { points: HistoryPoint[]; metric: (typeof METRICS)[number] }) {
  const { t, locale } = usePreferences();
  const [hover, setHover] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState(640);
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setChartWidth(Math.max(260, w));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setChartWidth(Math.max(260, Math.round(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = chartWidth;
  const isCompact = W < 480;
  const H = isCompact ? 240 : 280;
  const pad = useMemo(
    () => ({
      left: isCompact ? 46 : 54,
      right: isCompact ? 16 : 24,
      top: 34,
      bottom: 34,
    }),
    [isCompact],
  );

  const data = useMemo(
    () => points.map((p) => ({ point: p, value: metric.read(p) })).filter((d): d is { point: HistoryPoint; value: number } => d.value !== null),
    [points, metric],
  );

  const geometry = useMemo(() => {
    const times = data.map((d) => d.point.scannedAt);
    const t0 = Math.min(...times);
    const t1 = Math.max(...times);
    // Several scans on one day: space them evenly instead of piling them up.
    const byIndex = t1 - t0 < 3_600_000;
    const values = data.map((d) => d.value);
    const bandLow = metric.id === 'soh' ? data.map((d) => d.point.confidenceLowPct ?? d.value) : values;
    const bandHigh = metric.id === 'soh' ? data.map((d) => d.point.confidenceHighPct ?? d.value) : values;
    let lo = Math.min(...values, ...bandLow);
    let hi = Math.max(...values, ...bandHigh);
    const showWarranty = metric.id === 'soh' && lo < WARRANTY_SOH + 8;
    if (metric.id === 'soh') {
      hi = Math.max(hi, Math.min(100, hi + 2));
      lo = showWarranty ? Math.min(lo, WARRANTY_SOH - 2) : lo - 2;
    } else if (metric.id === 'cells') {
      lo = 0;
      hi = hi * 1.15 + 5;
    } else {
      const vPad = Math.max(1, (hi - lo) * 0.3);
      lo -= vPad;
      hi += vPad;
    }
    const ticks = niceTicks(lo, hi, isCompact ? 3 : 4);
    const yMin = ticks[0]!;
    const yMax = ticks[ticks.length - 1]!;
    const plotW = Math.max(120, W - pad.left - pad.right);
    const plotH = H - pad.top - pad.bottom;
    const x = (d: { point: HistoryPoint }, i: number) =>
      pad.left + (data.length === 1 ? plotW / 2 : byIndex ? (i / (data.length - 1)) * plotW : ((d.point.scannedAt - t0) / (t1 - t0)) * plotW);
    const y = (v: number) => pad.top + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
    const xs = data.map((d, i) => x(d, i));
    const withDay = t1 - t0 < 200 * 86_400_000;
    const maxLabels = isCompact ? 3 : 5;
    const minGap = isCompact ? 76 : 72;
    const labelEvery = Math.max(1, Math.ceil(data.length / maxLabels));
    const xLabels = data
      .map((d, i) => ({ i, x: xs[i]!, text: shortDate(locale, d.point.scannedAt, withDay) }))
      .filter((_label, i, all) => i % labelEvery === 0 || i === all.length - 1)
      .filter((l, i, all) => i === all.length - 1 || all[all.length - 1]!.x - l.x > minGap);
    return { xs, y, ticks, plotW, plotH, showWarranty, xLabels };
  }, [data, metric.id, locale, W, H, pad, isCompact]);

  const format = (v: number) => `${formatNumber(locale, v, metric.digits)} ${metric.unit}`.replace(' %', '%');

  const nearest = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * W;
    let best = 0;
    geometry.xs.forEach((x, i) => {
      if (Math.abs(x - px) < Math.abs(geometry.xs[best]! - px)) best = i;
    });
    return best;
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    setHover((h) => Math.max(0, Math.min(data.length - 1, (h ?? (step > 0 ? -1 : data.length)) + step)));
  };

  const path = data.map((d, i) => `${i ? 'L' : 'M'}${geometry.xs[i]!.toFixed(1)} ${geometry.y(d.value).toFixed(1)}`).join(' ');
  const active = hover === null ? null : data[hover];
  const last = data[data.length - 1]!;
  const lastX = geometry.xs[data.length - 1]!;
  const activeX = hover !== null ? geometry.xs[hover]! : 0;
  const tooltipPlaceRight = activeX <= W * 0.55;
  const hasObd = data.some((d) => (d.point.sourceKind ?? 'obd') === 'obd');
  const hasManual = data.some((d) => d.point.sourceKind === 'manual');

  return (
    <div ref={boxRef} className="relative w-full space-y-2">
      {hasManual && (
        <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-2)]">
          {hasObd && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
              <span>{t('account.source.obd')}</span>
            </span>
          )}
          {hasManual && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--accent)] bg-[var(--surface)]" aria-hidden="true" />
              <span>{t('account.source.manual')}</span>
            </span>
          )}
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-md"
        role="img"
        aria-label={t('history.chartLabel', { metric: t(metric.key) })}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
        onPointerMove={(e: PointerEvent) => setHover(nearest(e.clientX))}
        onPointerDown={(e: PointerEvent) => setHover(nearest(e.clientX))}
        onPointerLeave={() => setHover(null)}
      >
        {geometry.ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={W - pad.right} y1={geometry.y(tick)} y2={geometry.y(tick)} stroke="var(--border)" strokeWidth={1} />
            <text x={pad.left - 8} y={geometry.y(tick) + 4} textAnchor="end" fontSize={12} fill="var(--text-3)">
              {formatNumber(locale, tick, Number.isInteger(tick) ? 0 : 1)}
            </text>
          </g>
        ))}
        <text x={pad.left - 8} y={14} textAnchor="end" fontSize={12} fontWeight={600} fill="var(--text-3)">
          {metric.unit}
        </text>

        {geometry.showWarranty && (
          <g>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={geometry.y(WARRANTY_SOH)}
              y2={geometry.y(WARRANTY_SOH)}
              stroke="var(--text-2)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
            <text x={W - pad.right} y={geometry.y(WARRANTY_SOH) - 6} textAnchor="end" fontSize={11.5} fill="var(--text-2)">
              {t('history.warrantyLine')}
            </text>
          </g>
        )}

        {geometry.xLabels.map((label) => (
          <text
            key={label.i}
            x={label.x}
            y={H - 8}
            textAnchor={label.x > W - pad.right - 36 ? 'end' : label.x < pad.left + 36 ? 'start' : 'middle'}
            fontSize={12}
            fill="var(--text-3)"
          >
            {label.text}
          </text>
        ))}

        {active && hover !== null && (
          <line x1={activeX} x2={activeX} y1={pad.top} y2={pad.top + geometry.plotH} stroke="var(--text-3)" strokeWidth={1} />
        )}

        <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

        {metric.id === 'soh' &&
          data.map((d, i) => {
            if (d.point.sourceKind !== 'manual' || d.point.confidenceLowPct == null || d.point.confidenceHighPct == null) return null;
            const cx = geometry.xs[i]!;
            const yLow = geometry.y(d.point.confidenceLowPct);
            const yHigh = geometry.y(d.point.confidenceHighPct);
            return (
              <g key={`${d.point.id}-band`} opacity={0.45}>
                <line x1={cx} x2={cx} y1={yHigh} y2={yLow} stroke="var(--accent)" strokeWidth={2} />
                <line x1={cx - 4} x2={cx + 4} y1={yHigh} y2={yHigh} stroke="var(--accent)" strokeWidth={1.5} />
                <line x1={cx - 4} x2={cx + 4} y1={yLow} y2={yLow} stroke="var(--accent)" strokeWidth={1.5} />
              </g>
            );
          })}

        {data.map((d, i) => {
          const isManual = d.point.sourceKind === 'manual';
          return (
            <g key={d.point.id}>
              <circle
                cx={geometry.xs[i]}
                cy={geometry.y(d.value)}
                r={16}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => setHover(i)}
              />
              <circle
                cx={geometry.xs[i]}
                cy={geometry.y(d.value)}
                r={hover === i ? 6.5 : 4.5}
                fill={isManual ? 'var(--surface)' : 'var(--accent)'}
                stroke={isManual ? 'var(--accent)' : 'var(--surface)'}
                strokeWidth={isManual ? 2.5 : 2}
                className="pointer-events-none"
              />
            </g>
          );
        })}
        {/* The newest value, labelled at the end of the line. */}
        <text
          x={lastX}
          y={geometry.y(last.value) - 12}
          textAnchor={lastX > W - pad.right - 64 ? 'end' : lastX < pad.left + 50 ? 'start' : 'middle'}
          fontSize={13}
          fontWeight={700}
          fill="var(--text)"
        >
          {format(last.value)}
        </text>
      </svg>

      {active && hover !== null && (
        <div
          className="pointer-events-none absolute top-7 z-10 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-lg text-xs min-w-[165px] max-w-[240px]"
          style={
            tooltipPlaceRight
              ? { left: `${Math.min(Math.max(8, activeX + 10), Math.max(8, W - 185))}px` }
              : { right: `${Math.min(Math.max(8, W - activeX + 10), Math.max(8, W - 185))}px` }
          }
          role="status"
        >
          <div className="text-[var(--text-3)]">{formatDateTime(locale, new Date(active.point.scannedAt).toISOString())}</div>
          <div className="text-[11px] font-semibold text-[var(--accent)] mt-0.5">
            {active.point.sourceKind === 'manual' ? t('account.source.manual') : t('account.source.obd')}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                active.point.sourceKind === 'manual' ? 'border-2 border-[var(--accent)] bg-[var(--surface)]' : 'bg-[var(--accent)]'
              }`}
              aria-hidden="true"
            />
            <strong className="mono text-sm text-[var(--text)]">{format(active.value)}</strong>
            {active.point.sourceKind === 'manual' && metric.id === 'soh' && active.point.marginPct != null && (
              <span className="mono text-[11px] text-[var(--text-3)]">±{formatNumber(locale, active.point.marginPct, 1)}%</span>
            )}
          </div>
          {active.point.sourceKind === 'manual' && active.point.sessionCount != null && (
            <div className="text-[var(--text-2)] mt-0.5">{t('account.manualSessionsCount', { n: active.point.sessionCount })}</div>
          )}
          {active.point.odometerKm !== null && (
            <div className="text-[var(--text-2)] mt-0.5 mono">{formatNumber(locale, active.point.odometerKm, 0)} km</div>
          )}
        </div>
      )}
    </div>
  );
}

function HistoryTable({ points }: { points: HistoryPoint[] }) {
  const { t, locale } = usePreferences();
  const cell = (v: number | null, digits: number, unit: string) => (v === null ? '—' : `${formatNumber(locale, v, digits)}${unit}`);
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-[var(--text-3)] border-b border-[var(--border)]">
            <th className="py-2 pr-4 font-medium">{t('history.col.date')}</th>
            <th className="py-2 pr-4 font-medium">{t('history.sourceLabel')}</th>
            <th className="py-2 pr-4 font-medium text-right">{t('history.metric.soh')}</th>
            <th className="py-2 pr-4 font-medium text-right">{t('history.metric.usable')}</th>
            <th className="py-2 pr-4 font-medium text-right">{t('field.odometer')}</th>
            <th className="py-2 pr-4 font-medium text-right">{t('history.metric.cells')}</th>
            <th className="py-2 font-medium text-right">{t('history.col.verdict')}</th>
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((p) => {
            const isManual = p.sourceKind === 'manual';
            return (
              <tr key={p.id} className="border-b border-[var(--border)] last:border-0">
                <td className="py-2 pr-4 text-[var(--text-2)] whitespace-nowrap">{formatDateTime(locale, new Date(p.scannedAt).toISOString())}</td>
                <td className="py-2 pr-4 text-xs font-medium text-[var(--text-2)] whitespace-nowrap">
                  {t(isManual ? 'account.source.manual' : 'account.source.obd')}
                  {isManual && p.sessionCount ? ` (${p.sessionCount})` : ''}
                </td>
                <td className="py-2 pr-4 text-right mono font-semibold text-[var(--text)] whitespace-nowrap">
                  {cell(p.sohPct, 1, '%')}
                  {isManual && p.marginPct != null && (
                    <span className="text-xs font-normal text-[var(--text-3)]"> ±{formatNumber(locale, p.marginPct, 1)}%</span>
                  )}
                </td>
                <td className="py-2 pr-4 text-right mono text-[var(--text)]">{cell(p.usableKwh, 1, ' kWh')}</td>
                <td className="py-2 pr-4 text-right mono text-[var(--text)]">{cell(p.odometerKm, 0, ' km')}</td>
                <td className="py-2 pr-4 text-right mono text-[var(--text)]">{cell(p.cellDeltaMv, 0, ' mV')}</td>
                <td className="py-2 text-right text-[var(--text-2)] whitespace-nowrap">{t(`verdict.${p.verdict}` as MessageKey)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
