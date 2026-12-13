import { useState } from 'react';
import { formatNumber } from '../../shared/i18n';
import { usePreferences } from '../app/preferences';

/** Interactive bar chart of every cell voltage with hover/tap crosshair inspection. */
export function CellChart({ cells }: { cells: number[] }) {
  const { locale, t } = usePreferences();
  const [hovered, setHovered] = useState<number | null>(null);

  const real = cells.filter((v) => v >= 1.5);
  if (real.length < 2) return null;

  const min = Math.min(...real);
  const max = Math.max(...real);
  const avg = real.reduce((a, b) => a + b, 0) / real.length;
  // All cells equal: nothing to single out as lowest or highest.
  const uniform = max - min < 0.0005;
  const pad = Math.max(0.01, (max - min) * 0.25);
  const lo = min - pad;
  const hi = max + pad;

  const width = 1000;
  const height = 240;
  const left = 58;
  const right = 10;
  const top = 12;
  const bottom = 26;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const barW = plotW / cells.length;
  const y = (v: number) => top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const every = cells.length > 140 ? 24 : cells.length > 80 ? 12 : cells.length > 40 ? 8 : 4;

  const activeIndex = hovered !== null && cells[hovered] !== undefined && cells[hovered]! >= 1.5 ? hovered : null;
  const activeVoltage = activeIndex !== null ? cells[activeIndex]! : null;
  const activeDeltaMv = activeVoltage !== null ? (activeVoltage - avg) * 1000 : null;

  return (
    <div className="space-y-3">
      {/* Live inspection strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs">
        {activeIndex !== null && activeVoltage !== null && activeDeltaMv !== null ? (
          <div className="flex flex-wrap items-center gap-4 mono">
            <span className="font-semibold text-[var(--text)]">
              {t('field.cellNo', { no: activeIndex + 1 })}
            </span>
            <span className="text-[var(--accent)] font-bold">{formatNumber(locale, activeVoltage, 3)} V</span>
            <span className={activeDeltaMv >= 0 ? 'text-[var(--good)]' : 'text-[var(--bad)]'}>
              {activeDeltaMv >= 0 ? '+' : ''}
              {formatNumber(locale, activeDeltaMv, 1)} mV
            </span>
          </div>
        ) : (
          <span className="text-[var(--text-2)]">{t('results.cellClickHint')}</span>
        )}

        <div className="flex flex-wrap items-center gap-4 text-[var(--text-2)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[var(--good)]" />
            {t('field.cellVoltageMaxV')}: <strong className="mono text-[var(--text)]">{formatNumber(locale, max, 3)} V</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[var(--bad)]" />
            {t('field.cellVoltageMinV')}: <strong className="mono text-[var(--text)]">{formatNumber(locale, min, 3)} V</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-[var(--text-2)]" />
            {t('field.cellAvgV')}: <strong className="mono text-[var(--text)]">{formatNumber(locale, avg, 3)} V</strong>
          </span>
        </div>
      </div>

      {/* Scrollable wrapper on very narrow mobile screens when many cells exist */}
      <div className="w-full overflow-x-auto pb-1">
        <svg
          className="block w-full min-w-[560px] h-[220px] select-none cursor-crosshair"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t('results.cells')}
          onMouseLeave={() => setHovered(null)}
        >
          {[lo, (lo + hi) / 2, hi].map((v) => (
            <g key={v}>
              <line stroke="var(--border)" strokeWidth={1} x1={left} x2={width - right} y1={y(v)} y2={y(v)} />
              <text
                x={left - 8}
                y={y(v) + 4}
                textAnchor="end"
                className="mono"
                style={{ fill: 'var(--text-3)', fontSize: 12 }}
              >
                {formatNumber(locale, v, 3)}
              </text>
            </g>
          ))}

          {cells.map((v, i) => {
            if (v < 1.5) return null;
            const isMin = !uniform && v === min;
            const isMax = !uniform && v === max;
            const isActive = activeIndex === i;
            const fill = isActive
              ? 'var(--info)'
              : isMin
                ? 'var(--bad)'
                : isMax
                  ? 'var(--good)'
                  : 'var(--accent)';
            return (
              <g key={i} onMouseEnter={() => setHovered(i)} onClick={() => setHovered(i)}>
                <rect
                  x={left + i * barW}
                  y={top}
                  width={barW}
                  height={plotH}
                  fill="transparent"
                />
                <rect
                  x={left + i * barW + barW * 0.14}
                  y={y(v)}
                  width={Math.max(1.5, barW * 0.72)}
                  height={Math.max(2, top + plotH - y(v))}
                  rx={1.5}
                  fill={fill}
                  opacity={activeIndex !== null && !isActive ? 0.55 : 0.92}
                >
                  <title>{`#${i + 1}: ${formatNumber(locale, v, 3)} V`}</title>
                </rect>
              </g>
            );
          })}

          <line
            stroke="var(--text-2)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            x1={left}
            x2={width - right}
            y1={y(avg)}
            y2={y(avg)}
          />

          {cells.map((_, i) =>
            (i % every === 0 && cells.length - 1 - i >= every / 2) || i === cells.length - 1 ? (
              <text
                key={`l${i}`}
                x={left + i * barW + barW / 2}
                y={height - 6}
                textAnchor="middle"
                className="mono"
                style={{ fill: 'var(--text-3)', fontSize: 12 }}
              >
                {i + 1}
              </text>
            ) : null,
          )}
        </svg>
      </div>
    </div>
  );
}
